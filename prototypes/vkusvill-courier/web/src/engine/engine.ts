import { DAY_ORDER, dayAfter, dayIndex, isDay, onDay } from './days';
import { summarize } from './summary';
import { count, fill, floorPct, fmtHours, low, plural } from './text';
import type {
  AccessState, BadgeCarry, BadgeRule, BadgeState, BucketId, CounterId, CourierEvent,
  DisputeKind, EvaluateContext, ExcuseId, FeedEntry, LeagueState, LevelState, LoadState,
  Match, Nudge, PointRule, Praise, RulesConfig, ShiftScore, Snapshot, StoreGoal, Third,
} from './types';

/* ─────────────────────────── СОБЫТИЯ ─────────────────────────── */

/** Совпадает ли событие с образцом. Пустой образец совпадает со всем. */
function matches(event: CourierEvent, on: string, match?: Match): boolean {
  if (event.type !== on) return false;
  if (!match) return true;
  const bag = event as unknown as Record<string, unknown>;
  return Object.keys(match).every((k) => bag[k] === match[k]);
}

/** Строка таблицы баллов, под которую подходит событие. */
export function pointRuleFor(event: CourierEvent, rules: RulesConfig): PointRule | undefined {
  return rules.points.find((r) => matches(event, r.on, r.match));
}

/** У события стоит пометка «не по моей вине». Подходит ли причина к событию, решает excuseOf. */
export function isExcused(event: CourierEvent): boolean {
  return typeof (event as { excused?: unknown }).excused === 'string';
}

/** Что в событии можно оспорить. null: оспаривать нечего. */
export function disputeKind(event: CourierEvent, rules: RulesConfig): DisputeKind | null {
  switch (event.type) {
    case 'complaint': return event.kind === 'damage' ? 'damage' : event.kind === 'other' ? 'order' : null;
    case 'rating': return event.stars <= rules.ratings.disputableUpTo ? 'order' : null;
    case 'slot_missed': return !event.warnedAhead || event.late === true ? 'slot' : null;
    // Запись магазина: замечание при закрытии смены и тара, сданная не вся
    case 'shift_closed': return event.clean ? null : 'store';
    case 'tare_returned': return event.all ? null : 'store';
    default: return null;
  }
}

/**
 * Причина «не по моей вине», если она стоит у события и по правилам к нему
 * подходит. Болезнь объясняет пропущенный выход, но не жалобу на повреждение:
 * неподходящая пометка не действует, событие считается как обычно.
 */
export function excuseOf(event: CourierEvent, rules: RulesConfig): ExcuseId | null {
  const id = (event as { excused?: unknown }).excused;
  if (typeof id !== 'string') return null;
  const kind = disputeKind(event, rules);
  if (kind === null) return null;
  return rules.disputes[kind].includes(id as ExcuseId) ? (id as ExcuseId) : null;
}

/**
 * Запись магазина, которую сняли по заявке, читается как исправленная:
 * смена снова без замечания, тара засчитана. Событие остаётся в журнале
 * с пометкой, поэтому лента может сказать, что запись исправлена.
 */
export function effective(event: CourierEvent, rules: RulesConfig): CourierEvent {
  if (!isValidEvent(event) || excuseOf(event, rules) === null) return event;
  if (event.type === 'shift_closed' && !event.clean) return { ...event, clean: true };
  if (event.type === 'tare_returned' && !event.all) return { ...event, all: true };
  return event;
}

const COMPLAINT_KINDS = ['damage', 'late', 'other'];

/**
 * Проверка входного события. Журнал приходит извне (в прототипе из localStorage),
 * поэтому событие без дня недели, с оценкой вне 1–5 или с пропущенным полем
 * движок не считает вовсе.
 */
export function isValidEvent(event: unknown): event is CourierEvent {
  if (!event || typeof event !== 'object') return false;
  const e = event as Record<string, unknown>;
  if (!isDay(e.at)) return false;
  switch (e.type) {
    case 'shift_closed': return typeof e.clean === 'boolean';
    case 'rating': return typeof e.stars === 'number' && Number.isInteger(e.stars) && e.stars >= 1 && e.stars <= 5;
    case 'tare_returned': return typeof e.all === 'boolean';
    case 'slot_missed': return typeof e.warnedAhead === 'boolean' && (e.late === undefined || typeof e.late === 'boolean');
    case 'complaint': return typeof e.kind === 'string' && COMPLAINT_KINDS.includes(e.kind);
    case 'kudos': return typeof e.from === 'string' && typeof e.text === 'string';
    case 'training': return typeof e.topic === 'string' && (e.course === undefined || typeof e.course === 'boolean');
    case 'delivery': case 'slot_attended': case 'slot_handed': case 'incident':
    case 'mentored': case 'helped': case 'pdd_test': case 'client_thanks':
      return true;
    default: return false;
  }
}

/** Длина смены в часах: от 0 до 24. Если в событии её нет, берётся длина из правил. */
function hoursOf(event: Extract<CourierEvent, { type: 'shift_closed' }>, rules: RulesConfig): number {
  const h = event.hours;
  if (typeof h !== 'number' || !Number.isFinite(h)) return rules.load.shiftHours;
  return Math.max(0, Math.min(24, h));
}

