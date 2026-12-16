import { DAY_ORDER, dayIndex } from '../engine/days';
import { evaluate, isValidEvent, markAll, pointRuleFor } from '../engine/engine';
import { RULES } from '../engine/rules';
import type { AccessState, CourierEvent, ExcuseId, FeedEntry, Snapshot } from '../engine/types';
import {
  appealStats, buildQueue, cleanNote, disputable, excusesFor, ownQueueIndex, systemFinds,
  type Appeal, type AppealStats, type QueueDecision, type QueueItem,
} from './appeals';
import {
  CURATOR_QUEUE, NEXT_WEEK, PROFILE, ROOKIE_LESSONS, SCENARIOS, STORE_APPEALS,
  clockOf, exitHours, exitStart, minutesOf, scenarioById, workedDay,
  type PlannedExit, type Scenario, type WorkedDay,
} from './scenarios';

/**
 * Хранилище показа.
 *
 * Состояние мира не хранится и не правится на месте. Есть сценарий и журнал
 * действий показа: нажатия в симуляторе, действия курьера в телефоне и решения
 * куратора. Мир каждый раз получается проигрыванием этих действий поверх
 * исходных данных сценария. Отсюда три свойства:
 *  · «Отменить последнее» убирает последнее действие показа и никогда не трогает события сценария;
 *  · в localStorage лежат только сценарий, действия и навигация, а при восстановлении
 *    каждое действие проходит те же проверки, что и живое нажатие;
 *  · сегодняшний день один на всё приложение: это world.day, наружу он выходит через today().
 */

/* ─────────────────────────── НАВИГАЦИЯ И ЗРИТЕЛЬ ─────────────────────────── */

/**
 * Экраны телефона. Четыре вкладки как в действующем приложении: «Выходы» (slots),
 * «Доступные» (available), «Сборка» (picking), «Профиль» (profile). Раздел
 * «Мой прогресс» открывается из профиля, в нём четыре экрана: «Неделя» (week),
 * «Прогресс» (progress), «Команда» (team), «События» (feed).
 */
export const SCREENS = ['slots', 'available', 'picking', 'profile', 'week', 'progress', 'team', 'feed'] as const;
export type ScreenId = (typeof SCREENS)[number];

/** Экран, с которого начинается показ: «Профиль → Мой прогресс → Неделя». */
export const HOME_SCREEN: ScreenId = 'week';

/** Экран с лентой событий. Пока он на виду, записи считаются просмотренными. */
export const FEED_SCREEN: ScreenId = 'feed';

/** Шторки: «Не по моей вине», «Правила» и «Как считается надёжность». */
export type SheetId = 'appeal' | 'rules' | 'reliability';

/** Кто смотрит страницу: курьер в телефоне, куратор магазина или руководитель. */
export const ROLES = ['courier', 'curator', 'manager'] as const;
export type Role = (typeof ROLES)[number];

/** Категория курьера: самозанятый, курьер партнёра или штатный. */
export const CATEGORIES = ['self', 'partner', 'staff'] as const;
export type Category = (typeof CATEGORIES)[number];

/** Вкладка боковой панели: маршрут показа или события симулятора. */
export const PANELS = ['tour', 'events'] as const;
export type PanelTab = (typeof PANELS)[number];

/** Сколько шагов в маршруте показа. */
export const TOUR_STEPS = 5;

/** Вопрос, на который курьер должен ответить, прежде чем действие выполнится. */
export type Ask =
  /** Отпустить свой выход следующей недели. */
  | { kind: 'release'; day: string }
  /** Отменить выход этой недели. */
  | { kind: 'cancel'; at: string }
  /** Передать выход этой недели коллеге. */
  | { kind: 'hand'; at: string };

interface Nav {
  scenarioId: string;
  screen: ScreenId;
  role: Role;
  category: Category;
  panel: PanelTab;
  /** Шаг маршрута показа, с нуля. null: маршрут не начат. */
  tourStep: number | null;
  sheet: SheetId | null;
  picked: number | null;
  ask: Ask | null;
}

/* ─────────────────────────── МИР ─────────────────────────── */

/**
 * Что с запланированным выходом этой недели.
 * planned: ждёт своего дня; confirmed: курьер подтвердил; handing: передаётся, коллеги его видят;
 * handed: коллега взял, за курьером выход не числится; cancelled: отменён бесплатно;
 * late: отменён позже срока; attended: вышел; missed: пропустил.
 */
export type ExitStatus =
  | 'planned' | 'confirmed' | 'handing' | 'handed' | 'cancelled' | 'late' | 'attended' | 'missed';

const ACTIVE: readonly ExitStatus[] = ['planned', 'confirmed', 'handing'];
const isActive = (status: ExitStatus | undefined): boolean => status !== undefined && ACTIVE.includes(status);

/** За сколько часов до выхода приходят напоминания. */
export const REMINDERS = { day: 24, hours: 2 } as const;
export type ReminderKind = keyof typeof REMINDERS;

/** Чем закончился день, который симулятор записывает целиком. off: день без выхода. */
export type DayOutcome = WorkedDay | 'missed' | 'off';
const OUTCOMES: readonly DayOutcome[] = ['clean', 'noted', 'tare', 'long', 'missed', 'off'];

/** События, которые симулятор добавляет на сегодняшний день. Выходы и смены записывает итог дня. */
const TODAY_TYPES = [
  'rating', 'complaint', 'delivery', 'helped', 'mentored', 'kudos', 'client_thanks', 'training', 'incident',
] as const;
type TodayType = (typeof TODAY_TYPES)[number];
/** События заказа и смены. Их можно подать только в день, когда курьер работает: в день без смены их не к чему отнести. */
const WORK_TYPES: readonly string[] = ['rating', 'complaint', 'delivery', 'mentored', 'incident'];
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** Событие симулятора без дня: день ставит хранилище, и это всегда сегодня. */
export type TodayInput = DistOmit<Extract<CourierEvent, { type: TodayType }>, 'at' | 'excused'>;

/** Одно действие показа. Журнал таких действий и есть всё, что сделано поверх сценария. */
export type DemoAction =
  | { t: 'event'; event: CourierEvent }
  | { t: 'day'; outcome: DayOutcome }
  | { t: 'remind'; kind: ReminderKind }
  | { t: 'taken' }
  | { t: 'exit'; at: string; op: 'confirm' | 'hand' | 'cancel' }
  | { t: 'contest'; index: number; reason: ExcuseId; note?: string }
  | { t: 'decide'; index: number; ok: boolean; reply?: string }
  | { t: 'queue'; id: string; ok: boolean; reply?: string }
  | { t: 'ack'; index: number }
  | { t: 'slot'; day: string }
  | { t: 'league' };

