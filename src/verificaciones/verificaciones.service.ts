import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EstadoVerificacion, Prisma, TipoAdjunto } from '@prisma/client';
import {
  ArchivoSubido,
  MB,
  nombreOriginalLegible,
  validarArchivo,
} from '../common/archivos';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { PrismaService } from '../prisma/prisma.service';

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
  ) {}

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
      return await this.prisma.adjuntoVerificacion.create({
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
      select: { id: true, publicId: true, estado: true },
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
    await this.prisma.adjuntoVerificacion.delete({ where: { id: adjunto.id } });
    return { id: adjunto.id, eliminado: true };
  }
}
