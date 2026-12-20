// En la base `accion` y `entidad` son String (agregar una acción no necesita
// migración, como TIPOS_NOTIFICACION); acá se fija el conjunto válido.

export const ACCIONES_AUDITORIA = [
  // Cuenta
  'USUARIO_REGISTRADO',
  'LOGIN',
  'LOGIN_FALLIDO',
  'LOGIN_BLOQUEADO', // Tanda L: límite de intentos fallidos
  'OFICIOS_CARGADOS',
  // Pedidos
  'PEDIDO_CREADO',
  'PEDIDO_EDITADO',
  'PEDIDO_CANCELADO',
  'PEDIDO_DADO_DE_BAJA',
  'PEDIDO_FINALIZADO',
  // Fotos de pedidos (Tanda Q)
  'FOTO_SUBIDA',
  'FOTO_BORRADA',
  'FOTO_MODERADA',
  'TRABAJO_ABANDONADO',
  'PROPUESTA_DESISTIDA', // Tanda N: el cliente desiste de la aceptada
  // Propuestas
  'PROPUESTA_ENVIADA',
  'PROPUESTA_EDITADA',
  'PROPUESTA_RETIRADA',
  'PROPUESTA_RECHAZADA',
  'PROPUESTA_REACTIVADA',
  'PROPUESTA_ACEPTADA',
  // Reseñas
  'RESENA_CREADA',
  'RESENA_OCULTADA', // Tanda Q
  'RESENA_MOSTRADA', // Tanda Q
  // Solicitudes de cambio
  'SOLICITUD_CREADA',
  'SOLICITUD_CANCELADA',
  'SOLICITUD_APROBADA',
  'SOLICITUD_RECHAZADA',
  // Documentos de verificación
  'DOCUMENTO_SUBIDO',
  'DOCUMENTO_BORRADO',
  'DOCUMENTO_REVISADO',
  'DOCUMENTO_VISTO',
  // Reportes
  'REPORTE_CREADO',
  'REPORTE_REVISADO',
  // Administración de usuarios
  'PLAN_CAMBIADO',
  'PLAN_VENCIDO', // Tanda K: actor null (sistema)
  'PREMIUM_CANCELADO', // Tanda K: el especialista
  'PREMIUM_REANUDADO', // Tanda K: el especialista
  'USUARIO_DESACTIVADO',
  'USUARIO_REACTIVADO',
  'AVISO_ENVIADO',
] as const;

export type AccionAuditoria = (typeof ACCIONES_AUDITORIA)[number];

export const ENTIDADES_AUDITORIA = [
  'USUARIO',
  'PEDIDO',
  'PROPUESTA',
  'CALIFICACION',
  'SOLICITUD',
  'ADJUNTO',
  'REPORTE',
  'FOTO', // Tanda Q
] as const;

export type EntidadAuditoria = (typeof ENTIDADES_AUDITORIA)[number];

/**
 * Claves que nunca pueden aparecer en la metadata (decisión 5a: ningún texto
 * libre de usuarios ni datos sensibles). La tabla es append-only: lo que entra
 * no se puede borrar después, así que se frena en el helper.
 */
export const CLAVES_PROHIBIDAS = [
  'comentario',
  'motivo',
  'motivoRechazo',
  'contenido',
  'mensaje',
  'descripcion',
  'titulo',
  'publicId',
  'url',
  'nombreOriginal',
  'email',
  'telefono',
  'nombre',
  'apellido',
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'ip',
  'userAgent',
] as const;

/**
 * Claves de la metadata que guardan ids de usuario: un id (string) o, en
 * CLAVES_LISTA_DE_USUARIOS, un array de ids. El endpoint del admin las
 * resuelve a { id, nombre, apellido, rol, activo } en el mismo lote que el
 * actor, y el historial por usuario las incluye en su alcance.
 */
export const CLAVES_USUARIO_EN_METADATA = [
  'clienteId',
  'especialistaId',
  'solicitanteId',
  'reportadoId',
  'especialistasRechazados',
  'especialistasAfectados',
  'especialistasRevividos', // Tanda N
] as const;

/** Las de CLAVES_USUARIO_EN_METADATA que guardan un array de ids. */
export const CLAVES_LISTA_DE_USUARIOS: ReadonlySet<string> = new Set([
  'especialistasRechazados',
  'especialistasAfectados',
  'especialistasRevividos',
]);
