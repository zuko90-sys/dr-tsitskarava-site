import { describe, expect, it } from 'vitest';
import { DAY_ORDER } from './days';
import { disputeKind, evaluate, excuseOf, isValidEvent, markAll, storeGoal } from './engine';
import { RULES } from './rules';
import { count, fill, floorPct, plural } from './text';
import type { BadgeCarry, CourierEvent, EvaluateContext, ExcuseId, RulesConfig, Snapshot } from './types';
import { ROOKIE_LESSONS, SCENARIOS, scenarioById } from '../state/scenarios';

/* ─────────────────────────── ПОМОЩНИКИ ─────────────────────────── */

// По умолчанию опытный курьер: 100 закрытых смен, истории выходов нет
const CTX: EvaluateContext = { shiftsBefore: 100 };
const run = (events: CourierEvent[], over: Partial<EvaluateContext> = {}, rules: RulesConfig = RULES): Snapshot =>
  evaluate(events, rules, { ...CTX, ...over });
const scenario = (id: string, over: Partial<EvaluateContext> = {}): Snapshot => {
  const sc = scenarioById(id);
  return evaluate(sc.events, RULES, { ...sc.ctx, today: sc.today, ...over });
};

const many = (n: number, make: (i: number) => CourierEvent): CourierEvent[] =>
  Array.from({ length: n }, (_, i) => make(i));
const delivery = (at = 'Пн'): CourierEvent => ({ type: 'delivery', at });
const shift = (at = 'Пн', hours?: number, clean = true): CourierEvent => ({ type: 'shift_closed', at, clean, hours });
const stars = (at: string, n: 1 | 2 | 3 | 4 | 5, excused?: ExcuseId): CourierEvent => ({ type: 'rating', at, stars: n, excused });
const five = (at = 'Пн'): CourierEvent => stars(at, 5);
const tare = (at = 'Пн', all = true): CourierEvent => ({ type: 'tare_returned', at, all });
const complaint = (at = 'Пн', kind: 'damage' | 'late' | 'other' = 'damage', excused?: ExcuseId): CourierEvent =>
  ({ type: 'complaint', at, kind, excused });
const attended = (at = 'Пн'): CourierEvent => ({ type: 'slot_attended', at });
const missed = (at = 'Вт', excused?: ExcuseId): CourierEvent => ({ type: 'slot_missed', at, warnedAhead: false, excused });
const lateCancel = (at = 'Вт'): CourierEvent => ({ type: 'slot_missed', at, warnedAhead: true, late: true });
const freeCancel = (at = 'Вт'): CourierEvent => ({ type: 'slot_missed', at, warnedAhead: true });

/** Безупречная смена: пять пятёрок, вся тара, без замечаний. Ровно 100 баллов. */
const perfect = (at: string): CourierEvent[] => [...many(5, () => five(at)), tare(at), shift(at)];

/** Позиция худшей оценки недели, которая не учитывается, или −1. */
const forgivenRating = (events: CourierEvent[], rules: RulesConfig): number =>
  markAll(events, rules, CTX).findIndex((m) => m.why === 'worst');

const badge = (s: Snapshot, id: string) => [...s.badges, ...s.earlyBadges].find((b) => b.id === id)!;
const earnedIds = (s: Snapshot): string[] => [...s.badges, ...s.earlyBadges].filter((b) => b.earned).map((b) => b.id);
const feedSum = (s: Snapshot): number => s.feed.reduce((sum, f) => sum + f.delta, 0);
const withRules = (patch: Partial<RulesConfig>): RulesConfig => ({ ...RULES, ...patch });

/** Генератор случайных чисел с зерном: одинаковое зерно даёт одинаковый журнал. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALL_EXCUSES = RULES.excuses.map((x) => x.id);

/** Случайный журнал недели: все виды событий, часть с пометками, изредка событие с ошибкой. */
function randomJournal(seed: number, size: number): CourierEvent[] {
  const rnd = seeded(seed);
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)];
  const excuse = (): ExcuseId | undefined => (rnd() < 0.25 ? pick(ALL_EXCUSES) : undefined);
  // В одних журналах вся неделя, в других два-три дня: так встречается и потолок оценок за смену
  const days = DAY_ORDER.slice(0, 2 + (seed % 6));
  const out: CourierEvent[] = [];
  for (let i = 0; i < size; i++) {
    const at = pick(days);
    const r = rnd();
    if (r < 0.16) out.push({ type: 'delivery', at });
    else if (r < 0.40) out.push({ type: 'rating', at, stars: pick([1, 2, 3, 4, 5, 5, 5, 5, 5] as const), excused: excuse() });
    else if (r < 0.50) out.push({ type: 'shift_closed', at, clean: rnd() < 0.8, hours: pick([undefined, 4, 6, 8, 10, 12]) });
    else if (r < 0.58) out.push({ type: 'tare_returned', at, all: rnd() < 0.7 });
    else if (r < 0.66) out.push({ type: 'complaint', at, kind: pick(['damage', 'late', 'other'] as const), excused: excuse() });
    else if (r < 0.72) out.push({ type: 'slot_attended', at });
    else if (r < 0.80) out.push({ type: 'slot_missed', at, warnedAhead: rnd() < 0.5, late: rnd() < 0.5, excused: excuse() });
    else if (r < 0.82) out.push({ type: 'slot_handed', at });
    else if (r < 0.85) out.push({ type: 'incident', at });
    else if (r < 0.88) out.push({ type: 'helped', at });
    else if (r < 0.90) out.push({ type: 'mentored', at });
    else if (r < 0.93) out.push({ type: 'kudos', at, from: 'Марина К.', text: 'Спасибо' });
    else if (r < 0.95) out.push({ type: 'training', at, topic: 'Упаковка хрупкого' });
    else if (r < 0.97) out.push({ type: 'pdd_test', at });
    else out.push({ type: 'rating', at, stars: 9 } as unknown as CourierEvent);
  }
  return out;
}

const RANDOM_CTX: EvaluateContext[] = [
  { shiftsBefore: 0 },
  { shiftsBefore: 27, slotsBefore: { booked: 10, kept: 8 } },
  { shiftsBefore: 100, slotsBefore: { booked: 14, kept: 13 }, workedInRowBefore: 3, weeksBefore: [90, 80], leagueOptIn: true },
  { shiftsBefore: 358, badgesBefore: { care: { done: 99, misses: 4, total: 498, earned: true, tier: 1 }, tare: { done: 14, misses: 2 }, local: { done: 198 } } },
];

/** Случайные журналы для тестов-свойств: 80 штук на четырёх контекстах. */
const RANDOM: { name: string; events: CourierEvent[]; ctx: EvaluateContext }[] = Array.from({ length: 80 }, (_, i) => ({
  name: `случайный журнал, зерно ${i + 1}`,
  events: randomJournal(i + 1, 20 + (i % 5) * 12),
  ctx: RANDOM_CTX[i % RANDOM_CTX.length],
}));

/* ─────────────────────────── БАЛЛ СМЕНЫ ─────────────────────────── */

describe('балл смены', () => {
  it('одна закрытая смена даёт до 100 баллов: смена 50, оценки до 30, тара 20', () => {
    const s = run(perfect('Пн'));
    expect(s.shiftScore).toBe(100);
    expect(s.weekPoints).toBe(100);
    expect(s.buckets).toEqual({ shifts: 50, ratings: 30, tare: 20 });
    expect(s.shifts).toEqual([{ at: 'Пн', base: 50, ratings: 30, tare: 20, total: 100, remark: null, hours: RULES.load.shiftHours }]);
  });

  it('таблица баллов закреплена: что сколько даёт и в какую часть балла идёт', () => {
    const table = RULES.points.map((p) => [p.on, JSON.stringify(p.match ?? {}), p.add, p.bucket ?? '-'].join(' '));
    expect(table).toEqual([
      'shift_closed {"clean":true} 50 shifts',
      'shift_closed {"clean":false} 25 shifts',
      'rating {"stars":5} 6 ratings',
      'rating {"stars":4} 3 ratings',
      'rating {"stars":3} 0 ratings',
      'rating {"stars":2} 0 ratings',
      'rating {"stars":1} 0 ratings',
      'tare_returned {"all":true} 20 tare',
      'tare_returned {"all":false} 0 tare',
      'complaint {"kind":"damage"} 0 -',
      'complaint {"kind":"late"} 0 -',
      'complaint {"kind":"other"} 0 -',
      'slot_missed {"warnedAhead":true,"late":true} 0 -',
      'slot_missed {"warnedAhead":true} 0 -',
      'slot_missed {"warnedAhead":false} 0 -',
      'slot_handed {} 0 -',
      'helped {} 0 -',
      'mentored {} 0 -',
      'kudos {} 0 -',
      'incident {} 0 -',
      'pdd_test {} 0 -',
      'training {} 0 -',
    ]);
    expect(RULES.score).toEqual({ max: 100, ratingCap: 30 });
  });

  it('отрицательных баллов в таблице нет, а части смены в сумме дают шкалу', () => {
    expect(RULES.points.every((p) => p.add >= 0)).toBe(true);
    const best = (bucket: string): number => Math.max(...RULES.points.filter((p) => p.bucket === bucket).map((p) => p.add));
    expect(best('shifts') + RULES.score.ratingCap + best('tare')).toBe(RULES.score.max);
  });

  it('это среднее за закрытые смены, а не сумма', () => {
    const s = run([...perfect('Пн'), shift('Вт'), ...perfect('Ср'), shift('Чт', 6, false)]);
    expect(s.shifts.map((x) => x.total)).toEqual([100, 50, 100, 25]);
    expect(s.weekPoints).toBe(275);
    expect(s.shiftScore).toBe(69);          // 275 / 4 = 68,75
    expect(run([]).shiftScore).toBe(0);
    expect(run([five('Пн'), tare('Пн')]).shiftScore).toBe(0);
  });

  it('замечание магазина при закрытии: смена с замечанием, +25', () => {
    const s = run([shift('Пн', 6, false)]);
    expect(s.shifts[0]).toMatchObject({ base: 25, remark: 'store' });
    expect(s.counters.cleanShifts).toBe(0);
    expect(s.feed[0]).toMatchObject({ text: 'Смена с замечанием', delta: 25, detail: 'Замечание магазина при закрытии. За эту смену 25 баллов вместо 50.', disputable: true });
  });

  it('учтённая жалоба делает смену сменой с замечанием, сама жалоба даёт 0', () => {
    for (const kind of ['damage', 'other'] as const) {
      const s = run([...perfect('Пн'), complaint('Пн', kind)]);
      expect(s.shifts[0]).toMatchObject({ base: 25, remark: 'complaint', total: 75 });
      expect(s.shiftScore).toBe(75);
      const rows = s.feed.filter((f) => f.kind === 'points');
      expect(rows.find((f) => /алоба/.test(f.text))!.delta).toBe(0);
      expect(rows.find((f) => f.text === 'Смена с замечанием')).toMatchObject({ delta: 25, detail: 'За этот день есть учтённая жалоба. За эту смену 25 баллов вместо 50.' });
    }
  });

  it('жалоба относится к смене своего дня, а не ко всей неделе', () => {
    const s = run([...perfect('Пн'), ...perfect('Вт'), complaint('Вт')]);
    expect(s.shifts.map((x) => x.remark)).toEqual([null, 'complaint']);
    expect(s.counters.cleanShifts).toBe(1);
  });

  it('жалоба на опоздание не учитывается никак: время в балл не входит и через жалобу', () => {
    const base = run(perfect('Пн'));
    const late = run([...perfect('Пн'), complaint('Пн', 'late')]);
    expect(late.shiftScore).toBe(base.shiftScore);
    expect(late.shifts).toEqual(base.shifts);
    expect(late.counters).toEqual(base.counters);
    expect(late.fixes).toHaveLength(0);
    expect(late.feed.find((f) => f.text === 'Жалоба на опоздание')!.disputable).toBeUndefined();
  });

  it('снятая жалоба возвращает смене «без замечаний»', () => {
    const lifted = run([...perfect('Пн'), complaint('Пн', 'damage', 'weather')]);
    expect(lifted.shifts[0]).toMatchObject({ base: 50, remark: null });
    expect(lifted.shiftScore).toBe(100);
    expect(lifted.counters.cleanShifts).toBe(1);
    // Болезнь жалобу на повреждение не объясняет: такая пометка не действует
    const wrong = run([...perfect('Пн'), complaint('Пн', 'damage', 'health')]);
    expect(wrong.shifts[0].remark).toBe('complaint');
    expect(wrong.counters.excused).toBe(0);
  });

  it('оценки: пятёрка +6, четвёрка +3, тройка и ниже 0', () => {
    const score = (events: CourierEvent[]): number => run([...events, shift('Пн')]).buckets.ratings;
    expect(score([five()])).toBe(6);
    expect(score([stars('Пн', 4)])).toBe(3);
    expect(score([stars('Пн', 3), stars('Пн', 3)])).toBe(0);
    expect(score([stars('Пн', 2), stars('Пн', 2)])).toBe(0);
    expect(score([stars('Пн', 1), stars('Пн', 1)])).toBe(0);
    expect(score([five(), five(), stars('Пн', 4)])).toBe(15);
  });

  it('за оценки не больше +30 за смену: лишние оценки балл не меняют', () => {
    const at = (n: number): Snapshot => run([...many(n, () => five()), tare(), shift()]);
    expect(at(4).shiftScore).toBe(94);
    expect(at(5).shiftScore).toBe(100);
    for (const n of [6, 7, 12, 40]) {
      expect(at(n).shiftScore).toBe(100);
      expect(at(n).buckets.ratings).toBe(30);
    }
    // Потолок у каждой смены свой
    const two = run([...many(9, () => five('Пн')), shift('Пн'), five('Вт'), shift('Вт')]);
    expect(two.shifts.map((x) => x.ratings)).toEqual([30, 6]);
  });

  it('низкие оценки и жалобы баллов не отнимают', () => {
    const base = run(perfect('Пн'));
    const low = run([...perfect('Пн'), stars('Пн', 1), stars('Пн', 1), stars('Пн', 2), stars('Пн', 3)]);
    expect(low.shiftScore).toBe(base.shiftScore);
    expect(low.weekPoints).toBe(base.weekPoints);
    const bad = run([complaint(), complaint(), stars('Пн', 1), stars('Пн', 1), tare('Пн', false), shift('Пн', 6, false)]);
    expect(bad.shiftScore).toBe(25);
    expect(bad.feed.every((f) => f.delta >= 0)).toBe(true);
  });

  it('события дня без закрытой смены в балл не входят, пока смена не закрыта', () => {
    const open = run([...perfect('Пн'), five('Вт'), five('Вт'), tare('Вт')]);
    expect(open.weekPoints).toBe(100);
    expect(open.shiftScore).toBe(100);
    expect(open.shifts).toHaveLength(1);
    const closed = run([...perfect('Пн'), five('Вт'), five('Вт'), tare('Вт'), shift('Вт')]);
    expect(closed.shifts[1]).toMatchObject({ at: 'Вт', ratings: 12, tare: 20, total: 82 });
    expect(closed.shiftScore).toBe(91);
  });

  it('за сам выход баллов нет, пропущенный выход балл не меняет', () => {
    const base = run(perfect('Пн'));
    expect(run([...perfect('Пн'), attended('Пн')]).weekPoints).toBe(base.weekPoints);
    expect(run([...perfect('Пн'), missed('Вт')]).shiftScore).toBe(base.shiftScore);
    expect(run([...perfect('Пн'), lateCancel('Вт'), freeCancel('Ср'), { type: 'slot_handed', at: 'Чт' }]).weekPoints).toBe(base.weekPoints);
  });

  it('помощь, наставничество, спасибо, урок и тест баллов не дают', () => {
    const base = run(perfect('Пн'));
    const s = run([
      ...perfect('Пн'), { type: 'helped', at: 'Пн' }, { type: 'mentored', at: 'Пн' },
      { type: 'kudos', at: 'Пн', from: 'Марина К.', text: 'Спасибо' },
      { type: 'training', at: 'Пн', topic: 'Упаковка хрупкого' }, { type: 'pdd_test', at: 'Пн' },
    ]);
    expect(s.weekPoints).toBe(base.weekPoints);
    expect(s.buckets).toEqual(base.buckets);
  });

  it('число доставок на балл не влияет', () => {
    const base = run(perfect('Пн'));
    for (const n of [1, 8, 20, 60]) {
      const s = run([...many(n, () => delivery('Пн')), ...perfect('Пн')]);
      expect(s.shiftScore).toBe(base.shiftScore);
      expect(s.weekPoints).toBe(base.weekPoints);
      expect(s.buckets).toEqual(base.buckets);
    }
    expect(RULES.points.some((p) => p.on === 'delivery')).toBe(false);
  });

  it('семь смен с жалобой не дают балл выше, чем пять безупречных', () => {
    const five5 = run(DAY_ORDER.slice(0, 5).flatMap((d) => perfect(d)));
    const seven = run(DAY_ORDER.flatMap((d) => [...many(11, () => five(d)), ...many(20, () => delivery(d)), tare(d), complaint(d), shift(d, 10)]));
    expect(five5.shiftScore).toBe(100);
    expect(seven.counters.shifts).toBe(7);
    expect(seven.shiftScore).toBe(75);
    expect(seven.shiftScore).toBeLessThan(five5.shiftScore);
  });

  it('смена и тара за день учитываются один раз, по первой отметке', () => {
    const s = run([...perfect('Пн'), tare('Пн'), tare('Пн', false), shift('Пн', 9), shift('Пн', 6, false)]);
    expect(s.shiftScore).toBe(100);
    expect(s.counters.shifts).toBe(1);
    expect(s.counters.hours).toBe(RULES.load.shiftHours);
    expect(s.counters.totalShifts).toBe(101);
    expect(badge(s, 'tare').done).toBe(1);
    expect(s.feed.filter((f) => f.text === 'Смена закрыта повторно').reduce((n, f) => n + f.count, 0)).toBe(2);
    expect(s.feed.filter((f) => f.detail === 'Тара за этот день уже отмечена.').reduce((n, f) => n + f.count, 0)).toBe(2);
    // Первая отметка «не вся тара» остаётся в силе, даже если потом нажали «вся»
    expect(run([tare('Пн', false), tare('Пн'), shift('Пн')]).shifts[0].tare).toBe(0);
  });

  it('в неделе не бывает больше семи смен: повтор дня новую смену не открывает', () => {
    const s = run([...DAY_ORDER, ...DAY_ORDER, 'Пн', 'Вт'].flatMap((d) => perfect(d)));
    expect(s.counters.shifts).toBe(7);
    expect(s.shiftScore).toBe(100);
    expect(s.weekPoints).toBe(700);
    expect(s.load.hours).toBe(7 * RULES.load.shiftHours);
  });

  it('порядок событий на балл не влияет', () => {
    const a: CourierEvent[] = [...perfect('Пн'), complaint('Вт', 'other'), five('Вт'), stars('Вт', 4), tare('Вт'), shift('Вт'), stars('Ср', 2)];
    const forward = run(a);
    const backward = run([...a].reverse());
    expect(backward.weekPoints).toBe(forward.weekPoints);
    expect(backward.shiftScore).toBe(forward.shiftScore);
    expect(backward.buckets).toEqual(forward.buckets);
  });

  it('ни одно правило не называет скорость, время в пути и число заказов за смену', () => {
    const text = JSON.stringify([RULES.points, RULES.badges, RULES.rookieBadges, RULES.compliments, RULES.fixes, RULES.levels])
      .replace('время в пути зависит от сборки и маршрута', '');
    expect(/быстр|скорост|в пути|за час|в час|заказов за смену|доставок за смену/i.test(text)).toBe(false);
  });

  it('инцидент балл не меняет', () => {
    const before = run(perfect('Пн'));
    const after = run([{ type: 'incident', at: 'Пн' }, ...perfect('Пн')]);
    expect(after.weekPoints).toBe(before.weekPoints);
    expect(after.shifts).toEqual(before.shifts);
  });

  it('свойство: балл смены от 0 до 100, сумма частей и сумма смен равны сумме недели', () => {
    for (const sample of RANDOM) {
      const s = evaluate(sample.events, RULES, sample.ctx);
      expect(s.shiftScore, sample.name).toBeGreaterThanOrEqual(0);
      expect(s.shiftScore, sample.name).toBeLessThanOrEqual(RULES.score.max);
      for (const x of s.shifts) {
        expect(x.total, sample.name).toBeLessThanOrEqual(RULES.score.max);
        expect(x.ratings, sample.name).toBeLessThanOrEqual(RULES.score.ratingCap);
        expect(x.total, sample.name).toBe(x.base + x.ratings + x.tare);
      }
      expect(s.shifts.reduce((n, x) => n + x.total, 0), sample.name).toBe(s.weekPoints);
      expect(s.buckets.shifts + s.buckets.ratings + s.buckets.tare, sample.name).toBe(s.weekPoints);
      expect(s.shifts.length, sample.name).toBeLessThanOrEqual(7);
      if (s.shifts.length > 0) expect(s.shiftScore, sample.name).toBe(Math.round(s.weekPoints / s.shifts.length));
    }
  });
});

