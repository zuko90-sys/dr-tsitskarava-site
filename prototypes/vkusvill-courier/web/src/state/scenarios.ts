import type { BadgeCarry, ComplimentId, CourierEvent, EvaluateContext, ExcuseId } from '../engine/types';

/**
 * Что система знает о дне сама: сбой приложения, штормовое предупреждение,
 * поздняя сборка заказов, отмена выхода компанией. По этим данным она
 * подтверждает причину «не по моей вине». Инцидента здесь нет: он записан
 * в журнале событий. Запись может относиться и к завтрашнему дню:
 * штормовое предупреждение объявляют заранее.
 */
export interface SystemFact {
  at: string;
  /** Причина, которую подтверждает эта запись. */
  excuse: Extract<ExcuseId, 'company' | 'store_delay' | 'app_failure' | 'weather'>;
  /** Что нашла система, для строки «Подтверждено: …». */
  found: string;
}

/** Выход, запланированный на оставшиеся дни текущей недели. */
export interface PlannedExit {
  at: string;
  time: string;
}

export interface Scenario {
  id: string;
  label: string;
  ctx: EvaluateContext;
  /** Журнал недели. Заканчивается вечером дня today: смена этого дня закрыта. */
  events: CourierEvent[];
  /** Сегодняшний день сценария. */
  today: string;
  /** Данные системы по дням недели. */
  facts: SystemFact[];
  /** Запланированные выходы на дни после today. */
  planned: PlannedExit[];
}

interface Day {
  /** Тест по правилам движения сдают до первого выхода: без него к заказам не допускают. */
  pdd?: boolean;
  /** ok: вышел; warned: отменил вовремя; late: отменил позже срока; missed: не вышел. */
  slot?: 'ok' | 'missed' | 'warned' | 'late';
  deliveries?: number;
  incident?: boolean;
  /** Жалобы на повреждение. В журнале идут после доставок, к которым относятся. */
  damaged?: number;
  fives?: number;
  /** Пятёрки с комплиментом. */
  compliments?: ComplimentId[];
  fours?: number;
  twos?: number;
  ones?: number;
  helped?: number;
  mentored?: number;
  /** Пройденные уроки, по названию. */
  lessons?: string[];
  /** Спасибо от коллег: имя и слова. */
  kudos?: { from: string; text: string }[];
  tare?: 'all' | 'partial';
  /** clean: смена закрыта без замечаний магазина; noted: магазин оставил замечание. */
  shift?: 'clean' | 'noted';
  hours?: number;
}

/** Один день журнала. Порядок внутри дня определяет, когда в ленте появится знак. */
function day(at: string, d: Day): CourierEvent[] {
  const out: CourierEvent[] = [];
  const rep = (n: number, make: () => CourierEvent): void => {
    for (let i = 0; i < n; i++) out.push(make());
  };

  if (d.pdd) out.push({ type: 'pdd_test', at });
  if (d.slot === 'ok') out.push({ type: 'slot_attended', at });
  if (d.slot === 'missed') out.push({ type: 'slot_missed', at, warnedAhead: false });
  if (d.slot === 'warned') out.push({ type: 'slot_missed', at, warnedAhead: true });
  if (d.slot === 'late') out.push({ type: 'slot_missed', at, warnedAhead: true, late: true });

  rep(d.deliveries ?? 0, () => ({ type: 'delivery', at }));
  if (d.incident) out.push({ type: 'incident', at });
  rep(d.damaged ?? 0, () => ({ type: 'complaint', at, kind: 'damage' }));

  rep(d.fives ?? 0, () => ({ type: 'rating', at, stars: 5 }));
  for (const compliment of d.compliments ?? []) out.push({ type: 'rating', at, stars: 5, compliment });
  rep(d.fours ?? 0, () => ({ type: 'rating', at, stars: 4 }));
  rep(d.twos ?? 0, () => ({ type: 'rating', at, stars: 2 }));
  rep(d.ones ?? 0, () => ({ type: 'rating', at, stars: 1 }));

  rep(d.helped ?? 0, () => ({ type: 'helped', at }));
  rep(d.mentored ?? 0, () => ({ type: 'mentored', at }));
  for (const topic of d.lessons ?? []) out.push({ type: 'training', at, topic });
  for (const k of d.kudos ?? []) out.push({ type: 'kudos', at, from: k.from, text: k.text });

  if (d.tare) out.push({ type: 'tare_returned', at, all: d.tare === 'all' });
  if (d.shift) out.push({ type: 'shift_closed', at, clean: d.shift === 'clean', hours: d.hours });

  return out;
}

