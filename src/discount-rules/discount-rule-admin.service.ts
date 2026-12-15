import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  CreateDiscountRuleSetDto,
  ShadowEvaluationQueryDto,
  UpsertDiscountRuleDto,
} from './dto/discount-rule.dto';
import { DiscountComboComponent } from './entities/discount-combo-component.entity';
import { DiscountConfiguration } from './entities/discount-configuration.entity';
import { DiscountRuleSet } from './entities/discount-rule-set.entity';
import { DiscountRuleTier } from './entities/discount-rule-tier.entity';
import { DiscountRule } from './entities/discount-rule.entity';
import { DiscountShadowEvaluation } from './entities/discount-shadow-evaluation.entity';

@Injectable()
export class DiscountRuleAdminService {
  constructor(
    @InjectRepository(DiscountRuleSet, 'back')
    private readonly sets: Repository<DiscountRuleSet>,
    @InjectRepository(DiscountRule, 'back')
    private readonly rules: Repository<DiscountRule>,
    @InjectRepository(DiscountRuleTier, 'back')
    private readonly tiers: Repository<DiscountRuleTier>,
    @InjectRepository(DiscountComboComponent, 'back')
    private readonly components: Repository<DiscountComboComponent>,
    @InjectRepository(DiscountShadowEvaluation, 'back')
    private readonly evaluations: Repository<DiscountShadowEvaluation>,
    @InjectDataSource('back') private readonly back: DataSource,
  ) {}

  listSets() {
    return this.sets.find({ order: { versionNumber: 'DESC' } });
  }

  async getSet(id: number): Promise<DiscountRuleSet> {
    const set = await this.sets.findOne({
      where: { id },
      relations: { rules: { tiers: true, components: true } },
      order: { rules: { id: 'ASC', tiers: { minimumQuantity: 'ASC' } } },
    });
    if (!set) throw new NotFoundException(`Discount rule set ${id} not found`);
    return set;
  }

  async createSet(dto: CreateDiscountRuleSetDto): Promise<DiscountRuleSet> {
    const row = await this.sets
      .createQueryBuilder('set')
      .select('MAX(set.versionNumber)', 'maximum')
      .getRawOne<{ maximum: string | null }>();
    return this.sets.save(
      this.sets.create({
        name: dto.name.trim(),
        status: 'DRAFT',
        versionNumber: Number(row?.maximum ?? 0) + 1,
        publishedAt: null,
      }),
    );
  }

  async cloneSet(id: number): Promise<DiscountRuleSet> {
    const source = await this.getSet(id);
    const target = await this.createSet({ name: `${source.name} (copia)` });
    for (const rule of source.rules) {
      await this.createRule(target.id, {
        name: rule.name,
        kind: rule.kind,
        selector: rule.selector,
        enabled: rule.enabled,
        tiers: rule.tiers.map((tier) => ({
          minimumQuantity: tier.minimumQuantity,
          maximumQuantity: tier.maximumQuantity,
          onlinePercentage: tier.onlinePercentage,
          transferPercentage: tier.transferPercentage,
        })),
        components: rule.components.map((component) => ({
          name: component.name,
          selector: component.selector,
          requiredQuantity: component.requiredQuantity,
        })),
      });
    }
    return this.getSet(target.id);
  }

  async createRule(setId: number, dto: UpsertDiscountRuleDto) {
    await this.requireDraft(setId);
    this.validateRule(dto);
    const rule = this.rules.create({
      ruleSetId: setId,
      name: dto.name.trim(),
      kind: dto.kind,
      selector: dto.kind === 'COMBO' ? null : (dto.selector ?? null),
      enabled: dto.enabled ?? true,
      tiers: dto.tiers.map((tier) => this.tiers.create(tier)),
      components: (dto.components ?? []).map((component) =>
        this.components.create(component),
      ),
    });
    return this.rules.save(rule);
  }

