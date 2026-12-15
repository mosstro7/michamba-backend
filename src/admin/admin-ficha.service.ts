import { Injectable, NotFoundException } from '@nestjs/common';
import {
  DesenlaceTrabajo,
  DireccionCalificacion,
  EstadoPropuesta,
  Prisma,
  Rol,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { calcularCupo } from '../proposals/cupo';
import { redondear1, Reputacion } from '../calificaciones/reputacion';
import { OFICIOS_SELECT } from '../users/usuario-publico';
import { estadoPremium, PERFIL_PLAN_SELECT } from '../planes/plan-efectivo';

const PERSONA_SELECT = {
  id: true,
  nombre: true,
  apellido: true,
} satisfies Prisma.UsuarioSelect;

const RESENA_SELECT = {
  id: true,
  puntuacion: true,
  comentario: true,
  desenlace: true,
  creadoEn: true,
  ocultaEn: true,
  motivoOcultamiento: true,
  pedido: { select: { id: true, titulo: true } },
} satisfies Prisma.CalificacionSelect;

type FilaResena = Prisma.CalificacionGetPayload<{ select: typeof RESENA_SELECT }>;

/** Reseña para el admin: con `oculta` y el motivo (null si está visible). */
const vistaResena = <T extends FilaResena>({ ocultaEn, motivoOcultamiento, ...r }: T) => ({
  ...r,
  oculta: ocultaEn !== null,
  ocultaEn,
  motivoOcultamiento: ocultaEn !== null ? motivoOcultamiento : null,
});

/** Promedio y cantidad de las visibles: las ocultas no cuentan (Tanda Q). */
export function reputacionDe(resenas: { puntuacion: number; ocultaEn: Date | null }[]): Reputacion {
  const visibles = resenas.filter((r) => r.ocultaEn === null);
  if (visibles.length === 0) return { promedio: null, cantidad: 0 };
  const suma = visibles.reduce((s, r) => s + r.puntuacion, 0);
  return { promedio: redondear1(suma / visibles.length), cantidad: visibles.length };
}

/**
 * Tanda S2 (S2-02): ficha de un usuario para el admin, de cualquier rol.
 * Solo lectura y sin registro de auditoría. Nunca contraseña ni tokens.
 * Las consultas de cada rol van en paralelo (sin N+1). Un usuario
 * desactivado se ve igual, con activo: false.
 */
@Injectable()
export class AdminFichaService {
  constructor(private readonly prisma: PrismaService) {}

  async ficha(id: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id },
      select: {
        id: true,
        nombre: true,
        apellido: true,
        email: true,
        telefono: true,
        barrio: true,
        rol: true,
        activo: true,
        fotoUrl: true,
        createdAt: true,
        perfil: {
          select: {
            ...PERFIL_PLAN_SELECT,
            docVerificado: true,
            especialidad: true,
            experiencia: true,
            descripcion: true,
            categorias: OFICIOS_SELECT,
          },
        },
      },
    });
    if (!usuario) throw new NotFoundException('Usuario no encontrado');

    const { perfil, ...datos } = usuario;
    const esEspecialista = usuario.rol === Rol.ESPECIALISTA;

    const [actividad, detalle] = await Promise.all([
      this.prisma.registroAuditoria.aggregate({
        where: { actorId: id },
        _max: { createdAt: true },
      }),
      usuario.rol === Rol.CLIENTE
        ? this.detalleCliente(id)
        : esEspecialista
          ? this.detalleEspecialista(id, perfil)
          : Promise.resolve({}),
    ]);

    // Tanda K: plan efectivo (sin asentar: es una lectura), con el estado del
    // Premium; mismos campos que GET /admin/usuarios, más el objeto `premium`.
    const premium = esEspecialista ? estadoPremium(perfil, new Date()) : null;
    return {
      ...datos,
      plan: premium?.plan ?? null,
      premiumCancelado: premium?.cancelado ?? false,
      premiumHasta: premium?.cancelado ? premium.premiumHasta : null,
      premium: premium && {
        premiumDesde: premium.premiumDesde,
        cancelado: premium.cancelado,
        canceladoEn: premium.canceladoEn,
        premiumHasta: premium.premiumHasta,
        proximaRenovacion: premium.proximaRenovacion,
      },
      // Mismo criterio que GET /admin/usuarios.
      ultimaActividad: actividad._max.createdAt ?? usuario.createdAt,
      ...detalle,
    };
  }

  private async detalleCliente(id: string) {
    const [pedidos, resenas] = await Promise.all([
      this.prisma.pedido.findMany({
        where: { clienteId: id },
        select: {
          id: true,
          titulo: true,
          tipoTrabajo: true,
          estado: true,
          canceladoPor: true,
          createdAt: true,
          categoria: { select: { id: true, nombre: true } },
          _count: { select: { propuestas: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.calificacion.findMany({
        where: {
          clienteId: id,
          direccion: DireccionCalificacion.ESPECIALISTA_A_CLIENTE,
        },
        select: { ...RESENA_SELECT, especialista: { select: PERSONA_SELECT } },
        orderBy: { creadoEn: 'desc' },
      }),
    ]);
    return {
      pedidos: pedidos.map(({ _count, ...p }) => ({
        ...p,
        cantidadPropuestas: _count.propuestas,
      })),
      reputacion: reputacionDe(resenas),
      resenasRecibidas: resenas.map(vistaResena),
    };
  }

  private async detalleEspecialista(
    id: string,
    perfil: {
      docVerificado: boolean;
      especialidad: string | null;
      experiencia: string | null;
      descripcion: string | null;
      categorias: { categoria: { id: string; nombre: string } }[];
    } | null,
  ) {
    const [cupo, documentos, resenas, porEstado, trabajosFinalizados] =
      await Promise.all([
        calcularCupo(this.prisma, id),
        this.prisma.adjuntoVerificacion.findMany({
          where: { usuarioId: id },
          // Sin URL ni publicId: el admin los abre desde la revisión.
          select: {
            id: true,
            tipo: true,
            estado: true,
            motivoRechazo: true,
            createdAt: true,
            revisadoEn: true,
          },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.calificacion.findMany({
          where: {
            especialistaId: id,
            direccion: DireccionCalificacion.CLIENTE_A_ESPECIALISTA,
          },
          select: { ...RESENA_SELECT, cliente: { select: PERSONA_SELECT } },
          orderBy: { creadoEn: 'desc' },
        }),
        this.prisma.propuesta.groupBy({
          by: ['estado'],
          where: { especialistaId: id },
          _count: { _all: true },
        }),
        this.prisma.propuesta.count({
          where: { especialistaId: id, desenlace: DesenlaceTrabajo.FINALIZADO },
        }),
      ]);

    const propuestasPorEstado = Object.fromEntries(
      Object.values(EstadoPropuesta).map((e) => [
        e,
        porEstado.find((f) => f.estado === e)?._count._all ?? 0,
      ]),
    ) as Record<EstadoPropuesta, number>;

    return {
      oficios: perfil?.categorias.map((c) => c.categoria) ?? [],
      especialidad: perfil?.especialidad ?? null,
      experiencia: perfil?.experiencia ?? null,
      descripcion: perfil?.descripcion ?? null,
      docVerificado: perfil?.docVerificado ?? false,
      documentos,
      cupo: {
        usadas: cupo.usadas,
        limite: cupo.limite,
        proximaLiberacion: cupo.proximaLiberacion,
      },
      reputacion: reputacionDe(resenas),
      resenasRecibidas: resenas.map(vistaResena),
      propuestasPorEstado,
      trabajosFinalizados,
    };
  }
}
