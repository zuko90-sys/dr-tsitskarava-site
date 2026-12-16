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

/** Выход, запланированный на оставшиеся дни текущей недели. Время записано как «09:00–15:00». */
export interface PlannedExit {
  at: string;
  time: string;
}

/** Обычный рабочий день курьера. Из него складывается день, который симулятор записывает кнопкой «следующий день». */
export interface UsualDay {
  deliveries: number;
  fives: number;
  fours: number;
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
  /** Обычный рабочий день этого курьера. */
  usual: UsualDay;
  /**
   * С какой позиции журнала записи ещё не просмотрены. К началу показа курьер
   * не видел только то, что пришло после последней доставки сегодняшнего дня.
   */
  unreadFrom: number;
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
  for (const topic of d.lessons ?? []) out.push(ROOKIE_LESSONS.includes(topic) ? { type: 'training', at, topic } : { type: 'training', at, topic, course: true });
  for (const k of d.kudos ?? []) out.push({ type: 'kudos', at, from: k.from, text: k.text });

  if (d.tare) out.push({ type: 'tare_returned', at, all: d.tare === 'all' });
  if (d.shift) out.push({ type: 'shift_closed', at, clean: d.shift === 'clean', hours: d.hours });

  return out;
}

const week = (days: [string, Day][]): CourierEvent[] => days.flatMap(([at, d]) => day(at, d));

/** Позиция сразу за последней доставкой журнала. */
function afterLastDelivery(events: CourierEvent[]): number {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === 'delivery') return i + 1;
  }
  return 0;
}

/* ─────────────────── Время выхода ─────────────────── */

/** «09:00» в минутах от полуночи. */
export function minutesOf(clock: string): number {
  const [h, m] = clock.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/** Начало выхода, в минутах от полуночи. */
export const exitStart = (time: string): number => minutesOf(time.split('–')[0] ?? '');

/** Длина выхода в часах. */
export function exitHours(time: string): number {
  const [from, to] = time.split('–');
  const minutes = minutesOf(to ?? '') - minutesOf(from ?? '');
  return minutes > 0 ? Math.round(minutes / 30) / 2 : 0;
}

/** Минуты от полуночи как «09:00». */
export function clockOf(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Чем закончился рабочий день, который симулятор записывает целиком. */
export type WorkedDay = 'clean' | 'noted' | 'tare' | 'long';

/**
 * События обычного рабочего дня: выход, доставки, оценки, тара, закрытая смена.
 * clean: без замечаний; noted: магазин оставил замечание при закрытии;
 * tare: тара сдана не вся; long: смена длиной longHours.
 */
export function workedDay(scenario: Scenario, at: string, kind: WorkedDay, hours: number): CourierEvent[] {
  return day(at, {
    slot: 'ok',
    deliveries: scenario.usual.deliveries,
    fives: scenario.usual.fives,
    fours: scenario.usual.fours,
    tare: kind === 'tare' ? 'partial' : 'all',
    shift: kind === 'noted' ? 'noted' : 'clean',
    hours,
  });
}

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
  'Оформить возврат у двери клиента',
  'Найти подъезд по коду домофона',
  'Знать, что делать, если клиента нет дома',
  'Сдать тару в конце смены',
  'Правильно везти охлаждённые продукты в жару',
  'Знать, что делать, если сломался велосипед',
  'Знать, что делать, если заказ повредился в дороге',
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
  ['Ср', { slot: 'ok', deliveries: 13, fives: 3, compliments: ['careful'], fours: 1, lessons: ['Охлаждённые продукты в жару'], tare: 'all', shift: 'clean', hours: 7 }],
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
    usual: { deliveries: 7, fives: 2, fours: 1 },
    unreadFrom: afterLastDelivery(rookie),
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
    usual: { deliveries: 13, fives: 4, fours: 1 },
    unreadFrom: afterLastDelivery(steady),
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
    usual: { deliveries: 13, fives: 3, fours: 1 },
    unreadFrom: afterLastDelivery(dip),
  },
];

