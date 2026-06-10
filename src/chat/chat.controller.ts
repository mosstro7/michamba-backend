import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ChatService } from './chat.service';
import { CreateChatDto } from './dto/create-chat.dto';

@ApiTags('Chat')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('chats')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Rol.CLIENTE)
  @ApiOperation({ summary: 'Iniciar chat con un especialista (solo el CLIENTE dueño del pedido)' })
  create(
    @Body() dto: CreateChatDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.chatService.createChat(dto, user.id);
  }

  @Get()
  @ApiOperation({ summary: 'Listar chats del usuario autenticado' })
  findAll(@CurrentUser() user: { id: string }) {
    return this.chatService.getUserChats(user.id);
  }

  @Get('order/:orderId')
  @ApiOperation({ summary: 'Obtener todos los chats de un pedido' })
  findByOrder(
    @Param('orderId') orderId: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.chatService.getChatsByOrder(orderId, user.id);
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
