import { storeGoal } from '../engine/engine';
import { RULES } from '../engine/rules';
import { count, low } from '../engine/text';
import type { BucketId, FeedEntry, Snapshot } from '../engine/types';
import { disputable, type Disputable } from '../state/appeals';
import { MENTOR, ROOKIE_LESSONS, STORE, scenarioById } from '../state/scenarios';
import {
  REMINDERS, isNewDecision, isNewRow,
  type AppState, type ExitView, type ScreenId,
} from '../state/store';
import * as C from './components';

/**
 * Экраны телефона. Раздел стоит внутри действующего приложения: нижняя панель
 * та же, что там, а новый раздел «Мой прогресс» открывается из профиля.
 * Слова тоже оттуда: курьер планирует «выход» и начинает «смену».
 */

/** Нижняя панель: как в действующем приложении. */
export const TABS: { id: ScreenId; label: string; icon: string }[] = [
  { id: 'slots', label: 'Выходы', icon: 'calendar' },
  { id: 'available', label: 'Доступные', icon: 'bag' },
  { id: 'picking', label: 'Сборка', icon: 'box' },
  { id: 'profile', label: 'Профиль', icon: 'user' },
];

/** Сегменты раздела «Мой прогресс». */
export const SECTIONS: { id: ScreenId; label: string }[] = [
  { id: 'week', label: 'Неделя' },
  { id: 'progress', label: 'Прогресс' },
  { id: 'team', label: 'Команда' },
  { id: 'feed', label: 'События' },
];

/** Экран внутри раздела «Мой прогресс». */
export const inSection = (screen: ScreenId): boolean => SECTIONS.some((x) => x.id === screen);

/** Какая вкладка нижней панели выбрана: раздел «Мой прогресс» живёт в «Профиле». */
export const tabOf = (screen: ScreenId): ScreenId => (inSection(screen) ? 'profile' : screen);

/** Название экрана для скринридера и заголовка. */
export function screenName(screen: ScreenId): string {
  const section = SECTIONS.find((x) => x.id === screen);
  return section ? `Мой прогресс: ${section.label}` : TABS.find((t) => t.id === screen)?.label ?? '';
}

/** Мелкое состояние экрана: живёт в слое показа, не сохраняется. */
export interface Ui {
  /** Сводка «Неделя словами» раскрыта. */
  summary: boolean;
  /** В «Событиях» показана вся неделя. */
  feedAll: boolean;
  /** Выбранная отметка дорожки первых смен. null: ближайшая впереди. */
  mark: number | null;
  /** Раскрытый знак: «группа:id». */
  badge: string | null;
}

export const freshUi = (): Ui => ({ summary: false, feedAll: false, mark: null, badge: null });

/** Пункты профиля действующего приложения. Концепт их не меняет. */
const LEGACY = [
  'Рейтинг', 'Мои доходы', 'Чаевые', 'Инструкции | База знаний',
  'Новости', 'Архив заказов', 'Возможные выходы', 'Даты выходов',
];

/** Сколько последних дней «События» показывают сразу. */
const FEED_DAYS = 2;

/** Раннее планирование и лига есть только у курьера, который планирует выходы сам. */
const plansAlone = (state: AppState): boolean => state.category === 'self';

/** Шапка экрана: заголовок, подпись и куда ведёт кнопка «назад». */
export function headOf(state: AppState): { title: string; sub: string; back: ScreenId | null } {
  const { snapshot: s, screen } = state;
  if (inSection(screen)) {
    const sub = s.isRookie
      ? `Первые ${count(s.rookieShifts, 'смена', 'смены', 'смен')} · закрыто ${s.level.done}`
      : `Уровень «${s.level.current.name}»`;
    return { title: 'Мой прогресс', sub, back: 'profile' };
  }
  if (screen === 'slots') return { title: 'Выходы', sub: STORE.name, back: null };
  if (screen === 'profile') return { title: 'Профиль', sub: STORE.name, back: null };
  return { title: screenName(screen), sub: 'Как в действующем приложении', back: null };
}

/** Что сейчас на часах показа: день и время суток. Один источник для всех экранов. */
export function nowLabel(state: AppState): string {
  return `${state.day}, ${state.pending ? 'утро' : 'вечер'}`;
}

/* ─────────────────────────── ЧТО СПОРНО ─────────────────────────── */

interface Disputes {
  rows: Disputable[];
  /** События, у которых ещё можно указать причину. */
  open: number;
  /** Заявки у куратора. */
  pending: { label: string; at: string }[];
}

function disputesOf(state: AppState): Disputes {
  const rows = disputable(state.events, scenarioById(state.scenarioId).ctx);
  const filed = new Map(state.appeals.map((a) => [a.index, a]));
  return {
    rows,
    open: rows.filter((r) => r.excused === undefined && !filed.has(r.index)).length,
    pending: rows.flatMap((r) => (filed.get(r.index)?.status === 'pending' ? [{ label: r.label, at: r.at }] : [])),
  };
}

