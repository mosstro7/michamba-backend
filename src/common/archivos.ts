import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';

export type FormatoArchivo = 'jpg' | 'png' | 'webp' | 'pdf';

export const MB = 1024 * 1024;

const MIME_A_FORMATO: Record<string, FormatoArchivo> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const empiezaCon = (buf: Buffer, bytes: number[], desde = 0) =>
  buf.length >= desde + bytes.length &&
  bytes.every((b, i) => buf[desde + i] === b);

/**
 * Detecta el formato real por los primeros bytes (el mimetype lo manda el cliente
 * y no es confiable). Devuelve null si no es uno de los formatos admitidos.
 */
export function detectarFormato(buf: Buffer): FormatoArchivo | null {
  if (empiezaCon(buf, [0xff, 0xd8, 0xff])) return 'jpg';
  if (empiezaCon(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return 'png';
  // RIFF....WEBP
  if (
    empiezaCon(buf, [0x52, 0x49, 0x46, 0x46]) &&
    empiezaCon(buf, [0x57, 0x45, 0x42, 0x50], 8)
  )
    return 'webp';
  // %PDF-
  if (empiezaCon(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf';
  return null;
}

export interface ArchivoSubido {
  buffer: Buffer;
  mimetype: string;
  size: number;
  originalname?: string;
}

/**
 * Valida presencia, tamaño (413), mimetype declarado y magic bytes (400).
 * Multer ya corta por tamaño antes de llegar acá; este chequeo es la segunda línea.
 */
export function validarArchivo(
  archivo: ArchivoSubido | undefined,
  permitidos: readonly FormatoArchivo[],
  maxBytes: number,
): FormatoArchivo {
  if (!archivo?.buffer?.length) {
    throw new BadRequestException('Falta el archivo (campo "archivo")');
  }
  if (archivo.size > maxBytes || archivo.buffer.length > maxBytes) {
    throw new PayloadTooLargeException(
      `El archivo supera el máximo de ${Math.round(maxBytes / MB)} MB`,
    );
  }
  const tiposTexto = permitidos.join(', ');
  const declarado = MIME_A_FORMATO[archivo.mimetype?.toLowerCase()];
  if (!declarado || !permitidos.includes(declarado)) {
    throw new BadRequestException(
      `Tipo de archivo no permitido. Se aceptan: ${tiposTexto}`,
    );
  }
  const real = detectarFormato(archivo.buffer);
  if (real !== declarado) {
    throw new BadRequestException(
      `El contenido del archivo no corresponde a un ${declarado}. Se aceptan: ${tiposTexto}`,
    );
  }
  return real;
}

/** Multer decodifica el nombre como latin1; lo pasamos a UTF-8 y lo acotamos. */
export function nombreOriginalLegible(nombre?: string): string | null {
  if (!nombre) return null;
  const utf8 = Buffer.from(nombre, 'latin1').toString('utf8');
  return utf8.slice(0, 200);
}