interface World {
  /** Журнал событий: сценарий и всё, что добавлено в показе. Только дописывается. */
  events: CourierEvent[];
  /** Сегодня. */
  day: string;
  /** Запланированные выходы остатка недели: день → что с выходом. */
  exits: Record<string, ExitStatus>;
  /** Напоминание на экране курьера: о каком выходе и какое. */
  reminder: { kind: ReminderKind; at: string } | null;
  appeals: Appeal[];
  /** Решения куратора по заявкам других курьеров. */
  queue: Record<string, QueueDecision>;
  /** Выбранные выходы следующей недели. */
  mySlots: string[];
  /** Позиции инцидентов, у которых курьер отметил «Я в порядке». */
  acked: number[];
  leagueOptIn: boolean;
}

function freshWorld(s: Scenario): World {
  const exits: Record<string, ExitStatus> = {};
  for (const p of s.planned) exits[p.at] = 'planned';
  return {
    events: s.events, day: s.today, exits, reminder: null,
    appeals: [], queue: {}, mySlots: [], acked: [], leagueOptIn: false,
  };
}

/* ─────────────────────────── ВРЕМЯ ─────────────────────────── */

const DAY_MIN = 24 * 60;

const plannedAt = (s: Scenario, at: string): PlannedExit | undefined => s.planned.find((p) => p.at === at);

/** Выход сегодня ещё впереди: утро дня выхода. Иначе на экране вечер, итог дня известен. */
function pendingOf(w: World, s: Scenario): PlannedExit | null {
  const p = plannedAt(s, w.day);
  return p && isActive(w.exits[p.at]) ? p : null;
}

/** Ближайший действующий выход: сегодняшний, если он ещё впереди, или первый из следующих. */
function nearestActive(w: World, s: Scenario): PlannedExit | null {
  const today = dayIndex(w.day);
  let best: PlannedExit | null = null;
  for (const p of s.planned) {
    if (!isActive(w.exits[p.at]) || dayIndex(p.at) < today) continue;
    if (best === null || dayIndex(p.at) < dayIndex(best.at)) best = p;
  }
  return best;
}

/**
 * Что за день сегодня. before: утро, выход ещё впереди; worked: смена этого дня закрыта;
 * free: день без смены (выходной, пропуск, отменённый или переданный выход).
 */
export type DayKind = 'before' | 'worked' | 'free';

function dayKindOf(w: World, s: Scenario): DayKind {
  if (pendingOf(w, s)) return 'before';
  return w.events.some((e) => e.type === 'shift_closed' && e.at === w.day) ? 'worked' : 'free';
}

/**
 * «Сейчас» в минутах от начала недели. Показ всегда стоит на вечере дня:
 * итог дня известен, считается его конец. Исключение одно: после напоминания
 * за два часа наступает утро дня выхода, и до выхода остаётся REMINDERS.hours.
 */
function nowMinutes(w: World, s: Scenario): number {
  const pending = pendingOf(w, s);
  return pending
    ? dayIndex(w.day) * DAY_MIN + exitStart(pending.time) - REMINDERS.hours * 60
    : (dayIndex(w.day) + 1) * DAY_MIN;
}

/** День, итог которого запишет кнопка «следующий день»: сегодня, если выход ещё впереди, иначе завтра. null: неделя закончилась. */
function outcomeDay(w: World, s: Scenario): string | null {
  if (pendingOf(w, s)) return w.day;
  return DAY_ORDER[dayIndex(w.day) + 1] ?? null;
}

/* ─────────────────────────── ВЫХОДЫ ─────────────────────────── */

/** Чем обернётся отмена сейчас: бесплатно по сроку, бесплатно после рабочих дней подряд или половина пропуска. */
export type CancelTerms = 'free' | 'rest' | 'late';

/** Запланированный выход этой недели, как его видит экран. */
export interface ExitView {
  at: string;
  time: string;
  status: ExitStatus;
  /** Выход ещё за курьером: запланирован, подтверждён или передаётся. */
  active: boolean;
  when: 'past' | 'today' | 'tomorrow' | 'later';
  /** Чем обернётся отмена сейчас. null у выхода, который уже не действует. */
  cancel: CancelTerms | null;
  /** Срок бесплатной отмены: день, время и прошёл ли он. */
  deadline: { day: string; time: string; passed: boolean } | null;
}

const lateCancel = (at: string): CourierEvent => ({ type: 'slot_missed', at, warnedAhead: true, late: true });

function cancelTerms(w: World, s: Scenario, p: PlannedExit): CancelTerms {
  const start = dayIndex(p.at) * DAY_MIN + exitStart(p.time);
  if (start - nowMinutes(w, s) >= RULES.reliability.freeCancelHours * 60) return 'free';
  // Позднюю отмену после рабочих дней подряд движок не учитывает сам: спрашиваем у него
  const marks = markAll([...w.events, lateCancel(p.at)], RULES, s.ctx);
  return marks[marks.length - 1].why === 'rest' ? 'rest' : 'late';
}

function exitViews(w: World, s: Scenario): ExitView[] {
  const today = dayIndex(w.day);
  const now = nowMinutes(w, s);
  return s.planned.map((p) => {
    const status = w.exits[p.at] ?? 'planned';
    const active = isActive(status);
    const ahead = dayIndex(p.at) - today;
    // Срок бесплатной отмены: начало выхода минус freeCancelHours
    const limit = dayIndex(p.at) * DAY_MIN + exitStart(p.time) - RULES.reliability.freeCancelHours * 60;
    const limitDay = Math.floor(limit / DAY_MIN);
    const day = DAY_ORDER[limitDay];
    return {
      at: p.at, time: p.time, status, active,
      when: ahead < 0 ? 'past' : ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : 'later',
      cancel: active ? cancelTerms(w, s, p) : null,
      deadline: day === undefined ? null : { day, time: clockOf(limit - limitDay * DAY_MIN), passed: now > limit },
    };
  });
}

/* ─────────────────────────── ВЫХОДЫ СЛЕДУЮЩЕЙ НЕДЕЛИ ─────────────────────────── */

/**
 * free: можно выбрать сейчас; mine: выбран; taken: занят другим курьером;
 * later: ещё не открылся (когда откроется, сказано в opens); hold: пауза после причины «Болею».
 */
export type SlotState = 'free' | 'mine' | 'taken' | 'later' | 'hold';

