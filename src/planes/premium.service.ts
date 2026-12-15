import { ConflictException, Injectable } from '@nestjs/common';
import { Plan, Prisma, Rol } from '@prisma/client';
import { registroAuditoria } from '../auditoria/auditoria';
import { NotificationsService } from '../notifications/notifications.service';
import { TipoNotificacion } from '../notifications/notification-types';
import { PrismaService } from '../prisma/prisma.service';
import { formatearFechaAR } from '../proposals/cupo';
import { proximaRenovacion } from './periodo';
import {
  asentarSiVencio,
  EstadoPremium,
  estadoPremium,
  PERFIL_PLAN_SELECT,
  PerfilPlan,
  planEfectivo,
  premiumCancelado,
} from './plan-efectivo';

const conflicto = (code: string, message: string) =>
  new ConflictException({ statusCode: 409, code, message });

const noEsPremium = () =>
  conflicto('NO_ES_PREMIUM', 'No tenés el plan Premium.');

/**
 * Tanda K: el especialista cancela (deja de renovar) o reanuda su Premium.
 * Cancelar no baja el plan: sigue PREMIUM hasta el fin del período en curso
 * (premiumHasta) y después vence solo. Reanudar solo antes de vencer; después,
 * el camino es la solicitud de siempre.
 *
 * Las dos escrituras son condicionales (sin carreras): si otra request cambió
 * el estado en el medio, no se actualiza ninguna fila y se relee para elegir
 * el 409. La auditoría va en la misma transacción; el aviso a los ADMIN,
 * después del commit.
 */
@Injectable()
export class PremiumService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** GET /usuarios/me/premium */
  async estado(usuarioId: string): Promise<EstadoPremium> {
    const ahora = new Date();
    await asentarSiVencio(this.prisma, usuarioId, ahora);
    return estadoPremium(await this.leerPerfil(this.prisma, usuarioId), ahora);
  }

  /** POST /usuarios/me/premium/cancelar */
  async cancelar(usuarioId: string): Promise<EstadoPremium> {
    const ahora = new Date();
    // Fuera de la transacción principal: un 409 no deshace el vencimiento.
    await asentarSiVencio(this.prisma, usuarioId, ahora);

    const perfil = await this.prisma.$transaction(async (tx) => {
      const antes = await this.leerPerfil(tx, usuarioId);
      this.validarCancelar(antes, ahora);
      const desde = antes!.premiumDesde ?? ahora;
      const hasta = proximaRenovacion(desde, ahora);

      const [fila] = await tx.perfilEspecialista.updateManyAndReturn({
        where: {
          usuarioId,
          plan: Plan.PREMIUM,
          premiumCanceladoEn: null,
          OR: [{ premiumHasta: null }, { premiumHasta: { gt: ahora } }],
        },
        data: {
          premiumCanceladoEn: ahora,
          premiumHasta: hasta,
          premiumDesde: desde,
        },
        select: PERFIL_PLAN_SELECT,
      });
      if (!fila) {
        // Cambió entre la lectura y la escritura: el 409 que corresponda ahora.
        this.validarCancelar(await this.leerPerfil(tx, usuarioId), ahora);
        throw noEsPremium();
      }
      await registroAuditoria(tx, {
        actor: { id: usuarioId, rol: Rol.ESPECIALISTA },
        accion: 'PREMIUM_CANCELADO',
        entidad: 'USUARIO',
        entidadId: usuarioId,
        metadata: {
          premiumDesde: desde.toISOString(),
          premiumHasta: hasta.toISOString(),
        },
      });
      return fila;
    });

    await this.avisarAdmins(
      usuarioId,
      'PREMIUM_CANCELADO',
      (quien) =>
        `${quien} canceló su plan Premium. Sigue activo hasta el ${formatearFechaAR(perfil.premiumHasta!)}.`,
    );
    return estadoPremium(perfil, ahora);
  }

  /** POST /usuarios/me/premium/reanudar */
  async reanudar(usuarioId: string): Promise<EstadoPremium> {
    const ahora = new Date();
    await asentarSiVencio(this.prisma, usuarioId, ahora);

    const perfil = await this.prisma.$transaction(async (tx) => {
      const antes = await this.leerPerfil(tx, usuarioId);
      this.validarReanudar(antes, ahora);

      const [fila] = await tx.perfilEspecialista.updateManyAndReturn({
        where: {
          usuarioId,
          plan: Plan.PREMIUM,
          premiumCanceladoEn: { not: null },
          premiumHasta: { gt: ahora },
        },
        data: { premiumCanceladoEn: null, premiumHasta: null },
        select: PERFIL_PLAN_SELECT,
      });
      if (!fila) {
        this.validarReanudar(await this.leerPerfil(tx, usuarioId), ahora);
        throw noEsPremium();
      }
      await registroAuditoria(tx, {
        actor: { id: usuarioId, rol: Rol.ESPECIALISTA },
        accion: 'PREMIUM_REANUDADO',
        entidad: 'USUARIO',
        entidadId: usuarioId,
        metadata: { premiumHasta: antes!.premiumHasta!.toISOString() },
      });
      return fila;
    });

    await this.avisarAdmins(
      usuarioId,
      'PREMIUM_REANUDADO',
      (quien) => `${quien} reanudó su plan Premium.`,
    );
    return estadoPremium(perfil, ahora);
  }

  private validarCancelar(perfil: PerfilPlan | null, ahora: Date) {
    if (planEfectivo(perfil, ahora) !== Plan.PREMIUM) throw noEsPremium();
    if (premiumCancelado(perfil, ahora)) {
      throw conflicto(
        'PREMIUM_YA_CANCELADO',
        `Ya cancelaste tu plan Premium: sigue activo hasta el ${formatearFechaAR(perfil!.premiumHasta!)}.`,
      );
    }
  }

  private validarReanudar(perfil: PerfilPlan | null, ahora: Date) {
    if (premiumCancelado(perfil, ahora)) return;
    if (planEfectivo(perfil, ahora) === Plan.PREMIUM) {
      throw conflicto(
        'PREMIUM_NO_CANCELADO',
        'Tu plan Premium no está cancelado.',
      );
    }
    // GRATUITO que conserva la cancelación: venció después de cancelar.
    if (perfil?.premiumCanceladoEn && perfil.premiumHasta) {
      throw conflicto(
        'PREMIUM_VENCIDO',
        'Tu plan Premium ya terminó. Podés pedir pasar a Premium de nuevo.',
      );
    }
    throw noEsPremium();
  }

  private leerPerfil(
    db: Pick<Prisma.TransactionClient, 'perfilEspecialista'>,
    usuarioId: string,
  ) {
    return db.perfilEspecialista.findUnique({
      where: { usuarioId },
      select: PERFIL_PLAN_SELECT,
    });
  }

  /** Igual que en solicitudes: a todos los ADMIN, con el nombre del especialista. */
  private async avisarAdmins(
    usuarioId: string,
    tipo: TipoNotificacion,
    describir: (quien: string) => string,
  ) {
    const [usuario, admins] = await Promise.all([
      this.prisma.usuario.findUnique({
        where: { id: usuarioId },
        select: { nombre: true, apellido: true },
      }),
      this.prisma.usuario.findMany({
        where: { rol: Rol.ADMIN },
        select: { id: true },
      }),
    ]);
    const quien = `${usuario?.nombre ?? ''} ${usuario?.apellido ?? ''}`.trim();
    await this.notifications.notify(
      admins.map((a) => a.id),
      { tipo, contenido: describir(quien) },
      usuarioId,
    );
  }
}
