import { Prisma } from '@prisma/client';

/**
 * Datos públicos de un usuario (cliente, especialista o remitente de un
 * mensaje) que se embeben en pedidos, propuestas y chats.
 *
 * `activo` (Tanda I): false si el admin desactivó la cuenta; el front muestra
 * "Cuenta desactivada". Al reactivar vuelve a true y nada más cambia.
 */
export const USUARIO_PUBLICO_SELECT = {
  id: true,
  nombre: true,
  apellido: true,
  fotoUrl: true,
  activo: true,
} satisfies Prisma.UsuarioSelect;

/** Oficios del especialista como { id, nombre }, ordenados por nombre. */
export const OFICIOS_SELECT = {
  select: { categoria: { select: { id: true, nombre: true } } },
  orderBy: { categoria: { nombre: 'asc' } },
} satisfies Prisma.PerfilEspecialista$categoriasArgs;

/** Usuario público + sus oficios. Pasarlo por aplanarEspecialista(). */
export const ESPECIALISTA_PUBLICO_SELECT = {
  ...USUARIO_PUBLICO_SELECT,
  perfil: { select: { categorias: OFICIOS_SELECT } },
} satisfies Prisma.UsuarioSelect;

export type Oficio = { id: string; nombre: string };
type PerfilConOficios = { categorias: { categoria: Oficio }[] };

/**
 * Reemplaza `perfil.categorias` por `oficios: [{ id, nombre }]`.
 * Sin fila de PerfilEspecialista, `oficios` es [].
 */
export function aplanarEspecialista<
  T extends { perfil: PerfilConOficios | null },
>(usuario: T): Omit<T, 'perfil'> & { oficios: Oficio[] } {
  const { perfil, ...resto } = usuario;
  return {
    ...resto,
    oficios: perfil?.categorias.map((c) => c.categoria) ?? [],
  };
}