const wholeOrZero = (n: unknown): number =>
  (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/* ─────────────────────────── ЧТО УЧИТЫВАЕТСЯ ─────────────────────────── */

/**
 * Почему событие не учитывается:
 * invalid: не прошло проверку; excused: «не по моей вине»; incident: день инцидента;
 * worst: худшая оценка недели; repeat: вторая отметка о том же за день;
 * rest: поздняя отмена после рабочих дней подряд, она бесплатная.
 */
export type Why = 'invalid' | 'excused' | 'incident' | 'worst' | 'repeat' | 'rest';

/** Учитывается ли событие, а если нет, то почему. */
export interface Mark {
  counted: boolean;
  why?: Why;
  /** Причина «не по моей вине», если событие не учтено из-за неё. */
  excuse?: ExcuseId;
}

/** Рабочие дни журнала: номера дней, в которые была закрытая смена или доставка. */
function workedDays(events: CourierEvent[], marks: Mark[]): Set<number> {
  const out = new Set<number>();
  events.forEach((e, i) => {
    if (marks[i].counted && (e.type === 'shift_closed' || e.type === 'delivery')) out.add(dayIndex(e.at));
  });
  return out;
}

/** Рабочих дней подряд, считая назад от дня last. Серия, дошедшая до понедельника, продолжает серию до журнала. */
function streakUpTo(last: number, worked: Set<number>, before: number): number {
  let n = 0;
  let d = last;
  while (d >= 0 && worked.has(d)) { n++; d--; }
  return d < 0 ? n + before : n;
}

/**
 * Один проход, который решает про каждое событие, учитывается оно или нет.
 * Все остальные расчёты смотрят сюда, поэтому балл, счётчики, знаки и лента
 * не могут разойтись в том, что считать.
 */
export function markAll(events: CourierEvent[], rules: RulesConfig, ctx: EvaluateContext): Mark[] {
  const marks: Mark[] = events.map((e) => (isValidEvent(e) ? { counted: true } : { counted: false, why: 'invalid' }));

  const incidentDays = new Set<string>();
  events.forEach((e, i) => { if (marks[i].counted && e.type === 'incident') incidentDays.add(e.at); });

  const closed = new Set<string>();
  const tared = new Set<string>();
  events.forEach((e, i) => {
    if (!marks[i].counted) return;
    // Снятая запись магазина остаётся в счёте исправленной (см. effective)
    const excuse = disputeKind(e, rules) === 'store' ? null : excuseOf(e, rules);
    if (excuse) { marks[i] = { counted: false, why: 'excused', excuse }; return; }
    // Инцидент ни на что не влияет: жалобы и низкие оценки этого дня снимаются без заявки
    const covered = (e.type === 'complaint' && e.kind !== 'late')
      || (e.type === 'rating' && e.stars < rules.ratings.lowBelow);
    if (covered && incidentDays.has(e.at)) { marks[i] = { counted: false, why: 'incident' }; return; }
    // Смена и тара за день учитываются один раз, по первой отметке
    const seen = e.type === 'shift_closed' ? closed : e.type === 'tare_returned' ? tared : null;
    if (seen) {
      if (seen.has(e.at)) marks[i] = { counted: false, why: 'repeat' };
      else seen.add(e.at);
    }
  });

  if (rules.load.freeCancelAfterRest) {
    const worked = workedDays(events, marks);
    const before = wholeOrZero(ctx.workedInRowBefore);
    events.forEach((e, i) => {
      if (!marks[i].counted || e.type !== 'slot_missed' || !e.warnedAhead || e.late !== true) return;
      if (streakUpTo(dayIndex(e.at) - 1, worked, before) >= rules.load.restAfterDays) {
        marks[i] = { counted: false, why: 'rest' };
      }
    });
  }

  // Худшая оценка недели не учитывается: одна злая единица не должна определять неделю
  let worst = rules.ratings.dropWorstBelow;
  let worstIndex = -1;
  events.forEach((e, i) => {
    if (marks[i].counted && e.type === 'rating' && e.stars < worst) {
      worst = e.stars;
      worstIndex = i;
    }
  });
  if (worstIndex !== -1) marks[worstIndex] = { counted: false, why: 'worst' };

  return marks;
}

/* ─────────────────────────── БАЛЛ СМЕНЫ ─────────────────────────── */

interface Tally {
  shifts: ShiftScore[];
  /** Фактический вклад каждого события журнала в сумму недели. */
  gain: number[];
  buckets: Record<BucketId, number>;
  weekPoints: number;
  shiftScore: number;
}

/** Строка таблицы для закрытой смены: без замечаний или с замечанием. */
function shiftRule(at: string, clean: boolean, rules: RulesConfig): PointRule | undefined {
  return pointRuleFor({ type: 'shift_closed', at, clean }, rules);
}

/**
 * Балл считается по закрытым сменам. Смена с замечанием — это замечание
 * магазина при закрытии или хотя бы одна учтённая жалоба за этот день.
 * Оценки ограничены потолком за смену. События дня без закрытой смены
 * в балл не входят.
 */
function scoreShifts(events: CourierEvent[], marks: Mark[], rules: RulesConfig): Tally {
  const gain = new Array<number>(events.length).fill(0);
  const days = new Map<string, { index: number; store: boolean; complaint: boolean; hours: number; ratings: number; tare: number }>();

  events.forEach((e, i) => {
    if (marks[i].counted && e.type === 'shift_closed') {
      days.set(e.at, { index: i, store: !e.clean, complaint: false, hours: hoursOf(e, rules), ratings: 0, tare: 0 });
    }
  });

  events.forEach((e, i) => {
    if (!marks[i].counted) return;
    const day = days.get(e.at);
    if (!day) return;
    if (e.type === 'complaint' && e.kind !== 'late') day.complaint = true;
    const rule = pointRuleFor(e, rules);
    if (e.type === 'rating' && rule?.bucket === 'ratings') {
      const add = Math.max(0, Math.min(rule.add, rules.score.ratingCap - day.ratings));
      gain[i] = add;
      day.ratings += add;
    }
    if (e.type === 'tare_returned' && rule?.bucket === 'tare') {
      gain[i] = rule.add;
      day.tare = rule.add;
    }
  });

  const shifts: ShiftScore[] = [];
  for (const [at, day] of days) {
    const remark = day.store ? 'store' : day.complaint ? 'complaint' : null;
    const base = shiftRule(at, remark === null, rules)?.add ?? 0;
    gain[day.index] = base;
    shifts.push({ at, base, ratings: day.ratings, tare: day.tare, total: base + day.ratings + day.tare, remark, hours: day.hours });
  }
  shifts.sort((a, b) => dayIndex(a.at) - dayIndex(b.at));

  const buckets: Record<BucketId, number> = { shifts: 0, ratings: 0, tare: 0 };
  for (const s of shifts) {
    buckets.shifts += s.base;
    buckets.ratings += s.ratings;
    buckets.tare += s.tare;
  }
  const weekPoints = buckets.shifts + buckets.ratings + buckets.tare;
  const shiftScore = shifts.length > 0 ? Math.round(weekPoints / shifts.length) : 0;

  return { shifts, gain, buckets, weekPoints, shiftScore };
}

/* ─────────────────────────── СЧЁТЧИКИ ─────────────────────────── */

function countAll(
  events: CourierEvent[], marks: Mark[], tally: Tally, rules: RulesConfig, ctx: EvaluateContext,
): Record<CounterId, number> {
  const c: Record<CounterId, number> = {
    missedSlots: 0, lateCancels: 0, attendedSlots: 0, damageComplaints: 0, otherComplaints: 0,
    incidents: 0, lowRatings: 0, deliveries: 0, cleanDeliveries: 0, shifts: 0, cleanShifts: 0,
    totalShifts: 0, hours: 0, excused: 0, autoExcused: 0, kudos: 0,
  };
  events.forEach((e, i) => {
    const mark = marks[i];
    if (mark.why === 'excused') c.excused++;
    if (mark.why === 'incident') c.autoExcused++;
    if (!mark.counted) return;
    switch (e.type) {
      case 'slot_missed':
        if (!e.warnedAhead) c.missedSlots++;
        else if (e.late === true) c.lateCancels++;
        break;
      case 'slot_attended': c.attendedSlots++; break;
      case 'complaint':
        if (e.kind === 'damage') c.damageComplaints++;
        else if (e.kind === 'other') c.otherComplaints++;
        break;
      case 'incident': c.incidents++; break;
      case 'rating': if (e.stars <= rules.ratings.disputableUpTo) c.lowRatings++; break;
      case 'delivery': c.deliveries++; break;
      case 'kudos': c.kudos++; break;
    }
  });
  c.shifts = tally.shifts.length;
  c.cleanShifts = tally.shifts.filter((s) => s.remark === null).length;
  c.hours = tally.shifts.reduce((sum, s) => sum + s.hours, 0);
  // Доставка без жалоб — та, на которую нет учтённой жалобы. Снятая жалоба возвращает её сама.
  c.cleanDeliveries = Math.max(0, c.deliveries - c.damageComplaints);
  c.totalShifts = wholeOrZero(ctx.shiftsBefore) + c.shifts;
  return c;
}

/* ─────────────────────────── УРОВЕНЬ ─────────────────────────── */

/** Уровень по стажу: последний, порог входа которого уже пройден. */
function levelOf(totalShifts: number, rules: RulesConfig): LevelState {
  let idx = 0;
  rules.levels.forEach((l, i) => { if (totalShifts >= l.from) idx = i; });
  const current = rules.levels[idx];
  const next = rules.levels[idx + 1] ?? null;
  if (!next) return { current, next: null, done: totalShifts, need: null, left: null, pct: 100 };
  return {
    current, next, done: totalShifts, need: next.from, left: next.from - totalShifts,
    pct: Math.min(99, floorPct(totalShifts, next.from)),
  };
}

/** Сколько смен длится режим новичка: порог входа на второй уровень. */
const rookieShiftsOf = (rules: RulesConfig): number => rules.levels[1]?.from ?? 0;

/* ─────────────────────────── ЗНАКИ ─────────────────────────── */

/**
 * Знаки не обнуляются. Накопительный знак растёт. Знак с окном считает
 * удачные события среди последних size: замечание занимает в окне одно
 * место и со временем выходит из него. Полученный знак остаётся, даже
 * если окно потом испортилось: это хранит контекст и сам проход.
 */
function badgeState(rule: BadgeRule, events: CourierEvent[], carry: BadgeCarry | undefined): BadgeState {
  const before = wholeOrZero(carry?.done);
  const tiers = rule.tiers ?? [];
  const values: Record<string, number> = { need: rule.need, size: rule.window?.size ?? rule.need };
  tiers.forEach((t, i) => { values[`tier${i + 1}`] = t; });
  const base = { id: rule.id, name: rule.name, icon: rule.icon, how: fill(rule.how, values), need: rule.need };

  let earned = carry?.earned === true || (!rule.window && before >= rule.need);
  let total = Math.max(wholeOrZero(carry?.total), before);
  let reached = wholeOrZero(carry?.tier);
  const climb = (): void => {
    if (!earned) return;
    reached = Math.max(reached, 1 + tiers.filter((t) => total >= t).length);
  };

  let done: number;
  let misses = 0;
  climb();

  if (!rule.window) {
    done = before;
    for (const e of events) {
      if (!matches(e, rule.counts.on, rule.counts.match)) continue;
      done++;
      total++;
      if (done >= rule.need) earned = true;
      climb();
    }
  } else {
    const { size } = rule.window;
    const missRules = rule.window.misses ?? [];
    const spoilRules = rule.window.spoils ?? [];
    // Окно к началу журнала: сначала старые замечания, потом удачные события
    const win: boolean[] = [
      ...new Array<boolean>(wholeOrZero(carry?.misses)).fill(false),
      ...new Array<boolean>(before).fill(true),
    ].slice(-size);
    let hits = win.filter(Boolean).length;
    if (hits >= rule.need) earned = true;
    climb();

    for (const e of events) {
      if (matches(e, rule.counts.on, rule.counts.match)) {
        win.push(true);
        hits++;
        total++;
      } else if (missRules.some((m) => matches(e, m.on, m.match))) {
        win.push(false);
      } else if (spoilRules.some((m) => matches(e, m.on, m.match))) {
        // Жалоба относится к уже сделанной доставке: последний удачный шаг становится замечанием
        const at = win.lastIndexOf(true);
        if (at === -1) continue;
        win[at] = false;
        hits--;
        total = Math.max(0, total - 1);
      } else {
        continue;
      }
      if (win.length > size && win.shift()) hits--;
      if (hits >= rule.need) earned = true;
      climb();
    }
    done = hits;
    misses = win.length - hits;
  }

  const state: BadgeState = { ...base, done: Math.min(done, rule.need), earned, misses };
  if (tiers.length > 0) {
    const steps = [rule.need, ...tiers];
    state.tier = { reached, of: steps.length, total, next: reached < steps.length ? steps[reached] : null };
  }
  return state;
}

/**
 * Знаки первых смен набираются, пока курьер новичок. Возвращает, сколько
 * событий журнала приходится на это время: до закрытия последней смены новичка включительно.
 */
function rookieSpan(events: CourierEvent[], marks: Mark[], rules: RulesConfig, ctx: EvaluateContext): number {
  const limit = rookieShiftsOf(rules);
  let total = wholeOrZero(ctx.shiftsBefore);
  if (total >= limit) return 0;
  for (let i = 0; i < events.length; i++) {
    if (marks[i].counted && events[i].type === 'shift_closed' && ++total >= limit) return i + 1;
  }
  return events.length;
}

function badgesOf(
  events: CourierEvent[], marks: Mark[], isRookie: boolean, rules: RulesConfig, ctx: EvaluateContext,
): { badges: BadgeState[]; earlyBadges: BadgeState[] } {
  const live = events.filter((_, i) => marks[i].counted);
  const span = rookieSpan(events, marks, rules, ctx);
  const early = events.slice(0, span).filter((_, i) => marks[i].counted);
  const mainIds = new Set(rules.badges.map((b) => b.id));

  const main = rules.badges.map((r) => badgeState(r, live, ctx.badgesBefore?.[r.id]));
  // Знак с тем же id, что в основном наборе, — тот же знак и считается по всему журналу
  const rookie = rules.rookieBadges.map((r) => (mainIds.has(r.id)
    ? main.find((b) => b.id === r.id)!
    : badgeState(r, early, ctx.badgesBefore?.[r.id])));

  if (isRookie) {
    const rookieIds = new Set(rules.rookieBadges.map((b) => b.id));
    return { badges: [...rookie, ...main.filter((b) => b.earned && !rookieIds.has(b.id))], earlyBadges: [] };
  }
  return { badges: main, earlyBadges: rookie.filter((b) => b.earned && !mainIds.has(b.id)) };
}

/* ─────────────────────────── РАННЕЕ ПЛАНИРОВАНИЕ ─────────────────────────── */

/**
 * Считается одно: вышел ли курьер на выход, который сам запланировал.
 * Отмена вовремя не учитывается, отмена позже срока — половина пропуска,
 * переданный коллеге выход в запланированные не входит. Порог один для всех.
 * Один пропуск за окно раннее планирование не останавливает: это запасной пропуск.
 */
function accessOf(
  events: CourierEvent[], marks: Mark[], counters: Record<CounterId, number>, isRookie: boolean,
  today: string, rules: RulesConfig, ctx: EvaluateContext,
): AccessState {
  const r = rules.reliability;
  const rookieShifts = rookieShiftsOf(rules);
  const before = ctx.slotsBefore ?? { booked: 0, kept: 0 };
  const bookedBefore = Math.max(0, Number.isFinite(before.booked) ? before.booked : 0);
  const keptBefore = Math.max(0, Math.min(bookedBefore, Number.isFinite(before.kept) ? before.kept : 0));

  const booked = bookedBefore + counters.attendedSlots + counters.lateCancels + counters.missedSlots;
  const kept = keptBefore + counters.attendedSlots + counters.lateCancels * (1 - r.lateCancelWeight);
  const pct = booked > 0 ? floorPct(kept, booked) : null;
  // Сравнение в целых числах: на плавающей точке граница порога ошибается
  const below = booked > 0 && kept * 100 < r.thresholdPct * booked;
  const toRecover = below ? Math.ceil((r.thresholdPct * booked - kept * 100) / (100 - r.thresholdPct)) : 0;

  const missed = booked - kept;
  const spareLeft = Math.max(0, r.spareMisses - missed);
  const weeks = count(r.windowWeeks, 'неделю', 'недели', 'недель');
  const spare = {
    total: r.spareMisses,
    left: spareLeft,
    text: r.spareMisses <= 0 ? ''
      : spareLeft >= r.spareMisses ? 'Запасной пропуск: доступен'
        : spareLeft > 0 ? 'Запасной пропуск: использован наполовину'
          : `Запасной пропуск: использован, вернётся через ${weeks}`,
  };
  const covered = below && r.spareMisses > 0 && missed <= r.spareMisses;

  const base = { pct, booked, kept, thresholdPct: r.thresholdPct, spare, hold: holdOf(events, marks, today, rules) };
  const numbers = `Надёжность выходов ${pct}%, нужно ${r.thresholdPct}%.`;

  if (isRookie) {
    const warn = below && !covered && counters.totalShifts >= r.rookieWarnFrom;
    return {
      ...base, state: 'open', reason: 'newcomer', toRecover: 0,
      title: 'Раннее планирование открыто',
      sub: `Первые ${count(rookieShifts, 'смена', 'смены', 'смен')} раннее планирование открыто без условий.`,
      warning: warn
        ? `С ${rookieShifts}-й смены раннее планирование зависит от надёжности. Сейчас ${pct}%, нужно ${r.thresholdPct}%.`
        : null,
    };
  }

  if (!below) {
    return {
      ...base, state: 'open', reason: 'reliable', toRecover: 0, warning: null,
      title: 'Раннее планирование открыто',
      sub: `Часть выходов на следующую неделю открывается тебе раньше: ${onDay(r.earlyOpens.day)} в ${r.earlyOpens.time}.`,
    };
  }

  if (covered) {
    return {
      ...base, state: 'open', reason: 'spare', toRecover: 0, warning: null,
      title: 'Раннее планирование открыто',
      sub: `${numbers} Действует запасной пропуск: один пропуск за ${weeks} паузу не включает. В проценте он считается.`,
    };
  }

  return {
    ...base, state: 'paused', reason: 'below', toRecover, warning: null,
    title: 'Раннее планирование на паузе',
    sub: `${numbers} Выходы на следующую неделю откроются тебе ${onDay(r.generalOpens.day)} в ${r.generalOpens.time}, на сутки позже раннего срока. На заказы и ставку пауза не влияет.`,
  };
}

/**
 * Пауза планирования после причины «Болею». Справку никто не просит,
 * поэтому от злоупотребления защищает пауза: несколько дней новые выходы
 * запланировать нельзя.
 */
function holdOf(events: CourierEvent[], marks: Mark[], today: string, rules: RulesConfig): AccessState['hold'] {
  const days = rules.reliability.sickHoldDays;
  let from: string | null = null;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (marks[i].excuse !== 'health' || e.type !== 'slot_missed') continue;
    if (from === null || dayIndex(e.at) > dayIndex(from)) from = e.at;
  }
  if (from === null || days <= 0) return null;
  const passed = dayIndex(today) - dayIndex(from);
  if (passed >= days) return null;
  const daysLeft = days - Math.max(0, passed);
  const resumes = dayAfter(from, days);
  return {
    from, days, daysLeft, resumes,
    text: `После причины «Болею» новые выходы не планируются ${count(days, 'день', 'дня', 'дней')} со дня пропуска. Снова откроется ${onDay(resumes)}.`,
  };
}

