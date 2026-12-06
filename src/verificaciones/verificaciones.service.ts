import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EstadoVerificacion, Prisma, Rol, TipoAdjunto } from '@prisma/client';
import { registroAuditoria } from '../auditoria/auditoria';
import {
  ArchivoSubido,
  MB,
  nombreOriginalLegible,
  validarArchivo,
} from '../common/archivos';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RevisarVerificacionDto } from './dto/admin-verificaciones.dto';

export const ADJUNTO_MAX_BYTES = 10 * MB;
export const ADJUNTO_FORMATOS = ['jpg', 'png', 'webp', 'pdf'] as const;
export const ADJUNTOS_ACTIVOS_MAX = 5;
export const URL_FIRMADA_SEG = 10 * 60;

const ESTADOS_ACTIVOS: EstadoVerificacion[] = [
  EstadoVerificacion.PENDIENTE,
  EstadoVerificacion.APROBADO,
];

// Lo que ve el especialista de sus adjuntos: nunca publicId ni URL.
export const ADJUNTO_SELECT = {
  id: true,
  tipo: true,
  formato: true,
  bytes: true,
  nombreOriginal: true,
  estado: true,
  motivoRechazo: true,
  createdAt: true,
} satisfies Prisma.AdjuntoVerificacionSelect;

// Lo que ve el admin: lo mismo más la revisión y el especialista con id plano.
const ADJUNTO_ADMIN_SELECT = {
  ...ADJUNTO_SELECT,
  usuarioId: true,
  revisadoPorId: true,
  revisadoEn: true,
  usuario: { select: { nombre: true, apellido: true } },
} satisfies Prisma.AdjuntoVerificacionSelect;

type AdjuntoAdmin = Prisma.AdjuntoVerificacionGetPayload<{
  select: typeof ADJUNTO_ADMIN_SELECT;
}>;

const aVistaAdmin = ({ usuarioId, usuario, ...resto }: AdjuntoAdmin) => ({
  ...resto,
  especialistaId: usuarioId,
  nombre: usuario.nombre,
  apellido: usuario.apellido,
});

const NOMBRE_TIPO: Record<TipoAdjunto, string> = {
  DNI: 'DNI',
  MATRICULA: 'matrícula',
  CERTIFICADO: 'certificado',
  OTRO: 'documento',
};

// Los adjuntos son `authenticated`: sin firma no se pueden abrir.
const OPCIONES_RECURSO = {
  type: 'authenticated',
  resource_type: 'image',
} as const;

@Injectable()
export class VerificacionesService {
  private readonly logger = new Logger(VerificacionesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinary: CloudinaryService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- admin

  async listarAdmin(estado: EstadoVerificacion = EstadoVerificacion.PENDIENTE) {
    const filas = await this.prisma.adjuntoVerificacion.findMany({
      where: { estado },
      select: ADJUNTO_ADMIN_SELECT,
      // Pendientes: el más viejo primero (cola de revisión).
      orderBy: { createdAt: 'asc' },
    });
    return filas.map(aVistaAdmin);
  }

  async urlAdmin(adminId: string, id: string) {
    const adjunto = await this.prisma.adjuntoVerificacion.findUnique({
      where: { id },
      select: { publicId: true, formato: true, usuarioId: true, tipo: true },
    });
    if (!adjunto) throw new NotFoundException('Documento no encontrado');
    // El acceso más sensible del sistema: se registra ANTES de entregar la URL
    // y, si el registro falla, no se entrega (falla cerrado). Nunca la URL.
    await registroAuditoria(this.prisma, {
      actor: { id: adminId, rol: Rol.ADMIN },
      accion: 'DOCUMENTO_VISTO',
      entidad: 'ADJUNTO',
      entidadId: id,
      metadata: { especialistaId: adjunto.usuarioId, tipo: adjunto.tipo },
    });
    return this.cloudinary.urlFirmada(
      adjunto.publicId,
      adjunto.formato,
      URL_FIRMADA_SEG,
    );
  }

  /**
   * Aprueba o rechaza un adjunto. En la misma transacción recalcula
   * PerfilEspecialista.docVerificado (true si queda al menos un APROBADO).
   * La notificación va después, fuera de la transacción.
   */
  async revisar(adminId: string, id: string, dto: RevisarVerificacionDto) {
    const motivo = dto.motivo?.trim() || null;
    if (dto.estado === EstadoVerificacion.RECHAZADO && !motivo) {
      throw new BadRequestException('El motivo es obligatorio para rechazar');
    }

    const existe = await this.prisma.adjuntoVerificacion.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existe) throw new NotFoundException('Documento no encontrado');

    const { adjunto, docVerificado } = await this.prisma.$transaction(
      async (tx) => {
        // El estado anterior se lee dentro de la transacción para el de → a.
        const anterior = await tx.adjuntoVerificacion.findUniqueOrThrow({
          where: { id },
          select: {
            estado: true,
            usuario: { select: { perfil: { select: { docVerificado: true } } } },
          },
        });
        const adjunto = await tx.adjuntoVerificacion.update({
          where: { id },
          data: {
            estado: dto.estado,
            motivoRechazo:
              dto.estado === EstadoVerificacion.RECHAZADO ? motivo : null,
            revisadoPorId: adminId,
            revisadoEn: new Date(),
          },
          select: ADJUNTO_ADMIN_SELECT,
        });
        const aprobados = await tx.adjuntoVerificacion.count({
          where: {
            usuarioId: adjunto.usuarioId,
            estado: EstadoVerificacion.APROBADO,
          },
        });
        const docVerificado = aprobados > 0;
        await tx.perfilEspecialista.upsert({
          where: { usuarioId: adjunto.usuarioId },
          create: { usuarioId: adjunto.usuarioId, docVerificado },
          update: { docVerificado },
        });
        // Sin el motivo (decisión 5a): queda en el adjunto.
        await registroAuditoria(tx, {
          actor: { id: adminId, rol: Rol.ADMIN },
          accion: 'DOCUMENTO_REVISADO',
          entidad: 'ADJUNTO',
          entidadId: id,
          metadata: {
            especialistaId: adjunto.usuarioId,
            tipo: adjunto.tipo,
            de: anterior.estado,
            a: dto.estado,
            docVerificado: {
              de: anterior.usuario.perfil?.docVerificado ?? false,
              a: docVerificado,
            },
          },
        });
        return { adjunto, docVerificado };
      },
    );

    const tipo = NOMBRE_TIPO[adjunto.tipo];
    await this.notifications.notify(
      adjunto.usuarioId,
      {
        tipo: 'VERIFICACION_REVISADA',
        contenido:
          dto.estado === EstadoVerificacion.APROBADO
            ? `Tu ${tipo} fue aprobado.`
            : `Tu ${tipo} fue rechazado: ${motivo}`,
      },
      adminId,
    );

    return { ...aVistaAdmin(adjunto), docVerificado };
  }

