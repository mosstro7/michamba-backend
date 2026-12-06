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

  /**
   * Corta todos los sockets del usuario (Tanda I: al desactivarlo). Con
   * close = true se cierra la conexión subyacente; el cliente recibe
   * "io server disconnect" y, si intenta reconectar, el middleware del
   * gateway lo rechaza con USUARIO_INACTIVO.
   */
  disconnectUser(userId: string) {
    if (!this.server) return;
    this.server.in(RealtimeService.userRoom(userId)).disconnectSockets(true);
  }
}
