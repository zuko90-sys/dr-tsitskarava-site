import { DAY_ORDER, nextDay } from '../engine/days';
import { evaluate, isExcused } from '../engine/engine';
import { RULES } from '../engine/rules';
import type { CourierEvent, ExcuseId, Snapshot } from '../engine/types';
import { disputable, excusesFor, shiftAppeals, systemFinds, type Appeal } from './appeals';
import { PROFILE, scenarioById, type Scenario } from './scenarios';

export type SheetId = 'appeal' | 'rules';

export interface AppState {
  scenarioId: string;
  /** Журнал сценария плюс всё, что добавили руками в симуляторе. */
  events: CourierEvent[];
  screen: string;
  snapshot: Snapshot;
  profile: { name: string; initial: string; sub: string; weather: string };
  /** Сколько записей ленты добавилось с тех пор, как её открывали. */
  unreadFeed: number;
  /** Поданные обжалования, ждущие решения управляющего. */
  appeals: Appeal[];
  /** Дни, на которые курьер взял слот на следующую неделю. */
  mySlots: string[];
  /** Отмеченные пункты чек-листа новичка (индексы). */
  checklist: number[];
  /** Курьер отметил «я в порядке» после инцидента. */
  incidentAck: boolean;
  /** Курьер сам включил лигу. По умолчанию её нет. */
  leagueOptIn: boolean;
  /** Открытая шторка. Не сохраняется: после перезагрузки шторок нет. */
  sheet: SheetId | null;
  /** Спорное событие, у которого раскрыт список причин. Тоже не сохраняется. */
  picked: number | null;
}

type Listener = (state: AppState) => void;

// v3: правила 1.3 поменяли журналы сценариев и состав событий. Старый
// сохранённый журнал под них не подходит, проще начать со сценария заново.
const KEY = 'vv-courier-prototype-v3';

/** Что новичок уже освоил к четвёртой смене сценария. */
const CHECKLIST_START = [0, 1, 2, 3];

/** Сколько записей ленты было на момент последнего просмотра. */
let seenFeed = 0;

interface Draft {
  scenarioId: string;
  events: CourierEvent[];
  screen: string;
  seen: number;
  appeals: Appeal[];
  mySlots: string[];
  checklist: number[];
  incidentAck: boolean;
  leagueOptIn: boolean;
  sheet: SheetId | null;
  picked: number | null;
}

function build(d: Draft): AppState {
  const scenario: Scenario = scenarioById(d.scenarioId);
  const snapshot = evaluate(d.events, RULES, { ...scenario.ctx, leagueOptIn: d.leagueOptIn });
  return {
    scenarioId: d.scenarioId,
    events: d.events,
    screen: d.screen,
    snapshot,
    profile: PROFILE[d.scenarioId] ?? PROFILE.steady,
    // Открытая лента считается просмотренной сразу: показывать точку на
    // вкладке, которую человек прямо сейчас читает, бессмысленно.
    unreadFeed: d.screen === 'feed' ? 0 : Math.max(0, snapshot.feed.length - d.seen),
    appeals: d.appeals,
    mySlots: d.mySlots,
    checklist: d.checklist,
    incidentAck: d.incidentAck,
    leagueOptIn: d.leagueOptIn,
    sheet: d.sheet,
    picked: d.picked,
  };
}

/** Черновик из текущего состояния — чтобы менять одно поле, не перечисляя все. */
function draft(): Draft {
  return {
    scenarioId: state.scenarioId, events: state.events, screen: state.screen,
    seen: seenFeed, appeals: state.appeals, mySlots: state.mySlots,
    checklist: state.checklist, incidentAck: state.incidentAck,
    leagueOptIn: state.leagueOptIn, sheet: state.sheet, picked: state.picked,
  };
}

function readAppeals(raw: unknown, size: number): Appeal[] {
  if (!Array.isArray(raw)) return [];
  const out: Appeal[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const a = item as Appeal;
    if (Number.isInteger(a.index) && a.index >= 0 && a.index < size) {
      out.push({ index: a.index, reason: a.reason ?? 'other' });
    }
  }
  return out;
}