/* ─────────────────────────── ОЦЕНКИ ─────────────────────────── */

describe('оценки клиентов', () => {
  const fives = many(3, () => five());

  it('худшая оценка недели не входит в среднюю оценку и в «Что подтянуть»', () => {
    const s = run([...fives, stars('Пн', 1)]);
    expect(s.rating).toBe(5);
    expect(s.counters.lowRatings).toBe(0);
    expect(s.fixes).toHaveLength(0);
  });

  it('не учитывается одна оценка, самая низкая', () => {
    const events: CourierEvent[] = [...fives, stars('Пн', 2), stars('Пн', 1)];
    expect(forgivenRating(events, RULES)).toBe(4);
    const s = run(events);
    expect(s.rating).toBe(4.25);               // 5, 5, 5 и 2
    expect(s.counters.lowRatings).toBe(1);
    expect(s.fixes.map((f) => f.title)).toEqual(['Оценок 1–2: 1']);
  });

  it('из равных худших оценок не учитывается первая', () => {
    expect(forgivenRating([five(), stars('Пн', 1), stars('Вт', 1), stars('Ср', 2)], RULES)).toBe(1);
    expect(forgivenRating([stars('Пн', 3), five(), stars('Вт', 3)], RULES)).toBe(0);
    const s = run([five(), stars('Пн', 1), stars('Вт', 1)]);
    expect(s.feed.filter((f) => f.text === 'Оценка 1').map((f) => [f.at, f.kind])).toEqual([['Вт', 'points'], ['Пн', 'excused']]);
  });

  it('четвёрки и пятёрки учитываются всегда', () => {
    const events: CourierEvent[] = [...fives, stars('Пн', 4)];
    expect(forgivenRating(events, RULES)).toBe(-1);
    expect(run(events).rating).toBe(4.75);
  });

  it('тройка в «Что подтянуть» не попадает: туда идут только оценки 1–2', () => {
    const s = run([...fives, stars('Пн', 3), stars('Пн', 3), stars('Пн', 3)]);
    expect(s.counters.lowRatings).toBe(0);
    expect(s.fixes).toHaveLength(0);
    expect(run([...fives, stars('Пн', 2), stars('Пн', 2)]).counters.lowRatings).toBe(1);
  });

  it('в ленте худшая оценка видна, и её можно оспорить', () => {
    const s = run([...fives, stars('Пн', 1)]);
    const row = s.feed.find((f) => f.kind === 'excused')!;
    expect(row).toMatchObject({ text: 'Оценка 1', detail: 'Не учтено: худшая оценка недели', delta: 0, index: 3, disputable: true });
    // Тройку не оспаривают, даже когда она худшая
    expect(run([...fives, stars('Пн', 3)]).feed.find((f) => f.kind === 'excused')!.disputable).toBeUndefined();
  });

  it('комплимент к неучтённой оценке в тёплые слова не идёт', () => {
    const counted = run([{ type: 'rating', at: 'Пн', stars: 5, compliment: 'polite' }]);
    expect(counted.praise).toEqual([{ id: 'polite', label: 'Вежливость', count: 1 }]);
    const lifted = run([{ type: 'rating', at: 'Пн', stars: 2, compliment: 'polite', excused: 'store_delay' }]);
    expect(lifted.praise).toEqual([]);
    // И в ленте у такой оценки одна строка, без строки комплимента
    expect(lifted.feed.map((f) => [f.kind, f.text])).toEqual([['excused', 'Оценка 2']]);
    expect(counted.feed.map((f) => [f.kind, f.text])).toEqual([['kudos', 'Комплимент: вежливость'], ['points', 'Оценка 5']]);
  });
});

/* ─────────────────────────── УРОВНИ И НОВИЧОК ─────────────────────────── */

describe('уровни', () => {
  it('идут по порогу входа: с 30-й, 90-й, 180-й и 360-й смены', () => {
    const name = (shiftsBefore: number): string => run([], { shiftsBefore }).level.current.name;
    expect(RULES.levels.map((l) => [l.name, l.from])).toEqual([
      ['Новичок', 0], ['Свой человек', 30], ['Знаток района', 90], ['Мастер', 180], ['Опора команды', 360],
    ]);
    expect([0, 29, 30, 89, 90, 179, 180, 359, 360, 900].map(name)).toEqual([
      'Новичок', 'Новичок', 'Свой человек', 'Свой человек', 'Знаток района', 'Знаток района',
      'Мастер', 'Мастер', 'Опора команды', 'Опора команды',
    ]);
  });

  it('называют следующий уровень и сколько до него осталось', () => {
    const s = run([shift('Пн')], { shiftsBefore: 67 });
    expect(s.level.current.name).toBe('Свой человек');
    expect(s.level.next?.name).toBe('Знаток района');
    expect(s.level).toMatchObject({ done: 68, need: 90, left: 22, pct: 75 });
  });

  it('на последнем уровне следующего нет и полоса не нужна', () => {
    const s = run([], { shiftsBefore: 500 });
    expect(s.level).toMatchObject({ next: null, need: null, left: null, done: 500, pct: 100 });
    expect(s.nudges.some((n) => n.kind === 'level')).toBe(false);
  });

  it('стаж считается по всем закрытым сменам, смена с замечанием тоже идёт в счёт', () => {
    expect(run([shift('Пн', 6, false)], { shiftsBefore: 20 }).level.done).toBe(21);
    expect(run([shift('Пн'), complaint('Пн')], { shiftsBefore: 20 }).counters.totalShifts).toBe(21);
  });

  it('уровень не понижается ни от жалоб, ни от инцидента, ни от пропусков', () => {
    const base = [shift('Пн')];
    const rough: CourierEvent[] = [...base, complaint('Вт'), { type: 'incident', at: 'Ср' }, missed('Чт')];
    expect(run(rough, { shiftsBefore: 67 }).level).toEqual(run(base, { shiftsBefore: 67 }).level);
  });

  it('новый уровень отмечен в ленте, в том числе последний', () => {
    const own = run([shift('Пн')], { shiftsBefore: 29 }).feed.find((f) => f.kind === 'level')!;
    expect(own.text).toBe('Новый уровень: «Свой человек»');
    expect(own.detail).toBe('30 закрытых смен. Знаки первых смен остаются у тебя.');
    const last = run([shift('Пн')], { shiftsBefore: 359 }).feed.find((f) => f.kind === 'level')!;
    expect(last.text).toBe('Новый уровень: «Опора команды»');
    expect(last.detail).toBe('360 закрытых смен.');
    expect(run([shift('Пн')], { shiftsBefore: 50 }).feed.some((f) => f.kind === 'level')).toBe(false);
  });

  it('у каждого уровня, кроме первого, записано, что он даёт, с пометкой «пример»', () => {
    expect(RULES.levels[0].perk).toBeUndefined();
    for (const l of RULES.levels.slice(1)) expect(l.perk?.length, l.name).toBeGreaterThan(10);
    expect(RULES.levelPerksNote).toContain('Пример');
    expect(RULES.levelPerksNote).toContain('На выходы, заказы и оплату уровень не влияет');
  });

  it('названия уровней не совпадают с названиями знаков', () => {
    const badges = new Set([...RULES.badges, ...RULES.rookieBadges].map((b) => b.name));
    for (const l of RULES.levels) expect(badges.has(l.name), l.name).toBe(false);
    expect([...badges]).toContain('Свой район');
    expect([...badges]).toContain('Наставник новичков');
    expect([...badges]).not.toContain('Наставник');
  });
});

describe('новичок', () => {
  it('режим новичка — это первый уровень: первые 30 закрытых смен', () => {
    expect(run([], { shiftsBefore: 0 }).isRookie).toBe(true);
    expect(run([], { shiftsBefore: 29 }).isRookie).toBe(true);
    expect(run([], { shiftsBefore: 30 }).isRookie).toBe(false);
    expect(run([]).rookieShifts).toBe(30);
    expect(run([], { shiftsBefore: 12 }).level.current.name).toBe('Новичок');
  });

  it('срок один: смены с замечанием его тоже заканчивают', () => {
    const noted = ['Пн', 'Вт', 'Ср', 'Чт'].flatMap((d) => [complaint(d), shift(d, 6, false)]);
    const s = run(noted, { shiftsBefore: 26, slotsBefore: { booked: 20, kept: 10 } });
    expect(s.counters.cleanShifts).toBe(0);
    expect(s.isRookie).toBe(false);
    expect(s.access.state).toBe('paused');
  });

  it('у новичка свой набор знаков, и лига ему не считается даже по желанию', () => {
    const s = run([delivery()], { shiftsBefore: 3, leagueOptIn: true, weeksBefore: [90] });
    expect(s.badges.map((b) => b.id)).toEqual(['pdd', 'first_delivery', 'first_shift', 'ten', 'tare_first', 'local']);
    expect(s.earlyBadges).toEqual([]);
    expect(s.league).toBeNull();
  });

  it('тридцатая смена заканчивает режим новичка и открывает основной набор', () => {
    const s = run([shift('Пн')], { shiftsBefore: 29 });
    expect(s.isRookie).toBe(false);
    expect(s.badges.map((b) => b.id)).toEqual(RULES.badges.map((b) => b.id));
  });
});

/* ─────────────────────────── ЗНАКИ ─────────────────────────── */