/* ─────────────────────────── ЛИГА ─────────────────────────── */

/**
 * Лига считается только тому, кто сам её включил, и только после первых
 * смен. В счёт идут законченные недели: текущая неделя в него не входит,
 * поэтому треть не зависит от того, понедельник сегодня или пятница.
 * Наружу выходит треть, без мест и без имён.
 */
function leagueOf(isRookie: boolean, rules: RulesConfig, ctx: EvaluateContext): LeagueState | null {
  if (!ctx.leagueOptIn || isRookie) return null;

  const size = rules.league.cohort.length + 1;
  const top = Math.ceil(size / 3);
  const mid = Math.ceil((size - top) / 2);
  const thirds: [number, number, number] = [top, mid, size - top - mid];

  const window = Math.max(0, Math.floor(rules.league.windowWeeks));
  const all = (ctx.weeksBefore ?? []).filter((w) => Number.isFinite(w));
  const weeks = window > 0 ? all.slice(-window) : [];
  if (weeks.length === 0) return { name: rules.league.name, size, weeks: 0, score: null, third: null, thirds };

  // Сравнивается неокруглённое среднее. При равенстве курьер встаёт ниже соседа.
  const mean = weeks.reduce((s, x) => s + x, 0) / weeks.length;
  const rank = rules.league.cohort.filter((p) => p >= mean).length + 1;
  const third: Third = rank <= top ? 'top' : rank <= top + mid ? 'mid' : 'low';

  return { name: rules.league.name, size, weeks: weeks.length, score: Math.round(mean), third, thirds };
}

