import { Transform } from 'class-transformer';

/** Saca los espacios de los extremos; deja pasar lo que no es string. */
export const Recortar = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

/** Recorta y pasa a minúsculas (emails); deja pasar lo que no es string. */
export const NormalizarEmail = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  );
