import { Transform } from 'class-transformer';

// Tanda P (R5): límites de los textos de un pedido. Amplios a propósito: en
// producción (08/12/2026) los máximos eran título 60, descripción 875 y
// barrio 13 caracteres.
export const TITULO_MAX = 120;
export const DESCRIPCION_MAX = 2000;
export const BARRIO_MAX = 60;
export const MOTIVO_CANCELACION_MAX = 500;

/** Saca los espacios de los extremos; deja pasar lo que no es string. */
export const Recortar = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