describe('знаки', () => {
  const care = (events: CourierEvent[], carry?: BadgeCarry) =>
    badge(run(events, carry ? { badgesBefore: { care: carry } } : {}), 'care');

  it('жалоба знак не обнуляет: одна доставка в окне становится замечанием', () => {
    const s = care([...many(40, () => delivery()), complaint('Вт'), ...many(7, () => delivery('Ср'))]);
    expect(s.done).toBe(46);
    expect(s.misses).toBe(1);
    expect(s.earned).toBe(false);
  });

  it('знак с окном получают и при замечаниях: 100 из последних 110', () => {
    const s = care([...many(50, () => delivery()), ...many(5, () => complaint('Вт')), ...many(55, () => delivery('Ср'))]);
    expect(s.earned).toBe(true);
    expect(s.misses).toBe(5);
  });

  it('окно ровно 110: старое замечание выходит из него само', () => {
    // 11 доставок, 10 жалоб, ещё 99 доставок: в окне одна старая доставка, десять замечаний и 99 новых
    const inside = care([...many(11, () => delivery()), ...many(10, () => complaint()), ...many(99, () => delivery('Вт'))]);
    expect(inside.done).toBe(100);
    expect(inside.earned).toBe(true);
    // Одиннадцать жалоб: старая доставка уже вышла из окна, удачных только 99
    const outside = care([...many(12, () => delivery()), ...many(11, () => complaint()), ...many(99, () => delivery('Вт'))]);
    expect(outside.done).toBe(99);
    expect(outside.earned).toBe(false);
    // Замечание уходит, когда за ним набралось окно доставок
    const gone = care([delivery(), complaint(), ...many(110, () => delivery('Вт'))]);
    expect(gone.misses).toBe(0);
  });

  it('окно «Тары на месте» — 17 смен, окно «Тары в порядке» — 6', () => {
    const state = (id: string, shiftsBefore: number, carry: BadgeCarry, days: boolean[]) =>
      badge(run(days.map((all, i) => tare(DAY_ORDER[i], all)), { shiftsBefore, badgesBefore: { [id]: carry } }), id);
    expect(state('tare', 100, { done: 14 }, [false, false, true])).toMatchObject({ done: 15, earned: true, misses: 2 });
    expect(state('tare', 100, { done: 14 }, [false, false, false, true])).toMatchObject({ done: 14, earned: false });
    expect(state('tare', 100, { done: 13, misses: 2 }, [true])).toMatchObject({ done: 14, earned: false });
    expect(state('tare_first', 5, { done: 4 }, [false, true])).toMatchObject({ done: 5, earned: true, misses: 1 });
    expect(state('tare_first', 5, { done: 4 }, [false, false, true])).toMatchObject({ done: 4, earned: false });
  });

  it('полученный знак остаётся, даже если окно потом испортилось', () => {
    const s = care([...many(100, () => delivery()), ...many(30, () => complaint('Вт'))]);
    expect(s.done).toBe(70);
    expect(s.earned).toBe(true);
  });

  it('полученный знак с окном переносится между неделями: это хранит контекст', () => {
    expect(care([], { done: 80, misses: 30, earned: true }).earned).toBe(true);
    expect(care([], { done: 80, misses: 30 }).earned).toBe(false);
    expect(care(many(20, () => complaint()), { done: 100, earned: true })).toMatchObject({ earned: true, done: 80, misses: 20 });
  });

  it('замечания прошлой недели остаются в окне, пока не выйдут из него', () => {
    expect(care([], { done: 36, misses: 3 })).toMatchObject({ done: 36, misses: 3 });
    expect(care(many(64, () => delivery()), { done: 36 }).earned).toBe(true);
    expect(care(many(63, () => delivery()), { done: 36 }).earned).toBe(false);
  });

  it('снятая жалоба и жалоба за день инцидента в окно не попадают', () => {
    const lifted = care([...many(5, () => delivery()), complaint('Пн', 'damage', 'packing')], { done: 40 });
    expect(lifted).toMatchObject({ done: 45, misses: 0 });
    const crash = care([...many(5, () => delivery()), complaint('Пн'), { type: 'incident', at: 'Пн' }], { done: 40 });
    expect(crash).toMatchObject({ done: 45, misses: 0 });
    expect(care([...many(5, () => delivery()), complaint('Пн')], { done: 40 })).toMatchObject({ done: 44, misses: 1 });
  });

  it('накопительный знак растёт и получает веху', () => {
    const s = run(many(3, () => ({ type: 'mentored', at: 'Пн' }) as CourierEvent));
    expect(badge(s, 'mentor').earned).toBe(true);
    const win = s.feed.find((f) => f.kind === 'badge')!;
    expect(win.text).toBe('Знак «Наставник новичков»');
    expect(win.detail).toBe('Получен. Знак остаётся у тебя.');
  });

  it('накопительный знак с набранным счётом из контекста считается полученным', () => {
    const thanks = (done: number) => badge(run([], { badgesBefore: { thanks: { done } } }), 'thanks');
    expect(thanks(10)).toMatchObject({ earned: true, done: 10 });
    expect(thanks(14)).toMatchObject({ earned: true, done: 10 });
    expect(thanks(9).earned).toBe(false);
    // У знака с окном счёт из контекста — это окно: 100 удачных из последних 110 дают знак
    expect(care([], { done: 100, misses: 10 }).earned).toBe(true);
    expect(care([], { done: 99, misses: 11 }).earned).toBe(false);
  });

  it('счёт знака на экране не больше нужного числа', () => {
    const s = scenario('steady');
    expect(badge(s, 'care')).toMatchObject({ done: 100, need: 100 });     // в окне 110 удачных доставок
    expect(badge(s, 'local')).toMatchObject({ done: 200, need: 200 });    // доставок в районе уже 201
    expect(badge(s, 'tare')).toMatchObject({ done: 15, need: 15 });       // в окне 17 смен с тарой
    for (const sample of RANDOM) {
      const x = evaluate(sample.events, RULES, sample.ctx);
      for (const b of [...x.badges, ...x.earlyBadges]) expect(b.done, `${sample.name}: ${b.id}`).toBeLessThanOrEqual(b.need);
    }
  });

  it('получение знака со ступенями — одна веха: первая ступень отдельно не объявляется', () => {
    const s = run(many(100, () => delivery()));
    expect(badge(s, 'care').tier).toMatchObject({ reached: 1, next: 500 });
    expect(s.feed.filter((f) => f.kind === 'badge').map((f) => f.text)).toEqual(['Знак «Бережная доставка»']);
  });

  it('у «Бережной доставки» есть ступени 100, 500 и 2000, взятая ступень остаётся', () => {
    const carry: BadgeCarry = { done: 104, misses: 6, earned: true, total: 495, tier: 1 };
    expect(care([], carry).tier).toEqual({ reached: 1, of: 3, total: 495, next: 500 });
    const up = run(many(5, () => delivery()), { badgesBefore: { care: carry } });
    expect(badge(up, 'care').tier).toEqual({ reached: 2, of: 3, total: 500, next: 2000 });
    expect(up.feed.find((f) => f.kind === 'badge')!.text).toBe('Знак «Бережная доставка»: ступень 2 из 3');
    // Жалоба после взятой ступени её не отнимает
    expect(care([...many(5, () => delivery()), complaint()], carry).tier).toEqual({ reached: 2, of: 3, total: 499, next: 2000 });
    expect(care([], { done: 100, earned: true, total: 2400 }).tier).toMatchObject({ reached: 3, next: null });
    // Без самого знака ступеней нет
    expect(care([], { done: 50, total: 700 }).tier).toMatchObject({ reached: 0, next: 100 });
  });

  it('ни один знак не зависит от инцидента', () => {
    const before = { badgesBefore: { care: { done: 50 }, tare: { done: 10 } } };
    const quiet = run(many(5, () => delivery()), before);
    const crashed = run([{ type: 'incident', at: 'Пн' }, ...many(5, () => delivery())], before);
    expect(crashed.badges).toEqual(quiet.badges);
    for (const b of [...RULES.badges, ...RULES.rookieBadges]) {
      expect(/инцидент|происшеств|ДТП|авари/i.test(b.name + b.how), b.name).toBe(false);
      expect(b.counts.on, b.name).not.toBe('incident');
    }
  });

  it('вместо знака «без происшествий» есть тест по ПДД и уроки', () => {
    const s = run([{ type: 'pdd_test', at: 'Пн' }, { type: 'training', at: 'Пн', topic: 'Упаковка хрупкого', course: true }]);
    expect(badge(s, 'pdd').earned).toBe(true);
    expect(badge(s, 'school').done).toBe(1);
    expect(s.feed.find((f) => f.text === 'Урок пройден')!.detail).toBe('Упаковка хрупкого');
  });

  it('тексты знаков собраны из чисел правила', () => {
    const s = run([]);
    expect(badge(s, 'care').how).toBe('100 доставок без повреждений из последних 110. Жалоба знак не обнуляет: через 110 доставок она выходит из счёта. Дальше ступени: 500 и 2000 доставок без повреждений за всё время.');
    expect(badge(s, 'tare').how).toBe('15 смен из последних 17, после которых вся тара вернулась в магазин.');
    expect(badge(s, 'local').how).toContain('200 доставок в одном районе');
    expect(badge(s, 'mentor').how).toBe('Провести 3 новичков через первые смены.');
    const rookie = run([], { shiftsBefore: 0 });
    expect(badge(rookie, 'tare_first').how).toBe('5 смен из последних 6, после которых вся тара вернулась в магазин.');
    for (const b of [...s.badges, ...rookie.badges]) expect(b.how, b.id).not.toMatch(/[{}|]/);
    // Меняется число в правиле — меняется и текст
    const custom = withRules({ badges: RULES.badges.map((b) => (b.id === 'tare' ? { ...b, need: 21, window: { ...b.window!, size: 22 } } : b)) });
    expect(badge(run([], {}, custom), 'tare').how).toBe('21 смена из последних 22, после которых вся тара вернулась в магазин.');
  });
});

describe('знаки первых смен', () => {
  const EARLY: Record<string, BadgeCarry> = {
    first_delivery: { done: 1, earned: true }, first_shift: { done: 1, earned: true },
    ten: { done: 10, earned: true }, tare_first: { done: 5, earned: true },
    local: { done: 150 }, pdd: { done: 1, earned: true },
  };

  it('после 30-й смены не пропадают: остаются отдельной группой', () => {
    const before = run([], { shiftsBefore: 29, badgesBefore: EARLY });
    expect(before.isRookie).toBe(true);
    expect(earnedIds(before)).toEqual(['pdd', 'first_delivery', 'first_shift', 'ten', 'tare_first']);

    const after = run([shift('Пн')], { shiftsBefore: 29, badgesBefore: EARLY });
    expect(after.isRookie).toBe(false);
    expect(after.earlyBadges.map((b) => b.id)).toEqual(['first_delivery', 'first_shift', 'ten', 'tare_first']);
    expect(after.earlyBadges.every((b) => b.earned)).toBe(true);
    // Общие знаки переходят со своим счётом, а не с нуля
    expect(badge(after, 'local').done).toBe(150);
    expect(badge(after, 'pdd').earned).toBe(true);
    // Знак не выдаётся второй раз: вех о знаках в ленте нет
    expect(after.feed.some((f) => f.kind === 'badge')).toBe(false);
  });

  it('знак, полученный в последнюю смену новичка, остаётся', () => {
    const s = run([...many(10, () => delivery()), shift('Пн')], { shiftsBefore: 29 });
    expect(s.isRookie).toBe(false);
    expect(s.earlyBadges.map((b) => b.id)).toEqual(['first_delivery', 'first_shift', 'ten']);
    expect(s.feed.filter((f) => f.kind === 'badge').map((f) => f.text)).toEqual([
      'Знак «Первая смена»', 'Знак «Десять заказов»', 'Знак «Первый заказ»',
    ]);
  });

  it('после первых смен знаки новичка уже не выдаются', () => {
    const veteran = run([...many(12, () => delivery()), shift('Пн')]);
    expect(veteran.earlyBadges).toEqual([]);
    expect(veteran.feed.some((f) => f.kind === 'badge')).toBe(false);
    // Доставки после тридцатой смены в «Десять заказов» не идут
    const late = run([shift('Пн'), ...many(12, () => delivery('Вт'))], { shiftsBefore: 29 });
    expect(late.earlyBadges.map((b) => b.id)).toEqual(['first_shift']);
  });

  it('новичок видит и основной знак, если уже получил его', () => {
    const s = run(many(5, (i) => ({ type: 'training', at: 'Пн', topic: `Урок ${i + 1}`, course: true }) as CourierEvent), { shiftsBefore: 3 });
    expect(s.badges.map((b) => b.id)).toContain('school');
    expect(s.feed.some((f) => f.text === 'Знак «Школа курьера»')).toBe(true);
  });

  it('уроки первых смен в «Школу курьера» не идут: знак считает только короткие уроки', () => {
    const s = run(many(9, (i) => ({ type: 'training', at: 'Пн', topic: `Урок новичка ${i + 1}` }) as CourierEvent), { shiftsBefore: 3 });
    expect(s.badges.map((b) => b.id)).not.toContain('school');
    expect(s.feed.some((f) => f.kind === 'badge')).toBe(false);
    expect(run(many(9, (i) => ({ type: 'training', at: 'Пн', topic: `Урок ${i}` }) as CourierEvent), { shiftsBefore: 40 }).badges.find((b) => b.id === 'school')!.done).toBe(0);
  });

  it('свойство: полученный знак не пропадает ни после одного события', () => {
    for (const sample of RANDOM) {
      let had = new Set(earnedIds(evaluate([], RULES, sample.ctx)));
      for (let i = 1; i <= sample.events.length; i++) {
        const now = new Set(earnedIds(evaluate(sample.events.slice(0, i), RULES, sample.ctx)));
        for (const id of had) expect(now.has(id), `${sample.name}, событие ${i}, знак ${id}`).toBe(true);
        had = now;
      }
    }
  });
});

/* ─────────────────────────── НАДЁЖНОСТЬ ─────────────────────────── */

