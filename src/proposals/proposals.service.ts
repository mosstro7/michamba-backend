import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DesenlaceTrabajo,
  EstadoPedido,
  EstadoPropuesta,
  Propuesta,
  Rol,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateProposalDto } from './dto/create-proposal.dto';
import { UpdateProposalDto } from './dto/update-proposal.dto';
import { calcularCupo, formatearFechaAR, VENTANA_CUPO_DIAS } from './cupo';
import { asentarSiVencio } from '../planes/plan-efectivo';
import {
  aplanarEspecialista,
  OFICIOS_SELECT,
  USUARIO_PUBLICO_SELECT,
} from '../users/usuario-publico';
import { cancelarSolicitudRubroPendiente } from '../solicitudes/solicitudes-vista';
import { registroAuditoria } from '../auditoria/auditoria';
import { bloquearPedidoAbierto } from '../orders/bloqueo-pedido';
import {
  reputacionDeEspecialistas,
  SIN_CALIFICACIONES,
} from '../calificaciones/reputacion';

const VERSION_HISTORY_SELECT = {
  orderBy: { version: 'desc' as const },
  select: { version: true, precio: true, mensaje: true, creadoEn: true },
};

// Cómo terminó la relación aceptada (null = nunca aceptada o en curso).
const DESENLACE_SELECT = { desenlace: true, desenlaceEn: true } as const;

// Forma de la propuesta que devuelven update(), updateEstado() y reactivar().
const PROPUESTA_SELECT = {
  id: true,
  especialistaId: true,
  pedidoId: true,
  descripcion: true,
  precioOferta: true,
  estado: true,
  version: true,
  ...DESENLACE_SELECT,
  versionHistory: VERSION_HISTORY_SELECT,
};

/**
 * Tanda R (decisión de Juan): la propuesta de la que el especialista se retiró
 * después de ser aceptado no se reactiva, ni se edita, ni se vuelve a aceptar.
 * Puede mandar una propuesta NUEVA al mismo pedido.
 */
const propuestaAbandonada = () =>
  new ConflictException({
    statusCode: 409,
    code: 'PROPUESTA_ABANDONADA',
    message:
      'Te retiraste de este trabajo después de que te aceptaran: esta propuesta ya no se puede reactivar ni editar. Podés enviar una propuesta nueva.',
  });

/**
 * Tanda I, opción a: cuentas desactivadas por el admin. No se escribe nada al
 * desactivar; se bloquea al usarlas, y al reactivar todo vuelve solo.
 */
const especialistaInactivo = () =>
  new ConflictException({
    statusCode: 409,
    code: 'ESPECIALISTA_INACTIVO',
    message:
      'La cuenta de este especialista está desactivada: no se puede aceptar su propuesta.',
  });

/**
 * Tanda N2: el especialista editó la propuesta después de que el cliente la
 * cargó. Lleva los datos vigentes para que el front muestre qué cambió.
 */
const propuestaActualizada = (p: {
  version: number;
  precioOferta: number;
  descripcion: string;
}) =>
  new ConflictException({
    statusCode: 409,
    code: 'PROPUESTA_ACTUALIZADA',
    message:
      'El especialista actualizó esta propuesta. Revisá los cambios antes de aceptarla.',
    propuesta: {
      version: p.version,
      precio: p.precioOferta,
      mensaje: p.descripcion,
    },
  });

const pedidoNoAbierto = () =>
  new ConflictException('El pedido ya no está abierto');

const clienteInactivo = () =>
  new ConflictException({
    statusCode: 409,
    code: 'CLIENTE_INACTIVO',
    message:
      'La cuenta del cliente de este pedido está desactivada: no recibe propuestas.',
  });

