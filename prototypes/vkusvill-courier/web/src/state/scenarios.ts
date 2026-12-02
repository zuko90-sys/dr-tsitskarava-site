import type { ComplimentId, CourierEvent, EvaluateContext } from '../engine/types';

export interface Scenario {
  id: string;
  label: string;
  ctx: EvaluateContext;
  events: CourierEvent[];
}

interface Day {
  incident?: boolean;
  /** Тест по правилам движения — до первого слота: без него к заказам не допускают. */
  pdd?: boolean;
  /** ok — вышел; warned — отказался вовремя; late — отказался позже срока; missed — не пришёл. */
  slot?: 'ok' | 'missed' | 'warned' | 'late';
  deliveries?: number;
  /** Жалоба и повреждённая доставка идут после чистых. */
  damaged?: number;
  fives?: number;
  fours?: number;
  threes?: number;
  /** Пятёрки с комплиментом. Идут после обычных, чтобы лента сворачивала пятёрки в одну строку. */
  compliments?: ComplimentId[];
  /** Пройденные уроки — по названию. */
  lessons?: string[];
  /** Спасибо от коллег — с именем и словами, как их написали. */
  kudos?: { from: string; text: string }[];
  tare?: 'all' | 'partial';
  helped?: number;
  mentored?: number;
  shift?: 'clean' | 'noted';
  hours?: number;
}

/**
 * Один день журнала. Порядок внутри дня не случайный: он определяет,
 * в какой момент закроется знак или цель, а значит и то, что попадёт в ленту.
 */
function day(at: string, d: Day): CourierEvent[] {
  const out: CourierEvent[] = [];
  const rep = (n: number, make: () => CourierEvent) => {
    for (let i = 0; i < n; i++) out.push(make());
  };

  if (d.incident) out.push({ type: 'incident', at });
  if (d.pdd) out.push({ type: 'pdd_test', at });
  if (d.slot === 'ok') out.push({ type: 'slot_attended', at });
  if (d.slot === 'missed') out.push({ type: 'slot_missed', at, warnedAhead: false });
  if (d.slot === 'warned') out.push({ type: 'slot_missed', at, warnedAhead: true });
  if (d.slot === 'late') out.push({ type: 'slot_missed', at, warnedAhead: true, late: true });

  rep(d.deliveries ?? 0, () => ({ type: 'delivery', at, clean: true }));
  for (let i = 0; i < (d.damaged ?? 0); i++) {
    out.push({ type: 'complaint', at, kind: 'damage' });
    out.push({ type: 'delivery', at, clean: false });
  }

  rep(d.fives ?? 0, () => ({ type: 'rating', at, stars: 5 }));
  for (const compliment of d.compliments ?? []) out.push({ type: 'rating', at, stars: 5, compliment });
  rep(d.fours ?? 0, () => ({ type: 'rating', at, stars: 4 }));
  rep(d.threes ?? 0, () => ({ type: 'rating', at, stars: 3 }));

  rep(d.helped ?? 0, () => ({ type: 'helped', at }));
  rep(d.mentored ?? 0, () => ({ type: 'mentored', at }));
  for (const topic of d.lessons ?? []) out.push({ type: 'training', at, topic });
  for (const k of d.kudos ?? []) out.push({ type: 'kudos', at, from: k.from, text: k.text });

  if (d.tare) out.push({ type: 'tare_returned', at, all: d.tare === 'all' });
  if (d.shift) out.push({ type: 'shift_closed', at, clean: d.shift === 'clean', hours: d.hours });

  return out;
}

const week = (days: [string, Day][]): CourierEvent[] => days.flatMap(([at, d]) => day(at, d));

/* ─────────────────── Первые смены ─────────────────── */
/* Айгуль, четвёртая смена. Её ни с кем не сравнивают, раннее окно открыто. */
const rookie = week([
  ['Пн', { pdd: true, slot: 'ok', deliveries: 7, fives: 3, lessons: ['Как сдать тару в конце смены'], tare: 'all', shift: 'clean', hours: 6 }],
  ['Вт', { slot: 'ok', deliveries: 7, fives: 2, fours: 1, tare: 'all', shift: 'clean', hours: 6 }],
  ['Ср', { slot: 'ok', deliveries: 7, fives: 2, lessons: ['Упаковка хрупкого'], kudos: [{ from: 'Тимур А.', text: 'Для третьего дня очень ровно. Так и держи' }], tare: 'all', shift: 'clean', hours: 6 }],
  ['Чт', { slot: 'ok', deliveries: 6, fives: 1, compliments: ['polite'], fours: 1, tare: 'all', shift: 'clean', hours: 6 }],
]);