function restore(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as {
        scenarioId?: string; events?: CourierEvent[]; screen?: string;
        seenFeed?: number; appeals?: unknown; mySlots?: string[]; checklist?: number[];
        incidentAck?: boolean; leagueOptIn?: boolean;
      };
      if (saved.scenarioId && Array.isArray(saved.events)) {
        seenFeed = saved.seenFeed ?? 0;
        return build({
          scenarioId: saved.scenarioId, events: saved.events, screen: saved.screen ?? 'shift',
          seen: seenFeed, appeals: readAppeals(saved.appeals, saved.events.length),
          mySlots: Array.isArray(saved.mySlots) ? saved.mySlots : [],
          checklist: Array.isArray(saved.checklist) ? saved.checklist : CHECKLIST_START,
          incidentAck: saved.incidentAck === true,
          leagueOptIn: saved.leagueOptIn === true,
          sheet: null, picked: null,
        });
      }
    }
  } catch {
    // Приватное окно, отключённые куки, переполненное хранилище —
    // всё это нормально: просто начинаем со сценария по умолчанию.
  }
  const s = scenarioById('steady');
  return build({
    scenarioId: s.id, events: s.events, screen: 'shift',
    seen: 0, appeals: [], mySlots: [], checklist: CHECKLIST_START,
    incidentAck: false, leagueOptIn: false, sheet: null, picked: null,
  });
}

let state: AppState = restore();
const listeners = new Set<Listener>();

function persist(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      scenarioId: state.scenarioId, events: state.events, screen: state.screen,
      seenFeed, appeals: state.appeals, mySlots: state.mySlots, checklist: state.checklist,
      incidentAck: state.incidentAck, leagueOptIn: state.leagueOptIn,
    }));
  } catch {
    // Сохранение — удобство, а не требование. Молча живём дальше.
  }
}

function commit(next: AppState): void {
  state = next;
  persist();
  listeners.forEach((fn) => fn(state));
}