describe('надёжность и раннее планирование', () => {
  const attendedDays = (n: number): CourierEvent[] => many(n, (i) => attended(DAY_ORDER[i % 7]));
  const slots = (booked: number, kept: number) => ({ slotsBefore: { booked, kept } });

  it('открыто, когда курьер выходит на запланированные выходы', () => {
    const a = run(attendedDays(5), slots(15, 15)).access;
    expect(a).toMatchObject({ state: 'open', reason: 'reliable', pct: 100, booked: 20, kept: 20, toRecover: 0 });
    expect(a.sub).toBe('Часть выходов на следующую неделю открывается тебе раньше: в четверг в 12:00.');
  });

  it('порог 90%: ровно 90% ещё открыто, ниже пауза', () => {
    expect(run([], slots(20, 18)).access).toMatchObject({ state: 'open', reason: 'reliable', pct: 90 });
    const paused = run([], slots(20, 17)).access;
    expect(paused).toMatchObject({ state: 'paused', reason: 'below', pct: 85 });
    expect(paused.title).toBe('Раннее планирование на паузе');
    expect(paused.sub).toBe('Надёжность выходов 85%, нужно 90%. Выходы на следующую неделю откроются тебе в пятницу в 12:00, на сутки позже раннего срока. На заказы и ставку пауза не влияет.');
  });

  it('процент округляется вниз: 26 из 29 это 89%, а не 90%', () => {
    expect(run([], slots(29, 26)).access).toMatchObject({ state: 'paused', pct: 89 });
    expect(run([], slots(24, 21.5)).access).toMatchObject({ state: 'paused', pct: 89 });
    expect(run([], slots(100, 57)).access.pct).toBe(57);
    expect(floorPct(57, 100)).toBe(57);
    expect(floorPct(26, 29)).toBe(89);
    expect(floorPct(979, 1000, 1)).toBe(97.9);
    expect(floorPct(1, 0)).toBe(0);
  });

  it('свойство: число на экране и состояние согласованы на любой границе', () => {
    for (let booked = 1; booked <= 60; booked++) {
      for (let kept = 0; kept <= booked; kept += 0.5) {
        const a = run([], slots(booked, kept)).access;
        const label = `${kept} из ${booked}`;
        expect(a.pct, label).toBe(Math.floor((kept * 100) / booked));
        if (a.state === 'paused') expect(a.pct, label).toBeLessThan(a.thresholdPct);
        if (a.pct !== null && a.pct >= a.thresholdPct) expect(a.state, label).toBe('open');
        if (a.reason === 'reliable') expect(a.pct, label).toBeGreaterThanOrEqual(a.thresholdPct);
        expect(a.toRecover > 0, label).toBe(a.state === 'paused');
      }
    }
  });

  it('свойство: toRecover точен — столько выходов возвращают планирование, а на один меньше ещё нет', () => {
    let checked = 0;
    for (let booked = 1; booked <= 60; booked++) {
      for (let kept = 0; kept <= booked; kept += 0.5) {
        const a = run([], slots(booked, kept)).access;
        if (a.state !== 'paused') continue;
        const n = a.toRecover;
        const label = `${kept} из ${booked}, нужно ${n}`;
        expect(run([], slots(booked + n, kept + n)).access.state, label).toBe('open');
        expect(run([], slots(booked + n - 1, kept + n - 1)).access.state, label).toBe('paused');
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(run([], slots(20, 17)).access.toRecover).toBe(10);   // (17 + 10) / (20 + 10) = 90%
  });

  it('свойство: toRecover точен и при другом пороге, когда расчёт не делится нацело', () => {
    for (const thresholdPct of [85, 80, 96]) {
      const rules = withRules({ reliability: { ...RULES.reliability, thresholdPct } });
      const state = (booked: number, kept: number) => run([], slots(booked, kept), rules).access;
      let fractional = 0;
      for (let booked = 1; booked <= 40; booked++) {
        for (let kept = 0; kept <= booked; kept += 0.5) {
          const a = state(booked, kept);
          if (a.state !== 'paused') continue;
          const n = a.toRecover;
          const label = `порог ${thresholdPct}%: ${kept} из ${booked}, нужно ${n}`;
          expect(state(booked + n, kept + n).state, label).toBe('open');
          expect(state(booked + n - 1, kept + n - 1).state, label).toBe('paused');
          expect(a.pct, label).toBeLessThan(thresholdPct);
          if ((thresholdPct * booked - kept * 100) % (100 - thresholdPct) !== 0) fractional++;
        }
      }
      expect(fractional, `порог ${thresholdPct}%`).toBeGreaterThan(20);
    }
  });

  it('не зависит ни от балла, ни от оценок, ни от жалоб', () => {
    const base = run(attendedDays(5), slots(15, 15)).access;
    const bad = run([
      ...attendedDays(5), ...many(6, () => stars('Пн', 1)), ...many(4, () => complaint('Пн')), shift('Пн', 6, false),
    ], slots(15, 15)).access;
    expect(bad).toEqual(base);
  });

  it('отмена за сутки бесплатная и в надёжности не учитывается', () => {
    const a = run([...attendedDays(4), freeCancel('Пт')], slots(15, 15)).access;
    expect(a).toMatchObject({ booked: 19, kept: 19, pct: 100 });
    expect(a.spare.left).toBe(1);
  });

  it('поздняя отмена считается как половина пропуска, пропуск как целый', () => {
    const late = run([lateCancel('Пт')], slots(9, 9));
    expect(late.access).toMatchObject({ booked: 10, kept: 9.5, pct: 95 });
    expect(late.counters.lateCancels).toBe(1);
    expect(late.feed[0]).toMatchObject({ text: 'Выход отменён позже срока', detail: 'В надёжности считается как половина пропуска.', disputable: true });
    const miss = run([missed()], slots(9, 9));
    expect(miss.access).toMatchObject({ booked: 10, kept: 9, pct: 90 });
    expect(miss.counters.missedSlots).toBe(1);
    expect(run([freeCancel()], slots(9, 9)).feed[0]).toMatchObject({ text: 'Выход отменён вовремя', detail: 'В надёжности не учитывается.' });
  });

  it('выход, который забрал коллега, в запланированные не входит', () => {
    const a = run([{ type: 'slot_handed', at: 'Вт' }], slots(10, 10));
    expect(a.access).toMatchObject({ booked: 10, kept: 10, pct: 100 });
    expect(a.feed[0].text).toBe('Выход передан коллеге');
    expect(a.counters.missedSlots).toBe(0);
  });

  it('запасной пропуск: один пропуск за четыре недели планирование не останавливает', () => {
    expect(RULES.reliability.spareMisses).toBe(1);
    const clean = run([], slots(6, 6)).access;
    expect(clean.spare).toEqual({ total: 1, left: 1, text: 'Запасной пропуск: доступен' });

    const one = run([missed()], slots(6, 6)).access;                 // 6 из 7: 85%
    expect(one).toMatchObject({ state: 'open', reason: 'spare', pct: 85, toRecover: 0 });
    expect(one.spare).toEqual({ total: 1, left: 0, text: 'Запасной пропуск: использован, вернётся через 4 недели' });
    expect(one.sub).toBe('Надёжность выходов 85%, нужно 90%. Действует запасной пропуск: один пропуск за 4 недели паузу не включает. В проценте он считается.');

    const two = run([missed('Вт'), missed('Ср')], slots(6, 6)).access;   // второй пропуск уже останавливает
    expect(two).toMatchObject({ state: 'paused', reason: 'below', pct: 75 });
    expect(two.spare.left).toBe(0);
  });

  it('запасной пропуск считается по весу: две поздние отмены его исчерпывают', () => {
    const half = run([lateCancel('Вт')], slots(3, 3)).access;            // 3,5 из 4: 87%
    expect(half).toMatchObject({ state: 'open', reason: 'spare' });
    expect(half.spare).toMatchObject({ left: 0.5, text: 'Запасной пропуск: использован наполовину' });
    expect(run([lateCancel('Вт'), lateCancel('Ср')], slots(3, 3)).access).toMatchObject({ state: 'open', reason: 'spare' });
    expect(run([lateCancel('Вт'), lateCancel('Ср'), lateCancel('Чт')], slots(3, 3)).access).toMatchObject({ state: 'paused' });
  });

  it('когда выходов много, один пропуск и так остаётся в пороге', () => {
    expect(run([missed()], slots(9, 9)).access).toMatchObject({ state: 'open', reason: 'reliable', pct: 90 });
  });

  it('новичок планирует раньше без условий', () => {
    const a = run([missed('Вт'), missed('Ср')], { shiftsBefore: 5, ...slots(4, 2) }).access;
    expect(a).toMatchObject({ state: 'open', reason: 'newcomer', toRecover: 0, warning: null });
    expect(a.sub).toBe('Первые 30 смен раннее планирование открыто без условий.');
  });

  it('с 20-й смены новичок с низкой надёжностью видит предупреждение', () => {
    const warn = (shiftsBefore: number, booked: number, kept: number) =>
      run([], { shiftsBefore, ...slots(booked, kept) }).access.warning;
    expect(RULES.reliability.rookieWarnFrom).toBe(20);
    expect(warn(20, 10, 5)).toBe('С 30-й смены раннее планирование зависит от надёжности. Сейчас 50%, нужно 90%.');
    expect(warn(29, 29, 26)).toBe('С 30-й смены раннее планирование зависит от надёжности. Сейчас 89%, нужно 90%.');
    expect(warn(19, 10, 5)).toBeNull();
    expect(warn(25, 10, 10)).toBeNull();
    expect(warn(25, 6, 5)).toBeNull();          // один пропуск закрыт запасным
    expect(warn(40, 10, 5)).toBeNull();         // уже не новичок: там пауза, а не предупреждение
  });

  it('на 30-й смене пауза приходит после предупреждения, а не вместо него', () => {
    const ctx = { shiftsBefore: 29, ...slots(10, 5) };
    expect(run([], ctx).access).toMatchObject({ state: 'open', reason: 'newcomer' });
    expect(run([], ctx).access.warning).not.toBeNull();
    const after = run([shift('Пн')], ctx);
    expect(after.access).toMatchObject({ state: 'paused', toRecover: 40, warning: null });
    expect(after.feed.find((f) => f.kind === 'access')).toMatchObject({
      text: 'Раннее планирование на паузе', detail: 'Надёжность выходов ниже 90%. На заказы и ставку пауза не влияет.',
    });
  });

  it('нет запланированных выходов — нет и паузы', () => {
    expect(run([]).access).toMatchObject({ state: 'open', pct: null, booked: 0 });
  });

  it('смена состояния попадает в ленту в тот день, когда случилась', () => {
    const s = run([missed('Вт'), missed('Ср'), attended('Чт'), attended('Пт'), attended('Сб')], slots(15, 15));
    const rows = s.feed.filter((f) => f.kind === 'access');
    // 15 из 16 — первый пропуск ещё в пороге; 15 из 17 — уже нет; 18 из 20 — снова в пороге
    expect(rows.map((f) => [f.at, f.text])).toEqual([
      ['Сб', 'Раннее планирование открыто'],
      ['Ср', 'Раннее планирование на паузе'],
    ]);
    expect(rows[0].detail).toBe('Надёжность выходов снова не ниже 90%.');
  });

  it('после шести рабочих дней подряд отмена следующего выхода бесплатна в любой момент', () => {
    expect(RULES.load.freeCancelAfterRest).toBe(true);
    const six = DAY_ORDER.slice(0, 6).map((d) => shift(d));
    const free = run([...six, lateCancel('Вс')], slots(10, 10));
    expect(free.counters.lateCancels).toBe(0);
    expect(free.access).toMatchObject({ booked: 10, kept: 10, pct: 100 });
    expect(free.feed.find((f) => f.text === 'Выход отменён позже срока')).toMatchObject({
      kind: 'excused', detail: 'Не учтено: отмена после 6 рабочих дней подряд без последствий',
    });
    // Пять дней подряд — обычная поздняя отмена
    const five5 = run([...six.slice(0, 5), lateCancel('Сб')], slots(10, 10));
    expect(five5.counters.lateCancels).toBe(1);
    expect(five5.access.kept).toBe(10.5);
    // Серия до начала недели тоже считается
    expect(run([lateCancel('Пн')], { workedInRowBefore: 6, ...slots(10, 10) }).counters.lateCancels).toBe(0);
    expect(run([lateCancel('Пн')], { workedInRowBefore: 5, ...slots(10, 10) }).counters.lateCancels).toBe(1);
    // Правило про отмену: выход, пропущенный без отмены, считается как обычно
    expect(run([...six, missed('Вс')], slots(10, 10)).counters.missedSlots).toBe(1);
    // Выключенное правило не действует
    const off = withRules({ load: { ...RULES.load, freeCancelAfterRest: false } });
    expect(run([...six, lateCancel('Вс')], slots(10, 10), off).counters.lateCancels).toBe(1);
  });
});

describe('пауза планирования после причины «Болею»', () => {
  const sick = missed('Вт', 'health');

  it('причина принимается без справки, пропуск не учитывается, планирование приостановлено на 3 дня', () => {
    const s = run([attended('Пн'), sick], { slotsBefore: { booked: 10, kept: 10 } });
    expect(s.access).toMatchObject({ booked: 11, kept: 11, state: 'open' });
    expect(s.counters.missedSlots).toBe(0);
    expect(s.counters.excused).toBe(1);
    expect(s.access.hold).toEqual({
      from: 'Вт', days: 3, daysLeft: 3, resumes: 'Пт',
      text: 'После причины «Болею» новые выходы не планируются 3 дня со дня пропуска. Снова откроется в пятницу.',
    });
    expect(s.feed[0]).toMatchObject({ kind: 'access', text: 'Планирование новых выходов приостановлено', at: 'Вт' });
    expect(s.feed[1]).toMatchObject({ kind: 'excused', text: 'Пропущенный выход', detail: 'Не учтено: болею' });
  });

  it('пауза считается от сегодняшнего дня и заканчивается сама', () => {
    const hold = (today: string) => run([sick], { today }).access.hold;
    expect(hold('Вт')?.daysLeft).toBe(3);
    expect(hold('Ср')?.daysLeft).toBe(2);
    expect(hold('Чт')?.daysLeft).toBe(1);
    expect(hold('Пт')).toBeNull();
    expect(hold('Вс')).toBeNull();
    // Без «сегодня» в контексте берётся последний день журнала
    expect(run([sick, attended('Чт')]).access.hold?.daysLeft).toBe(1);
    expect(run([sick, attended('Пт')]).access.hold).toBeNull();
    // Пауза в конце недели переходит на следующую
    expect(run([missed('Сб', 'health')]).access.hold).toMatchObject({ from: 'Сб', resumes: 'Вт' });
  });

  it('веха о паузе ставится один раз, а при второй болезни пауза считается от неё', () => {
    const paused = (x: Snapshot): string[] =>
      x.feed.filter((f) => f.text === 'Планирование новых выходов приостановлено').map((f) => f.at);
    expect(paused(run([sick, attended('Ср'), five('Ср'), attended('Чт')]))).toEqual(['Вт']);

    const twice = run([missed('Пн', 'health'), attended('Вт'), missed('Чт', 'health')]);
    expect(twice.access.hold).toMatchObject({ from: 'Чт', daysLeft: 3, resumes: 'Вс' });
    expect(paused(twice)).toEqual(['Чт', 'Пн']);
    // Порядок записей в журнале не важен: пауза считается от последнего дня болезни
    expect(run([missed('Чт', 'health'), missed('Пн', 'health')]).access.hold).toMatchObject({ from: 'Чт' });
  });

  it('болезнь объясняет только пропущенный выход', () => {
    expect(RULES.disputes.slot).toContain('health');
    expect(RULES.disputes.damage).not.toContain('health');
    expect(RULES.disputes.order).not.toContain('health');
    const s = run([complaint('Пн', 'damage', 'health'), stars('Пн', 2, 'health'), stars('Пн', 1), shift('Пн')]);
    expect(s.access.hold).toBeNull();
    expect(s.counters.damageComplaints).toBe(1);
    expect(s.counters.lowRatings).toBe(1);
    expect(s.counters.excused).toBe(0);
  });

  it('другие причины паузу не ставят', () => {
    expect(run([missed('Вт', 'company')]).access.hold).toBeNull();
    expect(run([missed('Вт')]).access.hold).toBeNull();
    expect(run([]).access.hold).toBeNull();
  });
});

/* ─────────────────────────── НЕ ПО МОЕЙ ВИНЕ ─────────────────────────── */

describe('не по моей вине', () => {
  it('запись магазина можно оспорить: снятое замечание возвращает смену без замечаний, снятая запись о таре — баллы за тару', () => {
    const noted: CourierEvent = { type: 'shift_closed', at: 'Пн', clean: false, hours: 6 };
    expect(disputeKind(noted, RULES)).toBe('store');
    expect(disputeKind({ type: 'tare_returned', at: 'Пн', all: false }, RULES)).toBe('store');
    expect(disputeKind(shift('Пн'), RULES)).toBeNull();
    expect(disputeKind(tare('Пн'), RULES)).toBeNull();

    const before = run([noted, { type: 'tare_returned', at: 'Пн', all: false }]);
    expect(before.shifts[0]).toMatchObject({ base: 25, tare: 0, remark: 'store', total: 25 });
    expect(before.feed.filter((f) => f.disputable).map((f) => f.text)).toEqual(['Тара возвращена не вся', 'Смена с замечанием']);

    const after = run([{ ...noted, excused: 'store_error' }, { type: 'tare_returned', at: 'Пн', all: false, excused: 'other' }]);
    expect(after.shifts[0]).toMatchObject({ base: 50, tare: 20, remark: null, total: 70 });
    expect(after.counters.cleanShifts).toBe(1);
    expect(after.feed.filter((f) => f.disputable)).toEqual([]);
    expect(after.feed.find((f) => f.text === 'Смена без замечаний')).toMatchObject({ delta: 50, detail: 'Замечание магазина снято по заявке.' });
    expect(after.feed.find((f) => f.text === 'Вся тара возвращена')).toMatchObject({ delta: 20, detail: 'Запись о таре исправлена по заявке.' });
    expect(after.feed.reduce((sum, f) => sum + f.delta, 0)).toBe(after.weekPoints);

    // Причина от другого спора запись магазина не снимает
    expect(run([{ ...noted, excused: 'health' }]).shifts[0]).toMatchObject({ base: 25, remark: 'store' });
    // Запись о таре в окне знака после снятия считается сданной тарой
    const window = (excused?: 'store_error'): number => badge(run([
      ...many(3, () => tare('Пн')), { type: 'tare_returned', at: 'Вт', all: false, ...(excused ? { excused } : {}) },
    ], { shiftsBefore: 40 }), 'tare').done;
    expect(window('store_error')).toBe(window() + 1);
  });

  it('причина должна подходить к событию: списки причин лежат в правилах', () => {
    expect(RULES.disputes).toEqual({
      damage: ['packing', 'incident', 'weather', 'other'],
      order: ['customer', 'store_delay', 'app_failure', 'incident', 'weather', 'other'],
      slot: ['company', 'health', 'app_failure', 'weather', 'incident', 'other'],
      store: ['store_error', 'other'],
    });
    expect(excuseOf(complaint('Пн', 'damage', 'packing'), RULES)).toBe('packing');
    expect(excuseOf(complaint('Пн', 'damage', 'customer'), RULES)).toBeNull();
    expect(excuseOf(complaint('Пн', 'other', 'customer'), RULES)).toBe('customer');
    expect(excuseOf(complaint('Пн', 'late', 'weather'), RULES)).toBeNull();
    expect(excuseOf(stars('Пн', 2, 'store_delay'), RULES)).toBe('store_delay');
    expect(excuseOf(stars('Пн', 3, 'store_delay'), RULES)).toBeNull();
    expect(excuseOf(missed('Пн', 'company'), RULES)).toBe('company');
    expect(excuseOf(missed('Пн', 'packing'), RULES)).toBeNull();
    expect(excuseOf({ type: 'slot_missed', at: 'Пн', warnedAhead: true, excused: 'company' }, RULES)).toBeNull();
    expect(excuseOf({ type: 'slot_missed', at: 'Пн', warnedAhead: true, late: true, excused: 'company' }, RULES)).toBe('company');
    expect(excuseOf({ ...complaint(), excused: 'нет такой' } as unknown as CourierEvent, RULES)).toBeNull();
  });

  it('снятая жалоба не входит ни в счётчики, ни в «Что подтянуть»', () => {
    const counted = run([...perfect('Пн'), complaint()]);
    const lifted = run([...perfect('Пн'), complaint('Пн', 'damage', 'weather')]);
    expect(counted.counters).toMatchObject({ damageComplaints: 1, cleanDeliveries: 0, excused: 0 });
    expect(counted.fixes.map((f) => f.id)).toEqual(['damage']);
    expect(lifted.counters).toMatchObject({ damageComplaints: 0, excused: 1 });
    expect(lifted.fixes).toHaveLength(0);
  });

  it('снятый пропуск не идёт в надёжность, и раннее планирование остаётся открытым', () => {
    const before = { slotsBefore: { booked: 15, kept: 15 } };
    expect(run([missed('Вт'), missed('Ср'), missed('Чт')], before).access.state).toBe('paused');
    const s = run([missed('Вт', 'company'), missed('Ср', 'company'), missed('Чт', 'company')], before);
    expect(s.access).toMatchObject({ state: 'open', booked: 15, kept: 15 });
    expect(s.counters.missedSlots).toBe(0);
    expect(s.access.spare.left).toBe(1);
  });

  it('снятая оценка уступает место следующей худшей', () => {
    const events: CourierEvent[] = [five(), five(), stars('Пн', 1, 'store_delay'), stars('Пн', 2)];
    expect(forgivenRating(events, RULES)).toBe(3);
    const s = run(events);
    expect(s.rating).toBe(5);
    expect(s.counters.lowRatings).toBe(0);
  });

  it('в ленте событие остаётся с причиной', () => {
    const s = run([...perfect('Пн'), complaint('Пн', 'damage', 'weather')]);
    const row = s.feed.find((f) => f.kind === 'excused')!;
    expect(row).toMatchObject({ text: 'Жалоба на повреждение', detail: 'Не учтено: погода', delta: 0 });
    expect(row.disputable).toBeUndefined();
  });

  it('у каждой причины есть подпись, проверяющий и способ проверки', () => {
    for (const x of RULES.excuses) {
      expect(x.label.length, x.id).toBeGreaterThan(3);
      expect(x.proof.length, x.id).toBeGreaterThan(3);
      expect(['system', 'curator', 'none'], x.id).toContain(x.check);
      // Причина, которую проверяет система, умеет сказать, чего она не нашла
      expect(x.notFound !== undefined, x.id).toBe(x.check === 'system');
    }
    expect(RULES.excuses.filter((x) => x.check === 'system').map((x) => x.id)).toEqual(['company', 'store_delay', 'app_failure', 'incident', 'weather']);
    expect(RULES.excuses.filter((x) => x.check === 'curator').map((x) => x.id)).toEqual(['packing', 'customer', 'store_error', 'other']);
    const health = RULES.excuses.find((x) => x.id === 'health')!;
    expect(health.check).toBe('none');
    expect(health.proof).toBe('справка не нужна; 3 дня со дня пропуска новые выходы не планируются');
    for (const ids of Object.values(RULES.disputes)) for (const id of ids) expect(ALL_EXCUSES).toContain(id);
  });

  it('в «Что подтянуть» попадает только то, что можно оспорить', () => {
    expect(RULES.fixes.map((f) => [f.id, f.when.counter])).toEqual([
      ['slots', 'missedSlots'], ['late', 'lateCancels'], ['damage', 'damageComplaints'],
      ['other', 'otherComplaints'], ['ratings', 'lowRatings'],
    ]);
    const s = run([missed('Вт'), missed('Чт'), lateCancel('Пт'), complaint('Пн', 'other'), stars('Пн', 2), stars('Пн', 1)]);
    expect(s.fixes.map((f) => f.title)).toEqual(['Пропущенных выходов: 2', 'Поздних отмен: 1', 'Других жалоб: 1', 'Оценок 1–2: 1']);
    expect(run([shift('Пн'), { type: 'incident', at: 'Пн' }, tare('Пн', false)]).fixes).toHaveLength(0);
  });
});

describe('инцидент', () => {
  const crash: CourierEvent = { type: 'incident', at: 'Ср' };
  const wed: CourierEvent[] = [
    complaint('Ср'), complaint('Ср', 'other'), complaint('Ср', 'late'),
    stars('Ср', 1), stars('Ср', 2), stars('Ср', 3), stars('Ср', 4), five('Ср'), tare('Ср'), shift('Ср'),
  ];

  it('жалобы и оценки ниже четырёх за день инцидента снимаются сами, без заявки', () => {
    const s = run([...wed, crash]);
    expect(s.counters).toMatchObject({ damageComplaints: 0, otherComplaints: 0, lowRatings: 0, autoExcused: 5, excused: 0, incidents: 1 });
    expect(s.shifts[0]).toMatchObject({ remark: null, base: 50, ratings: 9 });
    expect(s.rating).toBe(4.5);
    expect(s.fixes).toHaveLength(0);
    const lifted = s.feed.filter((f) => f.detail === 'Не учтено: инцидент в этот день');
    expect(lifted.map((f) => f.text)).toEqual(['Оценка 3', 'Оценка 2', 'Оценка 1', 'Другая жалоба', 'Жалоба на повреждение']);
    expect(lifted.every((f) => f.kind === 'excused' && f.delta === 0)).toBe(true);
    // Жалоба на опоздание и так не учитывается: снимать нечего, строка у неё прежняя
    expect(s.feed.find((f) => f.text === 'Жалоба на опоздание')).toMatchObject({ kind: 'points', detail: 'Не учитывается: время в пути зависит от сборки и маршрута.' });
  });

  it('порядок внутри дня не важен: инцидент может быть отмечен и до, и после жалобы', () => {
    const before = run([crash, ...wed]);
    const after = run([...wed, crash]);
    expect(before.counters).toEqual(after.counters);
    expect(before.shifts).toEqual(after.shifts);
  });

  it('действует только на свой день и только на жалобы и низкие оценки', () => {
    const s = run([crash, complaint('Чт'), stars('Чт', 2), stars('Чт', 1), shift('Чт'), missed('Ср'), tare('Ср', false), shift('Ср', 6, false)]);
    expect(s.counters).toMatchObject({ damageComplaints: 1, lowRatings: 1, autoExcused: 0, missedSlots: 1 });
    expect(s.shifts.map((x) => x.remark)).toEqual(['store', 'complaint']);
  });

  it('сам ни на что не влияет: балл, знаки, уровень, надёжность и дни подряд те же', () => {
    const base = [...perfect('Пн'), ...many(6, () => delivery('Вт')), attended('Вт'), ...perfect('Вт')];
    const ctx = { slotsBefore: { booked: 10, kept: 9 }, workedInRowBefore: 4, badgesBefore: { care: { done: 50 } } };
    const quiet = run(base, ctx);
    const crashed = run([...base, { type: 'incident', at: 'Вт' }], ctx);
    expect(crashed.shiftScore).toBe(quiet.shiftScore);
    expect(crashed.shifts).toEqual(quiet.shifts);
    expect(crashed.badges).toEqual(quiet.badges);
    expect(crashed.level).toEqual(quiet.level);
    expect(crashed.access).toEqual(quiet.access);
    expect(crashed.load).toEqual(quiet.load);
    expect(crashed.fixes).toEqual(quiet.fixes);
    expect(crashed.feed[0]).toMatchObject({ text: 'Инцидент отмечен', delta: 0 });
  });
});

/* ─────────────────────────── ВХОДНЫЕ СОБЫТИЯ ─────────────────────────── */

describe('проверка входных событий', () => {
  const broken: unknown[] = [
    null, 'смена', 42,
    { type: 'slot_missed', at: 'Пн' },                         // нет признака отмены
    { type: 'slot_missed', at: 'Пн', warnedAhead: true, late: 'да' },
    { type: 'rating', at: 'Пн', stars: 0 },
    { type: 'rating', at: 'Пн', stars: 6 },
    { type: 'rating', at: 'Пн', stars: 4.5 },
    { type: 'rating', at: 'Пн' },
    { type: 'shift_closed', at: 'Пн' },                        // нет признака замечания
    { type: 'tare_returned', at: 'Пн', all: 'yes' },
    { type: 'complaint', at: 'Пн', kind: 'slow' },
    { type: 'kudos', at: 'Пн', from: 'Марина К.' },
    { type: 'training', at: 'Пн' },
    { type: 'delivery', at: 'Пятница' },                       // день не из недели
    { type: 'delivery' },
    { type: 'bonus', at: 'Пн' },                               // такого события нет
  ];

  it('событие с пропущенным или неверным полем отбрасывается', () => {
    for (const e of broken) expect(isValidEvent(e), JSON.stringify(e)).toBe(false);
    for (const e of [...perfect('Пн'), missed('Вт'), lateCancel('Ср'), complaint('Чт', 'other'), delivery('Вс')]) {
      expect(isValidEvent(e), JSON.stringify(e)).toBe(true);
    }
  });

  it('отброшенные события не меняют ничего: ни счётчиков, ни надёжности, ни ленты', () => {
    const good = [...perfect('Пн'), attended('Пн')];
    const base = run(good, { slotsBefore: { booked: 9, kept: 9 } });
    const mixed = run([...(broken as CourierEvent[]), ...good, ...(broken as CourierEvent[])], { slotsBefore: { booked: 9, kept: 9 } });
    expect(mixed.counters).toEqual(base.counters);
    expect(mixed.access).toEqual(base.access);
    expect(mixed.rating).toBe(base.rating);
    expect(mixed.shiftScore).toBe(base.shiftScore);
    expect(mixed.load).toEqual(base.load);
    expect(mixed.feed.map((f) => [f.text, f.delta, f.count])).toEqual(base.feed.map((f) => [f.text, f.delta, f.count]));
  });

  it('часы смены приводятся к диапазону от 0 до 24, а нечисло заменяется длиной из правил', () => {
    const hours = (h: unknown): number => run([{ type: 'shift_closed', at: 'Пн', clean: true, hours: h } as CourierEvent]).load.hours;
    expect(hours(9)).toBe(9);
    expect(hours(undefined)).toBe(RULES.load.shiftHours);
    expect(hours(Number.NaN)).toBe(RULES.load.shiftHours);
    expect(hours('8')).toBe(RULES.load.shiftHours);
    expect(hours(Infinity)).toBe(RULES.load.shiftHours);
    expect(hours(-3)).toBe(0);
    expect(hours(40)).toBe(24);
  });

  it('пометкой «не по моей вине» считается только известная причина', () => {
    for (const excused of [null, 0, true, '', 'unknown']) {
      const s = run([...perfect('Пн'), { type: 'complaint', at: 'Пн', kind: 'damage', excused } as unknown as CourierEvent]);
      expect(s.counters.damageComplaints, String(excused)).toBe(1);
      expect(s.counters.excused, String(excused)).toBe(0);
    }
  });

  it('контекст с мусором не ломает расчёт', () => {
    const s = evaluate(perfect('Пн'), RULES, {
      shiftsBefore: Number.NaN, workedInRowBefore: -4, slotsBefore: { booked: Number.NaN, kept: 5 }, weeksBefore: [Number.NaN, 90],
    });
    expect(s.counters.totalShifts).toBe(1);
    expect(s.load.daysInRow).toBe(1);
    expect(s.access).toMatchObject({ booked: 0, kept: 0, pct: null });
    expect(s.self.average).toBe(90);
  });
});

/* ─────────────────────────── СРАВНЕНИЕ ─────────────────────────── */

describe('сравнение только с собой', () => {
  it('своё среднее считается по баллу смены прошлых недель', () => {
    expect(run([], { weeksBefore: [93, 95, 94, 96] }).self.average).toBe(95);   // 94,5
    expect(run([], { weeksBefore: [80, 91] }).self.average).toBe(86);           // 85,5
    expect(run([]).self.average).toBeNull();
    // Текущая неделя в своё среднее не входит
    expect(run(perfect('Пн'), { weeksBefore: [60] }).self.average).toBe(60);
  });
});

describe('лига', () => {
  const league = (weeksBefore: number[], events: CourierEvent[] = [], rules: RulesConfig = RULES) =>
    run(events, { weeksBefore, leagueOptIn: true }, rules).league!;

  it('без согласия курьера не считается вовсе', () => {
    expect(run([], { weeksBefore: [90, 90, 90, 90] }).league).toBeNull();
    expect(scenario('steady').league).toBeNull();
  });

  it('включённая показывает треть: без мест и без имён', () => {
    const l = scenario('steady', { leagueOptIn: true }).league!;
    expect(l).toEqual({ name: 'Лига района', size: 24, weeks: 4, score: 95, third: 'top', thirds: [8, 8, 8] });
    expect(JSON.stringify(RULES.league)).not.toMatch(/[А-Я][а-я]+ [А-Я]\./);
  });

  it('в счёт идут только законченные недели: журнал текущей недели треть не меняет', () => {
    const weeks = [92, 93, 92, 93];
    const empty = league(weeks);
    expect(league(weeks, perfect('Пн'))).toEqual(empty);
    expect(league(weeks, [shift('Пн', 6, false), complaint('Пн')])).toEqual(empty);
    expect(league(weeks, scenarioById('dip').events)).toEqual(empty);
    // Просевшая неделя сценария треть не меняет
    expect(scenario('dip', { leagueOptIn: true }).league).toEqual(scenario('steady', { leagueOptIn: true }).league);
  });

  it('окно — четыре последние законченные недели', () => {
    expect(league([10, 10, 10, 95, 95, 95, 95])).toMatchObject({ weeks: 4, score: 95, third: 'top' });
    expect(league([95, 95, 95, 95, 60, 60, 60, 60])).toMatchObject({ weeks: 4, score: 60, third: 'low' });
    expect(league([88])).toMatchObject({ weeks: 1, score: 88 });
    const one = withRules({ league: { ...RULES.league, windowWeeks: 1 } });
    expect(league([10, 10, 95], [], one)).toMatchObject({ weeks: 1, score: 95 });
    const none = withRules({ league: { ...RULES.league, windowWeeks: 0 } });
    expect(league([95, 95], [], none)).toMatchObject({ weeks: 0, score: null, third: null });
  });

  it('пока нет ни одной законченной недели, счёта и трети нет', () => {
    expect(league([])).toEqual({ name: 'Лига района', size: 24, weeks: 0, score: null, third: null, thirds: [8, 8, 8] });
  });

  it('сравнивается неокруглённое среднее, при равенстве курьер встаёт ниже соседа', () => {
    // Восьмое значение соседей — 92, шестнадцатое — 83
    expect(league([92, 92, 92, 93])).toMatchObject({ score: 92, third: 'top' });    // 92,25: выше соседа с 92
    expect(league([92, 92, 92, 92])).toMatchObject({ score: 92, third: 'mid' });    // ровно 92: ниже соседа
    expect(league([93, 93, 93, 93]).third).toBe('top');
    expect(league([83, 83, 84, 84])).toMatchObject({ third: 'mid' });               // 83,5
    expect(league([83, 83, 83, 83])).toMatchObject({ third: 'low' });
    expect(league([84, 84, 84, 84]).third).toBe('mid');
    expect(league([99, 99, 99, 99]).third).toBe('top');
    expect(league([0, 0, 0, 0]).third).toBe('low');
  });

  it('соседи лиги лежат на шкале 0–100', () => {
    expect(RULES.league.cohort).toHaveLength(23);
    for (const p of RULES.league.cohort) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(RULES.score.max);
    }
  });

  it('ни на что не влияет и в ленту не попадает', () => {
    const off = scenario('steady');
    const on = scenario('steady', { leagueOptIn: true });
    expect(on.access).toEqual(off.access);
    expect(on.feed).toEqual(off.feed);
    expect(on.shiftScore).toBe(off.shiftScore);
    expect(on.summary).toBe(off.summary);
    expect(/лиг|трет/i.test(on.summary)).toBe(false);
  });
});

/* ─────────────────────────── НАГРУЗКА ─────────────────────────── */

describe('нагрузка', () => {
  const week = (n: number, hours?: number): CourierEvent[] => DAY_ORDER.slice(0, n).map((d) => shift(d, hours));

  it('часы складываются по закрытым сменам', () => {
    const s = run([shift('Пн', 9), shift('Вт'), shift('Ср', 7.5)]);
    expect(s.load.hours).toBe(9 + RULES.load.shiftHours + 7.5);
    expect(s.load.maxHours).toBe(60);
    expect(s.counters.hours).toBe(s.load.hours);
  });

  it('дни подряд считаются по календарю: Пн, Ср, Пт — это не три дня подряд', () => {
    expect(run(week(3)).load.daysInRow).toBe(3);
    expect(run([shift('Пн'), shift('Ср'), shift('Пт')]).load.daysInRow).toBe(1);
    expect(run([shift('Пн'), shift('Вт'), shift('Чт'), shift('Пт')]).load.daysInRow).toBe(2);
  });

  it('пустой день тоже обрывает серию, а сегодняшний день ещё не в счёт', () => {
    expect(run(week(2), { today: 'Вт' }).load.daysInRow).toBe(2);
    expect(run(week(2), { today: 'Ср' }).load.daysInRow).toBe(2);   // в среду ещё можно выйти
    expect(run(week(2), { today: 'Чт' }).load.daysInRow).toBe(0);   // среда прошла без работы
    expect(run([...week(2), five('Чт')]).load.daysInRow).toBe(0);
    expect(run([...week(2), five('Ср')]).load.daysInRow).toBe(2);
  });

  it('рабочий день — это закрытая смена или доставка', () => {
    expect(run([shift('Пн'), delivery('Вт'), shift('Ср')]).load.daysInRow).toBe(3);
    expect(run([shift('Пн'), attended('Вт'), shift('Ср')]).load.daysInRow).toBe(1);
  });

  it('оценка, жалоба, спасибо, урок и инцидент счёт не трогают', () => {
    const base = run(week(6));
    expect(base.load).toMatchObject({ daysInRow: 6, rest: true, restReason: 'days' });
    const others: CourierEvent[] = [
      five('Вс'), complaint('Вс'), { type: 'kudos', at: 'Вс', from: 'Женя Л.', text: 'Спасибо' },
      { type: 'training', at: 'Вс', topic: 'Тара' }, { type: 'incident', at: 'Вс' }, { type: 'helped', at: 'Вс' },
    ];
    for (const e of others) {
      expect(run([...week(6), e]).load, e.type).toMatchObject({ daysInRow: 6, rest: true });
    }
    // И в середине недели: оценка за прошлый день серию не рвёт
    expect(run([...week(3), five('Пн')]).load.daysInRow).toBe(3);
  });

  it('при пустом журнале берётся значение из контекста', () => {
    expect(run([], { workedInRowBefore: 6 }).load).toMatchObject({ daysInRow: 6, rest: true, restReason: 'days' });
    expect(run([], { workedInRowBefore: 2 }).load).toMatchObject({ daysInRow: 2, rest: false });
    expect(run([five('Пн')], { workedInRowBefore: 4 }).load.daysInRow).toBe(4);
    // К среде без единого рабочего дня прежняя серия уже оборвалась
    expect(run([], { workedInRowBefore: 6, today: 'Ср' }).load.daysInRow).toBe(0);
  });

  it('серия, дошедшая до понедельника, продолжает ту, что была до журнала', () => {
    expect(run(week(2), { workedInRowBefore: 4 }).load).toMatchObject({ daysInRow: 6, rest: true });
    expect(run([shift('Вт'), shift('Ср')], { workedInRowBefore: 4 }).load.daysInRow).toBe(2);
  });

  it('отменённый или пропущенный выход — день без работы: серия обрывается', () => {
    expect(run([...week(2), freeCancel('Ср')]).load.daysInRow).toBe(0);
    expect(run([...week(2), missed('Ср')]).load.daysInRow).toBe(0);
    expect(run([...week(2), { type: 'slot_handed', at: 'Ср' }]).load.daysInRow).toBe(0);
    expect(run([freeCancel('Пн')], { workedInRowBefore: 6 }).load.daysInRow).toBe(0);
    // Если в день отменённого выхода всё же работал, день рабочий
    expect(run([...week(2), freeCancel('Ср'), delivery('Ср')]).load.daysInRow).toBe(3);
  });

  it('отменённый завтрашний выход снимает подсказку об отдыхе, сегодняшний счёт остаётся', () => {
    const s = run([...week(6), freeCancel('Вс')], { today: 'Сб' });
    expect(s.load).toMatchObject({ daysInRow: 6, rest: false, restReason: null });
    expect(run(week(6), { today: 'Сб' }).load).toMatchObject({ daysInRow: 6, rest: true });
  });

  it('веха об отдыхе ставится один раз', () => {
    const s = run([...week(7), five('Вс')]);
    const rest = s.feed.filter((f) => f.kind === 'rest');
    expect(rest).toHaveLength(1);
    expect(rest[0]).toMatchObject({ at: 'Сб', text: '6 рабочих дней подряд', detail: 'Пора отдохнуть. Выход, запланированный на завтра, можно отменить без последствий.' });
    // Смена, оценка, ещё смена: вехи по-прежнему одна
    expect(run([...week(6), five('Сб'), shift('Вс'), five('Вс')]).feed.filter((f) => f.kind === 'rest')).toHaveLength(1);
    // Серия, набранная до журнала, вехой этой недели не становится
    expect(run([shift('Пн')], { workedInRowBefore: 6 }).feed.some((f) => f.kind === 'rest')).toBe(false);
    // Выход на воскресенье отменён, но курьер всё же вышел: подсказка вернулась, а веха прежняя
    const back = run([...week(6), freeCancel('Вс'), delivery('Вс')]);
    expect(back.load).toMatchObject({ daysInRow: 7, rest: true });
    expect(back.feed.filter((f) => f.kind === 'rest').map((f) => [f.at, f.text])).toEqual([['Сб', '6 рабочих дней подряд']]);
  });

  it('60 часов за неделю: та же подсказка об отдыхе с текстом про часы', () => {
    const s = run(week(5, 12));
    expect(s.load).toMatchObject({ hours: 60, rest: true, restReason: 'hours', daysInRow: 5 });
    const rows = s.feed.filter((f) => f.kind === 'rest' && f.text === '60 часов за неделю');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ at: 'Пт', detail: 'Пора отдохнуть.' });
    expect(run([...week(4, 12), shift('Пт', 11)]).load).toMatchObject({ hours: 59, rest: false, restReason: null });
    // Когда сошлись обе причины, главной считаются дни подряд, и веха об отдыхе по-прежнему одна
    const both = run(week(7, 10));
    expect(both.load).toMatchObject({ hours: 70, rest: true, restReason: 'days' });
    expect(both.feed.filter((f) => f.text.endsWith('за неделю') || f.text.endsWith('подряд')).map((f) => [f.at, f.text])).toEqual([['Сб', '6 рабочих дней подряд']]);
  });

  it('длина дня: от 8 часов строка о перерыве, от 10 часов совет закончить', () => {
    expect(RULES.load).toMatchObject({ breakAfterHours: 8, stopAfterHours: 10 });
    const hint = (hours: number) => run([shift('Пн', hours)]).feed.find((f) => f.kind === 'rest');
    expect(hint(7)).toBeUndefined();
    expect(hint(8)).toMatchObject({ text: '8 часов в смене', detail: 'Сделай перерыв.', delta: 0 });
    expect(hint(9.5)).toMatchObject({ text: '9,5 часа в смене' });
    expect(hint(10)).toMatchObject({ text: '10 часов за день', detail: 'На сегодня лучше закончить.' });
    expect(hint(12)).toMatchObject({ text: '12 часов за день' });

    expect(run([shift('Пн', 10)]).load.longDay).toEqual({ at: 'Пн', hours: 10 });
    expect(run([shift('Пн', 9)]).load.longDay).toBeNull();
    // Карточка относится к сегодняшнему дню: назавтра её нет
    expect(run([shift('Пн', 11), five('Вт')]).load.longDay).toBeNull();
    expect(run([shift('Пн', 11)], { today: 'Вт' }).load.longDay).toBeNull();
    expect(run([shift('Пн', 11), shift('Вт', 6)]).load.longDay).toBeNull();
  });

  it('в сценариях подсказки об отдыхе вечером четверга нет', () => {
    for (const sc of SCENARIOS) {
      expect(evaluate(sc.events, RULES, sc.ctx).load.rest, sc.label).toBe(false);
    }
  });
});