/* ─────────────────── Ровная неделя ─────────────────── */
/* Ислам, пять смен из пяти, ни одного пропуска. */
const steady = week([
  ['Пн', { slot: 'ok', deliveries: 13, fives: 6, compliments: ['polite'], tare: 'all', shift: 'clean', hours: 7 }],
  ['Вт', { slot: 'ok', deliveries: 13, fives: 6, tare: 'all', helped: 1, kudos: [{ from: 'Марина К.', text: 'Спасибо, что забрал мой заказ на Вернадского' }], shift: 'clean', hours: 7 }],
  ['Ср', { slot: 'ok', deliveries: 13, fives: 6, compliments: ['careful'], lessons: ['Холодовая цепь в жару'], tare: 'all', shift: 'clean', hours: 7 }],
  ['Чт', { slot: 'ok', deliveries: 12, fives: 6, fours: 1, tare: 'all', helped: 1, kudos: [{ from: 'Тимур А.', text: 'Выручил с холодильником, я бы не успел' }], shift: 'clean', hours: 7 }],
  ['Пт', { slot: 'ok', deliveries: 13, fives: 5, compliments: ['tare'], tare: 'all', shift: 'clean', hours: 7 }],
]);

/* ─────────────────── Просевшая неделя ─────────────────── */
/* Тот же Ислам: три смены из пяти, падение, три жалобы на упаковку. */
const dip = week([
  ['Пн', { slot: 'ok', deliveries: 18, fives: 12, kudos: [{ from: 'Женя Л.', text: 'Спасибо за подмену в субботу' }], tare: 'all', shift: 'clean', hours: 10 }],
  ['Вт', { slot: 'missed' }],
  ['Ср', { slot: 'ok', deliveries: 16, damaged: 1, fives: 6, threes: 2, tare: 'partial', shift: 'noted', hours: 9 }],
  ['Чт', { slot: 'missed' }],
  ['Пт', { incident: true, slot: 'ok', deliveries: 14, damaged: 2, fives: 5, threes: 3, tare: 'all', shift: 'noted', hours: 9 }],
]);

/** Что у Ислама накоплено к началу недели. Знаки с окном — число удачных событий в окне. */
const ISLAM_BADGES = { care: 36, tare: 10, local: 136, pdd: 1, school: 2, mentor: 1, helper: 3, thanks: 7 };
/** Баллы трёх прошлых недель — для своего среднего и для лиги. */
const ISLAM_WEEKS = [150, 158, 151];

export const SCENARIOS: Scenario[] = [
  {
    id: 'rookie',
    label: 'Первые смены',
    ctx: { shiftsBefore: 0, workedInRowBefore: 0 },
    events: rookie,
  },
  {
    id: 'steady',
    label: 'Ровная неделя',
    ctx: {
      shiftsBefore: 63, workedInRowBefore: 0,
      badgesBefore: ISLAM_BADGES, weeksBefore: ISLAM_WEEKS,
      // Три прошлые недели: все пятнадцать слотов отработаны
      slotsBefore: { booked: 15, kept: 15 },
    },
    events: steady,
  },
  {
    id: 'dip',
    label: 'Просевшая неделя',
    ctx: {
      shiftsBefore: 65, workedInRowBefore: 0,
      badgesBefore: ISLAM_BADGES, weeksBefore: ISLAM_WEEKS,
      // В прошлые три недели уже была одна неявка
      slotsBefore: { booked: 15, kept: 14 },
    },
    events: dip,
  },
];

export const PROFILE: Record<string, { name: string; initial: string; sub: string; weather: string }> = {
  rookie: { name: 'Айгуль', initial: 'А', sub: 'Профсоюзная, 43 · 4-я смена', weather: 'Ясно, +18°' },
  steady: { name: 'Ислам', initial: 'И', sub: 'Профсоюзная, 43 · велосипед', weather: 'Облачно, +14°' },
  dip: { name: 'Ислам', initial: 'И', sub: 'Профсоюзная, 43 · велосипед', weather: 'Дождь, +6°, скользко' },
};

export function scenarioById(id: string): Scenario {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[1];
}