export interface SlotView {
  day: string;
  time: string;
  /** Ранний выход: открывается раньше тем, у кого раннее планирование открыто. */
  early: boolean;
  state: SlotState;
  /** Когда выход откроется этому курьеру. Есть только у состояния later. */
  opens: { day: string; time: string } | null;
}

function slotViews(w: World, s: Scenario, access: AccessState): SlotView[] {
  const r = RULES.reliability;
  const now = nowMinutes(w, s);
  const isOpen = (o: { day: string; time: string }): boolean => now >= dayIndex(o.day) * DAY_MIN + minutesOf(o.time);
  const generalOpen = isOpen(r.generalOpens);
  const earlyOpen = isOpen(r.earlyOpens);
  return NEXT_WEEK.map((slot) => {
    const early = slot.early && access.state === 'open';
    const open = generalOpen || (early && earlyOpen);
    const state: SlotState = slot.taken ? 'taken'
      : w.mySlots.includes(slot.day) ? 'mine'
        : access.hold ? 'hold'
          : open ? 'free' : 'later';
    return {
      day: slot.day, time: slot.time, early: slot.early, state,
      opens: state === 'later' ? (early ? r.earlyOpens : r.generalOpens) : null,
    };
  });
}

/* ─────────────────────────── РАСЧЁТ ─────────────────────────── */

interface Evaluated { events: CourierEvent[]; day: string; over: boolean; ctx: Scenario['ctx']; snapshot: Snapshot }
const lastEval: { on: Evaluated | null; off: Evaluated | null } = { on: null, off: null };

/**
 * Снимок движка для этого мира. Последний расчёт с лигой и без неё запоминается:
 * экраны и проверки действий спрашивают его по многу раз.
 */
function snapshotOf(w: World, s: Scenario, league: boolean): Snapshot {
  const key = league ? 'on' : 'off';
  // Вечером день закончен: если работы не было, серия рабочих дней оборвана. Утром выход ещё впереди.
  const over = pendingOf(w, s) === null;
  const hit = lastEval[key];
  if (hit && hit.events === w.events && hit.day === w.day && hit.over === over && hit.ctx === s.ctx) return hit.snapshot;
  const snapshot = evaluate(w.events, RULES, { ...s.ctx, leagueOptIn: league, today: w.day, dayOver: over });
  lastEval[key] = { events: w.events, day: w.day, over, ctx: s.ctx, snapshot };
  return snapshot;
}

/* ─────────────────────────── ДЕЙСТВИЯ: ПРОВЕРКА И ПРИМЕНЕНИЕ ─────────────────────────── */

const TEXT_MAX = 200;
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= TEXT_MAX;

/**
 * Событие симулятора: известного вида, на сегодняшний день, без пометки
 * «не по моей вине» и без лишних полей. Возвращает чистую копию или null.
 */
function todayEvent(raw: unknown, day: string): CourierEvent | null {
  if (!isValidEvent(raw) || raw.at !== day) return null;
  const at = day;
  switch (raw.type) {
    case 'rating': {
      const known = raw.compliment === undefined || RULES.compliments.some((c) => c.id === raw.compliment);
      if (!known) return null;
      return raw.compliment === undefined
        ? { type: 'rating', at, stars: raw.stars }
        : { type: 'rating', at, stars: raw.stars, compliment: raw.compliment };
    }
    case 'complaint': return { type: 'complaint', at, kind: raw.kind };
    case 'kudos': return isText(raw.from) && isText(raw.text) ? { type: 'kudos', at, from: raw.from, text: raw.text } : null;
    case 'training':
      if (!isText(raw.topic)) return null;
      return raw.course === true ? { type: 'training', at, topic: raw.topic, course: true } : { type: 'training', at, topic: raw.topic };
    case 'delivery': case 'helped': case 'mentored': case 'client_thanks': case 'incident':
      return { type: raw.type, at };
    default: return null;
  }
}

const excuse = (events: CourierEvent[], index: number, reason: ExcuseId): CourierEvent[] =>
  events.map((e, i) => (i === index ? { ...e, excused: reason } as CourierEvent : e));

/** Причина отказа: обязательна и записана чисто. */
const replyOf = (ok: boolean, reply: string | undefined): string | null | undefined => {
  if (ok) return reply === undefined ? undefined : null;
  return reply !== undefined && cleanNote(reply) === reply ? reply : null;
};

/**
 * Применяет действие к миру. null: действие сейчас невозможно. Живое нажатие
 * в таком случае ничего не делает, а при восстановлении из хранилища это
 * значит, что сохранённые данные испорчены.
 */
