// En la base `Notificacion.tipo` es un String libre; acá se fija el conjunto
// válido para no tipear strings sueltos en los servicios.
export const TIPOS_NOTIFICACION = [
  'PROPUESTA_NUEVA',
  'PROPUESTA_ACTUALIZADA',
  'PROPUESTA_ACEPTADA',
  'PROPUESTA_RECHAZADA',
  'PROPUESTA_RETIRADA',
  'PROPUESTA_REACTIVADA',
  'PROPUESTA_DESISTIDA', // Tanda N: al especialista que estaba aceptado
  'PROPUESTA_REVIVIDA', // Tanda N: a los rechazados automáticamente
  'PEDIDO_CANCELADO',
  'PEDIDO_DADO_DE_BAJA',
  'PEDIDO_FINALIZADO',
  'CHAT_NUEVO',
  'CHAT_REPORTADO',
  'VERIFICACION_REVISADA',
  'SOLICITUD_NUEVA',
  'SOLICITUD_APROBADA',
  'SOLICITUD_RECHAZADA',
  'CALIFICACION_RECIBIDA',
  'AVISO_ADMIN',
  'RESENA_OCULTADA', // Tanda Q: solo al autor de la reseña
  'FOTO_QUITADA', // Tanda Q: al cliente cuando el admin quita una foto
  'MENSAJE_NUEVO', // Tanda M: una sola no leída por chat y destinatario
  'PREMIUM_CANCELADO', // Tanda K: a todos los ADMIN
  'PREMIUM_REANUDADO', // Tanda K: a todos los ADMIN
] as const;

export type TipoNotificacion = (typeof TIPOS_NOTIFICACION)[number];