/* ─────────────────────────── ЛЕНТА ─────────────────────────── */

describe('лента', () => {
  it('свойство: сумма вкладов строк равна сумме баллов — на сценариях и на случайных журналах', () => {
    for (const sc of SCENARIOS) {
      const s = evaluate(sc.events, RULES, sc.ctx);
      expect(feedSum(s), sc.label).toBe(s.weekPoints);
      expect(s.weekPoints, sc.label).toBeGreaterThan(0);
    }
    for (const sample of RANDOM) {
      const s = evaluate(sample.events, RULES, sample.ctx);
      expect(feedSum(s), sample.name).toBe(s.weekPoints);
      expect(s.feed.every((f) => f.delta >= 0), sample.name).toBe(true);
      expect(s.feed.filter((f) => f.kind !== 'points').every((f) => f.delta === 0), sample.name).toBe(true);
    }
    // Проверка не пустая: в случайных журналах есть и баллы, и потолок оценок
    const all = RANDOM.map((x) => evaluate(x.events, RULES, x.ctx));
    expect(all.filter((s) => s.weekPoints > 0).length).toBeGreaterThan(60);
    expect(all.some((s) => s.feed.some((f) => f.detail === 'За оценки не больше +30 за смену.'))).toBe(true);
    expect(all.some((s) => s.shifts.some((x) => x.remark === 'complaint'))).toBe(true);
  });

  it('у строки стоит фактический вклад: оценка сверх потолка даёт 0', () => {
    const s = run([...many(7, () => five()), shift()]);
    const rows = s.feed.filter((f) => f.text === 'Оценка 5');
    expect(rows.map((f) => [f.count, f.delta, f.detail])).toEqual([
      [2, 0, 'За оценки не больше +30 за смену.'],
      [5, 30, undefined],
    ]);
    // Потолок может обрезать оценку наполовину
    const cut = run([...many(4, () => five()), stars('Пн', 4), five(), shift()]).feed.filter((f) => f.text === 'Оценка 5');
    expect(cut.map((f) => [f.count, f.delta])).toEqual([[1, 3], [4, 24]]);
  });

  it('оценка и тара без закрытой смены стоят с нулём и пояснением', () => {
    const s = run([five('Вт'), tare('Вт')]);
    expect(s.feed.map((f) => [f.text, f.delta, f.detail])).toEqual([
      ['Вся тара возвращена', 0, 'Войдёт в балл после закрытия смены.'],
      ['Оценка 5', 0, 'Войдёт в балл после закрытия смены.'],
    ]);
    const closed = run([five('Вт'), tare('Вт'), shift('Вт')]);
    expect(closed.feed.map((f) => [f.text, f.delta])).toEqual([['Смена без замечаний', 50], ['Вся тара возвращена', 20], ['Оценка 5', 6]]);
  });

  it('складывает повторы в одну строку', () => {
    const s = run([...many(4, () => five()), shift()]);
    const fives = s.feed.filter((f) => f.text === 'Оценка 5');
    expect(fives).toHaveLength(1);
    expect(fives[0]).toMatchObject({ count: 4, delta: 24 });
    expect(fives[0].index).toBeUndefined();
  });

  it('не сворачивает события разных дней и строки, которые можно оспорить', () => {
    expect(run([five('Пн'), five('Вт')]).feed.filter((f) => f.text === 'Оценка 5')).toHaveLength(2);
    const s = run([complaint('Пн'), complaint('Пн'), shift('Пн')]);
    const rows = s.feed.filter((f) => f.text === 'Жалоба на повреждение');
    expect(rows.map((f) => [f.index, f.disputable, f.count])).toEqual([[1, true, 1], [0, true, 1]]);
  });

  it('новое сверху, у одиночной строки есть позиция события в журнале', () => {
    const s = run([shift('Пн'), { type: 'helped', at: 'Вт' }]);
    expect(s.feed.map((f) => [f.text, f.index])).toEqual([['Помощь коллеге', 1], ['Смена без замечаний', 0]]);
  });

  it('выход по плану в ленту не пишется, пропуск пишется с пояснением', () => {
    const s = run([attended('Пн'), missed('Вт')], { slotsBefore: { booked: 30, kept: 30 } });
    expect(s.feed).toHaveLength(1);
    expect(s.feed[0]).toMatchObject({ text: 'Пропущенный выход', detail: 'Учитывается в надёжности выходов.', delta: 0, disputable: true, index: 1 });
  });

  it('о знаке лента может сказать только то, что он получен', () => {
    for (const sc of SCENARIOS) {
      const s = evaluate(sc.events, RULES, sc.ctx);
      expect(s.feed.filter((f) => f.text.startsWith('Знак «')).every((f) => f.kind === 'badge'), sc.label).toBe(true);
      expect(s.feed.some((f) => /заново|обнул|сгорел/i.test(`${f.text} ${f.detail ?? ''}`)), sc.label).toBe(false);
    }
  });

  it('свойство: веха «знак получен» стоит один раз и только у полученного знака', () => {
    const samples = [
      ...SCENARIOS.map((sc) => ({ name: sc.label, events: sc.events, ctx: sc.ctx })),
      ...RANDOM,
    ];
    let seen = 0;
    for (const sample of samples) {
      const s = evaluate(sample.events, RULES, sample.ctx);
      const names = s.feed.flatMap((f) => {
        const m = f.kind === 'badge' ? /^Знак «([^»]+)»$/.exec(f.text) : null;
        return m ? [m[1]] : [];
      });
      expect(new Set(names).size, sample.name).toBe(names.length);
      const earnedBefore = new Set(earnedIds(evaluate([], RULES, sample.ctx)));
      const all = [...s.badges, ...s.earlyBadges];
      for (const name of names) {
        const b = all.find((x) => x.name === name);
        expect(b?.earned, `${sample.name}: ${name}`).toBe(true);
        expect(earnedBefore.has(b!.id), `${sample.name}: ${name} получен до журнала`).toBe(false);
      }
      // И обратно: у каждого знака, полученного за журнал, есть веха
      for (const b of all.filter((x) => x.earned && !earnedBefore.has(x.id))) {
        expect(names, `${sample.name}: ${b.name}`).toContain(b.name);
      }
      seen += names.length;
    }
    expect(seen).toBeGreaterThan(20);
  });

  it('спасибо стоит с именем в начале: имя не нужно склонять', () => {
    const s = run([{ type: 'kudos', at: 'Вт', from: 'Марина К.', text: 'Выручил с тарой' }]);
    expect(s.weekPoints).toBe(0);
    expect(s.counters.kudos).toBe(1);
    expect(badge(s, 'thanks').done).toBe(1);
    expect(s.feed[0]).toMatchObject({ kind: 'kudos', text: 'Марина К. говорит спасибо', detail: '«Выручил с тарой»', delta: 0 });
  });

  it('комплимент — отдельная строка рядом с оценкой, и он идёт в тёплые слова', () => {
    const s = run([{ type: 'rating', at: 'Пн', stars: 5, compliment: 'careful' }, five(), { type: 'kudos', at: 'Пн', from: 'Женя Л.', text: 'Спасибо' }, { type: 'kudos', at: 'Пн', from: 'Тимур А.', text: 'Спасибо' }]);
    expect(s.feed.filter((f) => f.text === 'Комплимент: аккуратно с продуктами')).toHaveLength(1);
    expect(s.praise).toEqual([
      { id: 'kudos', label: 'Спасибо от коллег', count: 2 },
      { id: 'careful', label: 'Аккуратно с продуктами', count: 1 },
    ]);
    expect(RULES.compliments.some((c) => /быстр|скор/i.test(c.label))).toBe(false);
  });
});