// Погода без градусов: в концепте нет календарных дат, и время года на экране ничем не задано
export const PROFILE: Record<string, { name: string; initial: string; sub: string; weather: string }> = {
  rookie: { name: 'Айгуль', initial: 'А', sub: 'Даркстор «Примерный»', weather: 'Ясно' },
  steady: { name: 'Ислам', initial: 'И', sub: 'Даркстор «Примерный» · велосипед', weather: 'Облачно' },
  dip: { name: 'Ислам', initial: 'И', sub: 'Даркстор «Примерный» · велосипед', weather: 'Дождь и ветер' },
};

/* ─────────────────── Магазин и наставник ─────────────────── */

/**
 * Магазин курьера, пример. Название условное: настоящих адресов в концепте нет.
 * others — заказы остальных курьеров магазина за неделю: всего и без замечаний.
 * Из них и из заказов курьера складывается цель магазина.
 */
export const STORE = {
  name: 'Даркстор «Примерный»',
  others: { all: 720, clean: 705 },
};

/** Наставник новичка. Имя вымышлено. */
export const MENTOR = {
  name: 'Тимур А.',
  initial: 'Т',
  role: 'Опора команды · 4 года в магазине',
};

/* ─────────────────── Выходы следующей недели ─────────────────── */

/** Выход, который можно запланировать на следующую неделю. Календарных чисел нет: только день и время. */
export interface WeekSlot {
  day: string;
  time: string;
  /** Ранний: открывается раньше тем, у кого раннее планирование открыто. */
  early: boolean;
  /** Уже занят другим курьером. */
  taken?: boolean;
}

// Три выхода из пяти ранние: это доля rules.reliability.earlySharePct.
export const NEXT_WEEK: WeekSlot[] = [
  { day: 'Пн', time: '09:00–15:00', early: true },
  { day: 'Вт', time: '14:00–20:00', early: false },
  { day: 'Ср', time: '09:00–15:00', early: true },
  { day: 'Чт', time: '14:00–20:00', early: true, taken: true },
  { day: 'Пт', time: '09:00–15:00', early: false },
];

/* ─────────────────── Уроки для опытного курьера ─────────────────── */

/** Короткие уроки знака «Школа курьера». Новичок проходит ROOKIE_LESSONS. */
export const COURSE_LESSONS = [
  'Упаковка хрупкого',
  'Сложные адреса и домофоны',
  'Что делать при падении',
  'Тара: что сдавать в конце смены',
];

/* ─────────────────── Заявки магазина: пример для роли «Куратор» ─────────────────── */

/** Заявка другого курьера в очереди куратора. Имена вымышлены. */
export interface QueueSample {
  id: string;
  who: string;
  /** Что оспаривается, словами. */
  label: string;
  at: string;
  reason: ExcuseId;
  /** Пояснение курьера. */
  note: string;
  /** Сколько дней заявка ждёт ответа. */
  waitDays: number;
}

export const CURATOR_QUEUE: QueueSample[] = [
  { id: 'q1', who: 'Руслан Д.', label: 'Жалоба на повреждение', at: 'Вт', reason: 'packing', note: 'Пакет с молоком протёк ещё на сборке, фото есть в чате заказа.', waitDays: 1 },
  { id: 'q2', who: 'Ольга В.', label: 'Оценка 1', at: 'Ср', reason: 'customer', note: 'Клиент не открыл дверь и не отвечал на звонки.', waitDays: 2 },
  { id: 'q3', who: 'Денис П.', label: 'Пропущенный выход', at: 'Пн', reason: 'other', note: 'По дороге на выход сломался велосипед.', waitDays: 2 },
];

/**
 * Обращения магазина за месяц к началу показа, пример. Три заявки из CURATOR_QUEUE
 * ещё ждут ответа, поэтому отвеченных на три меньше. answerDays: сумма дней ответа
 * по отвеченным, из неё считается средний срок.
 */
export const STORE_APPEALS = { month: 41, answered: 38, upheld: 13, answerDays: 76 };

export function scenarioById(id: string): Scenario {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[1];
}