/* ─────────────────────────── НАГРУЗКА ─────────────────────────── */

/**
 * Рабочие дни подряд к сегодняшнему дню. Рабочий день — тот, в котором была
 * закрытая смена или доставка. Оценка, жалоба, спасибо, урок и инцидент
 * счёт не меняют. Серию обрывает день без работы: отменённый или пропущенный
 * выход либо пустой день в календаре.
 */
function loadOf(
  events: CourierEvent[], marks: Mark[], tally: Tally, today: string, rules: RulesConfig, ctx: EvaluateContext,
): LoadState {
  const worked = workedDays(events, marks);
  const off = new Set<number>();
  events.forEach((e, i) => {
    if (marks[i].why !== 'invalid' && (e.type === 'slot_missed' || e.type === 'slot_handed')) off.add(dayIndex(e.at));
  });

  const last = worked.size > 0 ? Math.max(...worked) : -1;
  const now = Math.max(dayIndex(today), last);
  let daysInRow = streakUpTo(last, worked, wholeOrZero(ctx.workedInRowBefore));
  // Сегодня ещё можно выйти: серия держится, пока не прошёл день без работы.
  // Если сегодняшний день уже закончился без работы, серия оборвана.
  const gap = now - last;
  if (gap > 1 || (gap === 1 && (off.has(now) || ctx.dayOver === true))) daysInRow = 0;

  const hours = tally.shifts.reduce((sum, s) => sum + s.hours, 0);
  // Завтрашний выход уже отменён или передан: день отдыха впереди, напоминать не о чем
  const dayOffAhead = !worked.has(now + 1) && off.has(now + 1);
  const byDays = daysInRow >= rules.load.restAfterDays && !dayOffAhead;
  const byHours = hours >= rules.load.maxWeekHours;

  const lastShift = tally.shifts[tally.shifts.length - 1];
  const longDay = lastShift && dayIndex(lastShift.at) === now && lastShift.hours >= rules.load.stopAfterHours
    ? { at: lastShift.at, hours: lastShift.hours }
    : null;

  return {
    hours,
    maxHours: rules.load.maxWeekHours,
    daysInRow,
    restAfterDays: rules.load.restAfterDays,
    rest: byDays || byHours,
    restReason: byDays ? 'days' : byHours ? 'hours' : null,
    longDay,
  };
}

