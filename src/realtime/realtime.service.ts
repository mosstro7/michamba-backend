import { Injectable } from '@nestjs/common';
import { Server } from 'socket.io';

/**
 * Puente entre los servicios de negocio y el servidor de Socket.IO.
 * ChatGateway le pasa el Server en afterInit; así ningún módulo de negocio
 * depende del gateway y no hay ciclos entre módulos.
 */
@Injectable()
export class RealtimeService {
  private server: Server | null = null;

  setServer(server: Server) {
    this.server = server;
  }

  static userRoom(userId: string) {
    return `user:${userId}`;
  }

  /** Emite a todos los sockets del usuario. Si el server no está listo, no hace nada. */
  emitToUser(userId: string, evento: string, payload: unknown) {
    if (!this.server) return;
    this.server.to(RealtimeService.userRoom(userId)).emit(evento, payload);
  }
}
