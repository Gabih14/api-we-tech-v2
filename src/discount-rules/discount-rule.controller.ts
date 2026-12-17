import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { AuthType } from '../common/decorators/auth-type.decorator';
import { DiscountRuleAdminService } from './discount-rule-admin.service';
import {
  CreateDiscountRuleSetDto,
  ShadowEvaluationQueryDto,
  UpsertDiscountRuleDto,
} from './dto/discount-rule.dto';

@Controller('admin/discount-rule-sets')
@UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
export class DiscountRuleController {
  constructor(private readonly admin: DiscountRuleAdminService) {}

  @Get()
  @AuthType('read')
  list() {
    return this.admin.listSets();
  }

  @Post()
  @AuthType('write')
  create(@Body() dto: CreateDiscountRuleSetDto) {
    return this.admin.createSet(dto);
  }

  @Get(':id')
  @AuthType('read')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.admin.getSet(id);
  }

  @Post(':id/clone')
  @AuthType('write')
  clone(@Param('id', ParseIntPipe) id: number) {
    return this.admin.cloneSet(id);
  }

  @Post(':id/rules')
  @AuthType('write')
  createRule(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpsertDiscountRuleDto,
  ) {
    return this.admin.createRule(id, dto);
  }

  @Patch(':id/rules/:ruleId')
  @AuthType('write')
  updateRule(
    @Param('id', ParseIntPipe) id: number,
    @Param('ruleId', ParseIntPipe) ruleId: number,
    @Body() dto: UpsertDiscountRuleDto,
  ) {
    return this.admin.updateRule(id, ruleId, dto);
  }

  @Delete(':id/rules/:ruleId')
  @AuthType('write')
  async deleteRule(
    @Param('id', ParseIntPipe) id: number,
    @Param('ruleId', ParseIntPipe) ruleId: number,
  ) {
    await this.admin.deleteRule(id, ruleId);
    return { deleted: true };
  }

  @Post(':id/publish')
  @AuthType('write')
  publish(@Param('id', ParseIntPipe) id: number) {
    return this.admin.publish(id);
  }
}

@Controller('admin/discount-shadow-evaluations')
@UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
export class DiscountShadowEvaluationController {
  constructor(private readonly admin: DiscountRuleAdminService) {}

  @Get()
  @AuthType('read')
  list(@Query() query: ShadowEvaluationQueryDto) {
    return this.admin.listEvaluations(query);
  }
}
