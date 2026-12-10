import { Module } from '@nestjs/common';
import { FotosService } from './fotos.service';

// Tanda Q: los endpoints viven en OrdersController (cliente) y en
// AdminController (moderación); este módulo solo comparte el servicio.
@Module({
  providers: [FotosService],
  exports: [FotosService],
})
export class FotosModule {}
