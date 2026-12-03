import { Body, Controller, Delete, Param, Patch, Post } from '@nestjs/common';
import { CreateStkItemDto } from '../stk-item/dto/create-stk-item.dto';
import { UpdateStkItemDto } from '../stk-item/dto/update-stk-item.dto';
import { StkItemService } from '../stk-item/stk-item.service';

@Controller('stk-item')
export class StkItemWriteController {
  constructor(private readonly stkItemService: StkItemService) {}

  @Post()
  create(@Body() createStkItemDto: CreateStkItemDto) {
    return this.stkItemService.create(createStkItemDto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateStkItemDto: UpdateStkItemDto) {
    return this.stkItemService.update(id, updateStkItemDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.stkItemService.remove(id);
  }
}
