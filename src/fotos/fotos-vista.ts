import { EstadoFoto, Prisma } from '@prisma/client';
import { urlImagenPublica } from '../cloudinary/cloudinary.service';

// Tanda Q: fotos de pedidos. La URL no se guarda: se arma con publicId y
// version (la versión en la ruta evita cachés viejas).
export const FOTOS_POR_PEDIDO_MAX = 5;
export const FOTO_PEDIDO_MAX_BYTES = 5 * 1024 * 1024;
/** Lado máximo del original guardado (transformación de entrada). */
export const FOTO_LADO_MAX = 1600;
/** Ancho de la miniatura del feed y de las grillas. */
export const MINIATURA_ANCHO = 400;

export const FOTO_SELECT = {
  id: true,
  publicId: true,
  version: true,
  formato: true,
  bytes: true,
  ancho: true,
  alto: true,
  createdAt: true,
} satisfies Prisma.FotoSelect;

export type FilaFoto = Prisma.FotoGetPayload<{ select: typeof FOTO_SELECT }>;

/** Solo las VISIBLE se muestran; la primera subida es la portada. */
export const FOTOS_VISIBLES = {
  where: { estado: EstadoFoto.VISIBLE },
  orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  select: FOTO_SELECT,
};

/** Lo que ve el front: sin publicId. */
export const vistaFoto = (f: FilaFoto) => ({
  id: f.id,
  url: urlImagenPublica(f.publicId, f.version),
  miniaturaUrl: urlImagenPublica(f.publicId, f.version, MINIATURA_ANCHO),
  ancho: f.ancho,
  alto: f.alto,
  formato: f.formato,
  bytes: f.bytes,
  createdAt: f.createdAt,
});

export const miniatura = (f: Pick<FilaFoto, 'publicId' | 'version'>) =>
  urlImagenPublica(f.publicId, f.version, MINIATURA_ANCHO);
