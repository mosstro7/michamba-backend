import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EstadoPedido,
  EstadoSolicitud,
  Plan,
  Prisma,
  Rol,
  TipoSolicitud,
} from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CrearSolicitudDto } from './dto/solicitudes.dto';
import {
  conNombresDeCategorias,
  mismoConjunto,
  SOLICITUD_ADMIN_SELECT,
  SOLICITUD_SELECT,
} from './solicitudes-vista';
import { registroAuditoria } from '../auditoria/auditoria';
import { aplicarPlan } from '../admin/plan';
import {
  asentarSiVencio,
  PERFIL_PLAN_SELECT,
  planEfectivo,
} from '../planes/plan-efectivo';

const MENSAJE_PENDIENTE: Record<TipoSolicitud, string> = {
  CAMBIO_RUBRO_PEDIDO:
    'Este pedido ya tiene una solicitud de cambio de rubro pendiente. Cancelala para pedir otra.',
  CAMBIO_OFICIOS:
    'Ya tenés una solicitud de cambio de oficios pendiente. Cancelala para pedir otra.',
  CAMBIO_PLAN:
    'Ya tenés una solicitud para pasar al plan Plus pendiente. Cancelala para pedir otra.',
};

/** El tipo fija el rol: rubro lo pide el CLIENTE; oficios y plan, el ESPECIALISTA. */
const rolDelTipo = (tipo: TipoSolicitud) =>
  tipo === TipoSolicitud.CAMBIO_RUBRO_PEDIDO ? Rol.CLIENTE : Rol.ESPECIALISTA;

// Nombre que ve el usuario. Tanda K: el plan PREMIUM se muestra como "Plus"
// (el enum, las rutas y los campos siguen diciendo premium).
const NOMBRE_PLAN: Record<Plan, string> = {
  GRATUITO: 'Gratuito',
  PREMIUM: 'Plus',
};

const yaPendiente = (tipo: TipoSolicitud) =>
  new ConflictException({
    statusCode: 409,
    code: 'SOLICITUD_PENDIENTE',
    message: MENSAJE_PENDIENTE[tipo],
  });