/* ─────────────────────────── ПОДСКАЗКИ ─────────────────────────── */

describe('подсказки «Скоро»', () => {
  it('их не больше трёх, они про недостигнутое и упорядочены по тому, сколько осталось', () => {
    const samples = [...SCENARIOS.map((sc) => ({ name: sc.label, events: sc.events, ctx: sc.ctx })), ...RANDOM];
    for (const sample of samples) {
      const s = evaluate(sample.events, RULES, sample.ctx);
      expect(s.nudges.length, sample.name).toBeLessThanOrEqual(3);
      s.nudges.forEach((n, i) => {
        expect(n.pct, sample.name).toBeLessThan(100);
        expect(n.left, sample.name).toBeGreaterThan(0);
        if (i > 0) expect(n.left, sample.name).toBeGreaterThanOrEqual(s.nudges[i - 1].left);
      });
      if (s.load.rest) expect(s.nudges, sample.name).toEqual([]);
    }
  });

  it('подсказка об уровне называет следующий уровень, а не текущий', () => {
    const s = run([], { shiftsBefore: 68 });
    expect(s.level.current.name).toBe('Свой человек');
    expect(s.nudges.find((n) => n.kind === 'level')).toMatchObject({ text: 'До уровня «Знаток района»', detail: 'Осталось 22 смены', left: 22, pct: 75 });
  });

  it('почти достигнутый порог не показывается как достигнутый', () => {
    const s = run([], { shiftsBefore: 359, badgesBefore: { local: { done: 199 } } });
    expect(s.nudges.find((n) => n.kind === 'badge')).toMatchObject({ text: 'Знак «Свой район»', detail: '199 из 200, не хватает 1', pct: 99, left: 1 });
    expect(s.nudges.find((n) => n.kind === 'level')).toMatchObject({ pct: 99, left: 1 });
  });

  it('из знаков выбирается тот, у которого пройдена наибольшая доля пути', () => {
    const s = run([], { badgesBefore: { local: { done: 193 }, mentor: { done: 1 }, helper: { done: 9 } } });
    expect(s.nudges.find((n) => n.kind === 'badge')!.text).toBe('Знак «Свой район»');
  });

  it('пауза раннего планирования называет путь назад', () => {
    const s = run([], { slotsBefore: { booked: 20, kept: 17 } });
    expect(s.nudges.find((n) => n.kind === 'access')).toMatchObject({
      text: 'Раннее планирование', detail: 'Надёжность 85%, нужно 90%. Нужно ещё 10 выходов без пропуска', left: 10, pct: 94,
    });
    expect(run([], { slotsBefore: { booked: 20, kept: 18 } }).nudges.some((n) => n.kind === 'access')).toBe(false);
  });

  it('когда пора отдохнуть, подсказок нет: уставшему не говорят «осталась одна смена»', () => {
    const tired = run(DAY_ORDER.slice(0, 6).map((d) => shift(d)), { shiftsBefore: 83 });
    expect(tired.load.rest).toBe(true);
    expect(tired.level.left).toBe(1);
    expect(tired.nudges).toEqual([]);
    expect(tired.summary).not.toContain('осталась');
    expect(tired.summary).toContain('6 рабочих дней подряд. Пора отдохнуть. Выход, запланированный на завтра, можно отменить без последствий.');
  });
});

