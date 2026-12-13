import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Server, Socket } from 'socket.io';
import { ChatService } from './chat.service';
import { RealtimeService } from '../realtime/realtime.service';
import { PrismaService } from '../prisma/prisma.service';

@WebSocketGateway({
  cors: {
    origin: ['https://michamba-web-app.vercel.app', 'http://localhost:5173', 'http://localhost:3000'],
    credentials: true,
  },
  transports: ['websocket', 'polling'],
})
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  constructor(
    private readonly chatService: ChatService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly realtime: RealtimeService,
    private readonly prisma: PrismaService,
  ) {}

  // La autenticación va en un middleware y no en handleConnection: así el
  // handshake se rechaza antes de conectar y el cliente recibe connect_error
  // con err.data.code, en vez de un connect seguido de "io server disconnect".
  afterInit(server: Server) {
    this.realtime.setServer(server);
    server.use((socket, next) => {
      void this.autenticar(socket).then(next, next);
    });
  }

  /**
   * Devuelve undefined si el socket puede conectar, o el error para next().
   * Tanda I: además del JWT se chequea `activo` en la base, como hace
   * JwtStrategy en cada request HTTP: un usuario desactivado con un access
   * token todavía vigente no puede volver a conectar.
   */
  async autenticar(socket: Socket): Promise<Error | undefined> {
    const token =
      (socket.handshake.auth as Record<string, string>)?.token ??
      socket.handshake.headers.authorization?.split(' ')[1];
    if (!token) return this.authError('TOKEN_MISSING');

    let payload: { sub: string; rol: string };
    try {
      payload = this.jwtService.verify(token, {
        secret: this.configService.getOrThrow<string>('JWT_SECRET'),
      });
    } catch (e) {
      return this.authError(
        e instanceof TokenExpiredError ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
      );
    }

    const usuario = await this.prisma.usuario.findUnique({
      where: { id: payload.sub },
      select: { activo: true },
    });
    if (!usuario || !usuario.activo) return this.authError('USUARIO_INACTIVO');

    socket.data.userId = payload.sub;
    socket.data.rol = payload.rol;
    return undefined;
  }

  private authError(
    code: 'TOKEN_MISSING' | 'TOKEN_EXPIRED' | 'TOKEN_INVALID' | 'USUARIO_INACTIVO',
  ) {
    return Object.assign(new Error('No autenticado'), { data: { code } });
  }

  // Sala por usuario: RealtimeService.emitToUser emite a user:<id>.
  async handleConnection(client: Socket) {
    await client.join(RealtimeService.userRoom(client.data.userId as string));
  }

  handleDisconnect(_client: Socket) {}

  @SubscribeMessage('join_chat')
  async handleJoinChat(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { chatId: string },
  ) {
    const userId: string = client.data.userId;
    if (!userId) throw new WsException('No autenticado');

    const canAccess = await this.chatService.isParticipant(data.chatId, userId);
    if (!canAccess) throw new WsException('No tenés acceso a este chat');

    await client.join(data.chatId);
    // Tanda M: entrar al chat es leerlo.
    await this.chatService.marcarLeidoSinFallar(data.chatId, userId);
    return { joined: data.chatId };
  }

  // Tanda M: al salir de la pantalla del chat sin cortar el socket, dejar la
  // sala; si no, los mensajes siguientes se guardan como leídos y no notifican.
  @SubscribeMessage('leave_chat')
  async handleLeaveChat(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { chatId: string },
  ) {
    await client.leave(data.chatId);
    return { left: data.chatId };
  }

  @SubscribeMessage('send_message')
  async handleSendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { chatId: string; content: string },
  ) {
    const userId: string = client.data.userId;
    if (!userId) throw new WsException('No autenticado');

    const canAccess = await this.chatService.isParticipant(data.chatId, userId);
    if (!canAccess) throw new WsException('No tenés acceso a este chat');

    const isClosed = await this.chatService.isChatClosed(data.chatId);
    if (isClosed) throw new WsException('Esta conversación está cerrada');

    const mensaje = await this.chatService.saveMessage(
      data.chatId,
      userId,
      data.content,
    );
    this.server.to(data.chatId).emit('new_message', mensaje);
    return mensaje;
  }

  @SubscribeMessage('typing')
  handleTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { chatId: string },
  ) {
    const userId: string = client.data.userId;
    client.to(data.chatId).emit('typing', { userId });
  }
}
