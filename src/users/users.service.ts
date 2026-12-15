import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DesenlaceTrabajo,
  DireccionCalificacion,
  EstadoSolicitud,
  Prisma,
  Rol,
  TipoSolicitud,
} from '@prisma/client';
import { redondear1 } from '../calificaciones/reputacion';
import { ArchivoSubido, MB, validarArchivo } from '../common/archivos';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { PrismaService } from '../prisma/prisma.service';
import { calcularCupo } from '../proposals/cupo';
import {
  asentarSiVencio,
  estadoPremium,
  PERFIL_PLAN_SELECT,
} from '../planes/plan-efectivo';
import { UpdateMeDto } from './dto/update-me.dto';
import { OFICIOS_SELECT } from './usuario-publico';
import {
  conNombresDeCategorias,
  mismoConjunto,
  SOLICITUD_SELECT,
} from '../solicitudes/solicitudes-vista';
import { registroAuditoria } from '../auditoria/auditoria';

export const FOTO_MAX_BYTES = 5 * MB;
export const FOTO_FORMATOS = ['jpg', 'png', 'webp'] as const;
const carpetaFoto = (usuarioId: string) => `michamba/fotos/${usuarioId}`;

// Campos del perfil del especialista que se exponen; los oficios salen como { id, nombre } ordenados por nombre.
const PERFIL_SELECT = {
  descripcion: true,
  especialidad: true,
  experiencia: true,
  docVerificado: true,
  categorias: OFICIOS_SELECT,
} satisfies Prisma.PerfilEspecialistaSelect;

type PerfilSeleccionado = Prisma.PerfilEspecialistaGetPayload<{
  select: typeof PERFIL_SELECT;
}>;

