import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Server, Socket } from 'socket.io';
import { ChatService } from './chat.service';

@WebSocketGateway({
  cors: {
    origin: ['https://michamba-web-app.vercel.app', 'http://localhost:5173', 'http://localhost:3000'],
    credentials: true,
  },
  transports: ['websocket', 'polling'],
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  constructor(
    private readonly chatService: ChatService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth as Record<string, string>)?.token ??
        client.handshake.headers.authorization?.split(' ')[1];
      const payload = this.jwtService.verify(token, {
        secret: this.configService.getOrThrow<string>('JWT_SECRET'),
      });
      client.data.userId = payload.sub as string;
    } catch {
      client.disconnect();
    }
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
    return { joined: data.chatId };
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