/* ─────────────────────────── ТЁПЛЫЕ СЛОВА ─────────────────────────── */

function praiseOf(events: CourierEvent[], marks: Mark[], rules: RulesConfig): Praise[] {
  const counts = new Map<string, number>();
  const inc = (id: string): void => { counts.set(id, (counts.get(id) ?? 0) + 1); };
  events.forEach((e, i) => {
    if (!marks[i].counted) return;
    if (e.type === 'rating' && e.compliment) inc(e.compliment);
    if (e.type === 'kudos') inc('kudos');
    if (e.type === 'client_thanks') inc('client_thanks');
  });
  return [
    ...rules.compliments.map((c) => ({ id: c.id as string, label: c.label, count: counts.get(c.id) ?? 0 })),
    { id: 'kudos', label: 'Спасибо от коллег', count: counts.get('kudos') ?? 0 },
    { id: 'client_thanks', label: 'Спасибо от клиентов', count: counts.get('client_thanks') ?? 0 },
  ]
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count);
}

/* ─────────────────────────── ЦЕЛЬ МАГАЗИНА ─────────────────────────── */

/**
 * Цель магазина: доля заказов без замечаний. Доля округляется вниз до десятой,
 * а сравнение идёт в целых числах, поэтому «98,0% при цели 98%» у невыполненной
 * цели получиться не может.
 */