/** Строка ленты новая: новое событие или новое решение куратора по её событию. */
const isFresh = (state: AppState) => (row: FeedEntry): boolean =>
  isNewRow(row, state)
  || (row.index !== undefined && state.appeals.some((a) => a.index === row.index && isNewDecision(a, state)));

/* ─────────────────────────── КАТЕГОРИЯ КУРЬЕРА ─────────────────────────── */

/**
 * Сводка словами. Курьеру партнёра и штатному про раннее планирование не говорим:
 * у них его нет. Движок категорий не знает, поэтому такие предложения убираются здесь.
 */
function summaryOf(state: AppState): { lead: string; full: string } {
  const s = state.snapshot;
  if (plansAlone(state)) return { lead: s.summaryLead, full: s.summary };
  const rest = s.summary.slice(s.summaryLead.length);
  const kept = (rest.match(/[^.!?]+[.!?]+/g) ?? [])
    .map((x) => x.trim())
    .filter((x) => !/планировани|^Нужн\S* ещё|адёжность выходов/.test(x));
  if (s.access.pct !== null) kept.push(`Надёжность выходов ${s.access.pct}%, справочно.`);
  return { lead: s.summaryLead, full: [s.summaryLead, ...kept].join(' ') };
}

/** Лента без вех раннего планирования для тех, у кого его нет. */
const feedOf = (state: AppState): FeedEntry[] =>
  (plansAlone(state) ? state.snapshot.feed : state.snapshot.feed.filter((f) => f.kind !== 'access'));

/* ─────────────────────────── ПРОФИЛЬ ─────────────────────────── */

function profile(state: AppState): string {
  const s = state.snapshot;
  return [
    C.profileHead({ name: state.profile.name, initial: state.profile.initial, sub: state.profile.sub, category: state.category }),
    C.progressEntry({
      screen: 'week', level: s.level.current.name, score: s.shiftScore, max: RULES.score.max,
      closed: s.shifts.length, reliability: s.access.pct, unread: state.unreadFeed,
    }),
    C.legacyList(LEGACY),
  ].join('');
}

/* ─────────────────────────── НЕДЕЛЯ ─────────────────────────── */

/**
 * Отметки первых смен: что происходит на каждой. Номера трёх отметок взяты
 * из правил: знак за тару, предупреждение о надёжности и конец первых смен.
 */
function milestones(s: Snapshot, self: boolean): C.Milestone[] {
  const tare = RULES.rookieBadges.find((b) => b.id === 'tare_first');
  const next = RULES.levels[1];
  const r = RULES.reliability;
  const marks: C.Milestone[] = [
    { at: 1, title: '1-я смена.', text: 'Первая смена и знакомство с наставником. Знаки «Первый заказ» и «Первая смена».' },
    { at: 3, title: '3-я смена.', text: 'Первые уроки из списка ниже: сборка, сроки годности, возврат у двери.' },
    { at: tare?.need ?? 5, title: `${tare?.need ?? 5}-я смена.`, text: `Знак «${tare?.name ?? 'Тара в порядке'}», если вся тара возвращалась в магазин.` },
    { at: 10, title: '10-я смена.', text: 'Разговор с куратором: что получается и что мешает.' },
    ...(self ? [{ at: r.rookieWarnFrom, title: `${r.rookieWarnFrom}-я смена.`, text: `С этой смены приложение предупредит, если надёжность выходов ниже ${r.thresholdPct}%.` }] : []),
    {
      at: s.rookieShifts, title: `${s.rookieShifts}-я смена.`,
      text: self
        ? `Уровень «${next?.name ?? ''}». Раннее планирование дальше зависит от надёжности выходов. Лигу можно включить, если захочешь. ${next?.perk ?? ''} Пример; решает компания.`
        : `Уровень «${next?.name ?? ''}». Первые смены закончены.`,
    },
  ];
  return marks.sort((a, b) => a.at - b.at);
}

