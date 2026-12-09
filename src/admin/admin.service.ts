import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Plan, Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { registroAuditoria } from '../auditoria/auditoria';
import { RealtimeService } from '../realtime/realtime.service';
import { NOTIFICATION_NEW_EVENT } from '../notifications/notifications.service';
import { TipoNotificacion } from '../notifications/notification-types';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async findAllUsuarios() {
    const usuarios = await this.prisma.usuario.findMany({
      select: {
        id: true,
        nombre: true,
        apellido: true, // Tanda P (aditivo)
        email: true,
        rol: true,
        activo: true,
        createdAt: true,
        perfil: { select: { plan: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    // Sin fila de PerfilEspecialista = GRATUITO, mismo criterio que calcularCupo.
    return usuarios.map(({ perfil, ...u }) => ({
      ...u,
      plan: u.rol === Rol.ESPECIALISTA ? (perfil?.plan ?? Plan.GRATUITO) : null,
    }));
  }

  /**
   * Tanda I (decisión 8a): dar de baja es DESACTIVAR (activo = false), no
   * borrar. El borrado físico fallaba con 500 para la mayoría de los usuarios
   * (FK RESTRICT desde pedidos, propuestas, chats, mensajes y calificaciones)
   * y habría borrado historia de otros usuarios. activo = false ya corta el
   * login, el refresh y cada request HTTP (JwtStrategy).
   *
   * Idempotente: pedir el estado que ya tiene no escribe ni registra.
   */
  async setActivo(adminId: string, id: string, activo: boolean) {
    const user = await this.prisma.usuario.findUnique({
      where: { id },
      select: { rol: true, email: true },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (id === adminId)
      throw new ForbiddenException('No podés desactivar tu propia cuenta');
    if (user.rol === Rol.ADMIN)
      throw new ForbiddenException('No se puede desactivar un administrador');

    const resultado = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.usuario.updateMany({
        where: { id, activo: !activo },
        data: { activo },
      });
      if (count === 1) {
        await registroAuditoria(tx, {
          actor: { id: adminId, rol: Rol.ADMIN },
          accion: activo ? 'USUARIO_REACTIVADO' : 'USUARIO_DESACTIVADO',
          entidad: 'USUARIO',
          entidadId: id,
          // Sin nombre ni email: solo si es una cuenta de prueba (Tanda J).
          metadata: {
            rol: user.rol,
            cuentaDePrueba: user.email.toLowerCase().endsWith('@prueba.test'),
          },
        });
      }
      return {
        id,
        activo,
        cambio: count === 1,
        message: activo ? 'Usuario reactivado' : 'Usuario desactivado',
      };
    });

    // Después del commit: el socket abierto no pasa por JwtStrategy, así que
    // se corta acá (y el middleware del gateway no lo deja reconectar). También
    // cuando ya estaba desactivado (cambio: false): cortar de nuevo no daña.
    if (!activo) this.realtime.disconnectUser(id);
    return resultado;
  }

  /**
   * Tanda P: aviso del admin a un usuario, que le llega como notificación
   * AVISO_ADMIN (una sola vía; lo extenso va por mail). La notificación y el
   * registro AVISO_ENVIADO (sin el texto) van en la misma transacción; el
   * emit en tiempo real, después del commit. No usa notify() porque notify()
   * no lanza y escribe fuera de la transacción.
   */
  async enviarAviso(adminId: string, id: string, mensaje: string) {
    const user = await this.prisma.usuario.findUnique({
      where: { id },
      select: { rol: true, activo: true },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (id === adminId || user.rol === Rol.ADMIN) {
      throw new ForbiddenException(
        'Los avisos son para clientes y especialistas',
      );
    }
    // Decisión 9a: no puede loguearse para leerlo; para eso está el mail.
    if (!user.activo) {
      throw new ConflictException({
        statusCode: 409,
        code: 'USUARIO_INACTIVO',
        message:
          'La cuenta está desactivada y no puede ver avisos. Escribile por mail.',
      });
    }

    const notificacion = await this.prisma.$transaction(async (tx) => {
      const creada = await tx.notificacion.create({
        data: {
          usuarioId: id,
          tipo: 'AVISO_ADMIN' satisfies TipoNotificacion,
          contenido: mensaje,
        },
      });
      await registroAuditoria(tx, {
        actor: { id: adminId, rol: Rol.ADMIN },
        accion: 'AVISO_ENVIADO',
        entidad: 'USUARIO',
        entidadId: id,
        metadata: { destinatarioRol: user.rol, largo: mensaje.length },
      });
      return creada;
    });

    this.realtime.emitToUser(id, NOTIFICATION_NEW_EVENT, notificacion);
    return notificacion;
  }

  async updatePlan(adminId: string, id: string, plan: Plan) {
    const user = await this.prisma.usuario.findUnique({
      where: { id },
      select: { rol: true },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (user.rol !== Rol.ESPECIALISTA)
      throw new BadRequestException('Solo los especialistas tienen plan');

    return this.prisma.$transaction(async (tx) => {
      // El plan anterior se lee dentro de la transacción. Sin fila de perfil =
      // GRATUITO, mismo criterio que calcularCupo.
      const anterior = await tx.perfilEspecialista.findUnique({
        where: { usuarioId: id },
        select: { plan: true },
      });
      const de = anterior?.plan ?? Plan.GRATUITO;

      const perfil = await tx.perfilEspecialista.upsert({
        where: { usuarioId: id },
        create: { usuarioId: id, plan },
        update: { plan },
        select: { usuarioId: true, plan: true },
      });
      // Pasar al mismo plan no es un cambio: no se registra (decisión 4a).
      if (de !== plan) {
        await registroAuditoria(tx, {
          actor: { id: adminId, rol: Rol.ADMIN },
          accion: 'PLAN_CAMBIADO',
          entidad: 'USUARIO',
          entidadId: id,
          metadata: { de, a: plan },
        });
      }
      return { id: perfil.usuarioId, plan: perfil.plan };
    });
  }
}