export function storeGoal(clean: number, all: number, rules: RulesConfig): StoreGoal {
  const targetPct = rules.team.targetPct;
  const pct = floorPct(clean, all, 1);
  return {
    clean, all, targetPct, pct,
    pctText: pct.toFixed(1).replace('.', ','),
    reached: all > 0 && clean * 100 >= targetPct * all,
  };
}

/* ─────────────────────────── ГЛАВНОЕ ─────────────────────────── */

/** Всё состояние курьера, кроме ленты, подсказок и сводки: они строятся поверх. */
export type Core = Omit<Snapshot, 'feed' | 'nudges' | 'summary' | 'summaryLead'>;

interface Pass {
  core: Core;
  marks: Mark[];
  tally: Tally;
}

/** Сегодняшний день: из контекста, а если его там нет — последний день, за который есть события. */
function todayOf(events: CourierEvent[], marks: Mark[], ctx: EvaluateContext): string {
  if (isDay(ctx.today)) return ctx.today;
  let last = 0;
  events.forEach((e, i) => { if (marks[i].why !== 'invalid') last = Math.max(last, dayIndex(e.at)); });
  return DAY_ORDER[last];
}

function evaluatePass(events: CourierEvent[], rules: RulesConfig, ctx: EvaluateContext): Pass {
  const marks = markAll(events, rules, ctx);
  const tally = scoreShifts(events, marks, rules);
  const counters = countAll(events, marks, tally, rules, ctx);
  const level = levelOf(counters.totalShifts, rules);
  // Режим новичка — это первый уровень: один срок и одно слово
  const isRookie = rules.levels.length > 1 && level.current.id === rules.levels[0].id;
  const today = todayOf(events, marks, ctx);

  const stars = events.filter((e, i): e is Extract<CourierEvent, { type: 'rating' }> =>
    marks[i].counted && e.type === 'rating');
  const rating = stars.length > 0
    ? Math.round((stars.reduce((s, e) => s + e.stars, 0) / stars.length) * 100) / 100
    : null;

  const fixes = rules.fixes
    .filter((f) => counters[f.when.counter] >= f.when.gte)
    .map((f) => ({ id: f.id, title: f.title.replace('{n}', String(counters[f.when.counter])), text: f.text }));

  const weeks = (ctx.weeksBefore ?? []).filter((w) => Number.isFinite(w));

  const core: Core = {
    isRookie,
    rookieShifts: rookieShiftsOf(rules),
    shiftScore: tally.shiftScore,
    weekPoints: tally.weekPoints,
    buckets: tally.buckets,
    shifts: tally.shifts,
    counters,
    level,
    ...badgesOf(events, marks, isRookie, rules, ctx),
    self: { average: weeks.length > 0 ? Math.round(weeks.reduce((s, x) => s + x, 0) / weeks.length) : null },
    league: leagueOf(isRookie, rules, ctx),
    access: accessOf(events, marks, counters, isRookie, today, rules, ctx),
    load: loadOf(events, marks, tally, today, rules, ctx),
    praise: praiseOf(events, marks, rules),
    fixes,
    rating,
  };
  return { core, marks, tally };
}

/* ─────────────────────────── ЛЕНТА ─────────────────────────── */

const BUCKET_ICON: Record<BucketId, string> = { ratings: 'star', shifts: 'clock', tare: 'bag' };

/** Строка ленты до того, как лента узнала, от какого события она зависит. */
type Row = Omit<FeedEntry, 'upTo'>;

/** Почему событие не учтено: строка для ленты. */
function voidReason(mark: Mark, rules: RulesConfig): string {
  switch (mark.why) {
    case 'excused': {
      const excuse = rules.excuses.find((x) => x.id === mark.excuse);
      return `Не учтено: ${low(excuse?.label ?? 'не по твоей вине')}`;
    }
    case 'incident': return 'Не учтено: инцидент в этот день';
    case 'worst': return 'Не учтено: худшая оценка недели';
    case 'rest': return `Не учтено: отмена после ${count(rules.load.restAfterDays, 'рабочего дня', 'рабочих дней', 'рабочих дней')} подряд без последствий`;
    default: return 'Не учтено';
  }
}

/**
 * Строки одного события. У строки стоит фактический вклад события в сумму
 * недели: с учётом потолка оценок, итогового состояния смены и того, закрыта
 * ли смена этого дня. Поэтому сумма по ленте равна сумме баллов.
 */
