import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TiendaController } from './tienda.controller';
import { TiendaContextService } from './tienda-context.service';
import { TiendaGuard } from './tienda.guard';

@Global()
@Module({
  imports: [ConfigModule],
  controllers: [TiendaController],
  providers: [TiendaContextService, TiendaGuard],
  exports: [TiendaGuard, TiendaContextService],
})
export class TiendaModule {}
