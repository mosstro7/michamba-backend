import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  DesenlaceTrabajo,
  DireccionCalificacion,
  EstadoFoto,
  EstadoPedido,
  EstadoPropuesta,
  EstadoSolicitud,
  Rol,
  TipoSolicitud,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { FilterOrdersDto } from './dto/filter-orders.dto';
import { AlcanceFeed, FeedOrdersDto } from './dto/feed-orders.dto';
import { FinalizeOrderDto } from './dto/finalize-order.dto';
import {
  aplanarEspecialista,
  ESPECIALISTA_PUBLICO_SELECT,
  USUARIO_PUBLICO_SELECT,
} from '../users/usuario-publico';
import {
  conNombresDeCategorias,
  SOLICITUD_SELECT,
} from '../solicitudes/solicitudes-vista';
import {
  reputacionDeClientes,
  reputacionDeEspecialistas,
  SIN_CALIFICACIONES,
} from '../calificaciones/reputacion';
import { registroAuditoria } from '../auditoria/auditoria';
import { cancelarPedidoAbierto } from './cierre-pedido';
import { revivirRechazadasAutomaticas } from './reapertura';
import { bloquearPedidoAbierto } from './bloqueo-pedido';
import { UpdateOrderDto } from './dto/update-order.dto';
import { FOTOS_VISIBLES, miniatura, vistaFoto } from '../fotos/fotos-vista';
import { estimarPrecio } from './estimacion';

// Tanda P (decisión 5a). El rubro va por solicitud de cambio (H2).
const CAMPOS_EDITABLES = [
  'titulo',
  'descripcion',
  'barrio',
  'tipoTrabajo', // Tanda S2
  'costoAproximado',
] as const;

const pedidoNoEditable = () =>
  new ConflictException({
    statusCode: 409,
    code: 'PEDIDO_NO_ABIERTO',
    message: 'Solo se puede editar un pedido abierto.',
  });