function eventRows(
  e: CourierEvent, index: number, mark: Mark, tally: Tally, closedDays: Set<string>, rules: RulesConfig,
): Row[] {
  if (mark.why === 'invalid') return [];
  const at = e.at;

  // «Спасибо» клиента к оценке не привязано и баллов не даёт: оно остаётся в «Тёплых словах»
  if (e.type === 'client_thanks') {
    return [{ at, kind: 'kudos', text: 'Клиент сказал спасибо', detail: 'Без баллов. Остаётся в «Тёплых словах».', delta: 0, count: 1, icon: 'heart', index }];
  }

  if (e.type === 'kudos') {
    return [{ at, kind: 'kudos', text: `${e.from} говорит спасибо`, detail: `«${e.text}»`, delta: 0, count: 1, icon: 'heart', index }];
  }

  if (e.type === 'shift_closed') {
    if (mark.why === 'repeat') {
      return [{ at, kind: 'points', text: 'Смена закрыта повторно', detail: 'За этот день смена уже учтена.', delta: 0, count: 1, icon: 'clock', index }];
    }
    const shift = tally.shifts.find((s) => s.at === at);
    const rule = shiftRule(at, shift?.remark === null, rules);
    const fixed = isExcused(e) && e.clean;
    const full = shiftRule(at, true, rules)?.add ?? 0;
    const lower = `За эту смену ${count(rule?.add ?? 0, 'балл', 'балла', 'баллов')} вместо ${full}.`;
    const rows: Row[] = [{
      at, kind: 'points', text: rule?.label ?? 'Смена закрыта',
      detail: shift?.remark === 'store' ? `Замечание магазина при закрытии. ${lower}`
        : shift?.remark === 'complaint' ? `За этот день есть учтённая жалоба. ${lower}`
          : fixed ? 'Замечание магазина снято по заявке.' : rule?.note,
      delta: tally.gain[index], count: 1, icon: 'clock', index,
      ...(disputeKind(e, rules) !== null ? { disputable: true } : {}),
    }];
    // Длинная смена: подсказка сразу под ней. Это правило работает только в сторону отдыха.
    const hours = shift?.hours ?? 0;
    if (hours >= rules.load.stopAfterHours) {
      rows.push({ at, kind: 'rest', text: `${fmtHours(hours)} за день`, detail: 'На сегодня лучше закончить.', delta: 0, count: 1, icon: 'moon' });
    } else if (hours >= rules.load.breakAfterHours) {
      rows.push({ at, kind: 'rest', text: `${fmtHours(hours)} в смене`, detail: 'Сделай перерыв.', delta: 0, count: 1, icon: 'moon' });
    }
    return rows;
  }

  const rule = pointRuleFor(e, rules);
  if (!rule) return [];
  const icon = rule.icon ?? (rule.bucket ? BUCKET_ICON[rule.bucket] : 'info');

  if (mark.why === 'repeat') {
    return [{ at, kind: 'points', text: rule.label, detail: 'Тара за этот день уже отмечена.', delta: 0, count: 1, icon, index }];
  }

  if (!mark.counted) {
    // Худшую оценку недели тоже можно оспорить: тогда не будет учтена следующая худшая
    const open = mark.why === 'worst' && disputeKind(e, rules) !== null;
    return [{
      at, kind: 'excused', text: rule.label, detail: voidReason(mark, rules), delta: 0, count: 1, icon: 'shield', index,
      ...(open ? { disputable: true } : {}),
    }];
  }

  const gain = tally.gain[index];
  let detail = e.type === 'training' ? e.topic : rule.note;
  if (e.type === 'tare_returned' && e.all && isExcused(e)) detail = 'Запись о таре исправлена по заявке.';
  if (rule.bucket && rule.add > 0) {
    if (!closedDays.has(at)) detail = 'Войдёт в балл после закрытия смены.';
    else if (gain < rule.add) detail = `За оценки не больше +${rules.score.ratingCap} за смену.`;
  }
  const rows: Row[] = [{
    at, kind: 'points', text: rule.label, detail, delta: gain, count: 1, icon, index,
    ...(disputeKind(e, rules) !== null ? { disputable: true } : {}),
  }];

  if (e.type === 'rating' && e.compliment) {
    const c = rules.compliments.find((x) => x.id === e.compliment);
    rows.push({
      at, kind: 'kudos', text: `Комплимент: ${low(c?.label ?? e.compliment)}`,
      detail: `От клиента, к оценке ${e.stars}`, delta: 0, count: 1, icon: 'heart',
    });
  }
  return rows;
}

/** Вехи: что изменилось в состоянии после события. */
function milestones(at: string, prev: Core, next: Core, shown: Set<string>): Row[] {
  const out: Row[] = [];
  const row = (kind: FeedEntry['kind'], text: string, detail: string, icon: string): void => {
    out.push({ at, kind, text, detail, delta: 0, count: 1, icon });
  };

  // При переходе из новичков полученный знак переезжает в другую группу, но заново не выдаётся:
  // до события он уже был получен, а сравнение идёт по обеим группам
  const before = new Map([...prev.badges, ...prev.earlyBadges].map((b) => [b.id, b]));
  for (const badge of [...next.badges, ...next.earlyBadges]) {
    const was = before.get(badge.id);
    if (badge.earned && !was?.earned) {
      row('badge', `Знак «${badge.name}»`, 'Получен. Знак остаётся у тебя.', badge.icon);
    }
    if (badge.tier && was?.tier && was.earned && badge.tier.reached > was.tier.reached) {
      row('badge', `Знак «${badge.name}»: ступень ${badge.tier.reached} из ${badge.tier.of}`, 'Взятая ступень остаётся у тебя.', badge.icon);
    }
  }

  if (prev.level.current.id !== next.level.current.id) {
    const shifts = count(next.level.done, 'закрытая смена', 'закрытые смены', 'закрытых смен');
    row('level', `Новый уровень: «${next.level.current.name}»`,
      prev.isRookie && !next.isRookie ? `${shifts}. Знаки первых смен остаются у тебя.` : `${shifts}.`, 'trophy');
  }

  // Числа надёжности меняются с каждым выходом, поэтому в вехе их нет: только порог
  if (prev.access.state !== next.access.state) {
    const paused = next.access.state === 'paused';
    row('access', next.access.title, paused
      ? `Надёжность выходов ниже ${next.access.thresholdPct}%. На заказы и ставку пауза не влияет.`
      : `Надёжность выходов снова не ниже ${next.access.thresholdPct}%.`, paused ? 'locked' : 'lock');
  }
  if (next.access.hold && next.access.hold.from !== prev.access.hold?.from) {
    row('access', 'Планирование новых выходов приостановлено', next.access.hold.text, 'locked');
  }

  // Веха об отдыхе ставится один раз на каждую причину
  const reason = next.load.restReason;
  if (reason && !shown.has(`rest:${reason}`)) {
    shown.add(`rest:${reason}`);
    if (reason === 'days') {
      row('rest', `${count(next.load.daysInRow, 'рабочий день', 'рабочих дня', 'рабочих дней')} подряд`,
        'Пора отдохнуть. Выход, запланированный на завтра, можно отменить без последствий.', 'moon');
    } else {
      row('rest', `${fmtHours(next.load.hours)} за неделю`, 'Пора отдохнуть.', 'moon');
    }
  }
  return out;
}