export function getState(): AppState {
  return state;
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Всё, что относится к одному курьеру и одной неделе, — заново. */
function fresh(s: Scenario): Draft {
  return {
    ...draft(), scenarioId: s.id, events: s.events, seen: 0,
    appeals: [], mySlots: [], checklist: CHECKLIST_START,
    incidentAck: false, leagueOptIn: false, sheet: null, picked: null,
  };
}

export function setScenario(id: string): void {
  // Смена сценария — это другой курьер: ни счётчик непрочитанного,
  // ни заявки, ни взятые слоты, ни его решение о лиге к нему не относятся.
  seenFeed = 0;
  commit(build(fresh(scenarioById(id))));
}

export function setScreen(screen: string): void {
  if (screen === state.screen) return;
  if (screen === 'feed') seenFeed = state.snapshot.feed.length;
  commit(build({ ...draft(), screen, seen: seenFeed }));
}

/** Последний день недели. После его закрытой смены неделя закончена. */
const LAST_DAY = DAY_ORDER[DAY_ORDER.length - 1];

/** Неделя закончена: смена воскресенья закрыта. Новый день в этом журнале не начинается. */
export function weekOver(events: CourierEvent[] = state.events): boolean {
  const last = events[events.length - 1];
  return last !== undefined && last.type === 'shift_closed' && last.at === LAST_DAY;
}

/**
 * День для нового события. Закрытая смена завершает день: всё, что подано
 * после неё, относится уже к следующему. После воскресенья следующего дня нет.
 */
export function today(events: CourierEvent[] = state.events): string {
  if (events.length === 0) return DAY_ORDER[0];
  const last = events[events.length - 1];
  return last.type === 'shift_closed' && last.at !== LAST_DAY ? nextDay(last.at) : last.at;
}

/** Добавить событие руками: так проверяется, что движок считает из журнала. */
export function pushEvent(event: CourierEvent): void {
  if (weekOver()) return;
  const next = build({ ...draft(), events: [...state.events, event] });
  // Если лента открыта, новая запись считается прочитанной сразу — она на экране
  if (state.screen === 'feed') seenFeed = next.snapshot.feed.length;
  commit(next);
}

/** Откатить последнее добавленное событие. */
export function undoEvent(): void {
  if (state.events.length === 0) return;
  const lastIndex = state.events.length - 1;
  const next = build({
    ...draft(), events: state.events.slice(0, -1),
    appeals: shiftAppeals(state.appeals, lastIndex),
    picked: state.picked === lastIndex ? null : state.picked,
  });
  seenFeed = Math.min(seenFeed, next.snapshot.feed.length);
  commit(next);
}

/** Вернуть сценарий к исходному журналу. */
export function resetScenario(): void {
  seenFeed = 0;
  commit(build(fresh(scenarioById(state.scenarioId))));
}

/* ─────────────────────────── СЛОТЫ, ЧЕК-ЛИСТ, ЛИГА ─────────────────────────── */

/**
 * Запланировать выход на день следующей недели или отменить его.
 * Пока действует пауза после причины «Заболел», новый выход запланировать нельзя.
 */
export function toggleSlot(day: string): void {
  const mine = state.mySlots.includes(day);
  if (!mine && state.snapshot.access.hold) return;
  const mySlots = mine ? state.mySlots.filter((d) => d !== day) : [...state.mySlots, day];
  commit(build({ ...draft(), mySlots }));
}

/** Отметить или снять пункт чек-листа новичка. */
export function toggleCheck(index: number): void {
  const checklist = state.checklist.includes(index)
    ? state.checklist.filter((i) => i !== index)
    : [...state.checklist, index];
  commit(build({ ...draft(), checklist }));
}

/**
 * Включить или выключить лигу. Участие добровольное и обратимое в любой
 * момент: игра, в которую записали без согласия, читается как надзор.
 */
export function toggleLeague(): void {
  commit(build({ ...draft(), leagueOptIn: !state.leagueOptIn }));
}

/* ─────────────────────────── НАГРУЗКА И ИНЦИДЕНТ ─────────────────────────── */

/**
 * Взять выходной: завтрашний слот освобождается заранее. Это обычное
 * событие журнала — «слот освобождён заранее»: бесплатно, в надёжность
 * не идёт, — и серия дней подряд на нём обрывается.
 */
export function takeRest(): void {
  pushEvent({ type: 'slot_missed', at: today(), warnedAhead: true });
}

/** «Я в порядке» после инцидента. Карточка с порядком действий сворачивается. */
export function ackIncident(): void {
  if (state.incidentAck) return;
  commit(build({ ...draft(), incidentAck: true }));
}

/* ─────────────────────────── ОБЖАЛОВАНИЕ ─────────────────────────── */

export function openSheet(sheet: SheetId): void {
  if (state.sheet === sheet) return;
  commit({ ...state, sheet, picked: null });
}

export function closeSheet(): void {
  if (state.sheet === null) return;
  commit({ ...state, sheet: null, picked: null });
}

/** Раскрыть или свернуть список причин у спорного события. */
export function pickDispute(index: number): void {
  commit({ ...state, picked: state.picked === index ? null : index });
}

/** Пометить событие «не по моей вине» с этой причиной. Журнал меняется, всё остальное — пересчёт. */
function excuse(events: CourierEvent[], index: number, reason: ExcuseId): CourierEvent[] {
  return events.map((e, i) => (i === index ? { ...e, excused: reason } as CourierEvent : e));
}

/**
 * Оспорить событие, назвав причину.
 * Причина «Заболел» принимается сразу. Причину, которую подтверждает система,
 * она подтверждает только при совпадении со своими данными за день события.
 * Всё остальное уходит куратору и до его решения ничего не меняет.
 */
export function contest(index: number, reason: ExcuseId): void {
  const scenario = scenarioById(state.scenarioId);
  const target = disputable(state.events, scenario.ctx).find((d) => d.index === index);
  if (!target || target.excused !== undefined) return;
  // Причина должна подходить к событию: «клиент не открыл» пропущенный выход не объясняет
  const rule = excusesFor(target.kind).find((x) => x.id === reason);
  if (!rule) return;

  const confirmed = rule.check === 'none'
    || (rule.check === 'system' && systemFinds(scenario, state.events, index, reason) !== null);
  if (confirmed) {
    commit(build({
      ...draft(), events: excuse(state.events, index, reason),
      appeals: state.appeals.filter((a) => a.index !== index), picked: null,
    }));
    return;
  }

  if (state.appeals.some((a) => a.index === index)) return;
  commit(build({ ...draft(), appeals: [...state.appeals, { index, reason }], picked: null }));
}

/**
 * Решение по заявке: событие получает пометку «не по моей вине» и остаётся
 * в журнале. Пересчёт всего остального — балла, знаков, надёжности слотов —
 * происходит сам, потому что движок считает из журнала. В этом и смысл.
 */
export function resolveAppeal(index: number): void {
  const appeal = state.appeals.find((a) => a.index === index);
  if (!appeal || isExcused(state.events[index])) return;
  const next = build({
    ...draft(), events: excuse(state.events, index, appeal.reason),
    appeals: state.appeals.filter((a) => a.index !== index),
  });
  seenFeed = Math.min(seenFeed, next.snapshot.feed.length);
  commit(next);
}
