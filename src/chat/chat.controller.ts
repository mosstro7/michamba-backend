import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { ChatService } from './chat.service';

@ApiTags('Chat')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('chats')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get()
  @ApiOperation({ summary: 'Listar chats del usuario autenticado' })
  findAll(@CurrentUser() user: { id: string }) {
    return this.chatService.getUserChats(user.id);
  }

  @Get('order/:orderId')
  @ApiOperation({ summary: 'Obtener chat asociado a un pedido' })
  findByOrder(
    @Param('orderId') orderId: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.chatService.getChatByOrderId(orderId, user.id);
  }

  @Get(':id/messages')
  @ApiOperation({ summary: 'Obtener mensajes de un chat' })
  getMessages(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.chatService.getMessages(id, user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener chat con mensajes' })
  findOne(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.chatService.getChat(id, user.id);
  }
}