/**
 * Лента. Строки событий берут вклад из итогового расчёта, вехи находятся
 * сравнением состояния до и после каждого события. «Знак получен» в ленте —
 * то же условие, по которому знак показан полученным на экране.
 *
 * Цена — пересчёт на каждом начале журнала. Для недельного журнала это
 * сотня-другая событий и доли миллисекунды.
 */
function buildFeed(events: CourierEvent[], rules: RulesConfig, ctx: EvaluateContext, final: Pass): FeedEntry[] {
  const out: FeedEntry[] = [];
  const closedDays = new Set(final.tally.shifts.map((s) => s.at));
  // «Сегодня» у каждого начала журнала своё: последний день, до которого журнал дошёл
  const stepCtx: EvaluateContext = { ...ctx, today: undefined, dayOver: undefined };
  let prev = evaluatePass([], rules, stepCtx).core;

  // Серия дней, набранная до журнала, вехой этой недели не становится
  const shown = new Set<string>();
  if (prev.load.restReason) shown.add(`rest:${prev.load.restReason}`);

  // Каждая строка помнит событие, от которого зависит: так новые записи отличаются от просмотренных
  const stamp = (rows: Row[], upTo: number): void => { for (const row of rows) out.push({ ...row, upTo }); };

  for (let i = 0; i < events.length; i++) {
    stamp(eventRows(events[i], i, final.marks[i], final.tally, closedDays, rules), i);
    if (final.marks[i].why === 'invalid') continue;
    const next = evaluatePass(events.slice(0, i + 1), rules, stepCtx).core;
    stamp(milestones(events[i].at, prev, next, shown), i);
    prev = next;
  }

  return collapse(out).reverse();
}

/** Пять подряд «Оценка 5» — это одна строка. Строки, которые можно оспорить, не сворачиваются. */
function collapse(entries: FeedEntry[]): FeedEntry[] {
  const out: FeedEntry[] = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (last && last.kind === 'points' && e.kind === 'points' && !last.disputable && !e.disputable
      && last.at === e.at && last.text === e.text && last.detail === e.detail) {
      last.count += 1;
      last.delta += e.delta;
      last.upTo = e.upTo;
      delete last.index;
      continue;
    }
    out.push({ ...e });
  }
  return out;
}

/* ─────────────────────────── БЛИЖАЙШИЕ ПОРОГИ ─────────────────────────── */

/**
 * Что уже близко. Подсказки упорядочены по тому, сколько осталось, а не по
 * проценту. Когда пора отдохнуть, подсказок нет: уставшему человеку не говорят
 * «осталась одна смена».
 */
function buildNudges(core: Core): Nudge[] {
  if (core.load.rest) return [];
  const out: Nudge[] = [];

  if (core.access.state === 'paused' && core.access.pct !== null) {
    const n = core.access.toRecover;
    out.push({
      kind: 'access',
      text: 'Раннее планирование',
      detail: `Надёжность ${core.access.pct}%, нужно ${core.access.thresholdPct}%. ${plural(n, 'Нужен', 'Нужно', 'Нужно')} ещё ${count(n, 'выход', 'выхода', 'выходов')} без пропуска`,
      icon: 'lock',
      pct: Math.min(99, floorPct(core.access.pct, core.access.thresholdPct)),
      left: n,
    });
  }

  if (core.level.next && core.level.left !== null) {
    const left = core.level.left;
    out.push({
      kind: 'level',
      text: `До уровня «${core.level.next.name}»`,
      detail: `${plural(left, 'Осталась', 'Осталось', 'Осталось')} ${count(left, 'смена', 'смены', 'смен')}`,
      icon: 'trophy', pct: core.level.pct, left,
    });
  }

  // Ближайший неполученный знак: тот, у которого пройдена наибольшая доля пути
  const closest = core.badges
    .filter((b) => !b.earned && b.done > 0)
    .sort((a, b) => (b.done * a.need - a.done * b.need) || ((a.need - a.done) - (b.need - b.done)))[0];
  if (closest) {
    const left = closest.need - closest.done;
    out.push({
      kind: 'badge',
      text: `Знак «${closest.name}»`,
      detail: `${closest.done} из ${closest.need}, не хватает ${left}`,
      icon: closest.icon, pct: Math.min(99, floorPct(closest.done, closest.need)), left,
    });
  }

  return out.sort((a, b) => a.left - b.left).slice(0, 3);
}

/**
 * Пересчитывает состояние курьера из журнала событий.
 * Чистая функция: одинаковый вход всегда даёт одинаковый выход.
 */
export function evaluate(journal: CourierEvent[], rules: RulesConfig, ctx: EvaluateContext): Snapshot {
  const events = journal.map((e) => effective(e, rules));
  const pass = evaluatePass(events, rules, ctx);
  const feed = buildFeed(events, rules, ctx, pass);
  const nudges = buildNudges(pass.core);
  const { summary, summaryLead } = summarize(pass.core, feed, nudges, rules);
  return { ...pass.core, feed, nudges, summary, summaryLead };
}
