import { disputeKind, excuseOf, markAll, pointRuleFor } from '../engine/engine';
import { RULES } from '../engine/rules';
import type { CourierEvent, DisputeKind, EvaluateContext, ExcuseId, ExcuseRule } from '../engine/types';
import type { QueueSample, Scenario } from './scenarios';

/**
 * «Не по моей вине».
 *
 * Заявка сама ничего не меняет. Меняет решение по ней, и оно приходит как
 * правка журнала: спорное событие получает пометку с причиной и перестаёт
 * учитываться. Событие остаётся на виду. Движок пересчитывает всё, что от
 * него зависело: балл смены, знаки, надёжность выходов. Ручной правки чисел нет.
 *
 * Причины бывают трёх родов (таблица excuses в правилах). Одни подтверждает
 * система, и только при совпадении со своими данными за этот день: без
 * совпадения заявка уходит куратору. Другие сразу проверяет куратор.
 * Причина «Болею» принимается без проверки, но приостанавливает
 * планирование новых выходов. Куратор может согласиться или отказать,
 * отказ бывает только с письменной причиной.
 */

/** pending: ждёт куратора; approved: событие не учитывается; declined: куратор отказал, событие учитывается. */
export type AppealStatus = 'pending' | 'approved' | 'declined';

/** Кто принял решение: система по своим данным, куратор или само правило (причина «Болею»). */
export type AppealBy = 'system' | 'curator' | 'rule';

/** Заявка курьера: какое событие, по какой причине и чем она закончилась. */
export interface Appeal {
  /** Позиция события в журнале. */
  index: number;
  reason: ExcuseId;
  /** Пояснение курьера. У причины «Другое» оно обязательно. */
  note?: string;
  status: AppealStatus;
  /** Кто решает или уже решил. */
  by: AppealBy;
  /** Что система нашла в своих данных: для строки «Подтверждено: …». */
  found?: string;
  /** Чего система не нашла, после чего заявка ушла куратору: для строки «Система не нашла …». */
  missed?: string;
  /** Письменная причина отказа. */
  reply?: string;
  /** Порядковый номер решения куратора в этом показе. По нему видно, какие решения курьер ещё не видел. */
  decided?: number;
}

/** Наибольшая длина пояснения курьера и причины отказа. */
export const NOTE_MAX = 200;

/** Готовые причины отказа для куратора. Свою причину он тоже может написать. */
export const DECLINE_TEMPLATES = [
  'В записи сборки заказ упакован без замечаний.',
  'В чате заказа нет сообщения, что клиент не открыл дверь.',
  'В журнале расписания этот выход не менялся.',
  'Запись о закрытии смены подтверждена фотографией.',
];

/** Текст пояснения или отказа: без пробелов по краям и не длиннее NOTE_MAX. null: текста нет или он слишком длинный. */
export function cleanNote(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return trimmed.length > 0 && trimmed.length <= NOTE_MAX ? trimmed : null;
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
  store: 'смена этого дня считается с замечанием',
};

/**
 * Что курьер может оспорить: пропущенный выход и позднюю отмену, жалобу
 * (кроме жалобы на опоздание, она и так не учитывается), оценку 1–2,
 * замечание магазина при закрытии смены и запись «тара сдана не вся».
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
      effect: e.type === 'rating' ? 'входит в среднюю оценку недели'
        : e.type === 'tare_returned' ? 'за тару в эту смену нет баллов' : EFFECT[kind],
    };
    // Снятая запись магазина остаётся в счёте исправленной, поэтому причина читается с самого события
    if (kind === 'store') {
      const excuse = excuseOf(e, RULES);
      if (excuse) row.excused = excuse;
    }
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

/* ─────────────────────────── ОЧЕРЕДЬ КУРАТОРА ─────────────────────────── */

/** Решение куратора по заявке другого курьера из очереди-примера. */
export interface QueueDecision {
  ok: boolean;
  reply?: string;
}