function week(state: AppState, ui: Ui): string {
  const s = state.snapshot;
  const closed = s.shifts.length;
  const d = disputesOf(state);
  const self = plansAlone(state);
  const parts: string[] = [];

  parts.push(C.score({
    value: s.shiftScore, max: RULES.score.max, shifts: s.shifts,
    warn: s.shifts.some((x) => x.remark !== null),
    parts: (['shifts', 'ratings', 'tare'] as BucketId[]).map((b) => ({
      name: C.bucketName(b), got: s.buckets[b], of: C.bucketMax(b) * closed,
    })),
  }));

  if (s.isRookie) {
    const marks = milestones(s, self);
    const ahead = marks.findIndex((m) => m.at > s.level.done);
    parts.push(C.firstShifts({
      done: s.level.done, total: s.rookieShifts, marks,
      open: ui.mark ?? (ahead === -1 ? marks.length - 1 : ahead),
    }));
    parts.push(C.lessons(ROOKIE_LESSONS.map((text, i) => ({ text, done: state.checklist.includes(i) }))));
  }

  parts.push(C.selfCompare(s.shiftScore, s.self.average, closed));
  // Отмену выхода курьеру партнёра и штатному приложение не предлагает: это решают там, где им ставят выходы
  parts.push(C.load(s.load, self ? state.restOffer : null));

  // У каждого инцидента своя карточка и своя отметка «Я в порядке»; последний сверху
  for (const view of [...state.incidents].reverse()) {
    const lifted = new Map<string, number>();
    for (const r of d.rows) {
      if (r.at === view.at && r.excused === 'incident') lifted.set(r.label, (lifted.get(r.label) ?? 0) + 1);
    }
    parts.push(C.incident(view, [...lifted].map(([label, n]) => (n > 1 ? `${low(label)} × ${n}` : low(label)))));
  }

  // Совет «отмени выход» нужен только тому, кто отменяет выходы сам
  parts.push(C.fixes(self ? s.fixes : s.fixes.filter((f) => f.id !== 'slots' && f.id !== 'late'), d.pending));
  parts.push(C.appealEntry(d.open, d.pending.length));

  const text = summaryOf(state);
  parts.push(C.summary(text.lead, text.full, ui.summary));
  parts.push(C.note('Доход и чаевые за неделю смотри в «Мои доходы» в профиле.'));
  parts.push(C.rulesLink());
  return parts.join('');
}

/* ─────────────────────────── ПРОГРЕСС ─────────────────────────── */

function progress(state: AppState, ui: Ui): string {
  const s = state.snapshot;
  const self = plansAlone(state);
  const quotes = state.events.flatMap((e) => (e.type === 'kudos' ? [{ from: e.from, text: e.text }] : [])).slice(-2).reverse();

  return [
    C.level(s.level),
    C.levelPerks(s.level.current.id, state.category),
    C.scales([
      { what: 'Балл смены', term: 'неделя', gives: 'сравнение со своим средним' },
      { what: 'Уровень', term: 'все закрытые смены', gives: 'подарок или новая роль (пример)' },
      { what: 'Знаки', term: 'без срока', gives: 'остаются навсегда' },
      {
        what: 'Надёжность выходов',
        term: count(RULES.reliability.windowWeeks, 'неделя', 'недели', 'недель'),
        gives: self ? 'раннее планирование' : 'справочно',
      },
    ]),
    C.badges(s.isRookie ? 'Знаки первых смен' : 'Знаки', s.badges, 'main', ui.badge),
    C.badges('Получено в первые смены', s.earlyBadges, 'early', ui.badge),
    C.note('Полученный знак остаётся навсегда. Знака «без происшествий» нет. Нажми на знак, чтобы увидеть условие.', 'shield'),
    C.praise(s.praise, quotes),
    self
      ? C.league({
        state: s.isRookie ? 'rookie' : s.league ? 'on' : 'off', league: s.league,
        name: RULES.league.name, size: RULES.league.cohort.length + 1, rookieShifts: s.rookieShifts,
      })
      : '',
    C.rulesLink(),
  ].join('');
}

/* ─────────────────────────── КОМАНДА ─────────────────────────── */

/** Полоса цели показывает последние проценты перед целью: иначе 97,7 и 98,1 выглядят одинаково. */
const GOAL_ZOOM = 3;

/** Уровень, который даёт право вести новичка. */
const MENTOR_LEVEL = 'local';

function team(state: AppState): string {
  const s = state.snapshot;
  const rookie = s.isRookie;
  // Заказы первых смен в цель магазина не входят
  const goal = storeGoal(
    STORE.others.clean + (rookie ? 0 : s.counters.cleanDeliveries),
    STORE.others.all + (rookie ? 0 : s.counters.deliveries),
    RULES,
  );
  const floor = goal.targetPct - GOAL_ZOOM;
  const pct = goal.reached ? 100 : Math.max(0, Math.min(99, Math.floor(((goal.pct - floor) / GOAL_ZOOM) * 100)));

  const parts = [C.storeGoal({ goal, store: STORE.name, rookie, rookieShifts: s.rookieShifts, pct })];

  if (rookie) {
    parts.push(C.mentor({ ...MENTOR, note: 'На связи во время своих смен. Спрашивать можно обо всём.' }));
  } else {
    const at = RULES.levels.findIndex((l) => l.id === MENTOR_LEVEL);
    const now = RULES.levels.findIndex((l) => l.id === s.level.current.id);
    const level = RULES.levels[at];
    if (level) {
      const led = state.events.filter((e) => e.type === 'mentored').length;
      parts.push(now >= at
        ? C.card({
          id: 'mentor', label: 'Наставничество', title: 'Можно стать наставником новичка',
          note: state.category === 'partner'
            ? `Это даёт уровень «${level.name}». Смен с новичком на этой неделе: ${led}. Наставничество согласуй со своей компанией.`
            : `Это даёт уровень «${level.name}». Смен с новичком на этой неделе: ${led}. Чтобы взять новичка, скажи куратору.`,
        })
        : C.card({
          id: 'mentor', tone: 'flat', label: 'Наставничество', title: `Наставником можно стать с уровня «${level.name}»`,
          note: `Он начинается с ${level.from}-й смены.`,
        }));
    }
  }

  parts.push(C.note('Сколько заказов привёз каждый, не считается и не показывается. Магазины между собой не сравниваются.', 'team'));
  parts.push(C.rulesLink());
  return parts.join('');
}