function apply(w: World, a: DemoAction, s: Scenario): World | null {
  switch (a.t) {
    case 'event': {
      const event = todayEvent(a.event, w.day);
      if (!event) return null;
      // Оценку, жалобу и доставку в день без смены отнести не к чему
      if (WORK_TYPES.includes(event.type) && dayKindOf(w, s) === 'free') return null;
      return { ...w, events: [...w.events, event] };
    }

    case 'day': {
      const day = outcomeDay(w, s);
      if (day === null) return null;
      const exit = plannedAt(s, day);
      const active = exit !== undefined && isActive(w.exits[day]);
      if (a.outcome === 'off') return active ? null : { ...w, day, reminder: null };
      if (!exit || !active) return null;
      if (a.outcome === 'missed') {
        return {
          ...w, day, reminder: null, exits: { ...w.exits, [day]: 'missed' },
          events: [...w.events, { type: 'slot_missed', at: day, warnedAhead: false }],
        };
      }
      const hours = a.outcome === 'long' ? RULES.load.stopAfterHours : exitHours(exit.time);
      return {
        ...w, day, reminder: null, exits: { ...w.exits, [day]: 'attended' },
        events: [...w.events, ...workedDay(s, day, a.outcome, hours)],
      };
    }

    case 'remind': {
      const exit = nearestActive(w, s);
      if (!exit) return null;
      const ahead = dayIndex(exit.at) - dayIndex(w.day);
      if (w.reminder?.kind === a.kind && w.reminder.at === exit.at) return null;
      // За сутки напоминают накануне. За два часа — утром дня выхода: наступает этот день.
      if (a.kind === 'day') return ahead === 1 ? { ...w, reminder: { kind: 'day', at: exit.at } } : null;
      return ahead === 0 || ahead === 1 ? { ...w, day: exit.at, reminder: { kind: 'hours', at: exit.at } } : null;
    }

    case 'taken': {
      const exit = s.planned.find((p) => w.exits[p.at] === 'handing');
      if (!exit) return null;
      return {
        ...w, exits: { ...w.exits, [exit.at]: 'handed' },
        reminder: w.reminder?.at === exit.at ? null : w.reminder,
        events: [...w.events, { type: 'slot_handed', at: exit.at }],
      };
    }

    case 'exit': {
      const exit = plannedAt(s, a.at);
      const status = w.exits[a.at];
      if (!exit || !isActive(status)) return null;
      const reminder = w.reminder?.at === a.at ? null : w.reminder;
      if (a.op === 'confirm') {
        return status === 'confirmed' ? null : { ...w, reminder, exits: { ...w.exits, [a.at]: 'confirmed' } };
      }
      if (a.op === 'hand') {
        return status === 'handing' ? null : { ...w, reminder, exits: { ...w.exits, [a.at]: 'handing' } };
      }
      const terms = cancelTerms(w, s, exit);
      const event: CourierEvent = terms === 'free' ? { type: 'slot_missed', at: a.at, warnedAhead: true } : lateCancel(a.at);
      return {
        ...w, reminder, exits: { ...w.exits, [a.at]: terms === 'late' ? 'late' : 'cancelled' },
        events: [...w.events, event],
      };
    }

    case 'contest': {
      if (w.appeals.some((x) => x.index === a.index)) return null;
      const target = disputable(w.events, s.ctx).find((d) => d.index === a.index);
      if (!target || target.excused !== undefined) return null;
      // Причина должна подходить к событию: «клиент не открыл» пропущенный выход не объясняет
      const rule = excusesFor(target.kind).find((x) => x.id === a.reason);
      if (!rule) return null;
      if (a.note !== undefined && cleanNote(a.note) !== a.note) return null;
      if (rule.id === 'other' && a.note === undefined) return null;
      const base = { index: a.index, reason: a.reason, ...(a.note !== undefined ? { note: a.note } : {}) };

      // «Болею» принимается без проверки. Систему спрашивают о её данных за день события.
      const found = rule.check === 'system' ? systemFinds(s, w.events, a.index, a.reason) : null;
      if (rule.check === 'none' || found !== null) {
        const appeal: Appeal = found !== null
          ? { ...base, status: 'approved', by: 'system', found }
          : { ...base, status: 'approved', by: 'rule' };
        return { ...w, events: excuse(w.events, a.index, a.reason), appeals: [...w.appeals, appeal] };
      }
      const missed = rule.check === 'system' && rule.notFound ? { missed: rule.notFound } : {};
      return { ...w, appeals: [...w.appeals, { ...base, ...missed, status: 'pending', by: 'curator' }] };
    }

    case 'decide': {
      const appeal = w.appeals.find((x) => x.index === a.index);
      if (!appeal || appeal.status !== 'pending') return null;
      const reply = replyOf(a.ok, a.reply);
      if (reply === null) return null;
      const decided = w.appeals.filter((x) => x.decided !== undefined).length + 1;
      const next: Appeal = a.ok
        ? { ...appeal, status: 'approved', decided }
        : { ...appeal, status: 'declined', decided, reply };
      return {
        ...w,
        // Согласие — это пометка в журнале. После отказа событие считается как раньше.
        events: a.ok ? excuse(w.events, a.index, appeal.reason) : w.events,
        appeals: w.appeals.map((x) => (x === appeal ? next : x)),
      };
    }

    case 'queue': {
      if (!CURATOR_QUEUE.some((q) => q.id === a.id) || w.queue[a.id] !== undefined) return null;
      const reply = replyOf(a.ok, a.reply);
      if (reply === null) return null;
      return { ...w, queue: { ...w.queue, [a.id]: reply === undefined ? { ok: true } : { ok: false, reply } } };
    }

    case 'ack': {
      if (w.events[a.index]?.type !== 'incident' || w.acked.includes(a.index)) return null;
      return { ...w, acked: [...w.acked, a.index] };
    }

    case 'slot': {
      if (w.mySlots.includes(a.day)) return { ...w, mySlots: w.mySlots.filter((d) => d !== a.day) };
      const view = slotViews(w, s, snapshotOf(w, s, false).access).find((v) => v.day === a.day);
      return view?.state === 'free' ? { ...w, mySlots: [...w.mySlots, a.day] } : null;
    }

    case 'league':
      return { ...w, leagueOptIn: !w.leagueOptIn };
  }
}

/** Мир после всех действий. null: какое-то действие не применилось. */
function replay(s: Scenario, actions: DemoAction[]): World | null {
  let w: World | null = freshWorld(s);
  for (const a of actions) {
    w = apply(w, a, s);
    if (w === null) return null;
  }
  return w;
}

/** Что отменит кнопка «Отменить последнее», словами. */
function labelOf(a: DemoAction): string {
  switch (a.t) {
    case 'event':
      return a.event.type === 'client_thanks' ? 'спасибо от клиента'
        : (pointRuleFor(a.event, RULES)?.label ?? 'событие').toLowerCase();
    case 'day': return a.outcome === 'off' ? 'день без выхода' : a.outcome === 'missed' ? 'пропущенный выход' : 'рабочий день';
    case 'remind': return 'напоминание';
    case 'taken': return 'коллега взял выход';
    case 'exit': return a.op === 'confirm' ? 'подтверждение выхода' : a.op === 'hand' ? 'передача выхода' : 'отмена выхода';
    case 'contest': return 'заявка «не по моей вине»';
    case 'decide': case 'queue': return 'решение куратора';
    case 'ack': return 'отметка «Я в порядке»';
    case 'slot': return 'выбор выхода';
    case 'league': return 'переключение лиги';
  }
}

/* ─────────────────────────── СОСТОЯНИЕ ДЛЯ ЭКРАНОВ ─────────────────────────── */

export interface IncidentView {
  /** Позиция события в журнале. */
  index: number;
  at: string;
  /** Курьер отметил «Я в порядке» у этого инцидента. */
  acked: boolean;
}

export interface AppState {
  scenarioId: string;
  screen: ScreenId;
  role: Role;
  category: Category;
  panel: PanelTab;
  tourStep: number | null;
  /** Открытая шторка. Не сохраняется: после перезагрузки шторок нет. */
  sheet: SheetId | null;
  /** Спорное событие, у которого раскрыт список причин. Не сохраняется. */
  picked: number | null;
  /** Вопрос к курьеру перед отменой или отказом от выхода. Не сохраняется. */
  ask: Ask | null;