/* ─────────────────────────── ПАДЕЖИ ─────────────────────────── */

describe('склонения при числах', () => {
  const N = [1, 2, 5, 11, 21, 22];

  it('plural и count знают 1, 2, 5, 11–14, 21, 22 и 111', () => {
    const word = (n: number): string => plural(n, 'смена', 'смены', 'смен');
    expect(N.map(word)).toEqual(['смена', 'смены', 'смен', 'смен', 'смена', 'смены']);
    expect([0, 3, 4, 12, 13, 14, 19, 20, 25, 101, 104, 111, 112, 121].map(word)).toEqual([
      'смен', 'смены', 'смены', 'смен', 'смен', 'смен', 'смен', 'смен', 'смен', 'смена', 'смены', 'смен', 'смен', 'смена',
    ]);
    // Знак числа на форму слова не влияет
    expect([-1, -2, -5, -11, -21].map(word)).toEqual(['смена', 'смены', 'смен', 'смен', 'смена']);
    expect(count(21, 'выход', 'выхода', 'выходов')).toBe('21 выход');
    expect(fill('{need:смена|смены|смен} из последних {size}', { need: 22, size: 25 })).toBe('22 смены из последних 25');
    expect(fill('{need} и {other}', { need: 3 })).toBe('3 и {other}');
  });

  it('дни подряд: 1 день, 2 дня, 5 дней, 11 дней, 21 день, 22 дня', () => {
    const always = withRules({ load: { ...RULES.load, restAfterDays: 1 } });
    const text = (n: number): string => {
      const s = run([delivery('Пн')], { workedInRowBefore: n - 1 }, always);
      expect(s.load.daysInRow).toBe(n);
      expect(s.summary).toContain(`${s.feed.find((f) => f.kind === 'rest')?.text ?? `${n} ${plural(n, 'рабочий день', 'рабочих дня', 'рабочих дней')} подряд`}.`);
      return `${s.load.daysInRow} ${plural(n, 'рабочий день', 'рабочих дня', 'рабочих дней')} подряд`;
    };
    expect(N.map(text)).toEqual(['1 рабочий день подряд', '2 рабочих дня подряд', '5 рабочих дней подряд', '11 рабочих дней подряд', '21 рабочий день подряд', '22 рабочих дня подряд']);
    // Веха в ленте: первая смена после пяти дней делает шесть, а после двадцати — двадцать один
    const rest = (before: number): string => run([delivery('Пн')], { workedInRowBefore: before }).summary;
    expect(rest(10)).toContain('11 рабочих дней подряд.');
    expect(rest(20)).toContain('21 рабочий день подряд.');
    expect(rest(21)).toContain('22 рабочих дня подряд.');
    expect(run([shift('Пн')], { workedInRowBefore: 5 }).feed.find((f) => f.kind === 'rest')!.text).toBe('6 рабочих дней подряд');
  });

  it('смены до уровня: осталась 1 смена, осталось 2 смены, 5 смен, 11 смен, осталась 21 смена, осталось 22 смены', () => {
    const detail = (left: number): string => run([], { shiftsBefore: 90 - left }).nudges.find((n) => n.kind === 'level')!.detail;
    expect(N.map(detail)).toEqual([
      'Осталась 1 смена', 'Осталось 2 смены', 'Осталось 5 смен', 'Осталось 11 смен', 'Осталась 21 смена', 'Осталось 22 смены',
    ]);
    const summary = (left: number): string => run([], { shiftsBefore: 90 - left }).summary;
    expect(summary(1)).toContain('До уровня «Знаток района» осталась 1 смена.');
    expect(summary(22)).toContain('До уровня «Знаток района» осталось 22 смены.');
  });

  it('выходы без пропуска: нужен 1 выход, нужно 2 выхода, 5 выходов, 11 выходов, нужен 21 выход, нужно 22 выхода', () => {
    // Три пропуска из booked выходов: до порога не хватает 30 − booked выходов
    const booked: Record<number, number> = { 1: 29, 2: 28, 5: 25, 11: 19, 21: 9, 22: 8 };
    const need = (n: number): string => {
      const s = run([], { slotsBefore: { booked: booked[n], kept: booked[n] - 3 } });
      expect(s.access.toRecover).toBe(n);
      const tail = s.nudges.find((x) => x.kind === 'access')!.detail.split('. ')[1];
      expect(s.summary).toContain(`${tail}.`);
      return tail;
    };
    expect(N.map(need)).toEqual([
      'Нужен ещё 1 выход без пропуска', 'Нужно ещё 2 выхода без пропуска', 'Нужно ещё 5 выходов без пропуска',
      'Нужно ещё 11 выходов без пропуска', 'Нужен ещё 21 выход без пропуска', 'Нужно ещё 22 выхода без пропуска',
    ]);
  });

  it('сводка: закрыта 1 смена, закрыто 2 смены, закрыто 5 смен', () => {
    const lead = (n: number): string => run(DAY_ORDER.slice(0, n).map((d) => shift(d))).summaryLead;
    expect(lead(1)).toBe('Закрыта 1 смена. Балл смены 50 из 100.');
    expect(lead(2)).toBe('Закрыто 2 смены. Балл смены 50 из 100.');
    expect(lead(5)).toBe('Закрыто 5 смен. Балл смены 50 из 100.');
  });

  it('сводка: событие не учтено, события не учтены, событий не учтено', () => {
    const text = (n: number): string => run(many(n, () => missed('Вт', 'company'))).summary;
    expect(text(1)).toContain('1 событие не учтено: причина принята.');
    expect(text(2)).toContain('2 события не учтены: причина принята.');
    expect(text(5)).toContain('5 событий не учтено: причина принята.');
    expect(text(11)).toContain('11 событий не учтено: причина принята.');
    expect(text(21)).toContain('21 событие не учтено: причина принята.');
    expect(text(22)).toContain('22 события не учтены: причина принята.');
  });

  it('уровень в ленте и пауза по болезни тоже склоняются', () => {
    const levels = withRules({ levels: RULES.levels.map((l) => (l.id === 'own' ? { ...l, from: 21 } : l)) });
    const s = run([shift('Пн')], { shiftsBefore: 20, slotsBefore: { booked: 10, kept: 5 } }, levels);
    expect(s.feed.find((f) => f.kind === 'level')!.detail).toBe('21 закрытая смена. Знаки первых смен остаются у тебя.');
    expect(run([], { shiftsBefore: 2 }, levels).access.sub).toBe('Первые 21 смена раннее планирование открыто без условий.');
    const hold = (days: number): string =>
      run([missed('Пн', 'health')], {}, withRules({ reliability: { ...RULES.reliability, sickHoldDays: days } })).access.hold!.text;
    expect(hold(1)).toContain('не планируются 1 день со дня пропуска. Снова откроется во вторник.');
    expect(hold(2)).toContain('не планируются 2 дня со дня пропуска. Снова откроется в среду.');
    expect(hold(5)).toContain('не планируются 5 дней со дня пропуска. Снова откроется в субботу.');
  });
});

/* ─────────────────────────── СВОДКА ─────────────────────────── */

describe('неделя словами', () => {
  it('ровная неделя: смены, оценка, балл смены, раннее планирование, новый знак', () => {
    const s = scenario('steady');
    expect(s.summaryLead).toBe('Закрыто 4 смены, средняя оценка 4,89. Балл смены 96 из 100.');
    expect(s.summary).toBe('Закрыто 4 смены, средняя оценка 4,89. Балл смены 96 из 100. '
      + 'Раннее планирование открыто: надёжность выходов 100%. Новый знак: «Свой район». '
      + 'Скоро знак «Спасибо от коллег»: 9 из 10, не хватает 1.');
  });

  it('просевшая неделя: что не так, причина паузы и путь назад названы отдельно от балла', () => {
    const s = scenario('dip');
    expect(s.summary).toBe('Закрыто 3 смены, средняя оценка 4,60. Балл смены 72 из 100. '
      + 'За неделю: 1 пропущенный выход, 1 жалоба на повреждение, 1 низкая оценка. '
      + 'Раннее планирование на паузе: надёжность выходов 88%, нужно 90%. Нужно ещё 2 выхода без пропуска. '
      + 'Инцидент на балл и знаки не повлиял. 3 события за этот день не учтены без заявки. '
      + 'Скоро знак «Свой район»: 193 из 200, не хватает 7.');
    // Балл и раннее планирование не стоят в одном предложении: одно от другого не зависит
    for (const sentence of s.summary.split('. ')) {
      expect(/[Бб]алл/.test(sentence) && /планирование/.test(sentence), sentence).toBe(false);
    }
  });

  it('новичку говорит, что его ни с кем не сравнивают', () => {
    const s = scenario('rookie');
    expect(s.summaryLead).toBe('Закрыто 4 смены, средняя оценка 4,82. Балл смены 85 из 100.');
    expect(s.summary).toContain('Первые 30 смен тебя ни с кем не сравнивают. Раннее планирование открыто.');
    expect(s.summary).toContain('Новые знаки: «Тест по ПДД», «Первый заказ», «Первая смена», «Десять заказов».');
  });

  it('начало сводки — это её первые предложения', () => {
    for (const sc of SCENARIOS) {
      const s = evaluate(sc.events, RULES, sc.ctx);
      expect(s.summary.startsWith(s.summaryLead), sc.label).toBe(true);
      expect(s.summaryLead.length, sc.label).toBeLessThan(s.summary.length);
    }
  });

  it('называет поздние отмены и другие жалобы, знак получают, а не закрывают', () => {
    const s = run([lateCancel('Вт'), lateCancel('Ср'), complaint('Пн', 'other'), shift('Пн'), ...many(3, () => ({ type: 'mentored', at: 'Пн' }) as CourierEvent)]);
    expect(s.summary).toContain('За неделю: 2 поздние отмены, 1 другая жалоба.');
    expect(s.summary).toContain('Новый знак: «Наставник новичков».');
    expect(s.summary).not.toMatch(/[Зз]акрыто за неделю|упаковк/);
  });

  it('новый уровень назван в сводке', () => {
    expect(run([shift('Пн')], { shiftsBefore: 89 }).summary).toContain('Новый уровень: «Знаток района».');
    expect(run([shift('Пн')], { shiftsBefore: 29 }).summary).toContain('Новый уровень: «Свой человек». До уровня «Знаток района» осталось 60 смен.');
    expect(run([shift('Пн')], { shiftsBefore: 88 }).summary).not.toContain('Новый уровень');
  });

  it('запасной пропуск и предупреждение новичку попадают в сводку', () => {
    expect(run([missed()], { slotsBefore: { booked: 6, kept: 6 } }).summary)
      .toContain('Раннее планирование открыто: действует запасной пропуск. Надёжность выходов 85%, нужно 90%.');
    expect(run([], { shiftsBefore: 22, slotsBefore: { booked: 10, kept: 5 } }).summary)
      .toContain('С 30-й смены раннее планирование зависит от надёжности. Сейчас 50%, нужно 90%.');
    expect(run([missed('Вт', 'health')]).summary).toContain('новые выходы не планируются 3 дня со дня пропуска');
  });

  it('потолок часов назван словами', () => {
    expect(run(DAY_ORDER.slice(0, 5).map((d) => shift(d, 12))).summary).toContain('60 часов за неделю. Пора отдохнуть.');
  });

  it('пустой журнал и первая незакрытая смена описаны как есть', () => {
    expect(run([]).summaryLead).toBe('Смен на этой неделе ещё не было.');
    expect(run([delivery(), five()]).summaryLead).toBe('Первая смена недели ещё идёт.');
    expect(run([shift('Пн')]).summaryLead).toBe('Закрыта 1 смена. Балл смены 50 из 100.');
  });

  it('инцидент без снятых событий описан одной фразой', () => {
    expect(run([{ type: 'incident', at: 'Пн' }, shift('Пн')]).summary).toContain('Инцидент на балл и знаки не повлиял.');
    expect(run([{ type: 'incident', at: 'Пн' }, shift('Пн')]).summary).not.toContain('без заявки');
    expect(run([{ type: 'incident', at: 'Пн' }, complaint('Пн')]).summary).toContain('1 событие за этот день не учтено без заявки.');
  });
});

