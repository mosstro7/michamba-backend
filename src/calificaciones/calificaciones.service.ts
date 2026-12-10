import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DireccionCalificacion, Prisma, Rol } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { USUARIO_PUBLICO_SELECT } from '../users/usuario-publico';
import { CrearCalificacionDto } from './dto/crear-calificacion.dto';
import { redondear1 } from './reputacion';
import { registroAuditoria } from '../auditoria/auditoria';

export const CALIFICACION_SELECT = {
  id: true,
  pedidoId: true,
  propuestaId: true,
  clienteId: true,
  especialistaId: true,
  direccion: true,
  desenlace: true,
  puntuacion: true,
  comentario: true,
  creadoEn: true,
} satisfies Prisma.CalificacionSelect;

/** La dirección que escribe cada rol. */
export const direccionDe = (rol: Rol) =>
  rol === Rol.CLIENTE
    ? DireccionCalificacion.CLIENTE_A_ESPECIALISTA
    : DireccionCalificacion.ESPECIALISTA_A_CLIENTE;

const duplicada = () =>
  new ConflictException({
    statusCode: 409,
    code: 'CALIFICACION_DUPLICADA',
    message: 'Ya dejaste tu reseña para este trabajo.',
  });

@Injectable()
export class CalificacionesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Reseña de un trabajo terminado (propuesta con desenlace). La dirección
   * sale del rol: el CLIENTE dueño califica al especialista y el ESPECIALISTA
   * de la propuesta califica al cliente. Una por propuesta y dirección.
   */
  async crear(userId: string, rol: Rol, dto: CrearCalificacionDto) {
    const propuesta = await this.prisma.propuesta.findUnique({
      where: { id: dto.propuestaId },
      select: {
        id: true,
        pedidoId: true,
        especialistaId: true,
        desenlace: true,
        pedido: { select: { clienteId: true, titulo: true } },
      },
    });
    if (!propuesta) throw new NotFoundException('Propuesta no encontrada');

    const esCliente =
      rol === Rol.CLIENTE && propuesta.pedido.clienteId === userId;
    const esEspecialista =
      rol === Rol.ESPECIALISTA && propuesta.especialistaId === userId;
    if (!esCliente && !esEspecialista) {
      throw new ForbiddenException('No participaste de este trabajo');
    }

    if (!propuesta.desenlace) {
      throw new ConflictException({
        statusCode: 409,
        code: 'CALIFICACION_NO_DISPONIBLE',
        message:
          'Solo se puede reseñar un trabajo aceptado que ya terminó (finalizado o cancelado).',
      });
    }

    const direccion = direccionDe(rol);
    const existente = await this.prisma.calificacion.findFirst({
      where: { propuestaId: propuesta.id, direccion },
      select: { id: true },
    });
    if (existente) throw duplicada();

    const comentario = dto.comentario?.trim() || null;
    let creada;
    const desenlace = propuesta.desenlace;
    try {
      creada = await this.prisma.$transaction(async (tx) => {
        const fila = await tx.calificacion.create({
          data: {
            pedidoId: propuesta.pedidoId,
            propuestaId: propuesta.id,
            clienteId: propuesta.pedido.clienteId,
            especialistaId: propuesta.especialistaId,
            direccion,
            desenlace,
            puntuacion: dto.puntuacion,
            comentario,
          },
          select: CALIFICACION_SELECT,
        });
        // Sin el comentario: el de ESPECIALISTA_A_CLIENTE es privado.
        await registroAuditoria(tx, {
          actor: { id: userId, rol },
          accion: 'RESENA_CREADA',
          entidad: 'CALIFICACION',
          entidadId: fila.id,
          pedidoId: fila.pedidoId,
          metadata: {
            propuestaId: fila.propuestaId,
            direccion,
            desenlace,
            puntuacion: fila.puntuacion,
            conComentario: comentario !== null,
            clienteId: fila.clienteId,
            especialistaId: fila.especialistaId,
          },
        });
        return fila;
      });
    } catch (e) {
      // Dos pedidos simultáneos: el @@unique([propuestaId, direccion]) gana.
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw duplicada();
      }
      throw e;
    }

    // Solo se avisa al especialista. Al cliente nunca: no ve sus reseñas y el
    // aviso ya le revelaría que existe una.
    if (esCliente) {
      await this.notifications.notify(
        propuesta.especialistaId,
        {
          tipo: 'CALIFICACION_RECIBIDA',
          contenido: `El cliente te calificó con ${dto.puntuacion} estrellas por el pedido "${propuesta.pedido.titulo}".`,
          pedidoId: propuesta.pedidoId,
        },
        userId,
      );
    }

    return creada;
  }

  /** Trabajos terminados del usuario que todavía no reseñó (en su dirección). */
  async pendientes(userId: string, rol: Rol) {
    const direccion = direccionDe(rol);
    const propuestas = await this.prisma.propuesta.findMany({
      where: {
        desenlace: { not: null },
        ...(rol === Rol.CLIENTE
          ? { pedido: { clienteId: userId } }
          : { especialistaId: userId }),
        calificaciones: { none: { direccion } },
      },
      select: {
        id: true,
        pedidoId: true,
        especialistaId: true,
        desenlace: true,
        desenlaceEn: true,
        pedido: {
          select: {
            id: true,
            titulo: true,
            cliente: { select: USUARIO_PUBLICO_SELECT },
          },
        },
        especialista: { select: USUARIO_PUBLICO_SELECT },
      },
      orderBy: { desenlaceEn: 'desc' },
    });
    if (propuestas.length === 0) return [];

    // El chat es uno por pedido + especialista: una sola consulta para todos.
    const chats = await this.prisma.chat.findMany({
      where: {
        OR: propuestas.map((p) => ({
          pedidoId: p.pedidoId,
          especialistaId: p.especialistaId,
        })),
      },
      select: { id: true, pedidoId: true, especialistaId: true },
    });
    const chatDe = new Map(
      chats.map((c) => [`${c.pedidoId}:${c.especialistaId}`, c.id]),
    );

    return propuestas.map((p) => ({
      propuestaId: p.id,
      desenlace: p.desenlace,
      desenlaceEn: p.desenlaceEn,
      pedido: { id: p.pedido.id, titulo: p.pedido.titulo },
      contraparte: rol === Rol.CLIENTE ? p.especialista : p.pedido.cliente,
      chatId: chatDe.get(`${p.pedidoId}:${p.especialistaId}`) ?? null,
    }));
  }

  /**
   * Reseñas que recibió un cliente. Solo ESPECIALISTA y ADMIN (lo fija el
   * controller): un CLIENTE no las ve, ni siquiera las suyas.
   */
  async deCliente(clienteId: string) {
    const cliente = await this.prisma.usuario.findUnique({
      where: { id: clienteId },
      select: { rol: true },
    });
    if (!cliente || cliente.rol !== Rol.CLIENTE) {
      throw new NotFoundException('Cliente no encontrado');
    }

    // Tanda Q: las ocultas por el admin no se listan ni cuentan.
    const where = {
      clienteId,
      direccion: DireccionCalificacion.ESPECIALISTA_A_CLIENTE,
      ocultaEn: null,
    };
    const [agregado, calificaciones] = await Promise.all([
      this.prisma.calificacion.aggregate({
        where,
        _avg: { puntuacion: true },
        _count: { _all: true },
      }),
      this.prisma.calificacion.findMany({
        where,
        select: {
          id: true,
          puntuacion: true,
          comentario: true,
          desenlace: true,
          creadoEn: true,
          especialista: { select: USUARIO_PUBLICO_SELECT },
        },
        orderBy: { creadoEn: 'desc' },
      }),
    ]);

    const promedio = agregado._avg.puntuacion;
    return {
      clienteId,
      promedio: promedio === null ? null : redondear1(promedio),
      cantidad: agregado._count._all,
      calificaciones,
    };
  }
}