  /** Сегодня. Единственный источник дня для всех экранов, см. today(). */
  day: string;
  /** Что за день сегодня: утро перед выходом, вечер после смены или день без смены. */
  dayKind: DayKind;
  /** Выход сегодня ещё впереди: на экране утро. null: на экране вечер, итог дня известен. */
  pending: ExitView | null;
  /** День, итог которого запишет кнопка «следующий день», и выход этого дня. null: неделя закончилась. */
  next: { day: string; exit: ExitView | null } | null;
  /** Журнал событий: сценарий и всё, что добавлено в показе. */
  events: CourierEvent[];
  snapshot: Snapshot;
  profile: { name: string; initial: string; sub: string; weather: string };

  /** Запланированные выходы остатка этой недели, по дням. */
  exits: ExitView[];
  /** Ближайший выход, который ещё за курьером. */
  nextExit: ExitView | null;
  /** Напоминание на экране курьера и выход, о котором оно. */
  reminder: { kind: ReminderKind; exit: ExitView } | null;
  /** Выход, который карточка отдыха предлагает отменить бесплатно. */
  restOffer: ExitView | null;
  /** Выходы следующей недели. */
  slots: SlotView[];
  mySlots: string[];

  /** Заявки курьера со статусами. */
  appeals: Appeal[];
  /** Очередь куратора: заявки курьера из показа и заявки-примеры. */
  queue: QueueItem[];
  appealStats: AppealStats;

  /** Инциденты журнала по порядку. */
  incidents: IncidentView[];
  /** Пройденные уроки новичка: номера пунктов ROOKIE_LESSONS. */
  checklist: number[];
  /** Курьер сам включил лигу. По умолчанию её нет. */
  leagueOptIn: boolean;

  /** Сколько записей ещё не просмотрено. Пока лента на виду, здесь ноль. */
  unreadFeed: number;
  /** Сколько записей подсвечено как новые на открытой ленте. */
  freshFeed: number;
  /** С какой позиции журнала записи на открытой ленте считаются новыми. null: лента закрыта. */
  freshFrom: number | null;
  /** После какого по счёту решения куратора решения считаются новыми. null: ни лента, ни заявки не открыты. */
  freshDecisions: number | null;

  /** Есть действие показа, которое можно отменить. */
  canUndo: boolean;
  /** Что отменит «Отменить последнее». */
  undoLabel: string | null;
  /** Номер состояния мира. Растёт при каждом изменении мира, навигация его не меняет. */
  rev: number;
}

type Listener = (state: AppState) => void;

interface Seen {
  /** Сколько событий журнала курьер уже видел. */
  events: number;
  /** Сколько решений куратора он уже видел. */
  decisions: number;
}

const decisionsOf = (w: World): number => w.appeals.filter((a) => a.decided !== undefined).length;

/** Лента сейчас на виду: открыт её экран в телефоне курьера. */
const feedVisible = (n: Nav): boolean => n.role === 'courier' && n.screen === FEED_SCREEN;

/** Решения куратора сейчас на виду: открыта лента или шторка заявок. */
const decisionsVisible = (n: Nav): boolean => feedVisible(n) || (n.role === 'courier' && n.sheet === 'appeal');

/** Что было на виду до изменения: от этого зависит, какие записи останутся подсвеченными. */
interface Open { feed: boolean; decisions: boolean }
const openNow = (): Open => ({ feed: feedVisible(nav), decisions: decisionsVisible(nav) });
const CLOSED: Open = { feed: false, decisions: false };

const DEFAULT_SCENARIO = 'steady';

function freshNav(scenarioId: string): Nav {
  return {
    scenarioId, screen: HOME_SCREEN, role: 'courier', category: 'self', panel: 'tour', tourStep: null,
    sheet: null, picked: null, ask: null,
  };
}

let nav: Nav = freshNav(DEFAULT_SCENARIO);
let log: DemoAction[] = [];
let world: World = freshWorld(scenarioById(DEFAULT_SCENARIO));
let seen: Seen = { events: scenarioById(DEFAULT_SCENARIO).unreadFrom, decisions: 0 };
/** Граница новых записей, пока лента на виду, и граница новых решений, пока на виду лента или заявки. */
let fresh: { events: number | null; decisions: number | null } = { events: null, decisions: null };
let rev = 0;

/**
 * Что считать просмотренным. Пока лента на виду, просмотрено всё, а записи,
 * появившиеся с момента её открытия, остаются подсвеченными. Когда ленту
 * закрывают, подсветка снимается. С решениями куратора так же, только
 * на виду они и в ленте, и в шторке заявок.
 */
function settleSeen(was: Open): void {
  const total: Seen = { events: world.events.length, decisions: decisionsOf(world) };
  seen = { events: Math.min(seen.events, total.events), decisions: Math.min(seen.decisions, total.decisions) };

  if (feedVisible(nav)) {
    fresh.events = was.feed && fresh.events !== null ? Math.min(fresh.events, total.events) : seen.events;
    seen.events = total.events;
  } else {
    fresh.events = null;
  }

  if (decisionsVisible(nav)) {
    fresh.decisions = was.decisions && fresh.decisions !== null ? Math.min(fresh.decisions, total.decisions) : seen.decisions;
    seen.decisions = total.decisions;
  } else {
    fresh.decisions = null;
  }
}

function build(): AppState {
  const s = scenarioById(nav.scenarioId);
  const snapshot = snapshotOf(world, s, world.leagueOptIn && nav.category === 'self');
  const exits = exitViews(world, s);
  const byDay = (at: string): ExitView | null => exits.find((e) => e.at === at) ?? null;
  const pending = pendingOf(world, s);
  const nearest = nearestActive(world, s);
  const nextDay = outcomeDay(world, s);
  const rows = disputable(world.events, s.ctx);
  const profile = PROFILE[nav.scenarioId] ?? PROFILE[DEFAULT_SCENARIO];
  const queue = buildQueue(profile.name, world.appeals, rows, CURATOR_QUEUE, world.queue);
  const newRows = (from: number): number => snapshot.feed.filter((f) => f.upTo >= from).length;
  const decisions = decisionsOf(world);
  const last = log[log.length - 1];
  const reminded = world.reminder ? byDay(world.reminder.at) : null;

  return {
    scenarioId: nav.scenarioId, screen: nav.screen, role: nav.role, category: nav.category,
    panel: nav.panel, tourStep: nav.tourStep, sheet: nav.sheet, picked: nav.picked, ask: nav.ask,

    day: world.day,
    dayKind: dayKindOf(world, s),
    pending: pending ? byDay(pending.at) : null,
    next: nextDay === null ? null : { day: nextDay, exit: byDay(nextDay) },
    events: world.events,
    snapshot,
    profile,

    exits,
    nextExit: nearest ? byDay(nearest.at) : null,
    reminder: world.reminder && reminded ? { kind: world.reminder.kind, exit: reminded } : null,
    // Карточка отдыха предлагает отменить ближайший выход, если правило рабочих дней подряд делает отмену бесплатной
    restOffer: exits.find((e) => e.active && e.when !== 'past' && e.cancel === 'rest') ?? null,
    slots: slotViews(world, s, snapshot.access),
    mySlots: world.mySlots,

    appeals: world.appeals,
    queue,
    appealStats: appealStats(STORE_APPEALS, queue),

    incidents: world.events.flatMap((e, index) => (e.type === 'incident'
      ? [{ index, at: e.at, acked: world.acked.includes(index) }] : [])),
    checklist: ROOKIE_LESSONS.flatMap((topic, i) =>
      (world.events.some((e) => e.type === 'training' && e.topic === topic) ? [i] : [])),
    leagueOptIn: world.leagueOptIn,

    unreadFeed: newRows(seen.events) + Math.max(0, decisions - seen.decisions),
    freshFeed: fresh.events === null ? 0 : newRows(fresh.events) + Math.max(0, decisions - (fresh.decisions ?? decisions)),
    freshFrom: fresh.events,
    freshDecisions: fresh.decisions,

    canUndo: log.length > 0,
    undoLabel: last ? labelOf(last) : null,
    rev,
  };
}