  async updateRule(setId: number, ruleId: number, dto: UpsertDiscountRuleDto) {
    await this.requireDraft(setId);
    this.validateRule(dto);
    const rule = await this.rules.findOne({
      where: { id: ruleId, ruleSetId: setId },
      relations: { tiers: true, components: true },
    });
    if (!rule) throw new NotFoundException(`Discount rule ${ruleId} not found`);
    await this.back.transaction(async (manager) => {
      await manager.delete(DiscountRuleTier, { ruleId });
      await manager.delete(DiscountComboComponent, { ruleId });
      rule.name = dto.name.trim();
      rule.kind = dto.kind;
      rule.selector = dto.kind === 'COMBO' ? null : (dto.selector ?? null);
      rule.enabled = dto.enabled ?? true;
      rule.tiers = dto.tiers.map((tier) =>
        manager.create(DiscountRuleTier, tier),
      );
      rule.components = (dto.components ?? []).map((component) =>
        manager.create(DiscountComboComponent, component),
      );
      await manager.save(rule);
    });
    return this.getRule(ruleId);
  }

  async deleteRule(setId: number, ruleId: number): Promise<void> {
    await this.requireDraft(setId);
    const result = await this.rules.delete({ id: ruleId, ruleSetId: setId });
    if (!result.affected)
      throw new NotFoundException(`Discount rule ${ruleId} not found`);
  }

  async publish(id: number): Promise<DiscountRuleSet> {
    const set = await this.getSet(id);
    if (set.status !== 'DRAFT')
      throw new BadRequestException('Only a draft rule set can be published');
    if (!set.rules.some((rule) => rule.enabled))
      throw new BadRequestException('At least one enabled rule is required');
    set.rules.forEach((rule) => this.validateEntityRule(rule));
    this.validateComboOverlaps(set.rules.filter((rule) => rule.enabled));
    await this.back.transaction(async (manager) => {
      const configuration = await manager
        .getRepository(DiscountConfiguration)
        .createQueryBuilder('configuration')
        .setLock('pessimistic_write')
        .where('configuration.id = :id', { id: 1 })
        .getOne();
      if (!configuration)
        throw new BadRequestException('Discount configuration row is missing');
      if (configuration.publishedRuleSetId) {
        await manager.update(
          DiscountRuleSet,
          { id: configuration.publishedRuleSetId },
          { status: 'ARCHIVED' },
        );
      }
      await manager.update(
        DiscountRuleSet,
        { id },
        { status: 'PUBLISHED', publishedAt: new Date() },
      );
      configuration.publishedRuleSetId = id;
      await manager.save(configuration);
    });
    return this.getSet(id);
  }

  listEvaluations(query: ShadowEvaluationQueryDto) {
    const qb = this.evaluations
      .createQueryBuilder('evaluation')
      .orderBy('evaluation.createdAt', 'DESC')
      .take(query.limit ?? 50);
    if (query.source)
      qb.andWhere('evaluation.source = :source', { source: query.source });
    if (query.status)
      qb.andWhere('evaluation.status = :status', { status: query.status });
    if (query.paymentMethod)
      qb.andWhere('evaluation.paymentMethod = :paymentMethod', {
        paymentMethod: query.paymentMethod,
      });
    if (query.ruleSetId)
      qb.andWhere('evaluation.ruleSetId = :ruleSetId', {
        ruleSetId: query.ruleSetId,
      });
    if (query.from)
      qb.andWhere('evaluation.createdAt >= :from', {
        from: new Date(query.from),
      });
    if (query.to)
      qb.andWhere('evaluation.createdAt <= :to', { to: new Date(query.to) });
    return qb.getMany();
  }

  private async getRule(id: number) {
    return this.rules.findOneOrFail({
      where: { id },
      relations: { tiers: true, components: true },
    });
  }