const week = (days: [string, Day][]): CourierEvent[] => days.flatMap(([at, d]) => day(at, d));

/* Все три журнала заканчиваются вечером четверга: смена четверга закрыта. */
const TODAY = 'Чт';

/**
 * Что новичок осваивает за первые смены. Пройденный урок записан в журнале
 * событием «урок пройден» с тем же названием, поэтому список на экране
 * и журнал говорят об одном и том же.
 */
export const ROOKIE_LESSONS = [
  'Собрать заказ по списку и сверить состав',
  'Проверить сроки годности при сборке',
  'Оформить возврат прямо у двери',
  'Найти подъезд по коду домофона',
  'Что делать, если клиента нет дома',
  'Как сдать тару в конце смены',
  'Холодовая цепь в жару: что везти в термосумке',
  'Если сломался велосипед посреди маршрута',
  'Если заказ повредился в дороге',
];

/* ─────────────────── Первые смены ─────────────────── */
/* Айгуль, первая неделя: четыре смены из тридцати и четыре урока из девяти. Её ни с кем не сравнивают. */
const rookie = week([
  ['Пн', { pdd: true, slot: 'ok', deliveries: 7, fives: 3, lessons: [ROOKIE_LESSONS[0], ROOKIE_LESSONS[1]], tare: 'all', shift: 'clean', hours: 6 }],
  ['Вт', { slot: 'ok', deliveries: 7, fives: 2, fours: 1, lessons: [ROOKIE_LESSONS[2]], tare: 'all', shift: 'clean', hours: 6 }],
  ['Ср', { slot: 'ok', deliveries: 7, fives: 2, lessons: [ROOKIE_LESSONS[3]], kudos: [{ from: 'Тимур А.', text: 'Для третьего дня очень ровно. Так и держи' }], tare: 'all', shift: 'clean', hours: 6 }],
  ['Чт', { slot: 'ok', deliveries: 6, fives: 1, compliments: ['polite'], fours: 1, tare: 'all', shift: 'clean', hours: 6 }],
]);

/* ─────────────────── Ровная неделя ─────────────────── */
/* Ислам, четыре смены из четырёх, ни одного пропуска. На этой неделе получен знак «Свой район». */
const steady = week([
  ['Пн', { slot: 'ok', deliveries: 13, fives: 4, compliments: ['polite'], tare: 'all', shift: 'clean', hours: 7 }],
  ['Вт', { slot: 'ok', deliveries: 13, fives: 4, helped: 1, kudos: [{ from: 'Марина К.', text: 'Спасибо, что забрал мой заказ' }], tare: 'all', shift: 'clean', hours: 7 }],
  ['Ср', { slot: 'ok', deliveries: 13, fives: 3, compliments: ['careful'], fours: 1, lessons: ['Холодовая цепь в жару'], tare: 'all', shift: 'clean', hours: 7 }],
  ['Чт', { slot: 'ok', deliveries: 12, fives: 3, fours: 1, helped: 1, kudos: [{ from: 'Тимур А.', text: 'Выручил с холодильником, я бы не успел' }], tare: 'all', shift: 'clean', hours: 7 }],
]);

/* ─────────────────── Просевшая неделя ─────────────────── */
/*
 * Тот же Ислам в другую неделю: пропущенный выход во вторник, падение в среду,
 * жалоба и низкие оценки в четверг. Жалобы и оценка за среду не учитываются
 * без заявки. Остальное можно оспорить: пропуск вторника подтвердит система
 * (выход перенесла компания), оценку четверга тоже (заказы собирали с опозданием),
 * жалобу четверга разберёт куратор.
 */
const dip = week([
  ['Пн', { slot: 'ok', deliveries: 16, fives: 4, kudos: [{ from: 'Женя Л.', text: 'Спасибо за подмену в субботу' }], tare: 'all', shift: 'clean', hours: 9 }],
  ['Вт', { slot: 'missed' }],
  ['Ср', { slot: 'ok', deliveries: 12, incident: true, damaged: 2, fives: 2, twos: 1, tare: 'all', shift: 'clean', hours: 7 }],
  ['Чт', { slot: 'ok', deliveries: 15, damaged: 1, fives: 2, fours: 1, twos: 1, ones: 1, tare: 'partial', shift: 'clean', hours: 8 }],
]);