const pedidoNoEnProgreso = () =>
  new ConflictException({
    statusCode: 409,
    code: 'PEDIDO_NO_EN_PROGRESO',
    message: 'El pedido ya no está en progreso.',
  });

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(dto: CreateOrderDto, clienteId: string) {
    const categoria = await this.prisma.categoria.findUnique({
      where: { id: dto.categoriaId },
    });
    if (!categoria) throw new BadRequestException('Categoría no encontrada');

    return this.prisma.$transaction(async (tx) => {
      const pedido = await tx.pedido.create({
        data: {
          clienteId,
          categoriaId: dto.categoriaId,
          titulo: dto.titulo,
          descripcion: dto.descripcion,
          barrio: dto.barrio,
          tipoTrabajo: dto.tipoTrabajo ?? null,
          costoAproximado: dto.costoAproximado,
        },
        include: {
          categoria: { select: { id: true, nombre: true } },
        },
      });
      await registroAuditoria(tx, {
        actor: { id: clienteId, rol: Rol.CLIENTE },
        accion: 'PEDIDO_CREADO',
        entidad: 'PEDIDO',
        entidadId: pedido.id,
        pedidoId: pedido.id,
        metadata: { categoriaId: pedido.categoriaId, barrio: pedido.barrio },
      });
      return pedido;
    });
  }

  /**
   * Tanda S2: GET /orders/estimacion (CLIENTE y ADMIN). Rango de precio con
   * ofertas reales del mismo tipo o rubro; criterio en ./estimacion.ts.
   */
  async estimacion(categoriaId: string, tipoTrabajo?: string) {
    const categoria = await this.prisma.categoria.findUnique({
      where: { id: categoriaId },
      select: { id: true },
    });
    if (!categoria) throw new BadRequestException('Categoría no encontrada');
    return estimarPrecio(this.prisma, categoriaId, tipoTrabajo);
  }

  // Los pedidos de un cliente desactivado no se listan (Tanda I, opción a):
  // nadie los va a contestar. Al reactivarlo vuelven solos, sin escribir nada.
  findAll(filters: FilterOrdersDto) {
    return this.prisma.pedido.findMany({
      where: {
        estado: EstadoPedido.ABIERTO,
        cliente: { activo: true },
        ...(filters.categoriaId && { categoriaId: filters.categoriaId }),
        ...(filters.barrio && {
          barrio: { contains: filters.barrio, mode: 'insensitive' },
        }),
      },
      include: {
        categoria: { select: { id: true, nombre: true } },
        cliente: { select: { id: true, nombre: true, activo: true } },
        _count: { select: { propuestas: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Feed del especialista filtrado por sus oficios. Dos consultas: los oficios
   * y los pedidos (con `yaPropuse` resuelto en la misma consulta).
   */
  async feed(especialistaId: string, dto: FeedOrdersDto) {
    const alcance: AlcanceFeed = dto.alcance ?? 'mios';

    const filas = await this.prisma.especialistaCategoria.findMany({
      where: { especialista: { usuarioId: especialistaId } },
      select: { categoria: { select: { id: true, nombre: true } } },
      orderBy: { categoria: { nombre: 'asc' } },
    });
    const oficios = filas.map((f) => f.categoria);
    const misIds = new Set(oficios.map((o) => o.id));
    const sinOficios = oficios.length === 0;

    const pedidas = dto.categoriaIds ?? [];
    if (pedidas.length > 0) {
      const invalidas = pedidas.filter((id) =>
        alcance === 'mios' ? !misIds.has(id) : misIds.has(id),
      );
      if (invalidas.length > 0) {
        throw new BadRequestException(
          alcance === 'mios'
            ? `Estas categorías no están entre tus oficios: ${invalidas.join(', ')}`
            : `Estas categorías son de tus oficios; usá alcance=mios: ${invalidas.join(', ')}`,
        );
      }
    }

    if (alcance === 'mios' && sinOficios) {
      return { alcance, oficios, sinOficios, pedidos: [] };
    }

    const categoriaId =
      alcance === 'mios'
        ? { in: pedidas.length > 0 ? pedidas : [...misIds] }
        : pedidas.length > 0
          ? { in: pedidas }
          : { notIn: [...misIds] };

    const pedidos = await this.prisma.pedido.findMany({
      where: {
        estado: EstadoPedido.ABIERTO,
        cliente: { activo: true }, // mismo criterio que findAll()
        categoriaId,
        ...(dto.barrio && {
          barrio: { contains: dto.barrio, mode: 'insensitive' },
        }),
      },
      include: {
        categoria: { select: { id: true, nombre: true } },
        cliente: { select: USUARIO_PUBLICO_SELECT },
        _count: {
          select: {
            propuestas: true,
            fotos: { where: { estado: EstadoFoto.VISIBLE } },
          },
        },
        propuestas: {
          where: { especialistaId },
          select: { id: true },
          take: 1,
        },
        // Tanda Q: solo la portada (la primera VISIBLE), no todas.
        fotos: { ...FOTOS_VISIBLES, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
    });

    // El feed lo ve solo un ESPECIALISTA: puede llevar la reputación del cliente.
    const reputaciones = await reputacionDeClientes(
      this.prisma,
      pedidos.map((p) => p.clienteId),
    );

    return {
      alcance,
      oficios,
      sinOficios,
      pedidos: pedidos.map(({ propuestas, fotos, _count, ...pedido }) => ({
        ...pedido,
        // _count conserva solo propuestas, como antes de la Tanda Q.
        _count: { propuestas: _count.propuestas },
        fotoPortada: fotos[0] ? miniatura(fotos[0]) : null,
        cantidadFotos: _count.fotos,
        cliente: {
          ...pedido.cliente,
          calificacion:
            reputaciones.get(pedido.clienteId) ?? SIN_CALIFICACIONES,
        },
        puedeProponer: misIds.has(pedido.categoriaId),
        yaPropuse: propuestas.length > 0,
      })),
    };
  }

  findByCliente(clienteId: string) {
    return this.prisma.pedido.findMany({
      where: { clienteId },
      include: {
        categoria: { select: { id: true, nombre: true } },
        _count: { select: { propuestas: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Privacidad: el ADMIN y el CLIENTE dueño ven todas las propuestas; un
   * ESPECIALISTA ve el pedido y solo su propia propuesta (si tiene); un
   * CLIENTE que no es el dueño recibe 403, igual que en GET /proposals?orderId=.
   * 403 y no 404 porque los pedidos ABIERTO ya se listan en GET /orders.
   */
  async findOne(id: string, userId: string, rol: Rol) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      include: {
        categoria: { select: { id: true, nombre: true } },
        cliente: { select: USUARIO_PUBLICO_SELECT },
        propuestas: {
          ...(rol === Rol.ESPECIALISTA && { where: { especialistaId: userId } }),
          select: {
            id: true,
            especialistaId: true,
            descripcion: true,
            precioOferta: true,
            estado: true,
            version: true,
            createdAt: true,
            desenlace: true,
            desenlaceEn: true,
            especialista: { select: ESPECIALISTA_PUBLICO_SELECT },
            versionHistory: {
              orderBy: { version: 'desc' as const },
              select: { version: true, precio: true, mensaje: true, creadoEn: true },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
        fotos: FOTOS_VISIBLES, // Tanda Q
      },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (rol === Rol.CLIENTE && pedido.clienteId !== userId) {
      throw new ForbiddenException('No sos el dueño de este pedido');
    }
    // Reputación: el ESPECIALISTA ve la del cliente; el dueño y el admin, la
    // de cada especialista. Al CLIENTE nunca le llega cliente.calificacion.
    const esEspecialista = rol === Rol.ESPECIALISTA;
    const [repEspecialistas, repClientes] = await Promise.all([
      esEspecialista
        ? null
        : reputacionDeEspecialistas(
            this.prisma,
            pedido.propuestas.map((p) => p.especialistaId),
          ),
      esEspecialista
        ? reputacionDeClientes(this.prisma, [pedido.clienteId])
        : null,
    ]);
    // Decisión 7a (Tanda P): el motivo de la cancelación o de la baja no le
    // llega al especialista; ve el estado y canceladoPor.
    const { motivoCancelacion, fotos, ...sinMotivo } = pedido;
    const respuesta = {
      ...(esEspecialista ? sinMotivo : { ...sinMotivo, motivoCancelacion }),
      fotos: fotos.map(vistaFoto),
      ...(repClientes && {
        cliente: {
          ...pedido.cliente,
          calificacion:
            repClientes.get(pedido.clienteId) ?? SIN_CALIFICACIONES,
        },
      }),
      propuestas: pedido.propuestas.map((p) => ({
        ...p,
        especialista: {
          ...aplanarEspecialista(p.especialista),
          ...(repEspecialistas && {
            calificacion:
              repEspecialistas.get(p.especialistaId) ?? SIN_CALIFICACIONES,
          }),
        },
      })),
    };
    if (esEspecialista) return respuesta;

    // Tanda S2: el rango estimado, solo para el cliente dueño y el admin (al
    // especialista no, para no anclar su precio). Al vuelo: es una consulta.
    const estimacion = await estimarPrecio(
      this.prisma,
      pedido.categoriaId,
      pedido.tipoTrabajo,
    );
    if (rol !== Rol.CLIENTE) return { ...respuesta, estimacion };

    // Solo para el dueño: su solicitud de cambio de rubro pendiente, o null.
    const pendiente = await this.prisma.solicitudCambio.findFirst({
      where: {
        pedidoId: id,
        tipo: TipoSolicitud.CAMBIO_RUBRO_PEDIDO,
        estado: EstadoSolicitud.PENDIENTE,
      },
      select: SOLICITUD_SELECT,
    });
    const [solicitudPendiente = null] = pendiente
      ? await conNombresDeCategorias(this.prisma, [pendiente])
      : [];
    return { ...respuesta, estimacion, solicitudPendiente };
  }

  async finalizar(id: string, clienteId: string, dto: FinalizeOrderDto) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      select: { id: true, titulo: true, clienteId: true, estado: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.clienteId !== clienteId) {
      throw new ForbiddenException('No sos el dueño de este pedido');
    }
    if (pedido.estado !== EstadoPedido.EN_PROGRESO) {
      throw new BadRequestException('Solo se puede finalizar un pedido en progreso');
    }

    const propuestaAceptada = await this.prisma.propuesta.findFirst({
      where: { pedidoId: id, estado: EstadoPropuesta.ACEPTADA },
      select: { id: true, especialistaId: true },
    });
    if (!propuestaAceptada) {
      throw new BadRequestException('No hay propuesta aceptada para este pedido');
    }

    // Transiciones condicionales: si el pedido dejó de estar EN_PROGRESO (por
    // ejemplo, el especialista se retiró al mismo tiempo), no se pisa nada.
    const calificacion = await this.prisma.$transaction(async (tx) => {
      const pedidoOk = await tx.pedido.updateMany({
        where: { id, clienteId, estado: EstadoPedido.EN_PROGRESO },
        data: { estado: EstadoPedido.FINALIZADO },
      });
      if (pedidoOk.count === 0) {
        throw new ConflictException('El pedido ya no está en progreso');
      }
      const propuestaOk = await tx.propuesta.updateMany({
        where: {
          id: propuestaAceptada.id,
          estado: EstadoPropuesta.ACEPTADA,
          desenlace: null,
        },
        data: { desenlace: DesenlaceTrabajo.FINALIZADO, desenlaceEn: new Date() },
      });
      if (propuestaOk.count === 0) {
        throw new ConflictException('La propuesta aceptada ya no está en curso');
      }
      const creada = await tx.calificacion.create({
        data: {
          pedidoId: id,
          propuestaId: propuestaAceptada.id,
          clienteId,
          especialistaId: propuestaAceptada.especialistaId,
          direccion: DireccionCalificacion.CLIENTE_A_ESPECIALISTA,
          desenlace: DesenlaceTrabajo.FINALIZADO,
          puntuacion: dto.puntuacion,
          comentario: dto.comentario,
        },
      });

      // Dos registros: finalizar y la reseña obligatoria son dos acciones
      // distintas para el historial (la reseña también existe sola).
      const actor = { id: clienteId, rol: Rol.CLIENTE };
      await registroAuditoria(tx, {
        actor,
        accion: 'PEDIDO_FINALIZADO',
        entidad: 'PEDIDO',
        entidadId: id,
        pedidoId: id,
        metadata: {
          de: EstadoPedido.EN_PROGRESO,
          a: EstadoPedido.FINALIZADO,
          propuestaId: propuestaAceptada.id,
          especialistaId: propuestaAceptada.especialistaId,
        },
      });
      await registroAuditoria(tx, {
        actor,
        accion: 'RESENA_CREADA',
        entidad: 'CALIFICACION',
        entidadId: creada.id,
        pedidoId: id,
        metadata: {
          propuestaId: propuestaAceptada.id,
          direccion: DireccionCalificacion.CLIENTE_A_ESPECIALISTA,
          desenlace: DesenlaceTrabajo.FINALIZADO,
          puntuacion: dto.puntuacion,
          conComentario: Boolean(dto.comentario?.trim()),
          clienteId,
          especialistaId: propuestaAceptada.especialistaId,
        },
      });
      return creada;
    });

    await this.notifications.notify(
      propuestaAceptada.especialistaId,
      {
        tipo: 'PEDIDO_FINALIZADO',
        contenido: `El cliente finalizó el pedido "${pedido.titulo}" y te calificó con ${dto.puntuacion} estrellas. Podés calificar al cliente desde el chat.`,
        pedidoId: id,
      },
      clienteId,
    );

    return calificacion;
  }

  /**
   * CLIENTE dueño: cancela un pedido ABIERTO (Tanda P, motivo opcional) o EN_PROGRESO
   * (motivo obligatorio). ESPECIALISTA asignado: se retira de un EN_PROGRESO
   * y el pedido vuelve a ABIERTO, con las rechazadas automáticamente otra vez
   * PENDIENTE (Tanda N).
   */
  async cancel(id: string, userId: string, rol: Rol, motivoBruto?: string) {
    const motivo = motivoBruto?.trim() || null;
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      select: { id: true, titulo: true, clienteId: true, estado: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (rol === Rol.CLIENTE && pedido.clienteId !== userId) {
      throw new ForbiddenException('No sos el dueño de este pedido');
    }
    if (rol === Rol.CLIENTE && pedido.estado === EstadoPedido.ABIERTO) {
      return this.cancelarAbierto(pedido, userId, motivo);
    }
    if (pedido.estado !== EstadoPedido.EN_PROGRESO) {
      throw new BadRequestException(
        rol === Rol.CLIENTE
          ? 'Solo se puede cancelar un pedido abierto o en progreso'
          : 'Solo se puede cancelar un pedido en progreso',
      );
    }
    if (!motivo) {
      throw new BadRequestException(
        'Contá el motivo para cancelar un trabajo en progreso',
      );
    }

    if (rol === Rol.CLIENTE) {

      // La propuesta aceptada pasa a CANCELADA con su desenlace, en la misma
      // transacción que el pedido (antes quedaba ACEPTADA con el pedido
      // CANCELADO). El pedido va primero y condicional: si el especialista se
      // retiró al mismo tiempo, el pedido ya no está EN_PROGRESO y no se pisa.
      const propuestaAceptada = await this.prisma.$transaction(async (tx) => {
        const pedidoOk = await tx.pedido.updateMany({
          where: { id, clienteId: userId, estado: EstadoPedido.EN_PROGRESO },
          data: {
            estado: EstadoPedido.CANCELADO,
            canceladoPor: Rol.CLIENTE,
            motivoCancelacion: motivo,
            canceladoEn: new Date(),
          },
        });
        if (pedidoOk.count === 0) {
          throw new ConflictException('El pedido ya no está en progreso');
        }
        const [aceptada = null] = await tx.propuesta.updateManyAndReturn({
          where: { pedidoId: id, estado: EstadoPropuesta.ACEPTADA },
          data: {
            estado: EstadoPropuesta.CANCELADA,
            desenlace: DesenlaceTrabajo.CANCELADO_POR_CLIENTE,
            desenlaceEn: new Date(),
          },
          select: { id: true, especialistaId: true },
        });
        // Sin el texto del motivo (decisión 5a): queda en la notificación.
        await registroAuditoria(tx, {
          actor: { id: userId, rol: Rol.CLIENTE },
          accion: 'PEDIDO_CANCELADO',
          entidad: 'PEDIDO',
          entidadId: id,
          pedidoId: id,
          metadata: {
            de: EstadoPedido.EN_PROGRESO,
            a: EstadoPedido.CANCELADO,
            propuestaId: aceptada?.id ?? null,
            especialistaId: aceptada?.especialistaId ?? null,
            conMotivo: Boolean(motivo?.trim()),
          },
        });
        return aceptada;
      });

      if (propuestaAceptada) {
        await this.notifications.notify(
          propuestaAceptada.especialistaId,
          {
            tipo: 'PEDIDO_CANCELADO',
            contenido: `El cliente canceló el pedido "${pedido.titulo}". Motivo: "${motivo}". Podés dejar una reseña desde el chat.`,
            pedidoId: id,
          },
          userId,
        );
      }

      return { estado: EstadoPedido.CANCELADO };
    }

    // ESPECIALISTA
    const propuestaAceptada = await this.prisma.propuesta.findFirst({
      where: { pedidoId: id, especialistaId: userId, estado: EstadoPropuesta.ACEPTADA },
      select: { id: true },
    });
    if (!propuestaAceptada) {
      throw new ForbiddenException('No sos el especialista asignado a este pedido');
    }

    // Mismo criterio que la rama del cliente: pedido primero y condicional.
    const revividas = await this.prisma.$transaction(async (tx) => {
      const pedidoOk = await tx.pedido.updateMany({
        where: { id, estado: EstadoPedido.EN_PROGRESO },
        data: { estado: EstadoPedido.ABIERTO },
      });
      if (pedidoOk.count === 0) {
        throw new ConflictException('El pedido ya no está en progreso');
      }
      const propuestaOk = await tx.propuesta.updateMany({
        where: {
          id: propuestaAceptada.id,
          especialistaId: userId,
          estado: EstadoPropuesta.ACEPTADA,
        },
        data: {
          estado: EstadoPropuesta.RETIRADA,
          desenlace: DesenlaceTrabajo.ESPECIALISTA_SE_RETIRO,
          desenlaceEn: new Date(),
        },
      });
      if (propuestaOk.count === 0) {
        throw new ConflictException('Tu propuesta ya no está aceptada');
      }
      const r = await revivirRechazadasAutomaticas(tx, id); // Tanda N
      await registroAuditoria(tx, {
        actor: { id: userId, rol: Rol.ESPECIALISTA },
        accion: 'TRABAJO_ABANDONADO',
        entidad: 'PROPUESTA',
        entidadId: propuestaAceptada.id,
        pedidoId: id,
        metadata: {
          de: EstadoPropuesta.ACEPTADA,
          a: EstadoPropuesta.RETIRADA,
          desenlace: DesenlaceTrabajo.ESPECIALISTA_SE_RETIRO,
          pedido: { de: EstadoPedido.EN_PROGRESO, a: EstadoPedido.ABIERTO },
          conMotivo: Boolean(motivo?.trim()),
          propuestasRevividas: r.propuestas,
          especialistasRevividos: r.especialistas,
        },
      });
      return r;
    });

    await this.notifications.notify(
      pedido.clienteId,
      {
        tipo: 'PEDIDO_CANCELADO',
        contenido: `El especialista canceló el trabajo en "${pedido.titulo}". Motivo: "${motivo}". Podés dejar una reseña desde el chat.`,
        pedidoId: id,
      },
      userId,
    );
    await this.avisarRevividos(pedido, revividas.especialistas, userId);

    return { estado: EstadoPedido.ABIERTO };
  }

  /**
   * Tanda N: el CLIENTE dueño desiste de la propuesta aceptada y el pedido
   * vuelve a ABIERTO (cancelar, en cambio, es definitivo). El trabajo aceptado
   * queda con el mismo desenlace que al cancelar, así las dos partes pueden
   * reseñarse, y las rechazadas automáticamente vuelven a PENDIENTE.
   */
  async reabrir(id: string, clienteId: string, motivo: string) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      select: { id: true, titulo: true, clienteId: true, estado: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.clienteId !== clienteId) {
      throw new ForbiddenException('No sos el dueño de este pedido');
    }
    if (pedido.estado !== EstadoPedido.EN_PROGRESO) throw pedidoNoEnProgreso();

    // Pedido primero y condicional, como en cancel() y accept(): contra
    // finalizar, cancelar o el retiro del especialista, gana uno solo.
    const { desistida, revividas } = await this.prisma.$transaction(
      async (tx) => {
        const pedidoOk = await tx.pedido.updateMany({
          where: { id, clienteId, estado: EstadoPedido.EN_PROGRESO },
          data: { estado: EstadoPedido.ABIERTO },
        });
        if (pedidoOk.count === 0) throw pedidoNoEnProgreso();

        const [desistida] = await tx.propuesta.updateManyAndReturn({
          where: {
            pedidoId: id,
            estado: EstadoPropuesta.ACEPTADA,
            desenlace: null,
          },
          data: {
            estado: EstadoPropuesta.CANCELADA,
            desenlace: DesenlaceTrabajo.CANCELADO_POR_CLIENTE,
            desenlaceEn: new Date(),
          },
          select: { id: true, especialistaId: true },
        });
        if (!desistida) {
          throw new ConflictException(
            'La propuesta aceptada ya no está en curso',
          );
        }
        const revividas = await revivirRechazadasAutomaticas(tx, id);

        // Sin el texto del motivo (decisión 5a): queda en la notificación.
        await registroAuditoria(tx, {
          actor: { id: clienteId, rol: Rol.CLIENTE },
          accion: 'PROPUESTA_DESISTIDA',
          entidad: 'PROPUESTA',
          entidadId: desistida.id,
          pedidoId: id,
          metadata: {
            de: EstadoPropuesta.ACEPTADA,
            a: EstadoPropuesta.CANCELADA,
            desenlace: DesenlaceTrabajo.CANCELADO_POR_CLIENTE,
            especialistaId: desistida.especialistaId,
            pedido: { de: EstadoPedido.EN_PROGRESO, a: EstadoPedido.ABIERTO },
            conMotivo: true,
            propuestasRevividas: revividas.propuestas,
            especialistasRevividos: revividas.especialistas,
          },
        });
        return { desistida, revividas };
      },
    );

    const chats = await this.chatsDe(id, [desistida.especialistaId]);
    await this.notifications.notify(
      desistida.especialistaId,
      {
        tipo: 'PROPUESTA_DESISTIDA',
        contenido: `El cliente desistió de tu propuesta en "${pedido.titulo}". Motivo: "${motivo}". Podés dejar una reseña desde el chat.`,
        pedidoId: id,
        chatId: chats.get(desistida.especialistaId),
      },
      clienteId,
    );
    await this.avisarRevividos(pedido, revividas.especialistas, clienteId);

    return { estado: EstadoPedido.ABIERTO };
  }

  /** Tanda N: uno por uno, porque cada especialista tiene su propio chat. */
  private async avisarRevividos(
    pedido: { id: string; titulo: string },
    especialistas: string[],
    actorId: string,
  ) {
    if (especialistas.length === 0) return;
    const chats = await this.chatsDe(pedido.id, especialistas);
    await Promise.all(
      especialistas.map((especialistaId) =>
        this.notifications.notify(
          especialistaId,
          {
            tipo: 'PROPUESTA_REVIVIDA',
            contenido: `El pedido "${pedido.titulo}" volvió a estar abierto y tu propuesta está otra vez en evaluación.`,
            pedidoId: pedido.id,
            chatId: chats.get(especialistaId),
          },
          actorId,
        ),
      ),
    );
  }

  /**
   * especialistaId -> chatId. Corre después del commit: si falla, los avisos
   * salen sin link al chat, pero la operación ya hecha no responde error.
   */
  private async chatsDe(pedidoId: string, especialistas: string[]) {
    try {
      const chats = await this.prisma.chat.findMany({
        where: { pedidoId, especialistaId: { in: especialistas } },
        select: { id: true, especialistaId: true },
      });
      return new Map(chats.map((c) => [c.especialistaId, c.id]));
    } catch (e) {
      this.logger.error(
        `No se pudieron leer los chats del pedido ${pedidoId}: ${(e as Error).message}`,
      );
      return new Map<string, string>();
    }
  }

  /**
   * Tanda P: el CLIENTE dueño edita título, descripción, barrio y costo de su
   * pedido ABIERTO, solo si no tiene propuestas PENDIENTE (decisión 4a).
   *
   * El lock del pedido serializa contra una propuesta que llega en el medio:
   * si ProposalsService.create commiteó antes, el count bajo el lock la ve y
   * esto da 409; si llega después, espera el lock y ve el pedido ya editado.
   */
  async editar(id: string, clienteId: string, dto: UpdateOrderDto) {
    const enviados = CAMPOS_EDITABLES.filter((c) => dto[c] !== undefined);
    if (enviados.length === 0) {
      throw new BadRequestException(
        `Mandá al menos un campo para editar: ${CAMPOS_EDITABLES.join(', ')}`,
      );
    }
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      select: { clienteId: true, estado: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.clienteId !== clienteId) {
      throw new ForbiddenException('No sos el dueño de este pedido');
    }
    if (pedido.estado !== EstadoPedido.ABIERTO) throw pedidoNoEditable();

    return this.prisma.$transaction(async (tx) => {
      if (!(await bloquearPedidoAbierto(tx, id))) throw pedidoNoEditable();

      const pendientes = await tx.propuesta.count({
        where: { pedidoId: id, estado: EstadoPropuesta.PENDIENTE },
      });
      if (pendientes > 0) {
        throw new ConflictException({
          statusCode: 409,
          code: 'PEDIDO_CON_PROPUESTAS',
          message:
            'Este pedido ya tiene propuestas pendientes y no se puede editar. Podés cancelarlo y publicar uno nuevo.',
          pendientes,
        });
      }

      // Valores actuales leídos bajo el lock.
      const actual = await tx.pedido.findUniqueOrThrow({
        where: { id },
        select: {
          titulo: true,
          descripcion: true,
          barrio: true,
          tipoTrabajo: true,
          costoAproximado: true,
        },
      });
      const cambios = enviados.filter((c) => dto[c] !== actual[c]);
      if (cambios.length === 0) {
        throw new BadRequestException('El pedido no tiene cambios');
      }

      const editado = await tx.pedido.update({
        where: { id },
        data: Object.fromEntries(cambios.map((c) => [c, dto[c]])),
        include: { categoria: { select: { id: true, nombre: true } } },
      });
      // Solo los nombres de campo (sin los textos) y el costo, que es un número.
      await registroAuditoria(tx, {
        actor: { id: clienteId, rol: Rol.CLIENTE },
        accion: 'PEDIDO_EDITADO',
        entidad: 'PEDIDO',
        entidadId: id,
        pedidoId: id,
        metadata: {
          campos: cambios,
          ...(cambios.includes('costoAproximado') && {
            costoAproximado: {
              de: actual.costoAproximado,
              a: editado.costoAproximado,
            },
          }),
        },
      });
      return editado;
    });
  }

  /**
   * Tanda P: el cliente cancela su pedido ABIERTO. Las PENDIENTE pasan a
   * CANCELADA sin desenlace (no cuentan cupo ni llevan reseña) y se avisa a
   * esos especialistas, con el motivo si hay.
   */
  private async cancelarAbierto(
    pedido: { id: string; titulo: string },
    clienteId: string,
    motivo: string | null,
  ) {
    const cierre = await this.prisma.$transaction(async (tx) => {
      const r = await cancelarPedidoAbierto(tx, pedido.id, {
        por: Rol.CLIENTE,
        motivo,
        clienteId,
      });
      if (!r) throw new ConflictException('El pedido ya no está abierto');
      // Sin el texto del motivo (decisión 5a): queda en motivoCancelacion.
      await registroAuditoria(tx, {
        actor: { id: clienteId, rol: Rol.CLIENTE },
        accion: 'PEDIDO_CANCELADO',
        entidad: 'PEDIDO',
        entidadId: pedido.id,
        pedidoId: pedido.id,
        metadata: {
          de: EstadoPedido.ABIERTO,
          a: EstadoPedido.CANCELADO,
          propuestasCanceladas: r.propuestas.map((p) => p.id),
          especialistasAfectados: r.especialistas,
          solicitudRubroCancelada: r.solicitudRubroCancelada,
          conMotivo: motivo !== null,
        },
      });
      return r;
    });

    await this.notifications.notify(
      cierre.especialistas,
      {
        tipo: 'PEDIDO_CANCELADO',
        contenido:
          `El cliente canceló el pedido "${pedido.titulo}". Tu propuesta quedó cerrada y no te consume cupo.` +
          (motivo ? ` Motivo: "${motivo}".` : ''),
        pedidoId: pedido.id,
      },
      clienteId,
    );

    return { estado: EstadoPedido.CANCELADO };
  }
}
