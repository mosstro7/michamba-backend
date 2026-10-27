import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  findAllUsuarios() {
    return this.prisma.usuario.findMany({
      select: {
        id: true,
        nombre: true,
        email: true,
        rol: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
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
}