@Injectable()
export class SolicitudesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------- solicitante

  async crear(userId: string, rol: Rol, dto: CrearSolicitudDto) {
    const motivo = dto.motivo?.trim() || null;
    const datos = await this.validar(userId, rol, dto);

    const pendiente = await this.prisma.solicitudCambio.findFirst({
      where: {
        tipo: dto.tipo,
        estado: EstadoSolicitud.PENDIENTE,
        ...(datos.pedidoId
          ? { pedidoId: datos.pedidoId }
          : { solicitanteId: userId }),
      },
      select: { id: true },
    });
    if (pendiente) throw yaPendiente(dto.tipo);

    let creada: Prisma.SolicitudCambioGetPayload<{
      select: typeof SOLICITUD_SELECT;
    }>;
    try {
      creada = await this.prisma.$transaction(async (tx) => {
        const fila = await tx.solicitudCambio.create({
          data: {
            tipo: dto.tipo,
            solicitanteId: userId,
            pedidoId: datos.pedidoId,
            categoriasActuales: datos.actuales,
            categoriasPropuestas: datos.propuestas,
            planPropuesto: datos.planPropuesto,
            motivo,
          },
          select: SOLICITUD_SELECT,
        });
        await registroAuditoria(tx, {
          actor: { id: userId, rol },
          accion: 'SOLICITUD_CREADA',
          entidad: 'SOLICITUD',
          entidadId: fila.id,
          pedidoId: fila.pedidoId,
          metadata: {
            tipo: fila.tipo,
            actuales: fila.categoriasActuales,
            propuestas: fila.categoriasPropuestas,
            ...(fila.planPropuesto && {
              plan: { de: datos.planActual, a: fila.planPropuesto },
            }),
            conMotivo: motivo !== null,
          },
        });
        return fila;
      });
    } catch (e) {
      // Carrera con otra solicitud simultánea: la frena el índice único parcial.
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw yaPendiente(dto.tipo);
      }
      throw e;
    }

    const [vista] = await conNombresDeCategorias(this.prisma, [creada]);
    await this.avisarAdmins(userId, vista.pedidoId, (quien) => {
      switch (vista.tipo) {
        case TipoSolicitud.CAMBIO_RUBRO_PEDIDO:
          return `${quien} pidió cambiar el rubro del pedido "${vista.pedido?.titulo}" de ${vista.actuales[0]?.nombre} a ${vista.propuestas[0]?.nombre}.`;
        case TipoSolicitud.CAMBIO_OFICIOS:
          return `${quien} pidió cambiar sus oficios.`;
        default: // CAMBIO_PLAN
          return `${quien} pidió pasar al plan ${NOMBRE_PLAN[vista.planPropuesto ?? Plan.PREMIUM]}.`;
      }
    });
    return vista;
  }

  private async validar(
    userId: string,
    rol: Rol,
    dto: CrearSolicitudDto,
  ): Promise<{
    pedidoId: string | null;
    actuales: string[];
    propuestas: string[];
    planPropuesto?: Plan;
    planActual?: Plan;
  }> {
    switch (dto.tipo) {
      case TipoSolicitud.CAMBIO_RUBRO_PEDIDO:
        return this.validarRubro(userId, rol, dto);
      case TipoSolicitud.CAMBIO_OFICIOS:
        return this.validarOficios(userId, rol, dto);
      case TipoSolicitud.CAMBIO_PLAN:
        return this.validarPlan(userId, rol, dto);
    }
  }

  /** Decisión 8a (Tanda Q): solo para pasar a PREMIUM (lo valida el DTO). */
  private async validarPlan(userId: string, rol: Rol, dto: CrearSolicitudDto) {
    if (rol !== Rol.ESPECIALISTA) {
      throw new ForbiddenException(
        'Solo un especialista puede pedir un cambio de plan',
      );
    }
    const planPropuesto = dto.plan!;
    // Sin fila de perfil = GRATUITO, mismo criterio que calcularCupo.
    // Tanda K: con el plan efectivo. Un Premium cancelado pero vigente sigue
    // dando PLAN_YA_ACTIVO (el front ofrece "Reanudar"); uno vencido puede
    // pedir de nuevo, y su vencimiento se asienta antes.
    await asentarSiVencio(this.prisma, userId);
    const perfil = await this.prisma.perfilEspecialista.findUnique({
      where: { usuarioId: userId },
      select: PERFIL_PLAN_SELECT,
    });
    const planActual = planEfectivo(perfil);
    if (planActual === planPropuesto) {
      throw new ConflictException({
        statusCode: 409,
        code: 'PLAN_YA_ACTIVO',
        message: `Ya tenés el plan ${NOMBRE_PLAN[planPropuesto]}.`,
      });
    }
    return {
      pedidoId: null,
      actuales: [],
      propuestas: [],
      planPropuesto,
      planActual,
    };
  }

  private async validarRubro(userId: string, rol: Rol, dto: CrearSolicitudDto) {
    if (rol !== Rol.CLIENTE) {
      throw new ForbiddenException(
        'Solo el cliente puede pedir cambiar el rubro de un pedido',
      );
    }
    const pedido = await this.prisma.pedido.findUnique({
      where: { id: dto.pedidoId! },
      select: { id: true, clienteId: true, estado: true, categoriaId: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.clienteId !== userId) {
      throw new ForbiddenException('No sos el dueño de este pedido');
    }
    if (pedido.estado !== EstadoPedido.ABIERTO) {
      throw new BadRequestException(
        'Solo se puede cambiar el rubro de un pedido abierto',
      );
    }
    const categoria = await this.prisma.categoria.findUnique({
      where: { id: dto.categoriaId! },
      select: { id: true },
    });
    if (!categoria) throw new BadRequestException('Categoría inexistente');
    if (categoria.id === pedido.categoriaId) {
      throw new BadRequestException('El pedido ya es de ese rubro');
    }
    return {
      pedidoId: pedido.id,
      actuales: [pedido.categoriaId],
      propuestas: [categoria.id],
    };
  }

  private async validarOficios(
    userId: string,
    rol: Rol,
    dto: CrearSolicitudDto,
  ) {
    if (rol !== Rol.ESPECIALISTA) {
      throw new ForbiddenException(
        'Solo un especialista puede pedir cambiar sus oficios',
      );
    }
    const propuestas = dto.categoriaIds!;
    // Decisión 8: no se puede pedir quedar sin oficios.
    if (propuestas.length === 0) {
      throw new BadRequestException('Tenés que quedar con al menos un oficio');
    }
    const actuales = (
      await this.prisma.especialistaCategoria.findMany({
        where: { especialista: { usuarioId: userId } },
        select: { categoriaId: true },
      })
    ).map((f) => f.categoriaId);
    if (actuales.length === 0) {
      throw new BadRequestException('La primera carga se hace desde tu perfil');
    }
    const existentes = await this.prisma.categoria.findMany({
      where: { id: { in: propuestas } },
      select: { id: true },
    });
    const encontradas = new Set(existentes.map((c) => c.id));
    const faltantes = propuestas.filter((id) => !encontradas.has(id));
    if (faltantes.length > 0) {
      throw new BadRequestException(
        `Categoría inexistente: ${faltantes.join(', ')}`,
      );
    }
    if (mismoConjunto(actuales, propuestas)) {
      throw new BadRequestException(
        'La lista pedida es igual a tus oficios actuales',
      );
    }
    return { pedidoId: null, actuales, propuestas };
  }

  /** SOLICITUD_NUEVA a todos los ADMIN, con pedidoId si es de rubro. */
  private async avisarAdmins(
    solicitanteId: string,
    pedidoId: string | null,
    describir: (quien: string) => string,
  ) {
    const [solicitante, admins] = await Promise.all([
      this.prisma.usuario.findUnique({
        where: { id: solicitanteId },
        select: { nombre: true, apellido: true },
      }),
      this.prisma.usuario.findMany({
        where: { rol: Rol.ADMIN },
        select: { id: true },
      }),
    ]);
    const quien =
      `${solicitante?.nombre ?? ''} ${solicitante?.apellido ?? ''}`.trim();
    await this.notifications.notify(
      admins.map((a) => a.id),
      {
        tipo: 'SOLICITUD_NUEVA',
        contenido: describir(quien),
        ...(pedidoId && { pedidoId }),
      },
      solicitanteId,
    );
  }

  async listarMias(userId: string, estado?: EstadoSolicitud) {
    const filas = await this.prisma.solicitudCambio.findMany({
      where: { solicitanteId: userId, ...(estado && { estado }) },
      select: SOLICITUD_SELECT,
      orderBy: { createdAt: 'desc' },
    });
    return conNombresDeCategorias(this.prisma, filas);
  }

  async cancelar(userId: string, id: string) {
    // El registro se escribe solo si el UPDATE condicional tocó la fila.
    const count = await this.prisma.$transaction(async (tx) => {
      const [fila] = await tx.solicitudCambio.updateManyAndReturn({
        where: { id, solicitanteId: userId, estado: EstadoSolicitud.PENDIENTE },
        data: { estado: EstadoSolicitud.CANCELADA },
        select: { tipo: true, pedidoId: true },
      });
      if (!fila) return 0;
      await registroAuditoria(tx, {
        actor: { id: userId, rol: rolDelTipo(fila.tipo) },
        accion: 'SOLICITUD_CANCELADA',
        entidad: 'SOLICITUD',
        entidadId: id,
        pedidoId: fila.pedidoId,
        metadata: { tipo: fila.tipo, automatica: false },
      });
      return 1;
    });
    const fila = await this.prisma.solicitudCambio.findUnique({
      where: { id },
      select: SOLICITUD_SELECT,
    });
    if (!fila || fila.solicitanteId !== userId) {
      throw new NotFoundException('Solicitud no encontrada');
    }
    if (count === 0) {
      throw new ConflictException('La solicitud ya no está pendiente');
    }
    const [vista] = await conNombresDeCategorias(this.prisma, [fila]);
    return vista;
  }

  // ---------------------------------------------------------------- admin

  async listarAdmin(
    estado: EstadoSolicitud = EstadoSolicitud.PENDIENTE,
    tipo?: TipoSolicitud,
  ) {
    const filas = await this.prisma.solicitudCambio.findMany({
      where: { estado, ...(tipo && { tipo }) },
      select: SOLICITUD_ADMIN_SELECT,
      // Cola de revisión: la más vieja primero.
      orderBy: { createdAt: 'asc' },
    });
    return conNombresDeCategorias(this.prisma, filas);
  }

  /**
   * Marca APROBADA y aplica el cambio en la misma transacción. Si algo falla
   * (por ejemplo, el pedido ya no está ABIERTO) no queda nada aplicado.
   */
  async aprobar(adminId: string, id: string) {
    const solicitud = await this.prisma.solicitudCambio.findUnique({
      where: { id },
      select: {
        id: true,
        tipo: true,
        solicitanteId: true,
        pedidoId: true,
        categoriasPropuestas: true,
        planPropuesto: true,
      },
    });
    if (!solicitud) throw new NotFoundException('Solicitud no encontrada');

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.solicitudCambio.updateMany({
        where: { id, estado: EstadoSolicitud.PENDIENTE },
        data: {
          estado: EstadoSolicitud.APROBADA,
          revisadoPorId: adminId,
          revisadoEn: new Date(),
        },
      });
      if (count === 0) {
        throw new ConflictException('La solicitud ya no está pendiente');
      }
      // Se escribe antes de aplicar: si aplicar falla, la transacción revierte
      // los dos.
      await registroAuditoria(tx, {
        actor: { id: adminId, rol: Rol.ADMIN },
        accion: 'SOLICITUD_APROBADA',
        entidad: 'SOLICITUD',
        entidadId: id,
        pedidoId: solicitud.pedidoId,
        metadata: {
          tipo: solicitud.tipo,
          solicitanteId: solicitud.solicitanteId,
          aplicado: solicitud.planPropuesto ?? solicitud.categoriasPropuestas,
        },
      });

      if (solicitud.tipo === TipoSolicitud.CAMBIO_PLAN) {
        // Mismo helper que PATCH /admin/usuarios/:id/plan: PLAN_CAMBIADO con
        // { de, a } en la misma transacción que SOLICITUD_APROBADA.
        await aplicarPlan(
          tx,
          adminId,
          solicitud.solicitanteId,
          solicitud.planPropuesto!,
          { solicitudId: id },
        );
        return;
      }

      if (solicitud.tipo === TipoSolicitud.CAMBIO_RUBRO_PEDIDO) {
        // Escritura condicional: si el pedido dejó de estar ABIERTO, no se toca.
        // Decisión 9: las propuestas existentes no se tocan ni se avisa.
        // Tanda S2: el tipo de trabajo era un chip del rubro viejo: se borra.
        const pedido = await tx.pedido.updateMany({
          where: { id: solicitud.pedidoId!, estado: EstadoPedido.ABIERTO },
          data: {
            categoriaId: solicitud.categoriasPropuestas[0],
            tipoTrabajo: null,
          },
        });
        if (pedido.count === 0) {
          throw new ConflictException({
            statusCode: 409,
            code: 'PEDIDO_NO_ABIERTO',
            message:
              'El pedido ya no está abierto: no se puede cambiar su rubro.',
          });
        }
        return;
      }

      // Oficios: mismo reemplazo completo que PATCH /usuarios/me.
      const perfil = await tx.perfilEspecialista.upsert({
        where: { usuarioId: solicitud.solicitanteId },
        create: { usuarioId: solicitud.solicitanteId },
        update: {},
        select: { id: true },
      });
      await tx.especialistaCategoria.deleteMany({
        where: { especialistaId: perfil.id },
      });
      await tx.especialistaCategoria.createMany({
        data: solicitud.categoriasPropuestas.map((categoriaId) => ({
          especialistaId: perfil.id,
          categoriaId,
        })),
      });
    });

    const vista = await this.vistaAdmin(id);
    await this.notifications.notify(
      solicitud.solicitanteId,
      {
        tipo: 'SOLICITUD_APROBADA',
        contenido: this.textoAprobada(vista),
        ...(solicitud.pedidoId && { pedidoId: solicitud.pedidoId }),
      },
      adminId,
    );
    return vista;
  }

  async rechazar(adminId: string, id: string, motivoBruto: string) {
    const motivo = motivoBruto?.trim();
    if (!motivo) {
      throw new BadRequestException('El motivo es obligatorio para rechazar');
    }
    const count = await this.prisma.$transaction(async (tx) => {
      const [fila] = await tx.solicitudCambio.updateManyAndReturn({
        where: { id, estado: EstadoSolicitud.PENDIENTE },
        data: {
          estado: EstadoSolicitud.RECHAZADA,
          motivoRechazo: motivo,
          revisadoPorId: adminId,
          revisadoEn: new Date(),
        },
        select: { tipo: true, pedidoId: true, solicitanteId: true },
      });
      if (!fila) return 0;
      // Sin motivoRechazo (decisión 5a): queda en la solicitud.
      await registroAuditoria(tx, {
        actor: { id: adminId, rol: Rol.ADMIN },
        accion: 'SOLICITUD_RECHAZADA',
        entidad: 'SOLICITUD',
        entidadId: id,
        pedidoId: fila.pedidoId,
        metadata: { tipo: fila.tipo, solicitanteId: fila.solicitanteId },
      });
      return 1;
    });
    if (count === 0) {
      const existe = await this.prisma.solicitudCambio.findUnique({
        where: { id },
        select: { id: true },
      });
      if (!existe) throw new NotFoundException('Solicitud no encontrada');
      throw new ConflictException('La solicitud ya no está pendiente');
    }

    const vista = await this.vistaAdmin(id);
    await this.notifications.notify(
      vista.solicitanteId,
      {
        tipo: 'SOLICITUD_RECHAZADA',
        contenido: this.textoRechazada(vista, motivo),
        ...(vista.pedidoId && { pedidoId: vista.pedidoId }),
      },
      adminId,
    );
    return vista;
  }

  private textoAprobada(vista: VistaAdmin) {
    switch (vista.tipo) {
      case TipoSolicitud.CAMBIO_RUBRO_PEDIDO:
        return `Se aprobó el cambio de rubro de tu pedido "${vista.pedido?.titulo}" a ${vista.propuestas[0]?.nombre}.`;
      case TipoSolicitud.CAMBIO_OFICIOS:
        return 'Se aprobó el cambio de tus oficios.';
      case TipoSolicitud.CAMBIO_PLAN:
        return `Se aprobó tu pase al plan ${NOMBRE_PLAN[vista.planPropuesto ?? Plan.PREMIUM]}.`;
    }
  }

  private textoRechazada(vista: VistaAdmin, motivo: string) {
    switch (vista.tipo) {
      case TipoSolicitud.CAMBIO_RUBRO_PEDIDO:
        return `Se rechazó el cambio de rubro de tu pedido "${vista.pedido?.titulo}": ${motivo}`;
      case TipoSolicitud.CAMBIO_OFICIOS:
        return `Se rechazó el cambio de tus oficios: ${motivo}`;
      case TipoSolicitud.CAMBIO_PLAN:
        return `Se rechazó tu pase al plan ${NOMBRE_PLAN[vista.planPropuesto ?? Plan.PREMIUM]}: ${motivo}`;
    }
  }

  private async vistaAdmin(id: string) {
    const fila = await this.prisma.solicitudCambio.findUniqueOrThrow({
      where: { id },
      select: SOLICITUD_ADMIN_SELECT,
    });
    const [vista] = await conNombresDeCategorias(this.prisma, [fila]);
    return vista;
  }
}

type VistaAdmin = Awaited<ReturnType<SolicitudesService['vistaAdmin']>>;
