import { Injectable, NotFoundException } from '@nestjs/common';
import { Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { calcularCupo } from '../proposals/cupo';
import { UpdateMeDto } from './dto/update-me.dto';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getMe(userId: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: userId },
      select: {
        id: true,
        nombre: true,
        apellido: true,
        email: true,
        telefono: true,
        barrio: true,
        rol: true,
        perfil: { select: { descripcion: true, especialidad: true, experiencia: true } },
      },
    });
    const respuesta = {
      ...usuario,
      descripcion: usuario?.perfil?.descripcion ?? null,
      especialidad: usuario?.perfil?.especialidad ?? null,
      experiencia: usuario?.perfil?.experiencia ?? null,
      perfil: undefined,
    };
    if (usuario?.rol !== Rol.ESPECIALISTA) return respuesta;

    const { plan, usadas, limite, proximaLiberacion } = await calcularCupo(this.prisma, userId);
    return { ...respuesta, plan, cupo: { usadas, limite, proximaLiberacion } };
  }

  async updateMe(userId: string, rol: Rol, dto: UpdateMeDto) {
    const { telefono, barrio, descripcion, especialidad, experiencia } = dto;

    const usuario = await this.prisma.usuario.update({
      where: { id: userId },
      data: {
        ...(telefono !== undefined && { telefono }),
        ...(barrio !== undefined && { barrio }),
      },
      select: { id: true, nombre: true, apellido: true, email: true, barrio: true, rol: true },
    });

    if (
      rol === Rol.ESPECIALISTA &&
      (descripcion !== undefined || especialidad !== undefined || experiencia !== undefined)
    ) {
      await this.prisma.perfilEspecialista.upsert({
        where: { usuarioId: userId },
        create: {
          usuarioId: userId,
          ...(descripcion !== undefined && { descripcion }),
          ...(especialidad !== undefined && { especialidad }),
          ...(experiencia !== undefined && { experiencia }),
        },
        update: {
          ...(descripcion !== undefined && { descripcion }),
          ...(especialidad !== undefined && { especialidad }),
          ...(experiencia !== undefined && { experiencia }),
        },
      });
    }

    return usuario;
  }

  async getEspecialistaPerfil(id: string) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id },
      select: {
        id: true,
        nombre: true,
        apellido: true,
        rol: true,
        perfil: { select: { descripcion: true, especialidad: true, experiencia: true } },
      },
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
      descripcion: usuario.perfil?.descripcion ?? null,
      especialidad: usuario.perfil?.especialidad ?? null,
      experiencia: usuario.perfil?.experiencia ?? null,
      totalTrabajosFinalizados: totalTrabajos,
      promedioPuntuacion: promedioPuntuacion !== null ? Math.round(promedioPuntuacion * 10) / 10 : null,
      calificaciones: calificaciones.map((c) => ({
        puntuacion: c.puntuacion,
        comentario: c.comentario,
        creadoEn: c.creadoEn,
        cliente: c.cliente,
      })),
    };
  }
}