/* ─────────────────────────── ХРАНИЛИЩЕ БРАУЗЕРА ─────────────────────────── */

// v3: состояние хранится как сценарий и действия показа. Данные прежних версий под это не подходят.
const KEY = 'vv-courier-prototype-v3';
const OLD_KEYS = ['vv-courier-prototype-v1', 'vv-courier-prototype-v2'];

/** Больше действий показ не запоминает: столько нажатий за один просмотр не бывает. */
const LOG_MAX = 400;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 100000;
const isDayName = (v: unknown): v is string => typeof v === 'string' && dayIndex(v) !== -1;

/** Действие из сохранённых данных: только известные поля известных видов. Смысл проверит apply. */
function readAction(raw: unknown): DemoAction | null {
  if (!isRecord(raw)) return null;
  const reply = raw.reply === undefined || typeof raw.reply === 'string' ? raw.reply : null;
  switch (raw.t) {
    case 'event': return isValidEvent(raw.event) ? { t: 'event', event: raw.event } : null;
    case 'day': return oneOf(OUTCOMES, raw.outcome) ? { t: 'day', outcome: raw.outcome } : null;
    case 'remind': return raw.kind === 'day' || raw.kind === 'hours' ? { t: 'remind', kind: raw.kind } : null;
    case 'taken': return { t: 'taken' };
    case 'exit':
      return isDayName(raw.at) && (raw.op === 'confirm' || raw.op === 'hand' || raw.op === 'cancel')
        ? { t: 'exit', at: raw.at, op: raw.op } : null;
    case 'contest': {
      if (!isIndex(raw.index) || !RULES.excuses.some((x) => x.id === raw.reason)) return null;
      if (raw.note !== undefined && typeof raw.note !== 'string') return null;
      const base = { t: 'contest' as const, index: raw.index, reason: raw.reason as ExcuseId };
      return raw.note === undefined ? base : { ...base, note: raw.note };
    }
    case 'decide':
      if (!isIndex(raw.index) || typeof raw.ok !== 'boolean' || reply === null) return null;
      return reply === undefined ? { t: 'decide', index: raw.index, ok: raw.ok } : { t: 'decide', index: raw.index, ok: raw.ok, reply };
    case 'queue':
      if (typeof raw.id !== 'string' || typeof raw.ok !== 'boolean' || reply === null) return null;
      return reply === undefined ? { t: 'queue', id: raw.id, ok: raw.ok } : { t: 'queue', id: raw.id, ok: raw.ok, reply };
    case 'ack': return isIndex(raw.index) ? { t: 'ack', index: raw.index } : null;
    case 'slot': return isDayName(raw.day) ? { t: 'slot', day: raw.day } : null;
    case 'league': return { t: 'league' };
    default: return null;
  }
}

interface Loaded {
  nav: Nav;
  log: DemoAction[];
  world: World;
  seen: Seen;
}

/**
 * Разбор сохранённого состояния. Проверяется всё: сценарий, экран, роль,
 * категория, вкладка панели, шаг маршрута и каждое действие. Если хоть что-то
 * не сходится, возвращается null, и показ начинается заново.
 */
function parseSaved(raw: string | null): Loaded | null {
  if (!raw) return null;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!isRecord(data) || data.v !== 3) return null;

  const scenario = SCENARIOS.find((s) => s.id === data.scenarioId);
  if (!scenario) return null;
  if (!oneOf(SCREENS, data.screen) || !oneOf(ROLES, data.role) || !oneOf(CATEGORIES, data.category) || !oneOf(PANELS, data.panel)) return null;
  const step = data.tourStep;
  if (step !== null && !(isIndex(step) && step < TOUR_STEPS)) return null;

  if (!Array.isArray(data.actions) || data.actions.length > LOG_MAX) return null;
  const actions: DemoAction[] = [];
  for (const item of data.actions) {
    const action = readAction(item);
    if (action === null) return null;
    actions.push(action);
  }
  const w = replay(scenario, actions);
  if (w === null) return null;

  const saved = data.seen;
  if (!isRecord(saved) || !isIndex(saved.events) || !isIndex(saved.decisions)) return null;

  return {
    nav: {
      scenarioId: scenario.id, screen: data.screen, role: data.role, category: data.category,
      panel: data.panel, tourStep: step, sheet: null, picked: null, ask: null,
    },
    log: actions,
    world: w,
    seen: { events: saved.events, decisions: saved.decisions },
  };
}

/** Состояние одной строкой: то, что уходит в localStorage. */
export function saveString(): string {
  return JSON.stringify({
    v: 3, scenarioId: nav.scenarioId, actions: log, screen: nav.screen, role: nav.role,
    category: nav.category, panel: nav.panel, tourStep: nav.tourStep, seen,
  });
}

function persist(): void {
  try {
    localStorage.setItem(KEY, saveString());
  } catch {
    // Приватное окно, отключённое хранилище, переполнение: показ работает и без сохранения
  }
}

/* ─────────────────────────── ПОДПИСКА ─────────────────────────── */

let state: AppState;
const listeners = new Set<Listener>();
let batching = 0;
let dirty = false;

function emit(): void {
  if (batching > 0) { dirty = true; return; }
  dirty = false;
  listeners.forEach((fn) => fn(state));
}

