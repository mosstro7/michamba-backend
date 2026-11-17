import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { TipoNotificacion } from './notification-types';

export const NOTIFICATION_NEW_EVENT = 'notification:new';

export interface NotifyData {
  tipo: TipoNotificacion;
  contenido: string;
  pedidoId?: string;
  chatId?: string;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  /**
   * Persiste una notificación por destinatario y emite "notification:new" a
   * cada uno. Descarta al actor. Nunca propaga errores: una notificación que
   * falla no debe romper la operación de negocio que la disparó.
   */
  async notify(
    destinatarios: string | string[],
    data: NotifyData,
    actorId?: string,
  ): Promise<void> {
    try {
      const ids = [...new Set([destinatarios].flat())].filter(
        (id) => id && id !== actorId,
      );
      if (ids.length === 0) return;

      const filas = await this.prisma.notificacion.createManyAndReturn({
        data: ids.map((usuarioId) => ({
          usuarioId,
          tipo: data.tipo,
          contenido: data.contenido,
          pedidoId: data.pedidoId ?? null,
          chatId: data.chatId ?? null,
        })),
      });

      for (const fila of filas) {
        this.realtime.emitToUser(fila.usuarioId, NOTIFICATION_NEW_EVENT, fila);
      }
    } catch (e) {
      this.logger.error(
        `No se pudo notificar ${data.tipo}: ${(e as Error).message}`,
        (e as Error).stack,
      );
    }
  }

  /**
   * Contrato acordado con el frontend: { items, nextCursor }, orden
   * createdAt desc con desempate por id desc. nextCursor es el id de la
   * última fila si hay más páginas, null si no.
   */
  async findMine(usuarioId: string, cursor?: string, limit?: number) {
    const take = Math.min(Math.max(limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const filas = await this.prisma.notificacion.findMany({
      where: { usuarioId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const hasMore = filas.length > take;
    const items = hasMore ? filas.slice(0, take) : filas;
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].id : null,
    };
  }

  async unreadCount(usuarioId: string) {
    const count = await this.prisma.notificacion.count({
      where: { usuarioId, leido: false },
    });
    return { count };
  }

  async markRead(id: string, usuarioId: string) {
    const { count } = await this.prisma.notificacion.updateMany({
      where: { id, usuarioId },
      data: { leido: true },
    });
    if (count === 0) throw new NotFoundException('Notificación no encontrada');
    return this.prisma.notificacion.findUnique({ where: { id } });
  }

  async markAllRead(usuarioId: string) {
    const { count } = await this.prisma.notificacion.updateMany({
      where: { usuarioId, leido: false },
      data: { leido: true },
    });
    return { updated: count };
  }
}
