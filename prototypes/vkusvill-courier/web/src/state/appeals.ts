import { forgivenRating, isExcused, pointRuleFor } from '../engine/engine';
import { RULES } from '../engine/rules';
import type { CourierEvent, ExcuseId, ExcuseRule } from '../engine/types';

/**
 * Обжалование.
 *
 * Принципиально: заявка НЕ влияет на баллы. Влияет решение по ней — и оно
 * приходит как правка журнала: спорное событие получает пометку «не по моей
 * вине» и перестаёт считаться. Само событие остаётся на виду — с причиной.
 * Движок пересчитывает всё, что от него зависело: балл, знаки, надёжность
 * слотов. Никакой ручной коррекции цифр не существует в принципе —
 * поэтому не бывает и «забыли поправить рейтинг после удовлетворённой жалобы».
 *
 * Причин два рода (таблица excuses в правилах): те, что подтверждает сама
 * система — применяются сразу, без заявки; и те, что проверяет управляющий —
 * до его решения ничего не меняется.
 *
 * Закон о платформенной экономике (289-ФЗ) обязывает платформы-посредники
 * рассматривать такие обращения. К ритейлеру с собственной доставкой он,
 * по всей видимости, напрямую не применяется — здесь это добровольный
 * стандарт: ошибку, которую нельзя оспорить, курьер читает как произвол.
 */

/** Поданная заявка: какое событие и по какой причине. */
export interface Appeal {
  index: number;
  reason: ExcuseId;
}

export interface Disputable {
  /** Позиция события в журнале — по ней заявка и решение находят событие. */
  index: number;
  at: string;
  label: string;
  delta: number;
  /** Спор о слоте или о заказе: от этого зависит, какие причины предлагаются. */
  scope: 'slot' | 'order';
  /** На что событие влияет — словами, как это увидит курьер. */
  effect: string;
  /** Уже не учтено — и почему. */
  excused?: ExcuseId;
}

/**
 * Что курьер может оспорить: всё, что идёт ему в минус. Неявка и поздний
 * отказ от слота — в надёжность; жалобы и оценки 1–2 — в балл. Жалобы на
 * опоздание и худшей оценки недели здесь нет: они и так не считаются.
 */
export function disputable(events: CourierEvent[]): Disputable[] {
  const out: Disputable[] = [];
  const forgiven = forgivenRating(events, RULES);
  events.forEach((e, index) => {
    const slot = e.type === 'slot_missed' && (!e.warnedAhead || e.late === true);
    const order = (e.type === 'complaint' && e.kind !== 'late')
      || (e.type === 'rating' && e.stars <= 2 && index !== forgiven);
    if (!slot && !order) return;
    const rule = pointRuleFor(e, RULES);
    const delta = rule?.add ?? 0;
    out.push({
      index, at: e.at, label: rule?.label ?? e.type, delta,
      scope: slot ? 'slot' : 'order',
      effect: slot ? 'учитывается в надёжности выходов' : `${delta > 0 ? '+' : ''}${delta} к баллу`,
      excused: isExcused(e) ? (e as { excused?: ExcuseId }).excused : undefined,
    });
  });
  return out;
}

export function excuseRule(id: ExcuseId): ExcuseRule | undefined {
  return RULES.excuses.find((x) => x.id === id);
}

/** Причины, применимые к спору: «клиент не открыл» к неявке на слот не относится. */
export function excusesFor(scope: 'slot' | 'order'): ExcuseRule[] {
  return RULES.excuses.filter((x) => !x.scope || x.scope === scope);
}

/** Сдвиг индексов заявок после удаления события из журнала. */
export function shiftAppeals(appeals: Appeal[], removedIndex: number): Appeal[] {
  return appeals
    .filter((a) => a.index !== removedIndex)
    .map((a) => (a.index > removedIndex ? { ...a, index: a.index - 1 } : a));
}