/* ─────────────────────────── ЦЕЛЬ МАГАЗИНА ─────────────────────────── */

describe('цель магазина', () => {
  it('порог лежит в правилах', () => {
    expect(RULES.team).toEqual({ targetPct: 98 });
  });

  it('доля округляется вниз, поэтому «98,0% при цели 98%» у невыполненной цели не бывает', () => {
    expect(storeGoal(768, 784, RULES)).toEqual({ clean: 768, all: 784, targetPct: 98, pct: 97.9, pctText: '97,9', reached: false });
    expect(storeGoal(769, 784, RULES)).toMatchObject({ pctText: '98,0', reached: true });
    expect(storeGoal(98, 100, RULES)).toMatchObject({ pctText: '98,0', reached: true });
    expect(storeGoal(0, 0, RULES)).toMatchObject({ pctText: '0,0', reached: false });
  });

  it('свойство: число на экране и состояние цели согласованы', () => {
    for (let all = 1; all <= 400; all += 7) {
      for (let clean = Math.floor(all * 0.9); clean <= all; clean++) {
        const g = storeGoal(clean, all, RULES);
        expect(g.reached, `${clean} из ${all}`).toBe(g.pct >= g.targetPct);
      }
    }
  });
});

/* ─────────────────────────── ПРАВИЛА ─────────────────────────── */

describe('правила как обязательство', () => {
  it('версия 1.3, история изменений подписана как пример и идёт без календарных дат', () => {
    expect(RULES.version).toBe('1.3');
    expect(RULES.changes[0].version).toBe(RULES.version);
    expect(RULES.changesLabel).toBe('Пример истории изменений');
    expect(RULES.noticeDays).toBeGreaterThanOrEqual(15);
    expect([...new Set(RULES.changes.map((c) => c.version))]).toEqual(['1.3', '1.2', '1.1', '1.0']);
    for (const c of RULES.changes) {
      expect(Object.keys(c).sort(), c.text).toEqual(['text', 'version']);
      expect(/20\d\d|январ|феврал|март|апрел|мая|июн|июл|август|сентябр|октябр|ноябр|декабр/i.test(c.text), c.text).toBe(false);
      // Пример нейтральный: о прошлых наказаниях в нём ни слова
      expect(/вычет|штраф|снима|отнима|наказ|минус/i.test(c.text), c.text).toBe(false);
    }
  });

  it('в истории записаны новые правила версии 1.3', () => {
    const text = RULES.changes.filter((c) => c.version === '1.3').map((c) => c.text).join(' ');
    for (const word of ['Балл смены', 'Запасной пропуск', 'инцидента', '«Болею»', 'компания', 'шести рабочих дней', 'первые 30 смен', 'цель магазина']) {
      expect(text, word).toContain(word);
    }
  });

  it('числа надёжности, нагрузки и сроков ответа записаны в правилах', () => {
    expect(RULES.reliability).toEqual({
      windowWeeks: 4, thresholdPct: 90, freeCancelHours: 24, lateCancelWeight: 0.5, spareMisses: 1, earlySharePct: 60,
      earlyOpens: { day: 'Чт', time: '12:00' }, generalOpens: { day: 'Пт', time: '12:00' }, sickHoldDays: 3, rookieWarnFrom: 20,
    });
    expect(RULES.load).toEqual({ maxWeekHours: 60, restAfterDays: 6, shiftHours: 6, breakAfterHours: 8, stopAfterHours: 10, freeCancelAfterRest: true });
    expect(RULES.appeals).toEqual({ targetDays: 3, maxDays: 14 });
    expect(RULES.ratings).toEqual({ dropWorstBelow: 4, disputableUpTo: 2, lowBelow: 4 });
  });

  it('числа, вписанные в тексты правил словами, совпадают с полями правил', () => {
    const r = RULES.reliability;
    // Причина «Болею» называет срок паузы
    const health = RULES.excuses.find((x) => x.id === 'health')!;
    expect(health.proof).toContain(`${count(r.sickHoldDays, 'день', 'дня', 'дней')} со дня пропуска`);
    // Награда за уровень называет ту же смену, с которой уровень начинается
    for (const l of RULES.levels) {
      for (const n of (l.perk ?? '').match(/\d+/g) ?? []) expect(Number(n), l.name).toBe(l.from);
    }
    expect(RULES.levels.filter((l) => /\d/.test(l.perk ?? '')).map((l) => l.id)).toEqual(['own', 'master']);
    // «За сутки» в подсказках — это срок бесплатной отмены
    expect(r.freeCancelHours).toBe(24);
    expect(RULES.fixes.filter((f) => f.text.includes('за сутки')).map((f) => f.id)).toEqual(['slots', 'late']);
    expect(RULES.fixes.find((f) => f.id === 'late')!.text).toContain('половина пропуска');
    expect(r.lateCancelWeight).toBe(0.5);
    // Записи текущей версии в истории называют действующие числа
    const now = RULES.changes.filter((c) => c.version === RULES.version).map((c) => c.text).join(' ');
    expect(now).toContain(`от 0 до ${RULES.score.max}`);
    expect(now).toContain(`не планируются ${count(r.sickHoldDays, 'день', 'дня', 'дней')} со дня пропуска`);
    expect(now).toContain(`первые ${count(RULES.levels[1].from, 'смена', 'смены', 'смен')}`);
    expect(r.spareMisses).toBe(1);
    expect(now).toContain('один пропуск за четыре недели');
    expect(r.windowWeeks).toBe(4);
    expect(RULES.load.restAfterDays).toBe(6);
    expect(now).toContain('После шести рабочих дней подряд');
    // Пояснение к инциденту и порог «ниже четырёх»
    expect(RULES.ratings.lowBelow).toBe(4);
    expect(RULES.points.find((p) => p.on === 'incident')!.note).toContain('ниже четырёх');
  });

  it('личной цели недели и отдельного счёта смен без замечаний нет ни в правилах, ни в том, что отдаёт движок', () => {
    expect(Object.keys(RULES)).not.toContain('goal');
    expect(Object.keys(RULES)).not.toContain('rookieShifts');
    const out = SCENARIOS.map((sc) => evaluate(sc.events, RULES, sc.ctx));
    for (const s of out) expect(Object.keys(s)).not.toContain('goal');
    // В истории изменений осталась одна строка о том, что цели недели больше нет
    const text = JSON.stringify([{ ...RULES, changes: [] }, out]);
    expect(/цел[ьи] недели|зач[её]тн/i.test(text)).toBe(false);
    expect(RULES.changes.filter((c) => /цел[ьи] недели/i.test(c.text)).map((c) => c.text)).toEqual(['Личной цели недели больше нет. Остаётся общая цель магазина.']);
  });

  it('в текстах правил и движка нет слов, которых нет в действующем приложении', () => {
    const out = [...SCENARIOS.map((sc) => evaluate(sc.events, RULES, sc.ctx)), ...RANDOM.slice(0, 12).map((x) => evaluate(x.events, RULES, x.ctx))];
    const text = JSON.stringify([RULES, out]);
    expect(/слот|брон|управляющ|штраф|вычет/i.test(text)).toBe(false);
  });
});

/* ─────────────────────────── ЧИСТОТА ─────────────────────────── */

describe('чистота и воспроизводимость', () => {
  it('одинаковый вход всегда даёт одинаковый выход', () => {
    const sc = scenarioById('dip');
    expect(evaluate(sc.events, RULES, sc.ctx)).toEqual(evaluate(sc.events, RULES, sc.ctx));
  });

  it('журнал, контекст и правила не меняются', () => {
    for (const sc of SCENARIOS) {
      const events = JSON.stringify(sc.events);
      const ctx = JSON.stringify(sc.ctx);
      const rules = JSON.stringify(RULES);
      evaluate(sc.events, RULES, sc.ctx);
      expect(JSON.stringify(sc.events)).toBe(events);
      expect(JSON.stringify(sc.ctx)).toBe(ctx);
      expect(JSON.stringify(RULES)).toBe(rules);
    }
  });
});

/* ─────────────────────────── СЦЕНАРИИ ─────────────────────────── */

describe('сценарии', () => {
  it('все три журнала заканчиваются вечером четверга: смена четверга закрыта', () => {
    for (const sc of SCENARIOS) {
      const last = sc.events[sc.events.length - 1];
      expect(sc.today, sc.label).toBe('Чт');
      expect(last, sc.label).toMatchObject({ type: 'shift_closed', at: 'Чт' });
      expect(sc.events.every((e) => isValidEvent(e) && DAY_ORDER.indexOf(e.at) <= 3), sc.label).toBe(true);
      // Журнал идёт по дням по порядку
      const days = sc.events.map((e) => DAY_ORDER.indexOf(e.at));
      expect([...days].sort((a, b) => a - b), sc.label).toEqual(days);
      // «Сегодня» из сценария и последний день журнала дают один и тот же расчёт
      expect(evaluate(sc.events, RULES, { ...sc.ctx, today: sc.today }), sc.label).toEqual(evaluate(sc.events, RULES, sc.ctx));
    }
  });

  it('на остаток недели есть запланированные выходы, у дней есть данные системы', () => {
    const system = RULES.excuses.filter((x) => x.check === 'system').map((x) => x.id);
    const kinds = new Set<string>();
    for (const sc of SCENARIOS) {
      expect(sc.planned.length, sc.label).toBeGreaterThanOrEqual(2);
      for (const p of sc.planned) {
        expect(DAY_ORDER.indexOf(p.at), sc.label).toBeGreaterThan(DAY_ORDER.indexOf(sc.today));
        expect(p.time, sc.label).toMatch(/^\d\d:\d\d–\d\d:\d\d$/);
      }
      for (const f of sc.facts) {
        expect(DAY_ORDER, sc.label).toContain(f.at);
        expect(system, sc.label).toContain(f.excuse);
        expect(f.excuse, sc.label).not.toBe('incident');   // инцидент записан в журнале, а не в данных системы
        expect(f.found.length, sc.label).toBeGreaterThan(10);
        kinds.add(f.excuse);
      }
    }
    expect([...kinds].sort()).toEqual(['app_failure', 'company', 'store_delay', 'weather']);
  });

  it('первые смены: новичок на четвёртой смене, без сравнения, с ранним планированием', () => {
    const s = scenario('rookie');
    expect(s.isRookie).toBe(true);
    expect(s.shiftScore).toBe(85);
    expect(s.weekPoints).toBe(340);
    expect(s.shifts.map((x) => x.total)).toEqual([88, 85, 82, 85]);
    expect(s.level).toMatchObject({ done: 4, need: 30, left: 26 });
    expect(s.level.current.name).toBe('Новичок');
    expect(s.access).toMatchObject({ state: 'open', reason: 'newcomer', pct: 100, warning: null, hold: null });
    expect(s.league).toBeNull();
    expect(s.self.average).toBeNull();
    expect(earnedIds(s)).toEqual(['pdd', 'first_delivery', 'first_shift', 'ten']);
    expect(badge(s, 'tare_first')).toMatchObject({ done: 4, need: 5 });
    expect(s.fixes).toEqual([]);
    expect(s.load).toMatchObject({ daysInRow: 4, hours: 24, rest: false });
    // Уроки журнала — первые пункты списка «Что нужно освоить»: лента и список не расходятся
    const lessons = s.feed.filter((f) => f.text === 'Урок пройден').map((f) => f.detail).reverse();
    expect(lessons).toEqual(ROOKIE_LESSONS.slice(0, 4));
    expect(new Set(ROOKIE_LESSONS).size).toBe(ROOKIE_LESSONS.length);
  });

  it('ровная неделя: четыре закрытые смены, хороший балл, раннее планирование открыто', () => {
    const s = scenario('steady');
    expect(s.shiftScore).toBe(96);
    expect(s.weekPoints).toBe(382);
    expect(s.buckets).toEqual({ shifts: 200, ratings: 102, tare: 80 });
    expect(s.shifts.map((x) => x.total)).toEqual([100, 94, 97, 91]);
    expect(s.counters).toMatchObject({ shifts: 4, cleanShifts: 4, totalShifts: 122, deliveries: 51, cleanDeliveries: 51, hours: 28 });
    expect(s.level.current.name).toBe('Знаток района');
    expect(s.level).toMatchObject({ done: 122, need: 180, left: 58 });
    expect(s.access).toMatchObject({ state: 'open', reason: 'reliable', pct: 100, booked: 18, kept: 18 });
    expect(s.access.spare.text).toBe('Запасной пропуск: доступен');
    expect(s.rating).toBe(4.89);
    expect(s.self.average).toBe(95);
    expect(s.badges.filter((b) => b.earned).map((b) => b.id)).toEqual(['care', 'tare', 'local', 'pdd']);
    expect(s.earlyBadges.map((b) => b.id)).toEqual(['first_delivery', 'first_shift', 'ten', 'tare_first']);
    expect(badge(s, 'care').tier).toMatchObject({ reached: 2, of: 3, next: 2000 });
    expect(badge(s, 'school').done).toBe(3);
    expect(badge(s, 'thanks').done).toBe(9);
    expect(s.feed.filter((f) => f.kind === 'badge').map((f) => [f.at, f.text])).toEqual([['Чт', 'Знак «Свой район»']]);
    expect(s.fixes).toEqual([]);
    expect(s.load).toMatchObject({ daysInRow: 5, rest: false });
  });

  it('просевшая неделя: пауза раннего планирования несмотря на запасной пропуск, знаки на месте', () => {
    const s = scenario('dip');
    expect(s.shiftScore).toBe(72);
    expect(s.weekPoints).toBe(216);
    expect(s.shifts.map((x) => [x.at, x.total, x.remark])).toEqual([['Пн', 94, null], ['Ср', 82, null], ['Чт', 40, 'complaint']]);
    expect(s.counters).toMatchObject({
      missedSlots: 1, damageComplaints: 1, lowRatings: 1, incidents: 1, autoExcused: 3, excused: 0,
      shifts: 3, cleanShifts: 2, deliveries: 43, cleanDeliveries: 42,
    });
    expect(s.access).toMatchObject({ state: 'paused', reason: 'below', pct: 88, booked: 18, kept: 16, toRecover: 2 });
    expect(s.access.spare).toMatchObject({ left: 0, text: 'Запасной пропуск: использован, вернётся через 4 недели' });
    expect(s.fixes.map((f) => f.id)).toEqual(['slots', 'damage', 'ratings']);
    expect(s.level.current.name).toBe('Знаток района');
    expect(s.self.average).toBe(95);
    // Ничего не обнулилось: знаки на месте, замечания стоят в окне
    expect(s.badges.filter((b) => b.earned).map((b) => b.id)).toEqual(['care', 'tare', 'pdd']);
    expect(badge(s, 'care')).toMatchObject({ earned: true, misses: 1 });
    expect(badge(s, 'tare')).toMatchObject({ earned: true, misses: 1 });
    expect(badge(s, 'local').done).toBe(193);
    // Есть что оспорить: пропуск, жалоба, две оценки и запись о таре
    expect(s.feed.filter((f) => f.disputable).map((f) => [f.at, f.text])).toEqual([
      ['Чт', 'Тара возвращена не вся'], ['Чт', 'Оценка 1'], ['Чт', 'Оценка 2'], ['Чт', 'Жалоба на повреждение'], ['Вт', 'Пропущенный выход'],
    ]);
  });

  it('сценарии различаются по смыслу: балл ровной недели выше своего среднего, просевшей — ниже', () => {
    expect(scenario('steady').shiftScore).toBeGreaterThan(scenario('steady').self.average!);
    expect(scenario('dip').shiftScore).toBeLessThan(scenario('dip').self.average!);
  });
});