const datosDeEspecialista = (
  fotoUrl: string | null,
  perfil: PerfilSeleccionado | null | undefined,
) => ({
  fotoUrl,
  oficios: perfil?.categorias.map((c) => c.categoria) ?? [],
  docVerificado: perfil?.docVerificado ?? false,
});

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  /**
   * Sube (o reemplaza) la foto de perfil. public_id fijo por usuario con overwrite,
   * así una foto nueva pisa la anterior y no quedan huérfanas.
   */
  async subirFoto(userId: string, archivo: ArchivoSubido | undefined) {
    validarArchivo(archivo, FOTO_FORMATOS, FOTO_MAX_BYTES);

    const subida = await this.cloudinary.uploadBuffer(archivo!.buffer, {
      public_id: carpetaFoto(userId),
      overwrite: true,
      invalidate: true,
      type: 'upload',
      resource_type: 'image',
      transformation: [
        { crop: 'fill', gravity: 'face', width: 400, height: 400 },
      ],
    });

    await this.prisma.usuario.update({
      where: { id: userId },
      data: {
        fotoUrl: this.cloudinary.urlImagen(subida.public_id, subida.version),
        fotoPublicId: subida.public_id,
      },
    });
    return this.getMe(userId);
  }

  async borrarFoto(userId: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: userId },
      select: { fotoPublicId: true },
    });
    if (usuario?.fotoPublicId) {
      await this.cloudinary.destroy(usuario.fotoPublicId, {
        type: 'upload',
        resource_type: 'image',
      });
      await this.prisma.usuario.update({
        where: { id: userId },
        data: { fotoUrl: null, fotoPublicId: null },
      });
    }
    return this.getMe(userId);
  }

  async getMe(userId: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: userId },
      select: {
        id: true,
        nombre: true,
        apellido: true,
        email: true,
        telefono: true,
        barrio: true,
        rol: true,
        fotoUrl: true,
        perfil: { select: PERFIL_SELECT },
      },
    });
    const { fotoUrl, perfil, ...base } =
      usuario ?? ({} as Partial<NonNullable<typeof usuario>>);
    const respuesta = {
      ...base,
      fotoUrl: fotoUrl ?? null,
      descripcion: perfil?.descripcion ?? null,
      especialidad: perfil?.especialidad ?? null,
      experiencia: perfil?.experiencia ?? null,
    };
    if (usuario?.rol !== Rol.ESPECIALISTA) return respuesta;

    // Tanda K: si su Premium venció, se asienta antes de leer.
    const ahora = new Date();
    await asentarSiVencio(this.prisma, userId, ahora);
    const [
      { plan, usadas, limite, proximaLiberacion },
      pendiente,
      planPend,
      perfilPlan,
    ] = await Promise.all([
      calcularCupo(this.prisma, userId, ahora),
      this.prisma.solicitudCambio.findFirst({
        where: {
          solicitanteId: userId,
          tipo: TipoSolicitud.CAMBIO_OFICIOS,
          estado: EstadoSolicitud.PENDIENTE,
        },
        select: SOLICITUD_SELECT,
      }),
      // Tanda Q: la solicitud de pasar a Premium pendiente, o null.
      this.prisma.solicitudCambio.findFirst({
        where: {
          solicitanteId: userId,
          tipo: TipoSolicitud.CAMBIO_PLAN,
          estado: EstadoSolicitud.PENDIENTE,
        },
        select: SOLICITUD_SELECT,
      }),
      this.prisma.perfilEspecialista.findUnique({
        where: { usuarioId: userId },
        select: PERFIL_PLAN_SELECT,
      }),
    ]);
    // El mismo objeto que GET /usuarios/me/premium, sin `plan` (ya está arriba).
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { plan: _plan, ...premium } = estadoPremium(perfilPlan, ahora);
    const [solicitudOficios = null] = pendiente
      ? await conNombresDeCategorias(this.prisma, [pendiente])
      : [];
    return {
      ...respuesta,
      ...datosDeEspecialista(fotoUrl ?? null, perfil),
      plan,
      premium,
      cupo: { usadas, limite, proximaLiberacion },
      solicitudOficios,
      solicitudPlan: planPend
        ? (await conNombresDeCategorias(this.prisma, [planPend]))[0]
        : null,
    };
  }

  async updateMe(userId: string, rol: Rol, dto: UpdateMeDto) {
    const {
      nombre,
      apellido,
      telefono,
      barrio,
      descripcion,
      especialidad,
      experiencia,
      categoriaIds,
    } = dto;

    if (categoriaIds !== undefined && rol !== Rol.ESPECIALISTA) {
      throw new ForbiddenException('Solo un especialista puede cargar oficios');
    }

    const tocaPerfil =
      rol === Rol.ESPECIALISTA &&
      (descripcion !== undefined ||
        especialidad !== undefined ||
        experiencia !== undefined ||
        categoriaIds !== undefined);

    await this.prisma.$transaction(async (tx) => {
      if (categoriaIds !== undefined && categoriaIds.length > 0) {
        const existentes = await tx.categoria.findMany({
          where: { id: { in: categoriaIds } },
          select: { id: true },
        });
        const encontrados = new Set(existentes.map((c) => c.id));
        const faltantes = categoriaIds.filter((id) => !encontrados.has(id));
        if (faltantes.length > 0) {
          throw new BadRequestException(
            `Categoría inexistente: ${faltantes.join(', ')}`,
          );
        }
      }

      // Decisión 7 (H2): la PRIMERA carga de oficios se aplica directo; con
      // oficios ya cargados, una lista distinta necesita aprobación del admin
      // (POST /solicitudes) y no se aplica nada del body. La misma lista es un
      // no-op, así el front puede seguir mandándola al guardar el perfil.
      let aplicarOficios = categoriaIds !== undefined;
      if (categoriaIds !== undefined) {
        const actuales = (
          await tx.especialistaCategoria.findMany({
            where: { especialista: { usuarioId: userId } },
            select: { categoriaId: true },
          })
        ).map((f) => f.categoriaId);
        if (actuales.length > 0) {
          if (!mismoConjunto(actuales, categoriaIds)) {
            throw new ConflictException({
              statusCode: 409,
              code: 'OFICIOS_REQUIEREN_APROBACION',
              message:
                'Ya tenés oficios cargados: para cambiarlos mandá una solicitud que revisa el administrador.',
            });
          }
          aplicarOficios = false;
        }
      }

      if (
        nombre !== undefined ||
        apellido !== undefined ||
        telefono !== undefined ||
        barrio !== undefined
      ) {
        await tx.usuario.update({
          where: { id: userId },
          data: {
            ...(nombre !== undefined && { nombre }),
            ...(apellido !== undefined && { apellido }),
            ...(telefono !== undefined && { telefono }),
            ...(barrio !== undefined && { barrio }),
          },
        });
      }

      if (!tocaPerfil) return;

      const camposPerfil = {
        ...(descripcion !== undefined && { descripcion }),
        ...(especialidad !== undefined && { especialidad }),
        ...(experiencia !== undefined && { experiencia }),
      };
      const perfil = await tx.perfilEspecialista.upsert({
        where: { usuarioId: userId },
        create: { usuarioId: userId, ...camposPerfil },
        update: camposPerfil,
        select: { id: true },
      });

      if (aplicarOficios && categoriaIds !== undefined) {
        // Reemplazo: la lista enviada pasa a ser la lista completa de oficios.
        await tx.especialistaCategoria.deleteMany({
          where: { especialistaId: perfil.id },
        });
        if (categoriaIds.length > 0) {
          await tx.especialistaCategoria.createMany({
            data: categoriaIds.map((categoriaId) => ({
              especialistaId: perfil.id,
              categoriaId,
            })),
          });
          // Solo la primera carga (la directa). Los cambios posteriores quedan
          // registrados como SOLICITUD_CREADA / SOLICITUD_APROBADA.
          await registroAuditoria(tx, {
            actor: { id: userId, rol },
            accion: 'OFICIOS_CARGADOS',
            entidad: 'USUARIO',
            entidadId: userId,
            metadata: { categoriaIds },
          });
        }
      }
    });

    return this.getMe(userId);
  }

  async getEspecialistaPerfil(id: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id },
      select: {
        id: true,
        nombre: true,
        apellido: true,
        rol: true,
        fotoUrl: true,
        activo: true,
        perfil: { select: PERFIL_SELECT },
      },
    });
    // Un especialista desactivado sigue teniendo perfil (con activo: false) y
    // no 404: el cliente llega acá desde propuestas y chats existentes.
    if (!usuario || usuario.rol !== Rol.ESPECIALISTA) {
      throw new NotFoundException('Especialista no encontrado');
    }

    // Solo las reseñas cliente→especialista: las que escribe el especialista
    // sobre clientes nunca se muestran acá (el endpoint es público).
    // Tanda Q: las ocultas por el admin no se listan ni cuentan.
    const where = {
      especialistaId: id,
      direccion: DireccionCalificacion.CLIENTE_A_ESPECIALISTA,
      ocultaEn: null,
    };
    const [calificaciones, agregado, totalTrabajosFinalizados] =
      await Promise.all([
        this.prisma.calificacion.findMany({
          where,
          select: {
            puntuacion: true,
            comentario: true,
            desenlace: true,
            creadoEn: true,
            cliente: { select: { nombre: true, apellido: true } },
          },
          orderBy: { creadoEn: 'desc' },
        }),
        this.prisma.calificacion.aggregate({
          where,
          _avg: { puntuacion: true },
          _count: { _all: true },
        }),
        this.prisma.calificacion.count({
          where: { ...where, desenlace: DesenlaceTrabajo.FINALIZADO },
        }),
      ]);
    const promedioPuntuacion = agregado._avg.puntuacion;

    return {
      id: usuario.id,
      nombre: usuario.nombre,
      apellido: usuario.apellido,
      activo: usuario.activo,
      descripcion: usuario.perfil?.descripcion ?? null,
      especialidad: usuario.perfil?.especialidad ?? null,
      experiencia: usuario.perfil?.experiencia ?? null,
      ...datosDeEspecialista(usuario.fotoUrl, usuario.perfil),
      // Trabajos finalizados (no cuenta los cortes); la cantidad total de
      // reseñas, con las de cortes, va en cantidadCalificaciones.
      totalTrabajosFinalizados,
      cantidadCalificaciones: agregado._count._all,
      promedioPuntuacion:
        promedioPuntuacion !== null ? redondear1(promedioPuntuacion) : null,
      calificaciones: calificaciones.map((c) => ({
        puntuacion: c.puntuacion,
        comentario: c.comentario,
        desenlace: c.desenlace,
        creadoEn: c.creadoEn,
        cliente: c.cliente,
      })),
    };
  }
}
