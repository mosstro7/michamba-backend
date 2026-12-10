import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EstadoFoto, EstadoPropuesta, Prisma, Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { NotificationsService } from '../notifications/notifications.service';
import { registroAuditoria } from '../auditoria/auditoria';
import { ArchivoSubido, validarArchivo } from '../common/archivos';
import { bloquearPedidoAbierto } from '../orders/bloqueo-pedido';
import {
  FOTO_LADO_MAX,
  FOTO_PEDIDO_MAX_BYTES,
  FOTO_SELECT,
  FOTOS_POR_PEDIDO_MAX,
  vistaFoto,
} from './fotos-vista';

const FORMATOS = ['jpg', 'png', 'webp'] as const;
const RECURSO = { resource_type: 'image', type: 'upload' } as const;

const pedidoNoAbierto = () =>
  new ConflictException({
    statusCode: 409,
    code: 'PEDIDO_NO_ABIERTO',
    message: 'Solo se pueden cambiar las fotos de un pedido abierto.',
  });

const conPropuestas = (pendientes: number) =>
  new ConflictException({
    statusCode: 409,
    code: 'PEDIDO_CON_PROPUESTAS',
    message:
      'Este pedido ya tiene propuestas pendientes y no se pueden cambiar sus fotos.',
    pendientes,
  });

const limiteFotos = (cantidad: number) =>
  new ConflictException({
    statusCode: 409,
    code: 'FOTOS_LIMITE',
    message: `Un pedido puede tener hasta ${FOTOS_POR_PEDIDO_MAX} fotos.`,
    limite: FOTOS_POR_PEDIDO_MAX,
    cantidad,
  });

/**
 * Tanda Q: fotos de pedidos. Las sube el CLIENTE dueño, una por request,
 * con la misma regla que editar el pedido (Tanda P): ABIERTO y sin
 * propuestas PENDIENTE. Posmoderación: se ven al subirlas y el admin puede
 * quitar una con motivo.
 */
