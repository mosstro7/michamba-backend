import { Injectable, NotFoundException } from '@nestjs/common';
import { Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getEspecialistaPerfil(id: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id },
      select: { id: true, nombre: true, apellido: true, rol: true },
    });
    if (!usuario || usuario.rol !== Rol.ESPECIALISTA) {
      throw new NotFoundException('Especialista no encontrado');
    }

    const calificaciones = await this.prisma.calificacion.findMany({
      where: { especialistaId: id },
      select: {
        puntuacion: true,
        comentario: true,
        creadoEn: true,
        cliente: { select: { nombre: true, apellido: true } },
      },
      orderBy: { creadoEn: 'desc' },
    });

    const totalTrabajos = calificaciones.length;
    const promedioPuntuacion =
      totalTrabajos > 0
        ? calificaciones.reduce((sum, c) => sum + c.puntuacion, 0) / totalTrabajos
        : null;

    return {
      id: usuario.id,
      nombre: usuario.nombre,
      apellido: usuario.apellido,
      totalTrabajosFinalizados: totalTrabajos,
      promedioPuntuacion: promedioPuntuacion !== null ? Math.round(promedioPuntuacion * 10) / 10 : null,
      calificaciones: calificaciones.map((c) => ({
        puntuacion: c.puntuacion,
        comentario: c.comentario,
        creadoEn: c.creadoEn,
        cliente: `${c.cliente.nombre} ${c.cliente.apellido}`,
      })),
    };
  }
}
