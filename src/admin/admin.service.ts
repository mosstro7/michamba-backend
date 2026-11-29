import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Plan, Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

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

  async updatePlan(id: string, plan: Plan) {
    const user = await this.prisma.usuario.findUnique({
      where: { id },
      select: { rol: true },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (user.rol !== Rol.ESPECIALISTA)
      throw new BadRequestException('Solo los especialistas tienen plan');

    const perfil = await this.prisma.perfilEspecialista.upsert({
      where: { usuarioId: id },
      create: { usuarioId: id, plan },
      update: { plan },
      select: { usuarioId: true, plan: true },
    });
    return { id: perfil.usuarioId, plan: perfil.plan };
  }
}