  // ---------------------------------------------------------- especialista

  async subir(
    usuarioId: string,
    archivo: ArchivoSubido | undefined,
    tipo: TipoAdjunto,
  ) {
    const formato = validarArchivo(
      archivo,
      ADJUNTO_FORMATOS,
      ADJUNTO_MAX_BYTES,
    );

    const activos = await this.prisma.adjuntoVerificacion.count({
      where: { usuarioId, estado: { in: ESTADOS_ACTIVOS } },
    });
    if (activos >= ADJUNTOS_ACTIVOS_MAX) {
      throw new ConflictException({
        statusCode: 409,
        code: 'VERIFICACION_LIMITE',
        message: `Ya tenés ${ADJUNTOS_ACTIVOS_MAX} documentos pendientes o aprobados. Borrá uno pendiente para subir otro.`,
        limite: ADJUNTOS_ACTIVOS_MAX,
        activos,
      });
    }

    // PDF también como resource_type 'image' (decisión G-03).
    const subida = await this.cloudinary.uploadBuffer(archivo!.buffer, {
      ...OPCIONES_RECURSO,
      folder: `michamba/verificaciones/${usuarioId}`,
      use_filename: false,
      unique_filename: true,
      overwrite: false,
    });

    try {
      return await this.prisma.$transaction(async (tx) => {
        const creado = await tx.adjuntoVerificacion.create({
          data: {
            usuarioId,
            tipo,
            publicId: subida.public_id,
            resourceType: subida.resource_type ?? 'image',
            formato: subida.format || formato,
            bytes: subida.bytes ?? archivo!.size,
            nombreOriginal: nombreOriginalLegible(archivo!.originalname),
          },
          select: ADJUNTO_SELECT,
        });
        // Sin publicId, nombre de archivo ni URL.
        await registroAuditoria(tx, {
          actor: { id: usuarioId, rol: Rol.ESPECIALISTA },
          accion: 'DOCUMENTO_SUBIDO',
          entidad: 'ADJUNTO',
          entidadId: creado.id,
          metadata: {
            tipo: creado.tipo,
            formato: creado.formato,
            bytes: creado.bytes,
          },
        });
        return creado;
      });
    } catch (e) {
      // Sin huérfanos: si la base falla, se borra lo que se acaba de subir.
      await this.cloudinary
        .destroy(subida.public_id, OPCIONES_RECURSO)
        .catch((err: Error) =>
          this.logger.error(
            `No se pudo borrar ${subida.public_id} tras fallar la base: ${err.message}`,
          ),
        );
      throw e;
    }
  }

  listarPropios(usuarioId: string) {
    return this.prisma.adjuntoVerificacion.findMany({
      where: { usuarioId },
      select: ADJUNTO_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  async urlPropia(usuarioId: string, id: string) {
    const adjunto = await this.prisma.adjuntoVerificacion.findFirst({
      where: { id, usuarioId },
      select: { publicId: true, formato: true },
    });
    if (!adjunto) throw new NotFoundException('Documento no encontrado');
    return this.cloudinary.urlFirmada(
      adjunto.publicId,
      adjunto.formato,
      URL_FIRMADA_SEG,
    );
  }

  async borrarPropio(usuarioId: string, id: string) {
    const adjunto = await this.prisma.adjuntoVerificacion.findFirst({
      where: { id, usuarioId },
      select: { id: true, publicId: true, estado: true, tipo: true },
    });
    if (!adjunto) throw new NotFoundException('Documento no encontrado');
    if (adjunto.estado === EstadoVerificacion.APROBADO) {
      throw new ConflictException({
        statusCode: 409,
        code: 'VERIFICACION_APROBADA',
        message: 'Un documento aprobado no se puede borrar',
      });
    }
    // Primero Cloudinary: si falla, la fila queda y se puede reintentar.
    await this.cloudinary.destroy(adjunto.publicId, OPCIONES_RECURSO);
    await this.prisma.$transaction([
      this.prisma.adjuntoVerificacion.delete({ where: { id: adjunto.id } }),
      registroAuditoria(this.prisma, {
        actor: { id: usuarioId, rol: Rol.ESPECIALISTA },
        accion: 'DOCUMENTO_BORRADO',
        entidad: 'ADJUNTO',
        entidadId: adjunto.id,
        metadata: { tipo: adjunto.tipo, estado: adjunto.estado },
      }),
    ]);
    return { id: adjunto.id, eliminado: true };
  }
}
