import { disputeKind, markAll, pointRuleFor } from '../engine/engine';
import { RULES } from '../engine/rules';
import type { CourierEvent, DisputeKind, EvaluateContext, ExcuseId, ExcuseRule } from '../engine/types';
import type { Scenario } from './scenarios';

/**
 * «Не по моей вине».
 *
 * Заявка сама ничего не меняет. Меняет решение по ней, и оно приходит как
 * правка журнала: спорное событие получает пометку с причиной и перестаёт
 * учитываться. Событие остаётся на виду. Движок пересчитывает всё, что от
 * него зависело: балл смены, знаки, надёжность выходов. Ручной правки чисел нет.
 *
 * Причины бывают трёх родов (таблица excuses в правилах). Одни подтверждает
 * система, и только при совпадении со своими данными за этот день. Другие
 * проверяет куратор, и до его решения ничего не меняется. Причина «Заболел»
 * принимается сразу, но приостанавливает планирование новых выходов.
 */

/** Поданная заявка: какое событие и по какой причине. */
export interface Appeal {
  index: number;
  reason: ExcuseId;
}

export interface Disputable {
  /** Позиция события в журнале: по ней заявка и решение находят событие. */
  index: number;
  at: string;
  label: string;
  /** Что оспаривается. От этого зависит, какие причины предлагаются. */
  kind: DisputeKind;
  /** На что событие влияет, словами. */
  effect: string;
  /** Событие уже не учитывается, и вот почему. */
  excused?: ExcuseId;
  /** Пояснение к строке, если событие и так сейчас не учитывается. */
  note?: string;
}

const EFFECT: Record<DisputeKind, string> = {
  slot: 'учитывается в надёжности выходов',
  damage: 'смена этого дня считается с замечанием',
  order: 'смена этого дня считается с замечанием',
};

/**
 * Что курьер может оспорить: пропущенный выход и позднюю отмену, жалобу
 * (кроме жалобы на опоздание, она и так не учитывается) и оценку 1–2.
 * Жалобы и оценки за день инцидента стоят в списке уже снятыми.
 * Худшая оценка недели тоже в списке: если её причина подтвердится,
 * не будет учтена следующая худшая.
 */
export function disputable(events: CourierEvent[], ctx: EvaluateContext = { shiftsBefore: 0 }): Disputable[] {
  const out: Disputable[] = [];
  const marks = markAll(events, RULES, ctx);
  events.forEach((e, index) => {
    const mark = marks[index];
    if (mark.why === 'invalid' || mark.why === 'rest') return;
    const kind = disputeKind(e, RULES);
    if (kind === null) return;
    const row: Disputable = {
      index, at: e.at, kind,
      label: pointRuleFor(e, RULES)?.label ?? e.type,
      effect: e.type === 'rating' ? 'входит в среднюю оценку недели' : EFFECT[kind],
    };
    if (mark.why === 'excused') row.excused = mark.excuse;
    if (mark.why === 'incident') row.excused = 'incident';
    if (mark.why === 'worst') {
      row.effect = 'худшая оценка недели, сейчас не учитывается';
      row.note = 'Если причина подтвердится, не будет учтена и следующая худшая оценка.';
    }
    out.push(row);
  });
  return out;
}

export function excuseRule(id: ExcuseId): ExcuseRule | undefined {
  return RULES.excuses.find((x) => x.id === id);
}

/** Причины, которые предлагаются для этого спора, в порядке показа. */
export function excusesFor(kind: DisputeKind): ExcuseRule[] {
  return RULES.disputes[kind].flatMap((id) => {
    const rule = excuseRule(id);
    return rule ? [rule] : [];
  });
}

/**
 * Что система нашла в своих данных за день события. null: совпадения нет,
 * и причину проверит куратор. Для причины «Инцидент в этот день» данные —
 * сам журнал: в этот день должен быть отмечен инцидент.
 */
export function systemFinds(scenario: Scenario, events: CourierEvent[], index: number, reason: ExcuseId): string | null {
  const at = events[index]?.at;
  if (at === undefined) return null;
  if (reason === 'incident') {
    return events.some((e) => e.type === 'incident' && e.at === at) ? 'в этот день отмечен инцидент' : null;
  }
  return scenario.facts.find((f) => f.at === at && f.excuse === reason)?.found ?? null;
}

/** Сдвиг индексов заявок после удаления события из журнала. */
export function shiftAppeals(appeals: Appeal[], removedIndex: number): Appeal[] {
  return appeals
    .filter((a) => a.index !== removedIndex)
    .map((a) => (a.index > removedIndex ? { ...a, index: a.index - 1 } : a));
}