@Injectable()
export class ProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(dto: CreateProposalDto, especialistaId: string) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id: dto.orderId },
      include: {
        categoria: { select: { id: true, nombre: true } },
        cliente: { select: { activo: true } },
      },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.estado !== EstadoPedido.ABIERTO) {
      throw new BadRequestException('Solo se pueden enviar propuestas a pedidos abiertos');
    }
    // El pedido ya no sale en el feed; esto cubre llegar por id. Si el admin lo
    // desactiva justo después, la propuesta queda oculta con el pedido y
    // vuelve a verse si lo reactivan: no hace falta cerrar esa carrera.
    if (!pedido.cliente.activo) throw clienteInactivo();

    // Solo cuenta como duplicada una propuesta sin desenlace (en curso o
    // retirada estando PENDIENTE). Si todas las suyas en este pedido ya
    // terminaron (p. ej. se retiró después de ser aceptado), puede mandar otra.
    const duplicate = await this.prisma.propuesta.findFirst({
      where: { pedidoId: dto.orderId, especialistaId, desenlace: null },
    });
    if (duplicate) throw new ConflictException('Ya enviaste una propuesta para este pedido');

    // La regla de oficios solo aplica al CREAR. update() y reactivar() no la
    // chequean a propósito: una propuesta enviada en un rubro que después el
    // especialista quitó de sus oficios sigue valiendo (decisión de Juan, 03/12).
    const oficios = await this.prisma.especialistaCategoria.findMany({
      where: { especialista: { usuarioId: especialistaId } },
      select: { categoriaId: true },
    });
    if (!oficios.some((o) => o.categoriaId === pedido.categoriaId)) {
      const sinOficios = oficios.length === 0;
      throw new ForbiddenException({
        statusCode: 403,
        code: 'OFICIO_NO_CORRESPONDE',
        message: sinOficios
          ? 'Cargá tus oficios en tu perfil para enviar propuestas.'
          : `Este pedido es de ${pedido.categoria.nombre} y no está entre tus oficios.`,
        categoria: pedido.categoria,
        sinOficios,
      });
    }

    // Tanda K: si su Premium venció, se asienta (PLAN_VENCIDO) antes de
    // decidir. El límite no depende de esto: calcularCupo ya usa el plan
    // efectivo, así que un vencido sin asentar también queda limitado.
    await asentarSiVencio(this.prisma, especialistaId);
    const cupo = await this.getCupo(especialistaId);
    if (cupo.limite !== null && cupo.usadas >= cupo.limite) {
      const fecha = cupo.proximaLiberacion ? formatearFechaAR(cupo.proximaLiberacion) : null;
      throw new ForbiddenException({
        statusCode: 403,
        code: 'LIMITE_PLAN_GRATUITO',
        message:
          `Llegaste al límite del plan gratuito: ${cupo.limite} propuestas nuevas cada ${VENTANA_CUPO_DIAS} días.` +
          (fecha ? ` Tu próximo lugar se libera el ${fecha}.` : ''),
        limite: cupo.limite,
        usadas: cupo.usadas,
        proximaLiberacion: cupo.proximaLiberacion?.toISOString() ?? null,
      });
    }

    // R1 (Tanda P): el estado del pedido se vuelve a mirar con su fila
    // bloqueada. Si en el medio lo aceptaron, cancelaron, dieron de baja o lo
    // están editando, esta transacción espera y después ve el estado real.
    // El duplicado se repite bajo el lock (doble click del mismo especialista).
    const creada = await this.prisma.$transaction(async (tx) => {
      if (!(await bloquearPedidoAbierto(tx, dto.orderId))) {
        throw pedidoNoAbierto();
      }
      const repetida = await tx.propuesta.findFirst({
        where: { pedidoId: dto.orderId, especialistaId, desenlace: null },
        select: { id: true },
      });
      if (repetida) {
        throw new ConflictException('Ya enviaste una propuesta para este pedido');
      }

      const propuesta = await tx.propuesta.create({
        data: {
          pedidoId: dto.orderId,
          especialistaId,
          descripcion: dto.mensaje,
          precioOferta: dto.precio,
          versionHistory: {
            create: { version: 1, precio: dto.precio, mensaje: dto.mensaje },
          },
        },
        select: {
          id: true,
          especialistaId: true,
          pedidoId: true,
          descripcion: true,
          precioOferta: true,
          estado: true,
          version: true,
          createdAt: true,
          ...DESENLACE_SELECT,
          versionHistory: VERSION_HISTORY_SELECT,
        },
      });
      // Caso c de la Tanda R: propuesta nueva después de haberse retirado de
      // un trabajo aceptado en el mismo pedido.
      const abandonos = await tx.propuesta.count({
        where: {
          pedidoId: dto.orderId,
          especialistaId,
          desenlace: DesenlaceTrabajo.ESPECIALISTA_SE_RETIRO,
        },
      });
      await registroAuditoria(tx, {
        actor: { id: especialistaId, rol: Rol.ESPECIALISTA },
        accion: 'PROPUESTA_ENVIADA',
        entidad: 'PROPUESTA',
        entidadId: propuesta.id,
        pedidoId: propuesta.pedidoId,
        metadata: {
          precio: propuesta.precioOferta,
          version: 1,
          nuevaTrasAbandono: abandonos > 0,
        },
      });
      return propuesta;
    });

    await this.notifications.notify(
      pedido.clienteId,
      {
        tipo: 'PROPUESTA_NUEVA',
        contenido: `Recibiste una propuesta nueva para tu pedido "${pedido.titulo}".`,
        pedidoId: pedido.id,
      },
      especialistaId,
    );

    return creada;
  }

  private getCupo(especialistaId: string) {
    return calcularCupo(this.prisma, especialistaId);
  }

  async findByOrder(orderId: string, userId: string, rol: Rol) {
    if (!orderId) throw new BadRequestException('orderId es requerido');

    if (rol === Rol.ESPECIALISTA) {
      return this.prisma.propuesta.findMany({
        where: { pedidoId: orderId, especialistaId: userId },
        select: {
          id: true,
          especialistaId: true,
          descripcion: true,
          precioOferta: true,
          estado: true,
          version: true,
          createdAt: true,
          ...DESENLACE_SELECT,
          versionHistory: VERSION_HISTORY_SELECT,
        },
        orderBy: { createdAt: 'desc' },
      });
    }

    const pedido = await this.prisma.pedido.findUnique({
      where: { id: orderId },
      select: { clienteId: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.clienteId !== userId) {
      throw new ForbiddenException('Solo el dueño del pedido puede ver sus propuestas');
    }

    const propuestas = await this.prisma.propuesta.findMany({
      where: { pedidoId: orderId },
      select: {
        id: true,
        especialistaId: true,
        descripcion: true,
        precioOferta: true,
        estado: true,
        version: true,
        createdAt: true,
        ...DESENLACE_SELECT,
        especialista: {
          select: {
            ...USUARIO_PUBLICO_SELECT,
            perfil: {
              select: {
                descripcion: true,
                categorias: OFICIOS_SELECT,
              },
            },
          },
        },
        versionHistory: VERSION_HISTORY_SELECT,
      },
      orderBy: { createdAt: 'desc' },
    });

    const reputaciones = await reputacionDeEspecialistas(
      this.prisma,
      propuestas.map((p) => p.especialistaId),
    );

    // `perfil` conserva { ratingPromedio, descripcion } como antes, pero
    // ratingPromedio sale del promedio calculado (o 0): la columna nunca se
    // escribió. La reputación completa va en `especialista.calificacion`.
    return propuestas.map(({ especialista, ...p }) => {
      const calificacion =
        reputaciones.get(p.especialistaId) ?? SIN_CALIFICACIONES;
      return {
        ...p,
        especialista: {
          ...aplanarEspecialista(especialista),
          calificacion,
          perfil: especialista.perfil
            ? {
                ratingPromedio: calificacion.promedio ?? 0,
                descripcion: especialista.perfil.descripcion,
              }
            : null,
        },
      };
    });
  }

  async findMine(especialistaId: string) {
    return this.prisma.propuesta.findMany({
      where: { especialistaId },
      select: {
        id: true,
        especialistaId: true,
        descripcion: true,
        precioOferta: true,
        estado: true,
        version: true,
        createdAt: true,
        ...DESENLACE_SELECT,
        versionHistory: VERSION_HISTORY_SELECT,
        pedido: {
          select: {
            id: true,
            titulo: true,
            barrio: true,
            descripcion: true,
            estado: true,
            // Tanda P: CLIENTE o ADMIN (dado de baja). Sin el motivo (7a).
            canceladoPor: true,
            categoria: { select: { id: true, nombre: true } },
            cliente: { select: USUARIO_PUBLICO_SELECT },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async update(propuestaId: string, userId: string, rol: Rol, dto: UpdateProposalDto) {
    const propuesta = await this.prisma.propuesta.findUnique({
      where: { id: propuestaId },
      include: { pedido: { select: { clienteId: true, titulo: true, estado: true } } },
    });
    if (!propuesta) throw new NotFoundException('Propuesta no encontrada');

    if (dto.estado) {
      return this.updateEstado(propuesta, userId, rol, dto.estado);
    }

    if (propuesta.especialistaId !== userId) {
      throw new ForbiddenException('No sos el autor de esta propuesta');
    }
    if (propuesta.desenlace === DesenlaceTrabajo.ESPECIALISTA_SE_RETIRO) {
      throw propuestaAbandonada();
    }
    if (propuesta.estado === EstadoPropuesta.RECHAZADA) {
      throw new ForbiddenException('No se puede editar una propuesta rechazada');
    }
    if (propuesta.pedido.estado !== EstadoPedido.ABIERTO) {
      throw new ConflictException('El pedido ya no está abierto');
    }

    const newVersion = propuesta.version + 1;
    const versionPrecio = dto.precio ?? propuesta.precioOferta;
    const versionMensaje = dto.mensaje ?? propuesta.descripcion;
    if (versionPrecio === propuesta.precioOferta && versionMensaje === propuesta.descripcion) {
      throw new BadRequestException('La propuesta no tiene cambios');
    }
    const reactivada = propuesta.estado === EstadoPropuesta.RETIRADA;

    const updateData: {
      version: { increment: number };
      precioOferta?: number;
      descripcion?: string;
      estado?: EstadoPropuesta;
    } = { version: { increment: 1 } };
    if (dto.precio !== undefined) updateData.precioOferta = dto.precio;
    if (dto.mensaje !== undefined) updateData.descripcion = dto.mensaje;
    if (reactivada) updateData.estado = EstadoPropuesta.PENDIENTE;

    // R2 (Tanda P): antes era un lote sin condiciones y el estado del pedido
    // se miraba solo arriba. Ahora: lock del pedido ABIERTO y UPDATE
    // condicionado a lo que se leyó (versión, estado editable, sin desenlace).
    // Si otra edición, un rechazo o una cancelación ganó, no se pisa nada.
    await this.prisma.$transaction(async (tx) => {
      if (!(await bloquearPedidoAbierto(tx, propuesta.pedidoId))) {
        throw pedidoNoAbierto();
      }
      const { count } = await tx.propuesta.updateMany({
        where: {
          id: propuestaId,
          especialistaId: userId,
          version: propuesta.version,
          estado: propuesta.estado,
          desenlace: null,
        },
        data: updateData,
      });
      if (count === 0) {
        throw new ConflictException(
          'La propuesta cambió mientras la editabas. Volvé a cargarla e intentá de nuevo.',
        );
      }
      await tx.propuestaVersion.create({
        data: { propuestaId, version: newVersion, precio: versionPrecio, mensaje: versionMensaje },
      });
      // Sin el texto del mensaje (decisión 5a): queda en PropuestaVersion.
      await registroAuditoria(tx, {
        actor: { id: userId, rol: Rol.ESPECIALISTA },
        accion: 'PROPUESTA_EDITADA',
        entidad: 'PROPUESTA',
        entidadId: propuestaId,
        pedidoId: propuesta.pedidoId,
        metadata: {
          version: { de: propuesta.version, a: newVersion },
          precio: { de: propuesta.precioOferta, a: versionPrecio },
          cambioMensaje: versionMensaje !== propuesta.descripcion,
          reactivada,
        },
      });
    });

    await this.notifications.notify(
      propuesta.pedido.clienteId,
      reactivada
        ? {
            tipo: 'PROPUESTA_REACTIVADA',
            contenido: `El especialista reactivó su propuesta (v${newVersion}) para tu pedido "${propuesta.pedido.titulo}".`,
            pedidoId: propuesta.pedidoId,
          }
        : {
            tipo: 'PROPUESTA_ACTUALIZADA',
            contenido: `El especialista actualizó su propuesta a v${newVersion} para tu pedido: ${propuesta.pedido.titulo}`,
            pedidoId: propuesta.pedidoId,
          },
      userId,
    );

    return this.prisma.propuesta.findUnique({
      where: { id: propuestaId },
      select: PROPUESTA_SELECT,
    });
  }

  /**
   * RETIRADA -> PENDIENTE sin cambios: no suma versión ni crea PropuestaVersion.
   * La escritura es condicional (una sola operación) para no competir con un
   * accept() o un cancel() simultáneo sobre el mismo pedido.
   */
  async reactivar(propuestaId: string, especialistaId: string) {
    // El registro se escribe solo si el UPDATE condicional tocó la fila.
    const count = await this.prisma.$transaction(async (tx) => {
      // R1 (Tanda P): lock del pedido antes de reactivar, para no cruzarse con
      // una edición del pedido o una cancelación. Si no está ABIERTO, no se
      // escribe y abajo se elige el error.
      const actual = await tx.propuesta.findUnique({
        where: { id: propuestaId },
        select: { pedidoId: true },
      });
      if (!actual || !(await bloquearPedidoAbierto(tx, actual.pedidoId))) {
        return 0;
      }
      const r = await tx.propuesta.updateManyAndReturn({
        where: {
          id: propuestaId,
          especialistaId,
          estado: EstadoPropuesta.RETIRADA,
          desenlace: null,
          pedido: { estado: EstadoPedido.ABIERTO },
        },
        data: { estado: EstadoPropuesta.PENDIENTE },
        select: { pedidoId: true },
      });
      if (r.length === 0) return 0;
      await registroAuditoria(tx, {
        actor: { id: especialistaId, rol: Rol.ESPECIALISTA },
        accion: 'PROPUESTA_REACTIVADA',
        entidad: 'PROPUESTA',
        entidadId: propuestaId,
        pedidoId: r[0].pedidoId,
        metadata: { de: EstadoPropuesta.RETIRADA, a: EstadoPropuesta.PENDIENTE },
      });
      return r.length;
    });

    const propuesta = await this.prisma.propuesta.findUnique({
      where: { id: propuestaId },
      select: {
        ...PROPUESTA_SELECT,
        pedido: { select: { clienteId: true, titulo: true, estado: true } },
      },
    });

    if (count === 0) {
      if (!propuesta || propuesta.especialistaId !== especialistaId) {
        throw new NotFoundException('Propuesta no encontrada');
      }
      if (propuesta.desenlace === DesenlaceTrabajo.ESPECIALISTA_SE_RETIRO) {
        throw propuestaAbandonada();
      }
      if (propuesta.pedido.estado !== EstadoPedido.ABIERTO) {
        throw new ConflictException('El pedido ya no está abierto');
      }
      throw new ConflictException('La propuesta no está retirada');
    }

    const { pedido, ...respuesta } = propuesta!;

    await this.notifications.notify(
      pedido.clienteId,
      {
        tipo: 'PROPUESTA_REACTIVADA',
        contenido: `El especialista reactivó su propuesta para tu pedido "${pedido.titulo}".`,
        pedidoId: respuesta.pedidoId,
      },
      especialistaId,
    );

    return respuesta;
  }

  private async updateEstado(
    propuesta: Propuesta & { pedido: { clienteId: string; titulo: string } },
    userId: string,
    rol: Rol,
    estado: EstadoPropuesta,
  ) {
    if (propuesta.estado !== EstadoPropuesta.PENDIENTE) {
      throw new BadRequestException('La propuesta ya fue procesada');
    }

    if (estado === EstadoPropuesta.RECHAZADA) {
      if (rol !== Rol.CLIENTE || propuesta.pedido.clienteId !== userId) {
        throw new ForbiddenException('Solo el dueño del pedido puede rechazar esta propuesta');
      }
    } else {
      if (rol !== Rol.ESPECIALISTA || propuesta.especialistaId !== userId) {
        throw new ForbiddenException('Solo el especialista autor puede retirar esta propuesta');
      }
    }

    // Condicional: si entre la lectura y la escritura la propuesta dejó de estar
    // PENDIENTE (la aceptaron, la rechazaron o la retiraron), no se pisa.
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.propuesta.updateMany({
        where: { id: propuesta.id, estado: EstadoPropuesta.PENDIENTE },
        data: { estado },
      });
      if (count === 0) {
        throw new BadRequestException('La propuesta ya fue procesada');
      }
      const rechazo = estado === EstadoPropuesta.RECHAZADA;
      await registroAuditoria(tx, {
        actor: { id: userId, rol: rechazo ? Rol.CLIENTE : Rol.ESPECIALISTA },
        accion: rechazo ? 'PROPUESTA_RECHAZADA' : 'PROPUESTA_RETIRADA',
        entidad: 'PROPUESTA',
        entidadId: propuesta.id,
        pedidoId: propuesta.pedidoId,
        metadata: {
          de: EstadoPropuesta.PENDIENTE,
          a: estado,
          especialistaId: propuesta.especialistaId,
        },
      });
    });

    const actualizada = await this.prisma.propuesta.findUnique({
      where: { id: propuesta.id },
      select: PROPUESTA_SELECT,
    });

    if (estado === EstadoPropuesta.RECHAZADA) {
      await this.notifications.notify(
        propuesta.especialistaId,
        {
          tipo: 'PROPUESTA_RECHAZADA',
          contenido: `El cliente rechazó tu propuesta para el pedido "${propuesta.pedido.titulo}".`,
          pedidoId: propuesta.pedidoId,
        },
        userId,
      );
    } else {
      await this.notifications.notify(
        propuesta.pedido.clienteId,
        {
          tipo: 'PROPUESTA_RETIRADA',
          contenido: `El especialista retiró su propuesta para tu pedido "${propuesta.pedido.titulo}".`,
          pedidoId: propuesta.pedidoId,
        },
        userId,
      );
    }

    return actualizada;
  }

  /**
   * `versionVista` (Tanda N2): la versión que el cliente tenía en pantalla. Si
   * viene, solo se acepta esa; undefined no filtra (ver AcceptProposalDto).
   */
  async accept(propuestaId: string, clienteId: string, versionVista?: number) {
    const propuesta = await this.prisma.propuesta.findUnique({
      where: { id: propuestaId },
      include: { pedido: true, especialista: { select: { activo: true } } },
    });
    if (!propuesta) throw new NotFoundException('Propuesta no encontrada');
    if (propuesta.pedido.clienteId !== clienteId) {
      throw new ForbiddenException('Solo el dueño del pedido puede aceptar propuestas');
    }
    if (propuesta.estado !== EstadoPropuesta.PENDIENTE) {
      throw new BadRequestException('La propuesta ya fue procesada');
    }
    if (!propuesta.especialista.activo) throw especialistaInactivo();
    // Defensivo: con reactivar y editar bloqueados, una propuesta con desenlace
    // no debería volver a PENDIENTE; si pasara, no se acepta dos veces.
    if (propuesta.desenlace) {
      throw propuestaAbandonada();
    }
    if (propuesta.pedido.estado !== EstadoPedido.ABIERTO) {
      throw new BadRequestException('El pedido ya no está abierto');
    }

    // Todas las escrituras son condicionales y el pedido va PRIMERO: su fila es
    // el punto de serialización. Dos aceptaciones simultáneas sobre el mismo
    // pedido se encolan en el UPDATE del pedido; la segunda, al reevaluar la
    // condición, ve EN_PROGRESO, no actualiza nada y revierte con 409. Antes el
    // chequeo estaba fuera de la transacción y los updates eran incondicionales,
    // y podían quedar dos propuestas ACEPTADA.
    const { rechazadas } = await this.prisma.$transaction(async (tx) => {
      const pedido = await tx.pedido.updateMany({
        where: {
          id: propuesta.pedidoId,
          clienteId,
          estado: EstadoPedido.ABIERTO,
        },
        data: { estado: EstadoPedido.EN_PROGRESO },
      });
      if (pedido.count === 0) {
        throw new ConflictException('El pedido ya no está abierto');
      }

      // El especialista activo es parte de la misma condición: si el admin lo
      // desactivó después del chequeo de arriba, el UPDATE no toca nada.
      // Versión y precio salen del RETURNING: son los aceptados de verdad,
      // aunque hubieran editado después de la lectura de arriba.
      const [aceptada] = await tx.propuesta.updateManyAndReturn({
        where: {
          id: propuestaId,
          pedidoId: propuesta.pedidoId,
          estado: EstadoPropuesta.PENDIENTE,
          version: versionVista,
          desenlace: null,
          especialista: { activo: true },
        },
        data: { estado: EstadoPropuesta.ACEPTADA },
        select: { version: true, precioOferta: true },
      });
      if (!aceptada) {
        // Solo para elegir el error: la transacción se revierte igual.
        const especialista = await tx.usuario.findUnique({
          where: { id: propuesta.especialistaId },
          select: { activo: true },
        });
        if (especialista && !especialista.activo) throw especialistaInactivo();
        // La edición también bloquea el pedido, así que esta versión es la
        // vigente y no puede cambiar hasta que termine la transacción.
        const actual = await tx.propuesta.findUnique({
          where: { id: propuestaId },
          select: {
            estado: true,
            version: true,
            precioOferta: true,
            descripcion: true,
          },
        });
        if (
          actual?.estado === EstadoPropuesta.PENDIENTE &&
          versionVista !== undefined &&
          actual.version !== versionVista
        ) {
          throw propuestaActualizada(actual);
        }
        throw new ConflictException('La propuesta ya fue procesada');
      }

      // Los ids salen del mismo UPDATE (RETURNING): son exactamente las que se
      // rechazaron, no una lectura previa que pudo cambiar.
      const rechazadas = await tx.propuesta.updateManyAndReturn({
        where: {
          pedidoId: propuesta.pedidoId,
          id: { not: propuestaId },
          estado: EstadoPropuesta.PENDIENTE,
        },
        // Tanda N: la marca las distingue de las rechazadas a mano; si el
        // pedido se reabre, estas vuelven a PENDIENTE (orders/reapertura.ts).
        data: { estado: EstadoPropuesta.RECHAZADA, rechazoAutomatico: true },
        select: { id: true, especialistaId: true },
      });

      // Decisión 10: el pedido deja de estar ABIERTO, así que su solicitud de
      // cambio de rubro pendiente (si hay) se cancela en la misma transacción.
      const solicitudes = await cancelarSolicitudRubroPendiente(
        tx,
        propuesta.pedidoId,
      );

      // Un registro por acción (decisión 4a): los efectos derivados van en la
      // metadata, no como registros aparte.
      await registroAuditoria(tx, {
        actor: { id: clienteId, rol: Rol.CLIENTE },
        accion: 'PROPUESTA_ACEPTADA',
        entidad: 'PROPUESTA',
        entidadId: propuestaId,
        pedidoId: propuesta.pedidoId,
        metadata: {
          especialistaId: propuesta.especialistaId,
          precio: aceptada.precioOferta,
          version: aceptada.version,
          pedido: { de: EstadoPedido.ABIERTO, a: EstadoPedido.EN_PROGRESO },
          rechazadasAutomaticas: rechazadas.map((r) => r.id),
          // Ids de usuario (sin repetir), para que el rechazo automático
          // aparezca en el historial de cada especialista rechazado.
          especialistasRechazados: [
            ...new Set(rechazadas.map((r) => r.especialistaId)),
          ],
          solicitudRubroCancelada: solicitudes[0]?.id ?? null,
        },
      });

      return { rechazadas };
    });

    await this.notifications.notify(
      propuesta.especialistaId,
      {
        tipo: 'PROPUESTA_ACEPTADA',
        contenido: `El cliente aceptó tu propuesta para el pedido "${propuesta.pedido.titulo}".`,
        pedidoId: propuesta.pedidoId,
      },
      clienteId,
    );

    await this.notifications.notify(
      rechazadas.map((p) => p.especialistaId),
      {
        tipo: 'PROPUESTA_RECHAZADA',
        contenido: `Tu propuesta para el pedido "${propuesta.pedido.titulo}" fue rechazada porque el cliente eligió a otro especialista.`,
        pedidoId: propuesta.pedidoId,
      },
      clienteId,
    );

    return this.prisma.propuesta.findUnique({
      where: { id: propuestaId },
      select: {
        id: true,
        especialistaId: true,
        pedidoId: true,
        precioOferta: true,
        estado: true,
        version: true,
        versionHistory: VERSION_HISTORY_SELECT,
      },
    });
  }
}