/** Строка очереди куратора: заявка курьера из показа или заявка-пример другого курьера. */
export interface QueueItem {
  /** «own:<позиция события>» у заявки курьера из показа, id примера у остальных. */
  id: string;
  /** Заявку подал курьер, чей телефон сейчас на экране. */
  own: boolean;
  who: string;
  label: string;
  at: string;
  reason: ExcuseId;
  reasonLabel: string;
  note?: string;
  /** Чего система не нашла, прежде чем передать заявку куратору. */
  missed?: string;
  /** Сколько дней заявка ждёт ответа. */
  waitDays: number;
  status: AppealStatus;
  reply?: string;
}

/** Счётчики обращений магазина за месяц. Меняются от действий в показе. */
export interface AppealStats {
  /** Обращений за месяц. */
  month: number;
  /** Решено в пользу курьера. */
  upheld: number;
  /** Сколько обращений получили ответ. */
  answered: number;
  /** Средний срок ответа в днях. */
  avgDays: number;
  /** Он же для экрана: «1,9». */
  avgText: string;
}

const OWN = 'own:';

/** Номер заявки курьера в очереди куратора. */
export const ownQueueId = (index: number): string => `${OWN}${index}`;

/** Позиция события по номеру заявки курьера в очереди. null: это заявка-пример. */
export function ownQueueIndex(id: string): number | null {
  if (!id.startsWith(OWN)) return null;
  const index = Number(id.slice(OWN.length));
  return Number.isInteger(index) && index >= 0 ? index : null;
}

/**
 * Очередь куратора. Заявки курьера из показа стоят первыми, новые сверху,
 * за ними заявки-примеры других курьеров. Решённые остаются в списке со статусом.
 */
export function buildQueue(
  who: string, appeals: Appeal[], rows: Disputable[],
  samples: QueueSample[], decisions: Record<string, QueueDecision>,
): QueueItem[] {
  const label = (id: ExcuseId): string => excuseRule(id)?.label ?? id;
  const own: QueueItem[] = [];
  for (const a of appeals) {
    if (a.by !== 'curator') continue;
    const row = rows.find((r) => r.index === a.index);
    if (!row) continue;
    own.unshift({
      id: ownQueueId(a.index), own: true, who, label: row.label, at: row.at,
      reason: a.reason, reasonLabel: label(a.reason), waitDays: 0, status: a.status,
      ...(a.note !== undefined ? { note: a.note } : {}),
      ...(a.missed !== undefined ? { missed: a.missed } : {}),
      ...(a.reply !== undefined ? { reply: a.reply } : {}),
    });
  }
  const other: QueueItem[] = samples.map((q) => {
    const d = decisions[q.id];
    return {
      id: q.id, own: false, who: q.who, label: q.label, at: q.at,
      reason: q.reason, reasonLabel: label(q.reason), note: q.note, waitDays: q.waitDays,
      status: d === undefined ? 'pending' : d.ok ? 'approved' : 'declined',
      ...(d?.reply !== undefined ? { reply: d.reply } : {}),
    };
  });
  return [...own, ...other];
}

/**
 * Счётчики обращений: пример к началу показа плюс всё, что сделано в показе.
 * Заявка курьера из показа прибавляет обращение. Любое решение прибавляет ответ:
 * заявке курьера отвечают в день подачи, заявка-пример ждала свои дни.
 */
export function appealStats(
  base: { month: number; answered: number; upheld: number; answerDays: number },
  queue: QueueItem[],
): AppealStats {
  const own = queue.filter((q) => q.own);
  const decided = queue.filter((q) => q.status !== 'pending');
  const answered = base.answered + decided.length;
  const days = base.answerDays + decided.reduce((sum, q) => sum + q.waitDays, 0);
  const avgDays = answered > 0 ? Math.round((days / answered) * 10) / 10 : 0;
  return {
    month: base.month + own.length,
    upheld: base.upheld + decided.filter((q) => q.status === 'approved').length,
    answered,
    avgDays,
    avgText: avgDays.toFixed(1).replace('.', ','),
  };
}