/** Пересобрать состояние для экранов, сохранить и сообщить подписчикам. */
function commit(was: Open): void {
  settleSeen(was);
  state = build();
  persist();
  emit();
}

/**
 * Несколько действий подряд с одним оповещением в конце. Так симулятор успевает
 * сравнить состояние до и после нажатия раньше, чем экран перерисуется.
 */
export function batch(fn: () => void): void {
  batching++;
  try { fn(); } finally {
    batching--;
    if (batching === 0 && dirty) emit();
  }
}

export function getState(): AppState {
  return state;
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Начать сценарий с начала: мир, журнал действий и счётчик просмотренного. Зритель и экран остаются. */
function startScenario(id: string): void {
  const s = scenarioById(id);
  nav = { ...nav, scenarioId: s.id, sheet: null, picked: null, ask: null };
  log = [];
  world = freshWorld(s);
  seen = { events: s.unreadFrom, decisions: 0 };
  fresh = { events: null, decisions: null };
  rev++;
  commit(CLOSED);
}

/**
 * Заменить состояние сохранённым. Возвращает false, если данные не прошли
 * проверку: тогда показ начинается со сценария по умолчанию.
 */
export function loadString(raw: string | null): boolean {
  const loaded = parseSaved(raw);
  if (loaded === null) {
    nav = freshNav(DEFAULT_SCENARIO);
    startScenario(DEFAULT_SCENARIO);
    return false;
  }
  nav = loaded.nav;
  log = loaded.log;
  world = loaded.world;
  seen = loaded.seen;
  fresh = { events: null, decisions: null };
  rev++;
  commit(CLOSED);
  return true;
}

/**
 * Открытие страницы: прочитать сохранённое состояние. Данные, не прошедшие
 * проверку, loadString заменяет состоянием по умолчанию и сразу его записывает.
 */
function restore(): void {
  let raw: string | null = null;
  try {
    for (const key of OLD_KEYS) localStorage.removeItem(key);
    raw = localStorage.getItem(KEY);
  } catch {
    // Хранилища нет: начинаем со сценария по умолчанию
  }
  loadString(raw);
}

/* ─────────────────────────── ДЕЙСТВИЯ: МИР ─────────────────────────── */

/** Журнал действий показа заполнен: новые действия не принимаются, пока сценарий не сброшен. */
export function logFull(): boolean {
  return log.length >= LOG_MAX;
}

/** Можно ли сейчас выполнить действие. Симулятор по этому включает и выключает кнопки. */
export function can(action: DemoAction): boolean {
  return log.length < LOG_MAX && apply(world, action, scenarioById(nav.scenarioId)) !== null;
}

/** Выполнить действие показа и записать его в журнал. false: сейчас оно невозможно, ничего не изменилось. */
function dispatch(action: DemoAction): boolean {
  if (log.length >= LOG_MAX) return false;
  const next = apply(world, action, scenarioById(nav.scenarioId));
  if (next === null) return false;
  const was = openNow();
  world = next;
  log = [...log, action];
  nav = { ...nav, picked: null, ask: null };
  rev++;
  commit(was);
  return true;
}

/** Отменить последнее действие показа. События сценария отменить нельзя. */
export function undo(): boolean {
  if (log.length === 0) return false;
  const actions = log.slice(0, -1);
  const prev = replay(scenarioById(nav.scenarioId), actions);
  if (prev === null) return false;
  const was = openNow();
  world = prev;
  log = actions;
  nav = { ...nav, picked: null, ask: null };
  rev++;
  commit(was);
  return true;
}

/** Сменить сценарий. Нажатие на уже выбранный сценарий ничего не сбрасывает: для сброса есть resetScenario. */
export function setScenario(id: string): boolean {
  if (id === nav.scenarioId || !SCENARIOS.some((s) => s.id === id)) return false;
  startScenario(id);
  return true;
}

/** Вернуть сценарий к началу: все действия показа забываются. */
export function resetScenario(): void {
  startScenario(nav.scenarioId);
}

/** Событие симулятора. Ложится на сегодняшний день. Оценку, жалобу и доставку в день без смены подать нельзя. */
export function pushEvent(input: TodayInput): boolean {
  return dispatch({ t: 'event', event: { ...input, at: world.day } as CourierEvent });
}

/** Записать итог следующего дня (или сегодняшнего, если выход ещё впереди) и перейти на вечер этого дня. */
export function nextDay(outcome: DayOutcome): boolean {
  return dispatch({ t: 'day', outcome });
}

/** Напоминание о ближайшем выходе. За два часа: наступает утро дня выхода. */
export function remind(kind: ReminderKind): boolean {
  return dispatch({ t: 'remind', kind });
}

/** Коллега взял выход, который курьер передавал. Выход перестаёт числиться за курьером, пропуска нет. */
export function colleagueTook(): boolean {
  return dispatch({ t: 'taken' });
}

/** «Подтверждаю»: курьер выйдет. Передачу, если она шла, это останавливает. */
export function confirmExit(at: string): boolean {
  return dispatch({ t: 'exit', at, op: 'confirm' });
}

/** «Передать коллеге»: выход видят курьеры магазина. Пока его не взяли, он остаётся за курьером. */
export function handExit(at: string): boolean {
  return dispatch({ t: 'exit', at, op: 'hand' });
}

/** Отменить выход сразу, без вопроса. Экраны вызывают askCancelExit и confirmAsk. */
export function cancelExit(at: string): boolean {
  return dispatch({ t: 'exit', at, op: 'cancel' });
}

/** Кнопка карточки отдыха: отменить ближайший выход, если после рабочих дней подряд это бесплатно. */
export function takeRest(): boolean {
  const offer = state.restOffer;
  return offer !== null && cancelExit(offer.at);
}

/** Выбрать выход следующей недели. Свой выход так не отпустить: нужен ответ на вопрос, см. toggleSlot. */
export function pickSlot(day: string): boolean {
  if (nav.category !== 'self' || world.mySlots.includes(day)) return false;
  return dispatch({ t: 'slot', day });
}

/** Отпустить свой выход следующей недели сразу, без вопроса. Экраны вызывают toggleSlot и confirmAsk. */
export function releaseSlot(day: string): boolean {
  return world.mySlots.includes(day) && dispatch({ t: 'slot', day });
}

/**
 * Нажатие на выход следующей недели. Свободный выход выбирается сразу.
 * У своего выхода появляется вопрос: отпустить его можно только с подтверждением.
 */
export function toggleSlot(day: string): boolean {
  if (!world.mySlots.includes(day)) return pickSlot(day);
  setAsk({ kind: 'release', day });
  return false;
}

/** Включить или выключить лигу. Участие добровольное и обратимое в любой момент. */
export function toggleLeague(): boolean {
  return nav.category === 'self' && dispatch({ t: 'league' });
}

/** «Я в порядке» у инцидента. Без номера отмечается последний неотмеченный. */
export function ackIncident(index?: number): boolean {
  const target = index ?? [...state.incidents].reverse().find((i) => !i.acked)?.index;
  return target !== undefined && dispatch({ t: 'ack', index: target });
}

/** Урок новичка пройден: в журнал ложится событие с названием пункта списка. Пройденный урок не снимается. */
export function passLesson(item: number): boolean {
  const topic = ROOKIE_LESSONS[item];
  if (topic === undefined || state.checklist.includes(item)) return false;
  return pushEvent({ type: 'training', topic });
}

/* ─────────────────────────── ДЕЙСТВИЯ: НЕ ПО МОЕЙ ВИНЕ ─────────────────────────── */

/**
 * Оспорить событие, назвав причину.
 * «Болею» принимается сразу. Причину, которую подтверждает система, она
 * подтверждает только при совпадении со своими данными за день события,
 * иначе заявка уходит куратору. У причины «Другое» пояснение обязательно.
 * До решения куратора ничего не меняется.
 */
export function contest(index: number, reason: ExcuseId, note?: string): boolean {
  const blank = note === undefined || note.trim() === '';
  if (blank) return dispatch({ t: 'contest', index, reason });
  const clean = cleanNote(note);
  return clean !== null && dispatch({ t: 'contest', index, reason, note: clean });
}

/** Куратор согласился: событие получает пометку и перестаёт учитываться. */
export function approveAppeal(index: number): boolean {
  return dispatch({ t: 'decide', index, ok: true });
}

/** Куратор отказал. Отказ бывает только с письменной причиной. */
export function declineAppeal(index: number, reply: string): boolean {
  const clean = cleanNote(reply);
  return clean !== null && dispatch({ t: 'decide', index, ok: false, reply: clean });
}

/**
 * Решение куратора по строке очереди: по заявке курьера из показа или по заявке-примеру.
 * id берётся из state.queue. При отказе причина обязательна.
 */
export function decideQueue(id: string, ok: boolean, reply?: string): boolean {
  const index = ownQueueIndex(id);
  if (index !== null) return ok ? approveAppeal(index) : declineAppeal(index, reply ?? '');
  if (ok) return dispatch({ t: 'queue', id, ok: true });
  const clean = cleanNote(reply);
  return clean !== null && dispatch({ t: 'queue', id, ok: false, reply: clean });
}

/* ─────────────────────────── ДЕЙСТВИЯ: НАВИГАЦИЯ И ЗРИТЕЛЬ ─────────────────────────── */

function setNav(patch: Partial<Nav>): void {
  const was = openNow();
  nav = { ...nav, ...patch };
  commit(was);
}

export function setScreen(screen: ScreenId): void {
  if (screen === nav.screen || !oneOf(SCREENS, screen)) return;
  setNav({ screen, ask: null });
}

export function setRole(role: Role): void {
  if (role === nav.role || !oneOf(ROLES, role)) return;
  setNav({ role, sheet: null, picked: null, ask: null });
}

export function setCategory(category: Category): void {
  if (category === nav.category || !oneOf(CATEGORIES, category)) return;
  setNav({ category, ask: null });
}

export function setPanel(panel: PanelTab): void {
  if (panel === nav.panel || !oneOf(PANELS, panel)) return;
  setNav({ panel });
}

/** Шаг маршрута показа, с нуля. null: маршрут не начат. */
export function setTourStep(step: number | null): void {
  if (step === nav.tourStep) return;
  if (step !== null && !(isIndex(step) && step < TOUR_STEPS)) return;
  setNav({ tourStep: step });
}

export function openSheet(sheet: SheetId): void {
  if (nav.sheet === sheet) return;
  setNav({ sheet, picked: null, ask: null });
}

export function closeSheet(): void {
  if (nav.sheet === null) return;
  setNav({ sheet: null, picked: null });
}

/** Раскрыть или свернуть список причин у спорного события. */
export function pickDispute(index: number): void {
  setNav({ picked: nav.picked === index ? null : index });
}

function setAsk(ask: Ask | null): void {
  setNav({ ask });
}

/** Спросить курьера, отменять ли выход. Условия отмены экран берёт из выхода: cancel и deadline. */
export function askCancelExit(at: string): boolean {
  if (!state.exits.some((e) => e.at === at && e.active)) return false;
  setAsk({ kind: 'cancel', at });
  return true;
}

/** Спросить курьера, передавать ли выход коллеге: перед передачей он видит, что будет дальше. */
export function askHandExit(at: string): boolean {
  if (!state.exits.some((e) => e.at === at && e.active && e.status !== 'handing')) return false;
  setAsk({ kind: 'hand', at });
  return true;
}

/** Курьер ответил «да»: выполнить то, о чём спрашивали. */
export function confirmAsk(): boolean {
  const ask = nav.ask;
  if (ask === null) return false;
  const done = ask.kind === 'cancel' ? cancelExit(ask.at)
    : ask.kind === 'hand' ? handExit(ask.at)
      : releaseSlot(ask.day);
  if (!done) setAsk(null);
  return done;
}

/** Курьер передумал: вопрос убирается, ничего не меняется. */
export function dismissAsk(): void {
  if (nav.ask !== null) setAsk(null);
}

/* ─────────────────────────── ВОПРОСЫ К СОСТОЯНИЮ ─────────────────────────── */

/** Сегодняшний день. Все экраны берут день отсюда. */
export function today(s: AppState = state): string {
  return s.day;
}

/** Неделя закончилась: наступил вечер воскресенья, следующего дня в этой неделе нет. */
export function weekOver(s: AppState = state): boolean {
  return s.next === null;
}

/** Запись ленты новая: появилась после того, как курьер в прошлый раз смотрел ленту. */
export function isNewRow(row: FeedEntry, s: AppState = state): boolean {
  return s.freshFrom !== null && row.upTo >= s.freshFrom;
}

/** Решение куратора по заявке новое: принято после того, как курьер в прошлый раз смотрел ленту или заявки. */
export function isNewDecision(appeal: Appeal, s: AppState = state): boolean {
  return s.freshDecisions !== null && appeal.decided !== undefined && appeal.decided > s.freshDecisions;
}

restore();
