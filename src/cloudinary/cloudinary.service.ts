import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  v2 as cloudinary,
  UploadApiOptions,
  UploadApiResponse,
} from 'cloudinary';

const VARIABLES = [
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
] as const;

export type DestroyOptions = {
  resource_type?: 'image' | 'raw' | 'video';
  type?: 'upload' | 'authenticated' | 'private';
  invalidate?: boolean;
};

/**
 * URL pública de una imagen `upload`, con f_auto,q_auto y la versión en la
 * ruta. Con `ancho`, una variante achicada (c_limit: nunca agranda). Función
 * suelta para armar URLs sin inyectar el servicio; usa la configuración
 * global del SDK, que fija el constructor de CloudinaryService al arrancar.
 */
export function urlImagenPublica(
  publicId: string,
  version: number,
  ancho?: number,
): string {
  return cloudinary.url(publicId, {
    secure: true,
    version,
    type: 'upload',
    resource_type: 'image',
    fetch_format: 'auto',
    quality: 'auto',
    ...(ancho && { width: ancho, crop: 'limit' }),
  });
}

@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);

  constructor(config: ConfigService) {
    const faltantes = VARIABLES.filter((v) => !config.get<string>(v));
    if (faltantes.length > 0) {
      // Solo los nombres, nunca los valores.
      throw new Error(
        `Faltan variables de entorno de Cloudinary: ${faltantes.join(', ')}`,
      );
    }
    cloudinary.config({
      cloud_name: config.get<string>('CLOUDINARY_CLOUD_NAME'),
      api_key: config.get<string>('CLOUDINARY_API_KEY'),
      api_secret: config.get<string>('CLOUDINARY_API_SECRET'),
      secure: true,
    });
  }

  /** Sube un archivo en memoria con upload_stream. */
  uploadBuffer(
    buffer: Buffer,
    opciones: UploadApiOptions,
  ): Promise<UploadApiResponse> {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        opciones,
        (error, resultado) => {
          if (error || !resultado) {
            this.logger.error(
              `Fallo la subida a Cloudinary: ${error?.message ?? 'sin respuesta'}`,
            );
            return reject(
              new InternalServerErrorException('No se pudo subir el archivo'),
            );
          }
          resolve(resultado);
        },
      );
      stream.end(buffer);
    });
  }

  /** Borra un recurso. Devuelve true si Cloudinary lo borró o ya no existía. */
  async destroy(
    publicId: string,
    opciones: DestroyOptions = {},
  ): Promise<boolean> {
    // El SDK tipa la respuesta de destroy como any.
    const { result } = (await cloudinary.uploader.destroy(publicId, {
      invalidate: true,
      ...opciones,
    })) as { result?: string };
    if (result !== 'ok' && result !== 'not found') {
      this.logger.warn(`destroy de ${publicId} devolvio "${result}"`);
      return false;
    }
    return true;
  }

  /**
   * URL pública de una imagen `upload`, con f_auto,q_auto y la versión en la ruta
   * (así una foto reemplazada no queda cacheada en el navegador ni en el Service Worker).
   */
  urlImagen(publicId: string, version: number, ancho?: number): string {
    return urlImagenPublica(publicId, version, ancho);
  }

  /**
   * URL de descarga firmada y con vencimiento para un recurso `authenticated`.
   * Los PDF se suben como resource_type 'image' (decisión G-03).
   */
  urlFirmada(
    publicId: string,
    formato: string,
    expiraEnSeg: number,
  ): { url: string; expiraEn: Date } {
    const expiresAt = Math.floor(Date.now() / 1000) + expiraEnSeg;
    const url = cloudinary.utils.private_download_url(publicId, formato, {
      resource_type: 'image',
      type: 'authenticated',
      expires_at: expiresAt,
    });
    return { url, expiraEn: new Date(expiresAt * 1000) };
  }
}