/* ─────────────────────────── СОБЫТИЯ ─────────────────────────── */

function feedScreen(state: AppState, ui: Ui): string {
  const items = feedOf(state);
  const d = disputesOf(state);
  const fresh = state.freshFeed;
  return [
    items.length > 0
      ? C.card({
        id: 'feed-head', tone: fresh > 0 ? 'green' : 'flat', label: 'За неделю',
        title: count(items.length, 'событие', 'события', 'событий'),
        note: fresh > 0
          ? `Новых с прошлого раза: ${fresh}. Они отмечены точкой.`
          : 'У каждого события стоит его вклад в балл смены.',
      })
      : '',
    C.feed({ items, isNew: isFresh(state), limit: ui.feedAll ? null : FEED_DAYS, rows: d.rows, appeals: state.appeals }),
    C.rulesLink(),
  ].join('');
}

/* ─────────────────────────── ВЫХОДЫ ─────────────────────────── */

function slots(state: AppState): string {
  const s = state.snapshot;
  const next = state.nextExit;
  // Передачи выхода коллеге у курьера партнёра и штатного нет: начатая передача показана обычным выходом
  const own = (e: ExitView): ExitView => (state.category !== 'self' && e.status === 'handing' ? { ...e, status: 'planned' } : e);
  const exit = C.exitCard({
    exit: next ? own(next) : null,
    others: state.exits.filter((e) => e !== next).map(own),
    remind: state.reminder && next && state.reminder.exit.at === next.at ? state.reminder.kind : null,
    hours: REMINDERS.hours,
    category: state.category,
  });

  if (state.category !== 'self') {
    return [C.assigned(state.category), exit, C.reliability(s.access, state.category)].join('');
  }
  return [
    C.planning(s.access, s.isRookie),
    exit,
    C.nextWeek(state.slots),
    C.reliability(s.access, state.category),
  ].join('');
}

/* ─────────────────────────── СБОРКА ЭКРАНА ─────────────────────────── */

export function renderScreen(state: AppState, ui: Ui): string {
  switch (state.screen) {
    case 'slots': return slots(state);
    case 'available': return C.stub('В действующем приложении здесь заказы, которые можно взять.');
    case 'picking': return C.stub('В действующем приложении здесь сборка заказов.');
    case 'profile': return profile(state);
    case 'progress': return progress(state, ui);
    case 'team': return team(state);
    case 'feed': return feedScreen(state, ui);
    default: return week(state, ui);
  }
}

/** Напоминание о выходе на любом экране, кроме «Выходов»: там оно встроено в карточку выхода. */
export function renderReminder(state: AppState): string {
  if (!state.reminder || state.screen === 'slots') return '';
  return C.reminderBar(state.reminder.kind, state.reminder.exit, REMINDERS.hours, 'slots');
}

/** Какая шторка открыта. Вопрос о выходе важнее остальных: он появляется поверх. */
export function sheetKey(state: AppState): string | null {
  return state.ask ? `ask:${state.ask.kind}` : state.sheet;
}

export function renderSheet(state: AppState): string {
  const s = state.snapshot;
  if (state.ask) {
    const ask = state.ask;
    return C.askSheet({
      ask,
      exit: ask.kind === 'release' ? null : state.exits.find((e) => e.at === ask.at) ?? null,
      slot: ask.kind === 'release' ? state.slots.find((x) => x.day === ask.day) ?? null : null,
      paused: s.access.state === 'paused',
    });
  }
  switch (state.sheet) {
    case 'appeal':
      return C.appealSheet({ items: disputesOf(state).rows, appeals: state.appeals, picked: state.picked, category: state.category });
    case 'rules': return C.rulesSheet(state.category);
    case 'reliability': return C.reliabilitySheet(s.access, state.category, s.rookieShifts);
    default: return '';
  }
}