/**
 * Что у Ислама накоплено к началу недели. Знаки первых смен получены давно
 * и остаются у него. У знаков с окном записаны удачные события и замечания в окне.
 */
const ISLAM_BADGES: Record<string, BadgeCarry> = {
  first_delivery: { done: 1, earned: true },
  first_shift: { done: 1, earned: true },
  ten: { done: 10, earned: true },
  tare_first: { done: 5, earned: true },
  pdd: { done: 1, earned: true },
  care: { done: 104, misses: 6, earned: true, total: 1530, tier: 2 },
  tare: { done: 16, misses: 1, earned: true },
  local: { done: 150 },
  school: { done: 2 },
  mentor: { done: 1 },
  helper: { done: 3 },
  thanks: { done: 7 },
};

/** Балл смены за четыре прошлые недели, шкала 0–100: для своего среднего и для лиги. */
const ISLAM_WEEKS = [93, 95, 94, 96];

export const SCENARIOS: Scenario[] = [
  {
    id: 'rookie',
    label: 'Первые смены',
    ctx: { shiftsBefore: 0, workedInRowBefore: 0 },
    events: rookie,
    today: TODAY,
    facts: [
      { at: 'Чт', excuse: 'app_failure', found: 'сбой приложения в четверг днём' },
    ],
    planned: [
      { at: 'Пт', time: '09:00–15:00' },
      { at: 'Сб', time: '09:00–15:00' },
    ],
  },
  {
    id: 'steady',
    label: 'Ровная неделя',
    ctx: {
      // В прошлое воскресенье тоже была смена: к вечеру четверга пять рабочих дней подряд
      shiftsBefore: 118, workedInRowBefore: 1,
      badgesBefore: ISLAM_BADGES, weeksBefore: ISLAM_WEEKS,
      // Три прошлые недели: все четырнадцать выходов отработаны
      slotsBefore: { booked: 14, kept: 14 },
    },
    events: steady,
    today: TODAY,
    facts: [
      { at: 'Чт', excuse: 'store_delay', found: 'заказы в четверг вечером собирали с опозданием' },
    ],
    planned: [
      { at: 'Пт', time: '09:00–16:00' },
      { at: 'Сб', time: '10:00–17:00' },
    ],
  },
  {
    id: 'dip',
    label: 'Просевшая неделя',
    ctx: {
      shiftsBefore: 118, workedInRowBefore: 0,
      badgesBefore: ISLAM_BADGES, weeksBefore: ISLAM_WEEKS,
      // За прошлые три недели один пропуск уже был: запасной пропуск использован
      slotsBefore: { booked: 14, kept: 13 },
    },
    events: dip,
    today: TODAY,
    facts: [
      { at: 'Вт', excuse: 'company', found: 'выход во вторник перенесла компания' },
      { at: 'Ср', excuse: 'weather', found: 'штормовое предупреждение на среду' },
      { at: 'Чт', excuse: 'store_delay', found: 'заказы в четверг собирали с опозданием' },
      // Предупреждение на завтра уже объявлено: событие, добавленное на пятницу, система тоже подтвердит
      { at: 'Пт', excuse: 'weather', found: 'штормовое предупреждение на пятницу' },
    ],
    planned: [
      { at: 'Пт', time: '14:00–20:00' },
      { at: 'Вс', time: '09:00–15:00' },
    ],
  },
];

export const PROFILE: Record<string, { name: string; initial: string; sub: string; weather: string }> = {
  rookie: { name: 'Айгуль', initial: 'А', sub: 'Даркстор «Примерный»', weather: 'Ясно, +18°' },
  steady: { name: 'Ислам', initial: 'И', sub: 'Даркстор «Примерный» · велосипед', weather: 'Облачно, +14°' },
  dip: { name: 'Ислам', initial: 'И', sub: 'Даркстор «Примерный» · велосипед', weather: 'Дождь, +6°' },
};

export function scenarioById(id: string): Scenario {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[1];
}