@Injectable()
export class FotosService {
  private readonly logger = new Logger(FotosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinary: CloudinaryService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Dueño, ABIERTO y sin PENDIENTE, sin lock: para no subir en vano. */
  private async prechequear(pedidoId: string, clienteId: string) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id: pedidoId },
      select: { clienteId: true, estado: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.clienteId !== clienteId) {
      throw new ForbiddenException('No sos el dueño de este pedido');
    }
    if (pedido.estado !== 'ABIERTO') throw pedidoNoAbierto();
  }

  /** Bajo el lock del pedido: sigue ABIERTO y sin propuestas PENDIENTE. */
  private async bloquearEditable(
    tx: Prisma.TransactionClient,
    pedidoId: string,
  ) {
    if (!(await bloquearPedidoAbierto(tx, pedidoId))) throw pedidoNoAbierto();
    const pendientes = await tx.propuesta.count({
      where: { pedidoId, estado: EstadoPropuesta.PENDIENTE },
    });
    if (pendientes > 0) throw conPropuestas(pendientes);
  }

  /**
   * POST /orders/:id/fotos. Sube a Cloudinary con una transformación de
   * entrada (lado máx. 1600 px) que re-codifica la imagen y descarta el EXIF
   * (la ubicación GPS de las fotos de celular). Después, en una transacción
   * con el lock del pedido, repite los chequeos, cuenta el límite e inserta.
   * Si la transacción falla por lo que sea, se borra lo subido: sin huérfanos.
   */
  async subir(
    pedidoId: string,
    clienteId: string,
    archivo: ArchivoSubido | undefined,
  ) {
    await this.prechequear(pedidoId, clienteId);
    const formato = validarArchivo(archivo, FORMATOS, FOTO_PEDIDO_MAX_BYTES);
    const [pendientes, cantidad] = await Promise.all([
      this.prisma.propuesta.count({
        where: { pedidoId, estado: EstadoPropuesta.PENDIENTE },
      }),
      this.prisma.foto.count({
        where: { pedidoId, estado: EstadoFoto.VISIBLE },
      }),
    ]);
    if (pendientes > 0) throw conPropuestas(pendientes);
    if (cantidad >= FOTOS_POR_PEDIDO_MAX) throw limiteFotos(cantidad);

    const subida = await this.cloudinary.uploadBuffer(archivo!.buffer, {
      ...RECURSO,
      folder: `michamba/pedidos/${pedidoId}`,
      use_filename: false,
      unique_filename: true,
      overwrite: false,
      transformation: [
        { width: FOTO_LADO_MAX, height: FOTO_LADO_MAX, crop: 'limit' },
      ],
    });

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.bloquearEditable(tx, pedidoId);
        // Contado bajo el lock: dos subidas simultáneas no pasan de 5.
        const actuales = await tx.foto.count({
          where: { pedidoId, estado: EstadoFoto.VISIBLE },
        });
        if (actuales >= FOTOS_POR_PEDIDO_MAX) throw limiteFotos(actuales);

        const foto = await tx.foto.create({
          data: {
            pedidoId,
            subidaPorId: clienteId,
            publicId: subida.public_id,
            version: subida.version,
            formato: subida.format || formato,
            bytes: subida.bytes,
            ancho: subida.width,
            alto: subida.height,
          },
          select: FOTO_SELECT,
        });
        // Sin publicId ni URL.
        await registroAuditoria(tx, {
          actor: { id: clienteId, rol: Rol.CLIENTE },
          accion: 'FOTO_SUBIDA',
          entidad: 'FOTO',
          entidadId: foto.id,
          pedidoId,
          metadata: { formato: foto.formato, bytes: foto.bytes },
        });
        return vistaFoto(foto);
      });
    } catch (e) {
      await this.cloudinary
        .destroy(subida.public_id, RECURSO)
        .catch((err: Error) =>
          this.logger.error(
            `No se pudo borrar una foto de pedido tras fallar la base: ${err.message}`,
          ),
        );
      throw e;
    }
  }

  /**
   * DELETE /orders/:id/fotos/:fotoId. Con el lock del pedido: se chequea la
   * regla de edición, se borra el archivo y después la fila. Si Cloudinary
   * falla, la transacción se revierte y la fila queda para reintentar.
   */
  async borrar(pedidoId: string, fotoId: string, clienteId: string) {
    await this.prechequear(pedidoId, clienteId);
    await this.prisma.$transaction(async (tx) => {
      await this.bloquearEditable(tx, pedidoId);
      const foto = await tx.foto.findFirst({
        where: { id: fotoId, pedidoId, estado: EstadoFoto.VISIBLE },
        select: { id: true, publicId: true, formato: true, bytes: true },
      });
      if (!foto) throw new NotFoundException('Foto no encontrada');

      if (!(await this.cloudinary.destroy(foto.publicId, RECURSO))) {
        throw new ServiceUnavailableException(
          'No se pudo borrar la foto. Probá de nuevo.',
        );
      }
      await tx.foto.delete({ where: { id: foto.id } });
      await registroAuditoria(tx, {
        actor: { id: clienteId, rol: Rol.CLIENTE },
        accion: 'FOTO_BORRADA',
        entidad: 'FOTO',
        entidadId: foto.id,
        pedidoId,
        metadata: { formato: foto.formato, bytes: foto.bytes },
      });
    });
    return { id: fotoId, eliminada: true };
  }

  /**
   * PATCH /admin/fotos/:id (posmoderación, decisión 3). En cualquier estado
   * del pedido. Se borra el archivo primero (destroy es idempotente) y la
   * fila queda RECHAZADA con el motivo, como historial. Escritura
   * condicional: si dos admins la quitan a la vez, el segundo recibe 409.
   * Se avisa al cliente con el motivo.
   */
  async quitar(adminId: string, fotoId: string, motivo: string) {
    const foto = await this.prisma.foto.findUnique({
      where: { id: fotoId },
      select: {
        id: true,
        estado: true,
        publicId: true,
        formato: true,
        pedidoId: true,
        pedido: { select: { titulo: true, clienteId: true } },
      },
    });
    if (!foto) throw new NotFoundException('Foto no encontrada');
    if (foto.estado !== EstadoFoto.VISIBLE) throw yaQuitada();

    if (!(await this.cloudinary.destroy(foto.publicId, RECURSO))) {
      throw new ServiceUnavailableException(
        'No se pudo borrar la foto. Probá de nuevo.',
      );
    }
    const moderadaEn = new Date();
    const ok = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.foto.updateMany({
        where: { id: fotoId, estado: EstadoFoto.VISIBLE },
        data: {
          estado: EstadoFoto.RECHAZADA,
          motivoModeracion: motivo,
          moderadaPorId: adminId,
          moderadaEn,
        },
      });
      if (count === 0) return false;
      // Sin el motivo, el publicId ni la URL.
      await registroAuditoria(tx, {
        actor: { id: adminId, rol: Rol.ADMIN },
        accion: 'FOTO_MODERADA',
        entidad: 'FOTO',
        entidadId: fotoId,
        pedidoId: foto.pedidoId,
        metadata: {
          clienteId: foto.pedido.clienteId,
          formato: foto.formato,
          estado: { de: EstadoFoto.VISIBLE, a: EstadoFoto.RECHAZADA },
        },
      });
      return true;
    });
    if (!ok) throw yaQuitada();

    await this.notifications.notify(
      foto.pedido.clienteId,
      {
        tipo: 'FOTO_QUITADA',
        contenido: `El administrador quitó una foto de tu pedido "${foto.pedido.titulo}": ${motivo}`,
        pedidoId: foto.pedidoId,
      },
      adminId,
    );
    return {
      id: fotoId,
      pedidoId: foto.pedidoId,
      estado: EstadoFoto.RECHAZADA,
      motivoModeracion: motivo,
      moderadaEn,
    };
  }
}

const yaQuitada = () =>
  new ConflictException({
    statusCode: 409,
    code: 'FOTO_YA_QUITADA',
    message: 'La foto ya fue quitada.',
  });
