import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Plan, Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { registroAuditoria } from '../auditoria/auditoria';

@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  async findAllUsuarios() {
    const usuarios = await this.prisma.usuario.findMany({
      select: {
        id: true,
        nombre: true,
        email: true,
        rol: true,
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

  async deleteUsuario(id: string, requesterId: string) {
    const user = await this.prisma.usuario.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (id === requesterId)
      throw new ForbiddenException('No podés eliminar tu propia cuenta');
    if (user.rol === Rol.ADMIN)
      throw new ForbiddenException('No se puede eliminar un administrador');
    await this.prisma.usuario.delete({ where: { id } });
    return { message: 'Usuario eliminado' };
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