  private async requireDraft(id: number) {
    const set = await this.sets.findOneBy({ id });
    if (!set) throw new NotFoundException(`Discount rule set ${id} not found`);
    if (set.status !== 'DRAFT')
      throw new BadRequestException(
        'Published and archived rule sets are immutable',
      );
  }

  private validateEntityRule(rule: DiscountRule) {
    this.validateRule({
      name: rule.name,
      kind: rule.kind,
      selector: rule.selector,
      enabled: rule.enabled,
      tiers: rule.tiers,
      components: rule.components,
    });
  }

  private validateRule(dto: UpsertDiscountRuleDto) {
    if (!dto.tiers?.length)
      throw new BadRequestException('A rule requires tiers');
    if (dto.kind === 'COMBO') {
      if ((dto.components?.length ?? 0) < 2)
        throw new BadRequestException(
          'A combo requires at least two components',
        );
    } else if (!dto.selector) {
      throw new BadRequestException('A non-combo rule requires a selector');
    }
    const sorted = [...dto.tiers].sort(
      (a, b) => a.minimumQuantity - b.minimumQuantity,
    );
    for (let index = 0; index < sorted.length; index++) {
      const tier = sorted[index];
      if (tier.onlinePercentage == null && tier.transferPercentage == null)
        throw new BadRequestException(
          'Every tier requires at least one payment percentage',
        );
      if (
        tier.maximumQuantity != null &&
        tier.maximumQuantity < tier.minimumQuantity
      )
        throw new BadRequestException(
          'Tier maximum must be greater than its minimum',
        );
      const previous = sorted[index - 1];
      if (
        previous &&
        (previous.maximumQuantity == null ||
          previous.maximumQuantity >= tier.minimumQuantity)
      )
        throw new BadRequestException('Rule tiers cannot overlap');
    }
  }

  private validateComboOverlaps(rules: DiscountRule[]) {
    const selectors = rules
      .filter((rule) => rule.kind === 'COMBO')
      .flatMap((rule) =>
        rule.components.map((component) => ({
          ruleId: rule.id,
          component: component.name,
          selector: component.selector,
        })),
      );
    for (let left = 0; left < selectors.length; left++) {
      for (let right = left + 1; right < selectors.length; right++) {
        const a = selectors[left];
        const b = selectors[right];
        if (this.selectorsMayOverlap(a.selector, b.selector)) {
          throw new BadRequestException(
            `Combo selectors overlap: rule ${a.ruleId}/${a.component} and rule ${b.ruleId}/${b.component}`,
          );
        }
      }
    }
  }

  private selectorsMayOverlap(
    a: import('./discount-rule.types').DiscountSelector,
    b: import('./discount-rule.types').DiscountSelector,
  ): boolean {
    const normalize = (value?: string | null) =>
      (value ?? '').trim().toUpperCase();
    if (
      a.category &&
      b.category &&
      normalize(a.category) !== normalize(b.category)
    )
      return false;
    const clausesA = a.anyOf?.length ? a.anyOf : [{}];
    const clausesB = b.anyOf?.length ? b.anyOf : [{}];
    return clausesA.some((left) =>
      clausesB.some((right) => {
        const disjoint = (one?: string[], two?: string[]) =>
          one?.length && two?.length
            ? !one.some((value) =>
                two.some((other) => normalize(value) === normalize(other)),
              )
            : false;
        if (
          disjoint(left.skus, right.skus) ||
          disjoint(left.parentSkus, right.parentSkus)
        )
          return false;
        if (
          left.netWeightGrams !== undefined &&
          right.netWeightGrams !== undefined &&
          left.netWeightGrams !== right.netWeightGrams
        )
          return false;
        for (const [name, value] of Object.entries(left.attributes ?? {})) {
          const other = Object.entries(right.attributes ?? {}).find(
            ([key]) => normalize(key) === normalize(name),
          )?.[1];
          if (other !== undefined && normalize(other) !== normalize(value))
            return false;
        }
        return true;
      }),
    );
  }
}
