import { DAY_NAMES } from '../engine/days';
import { storeGoal } from '../engine/engine';
import { RULES } from '../engine/rules';
import { count, fmtHalf, fmtRating, low, plural } from '../engine/text';
import type { Snapshot } from '../engine/types';
import type { AppState } from '../state/store';
import * as C from './components';
import { disputable, excuseRule } from '../state/appeals';

export const SCREENS = ['shift', 'feed', 'progress', 'league', 'team', 'slots'] as const;
export type ScreenId = (typeof SCREENS)[number];

// Слова — как в действующем приложении курьеров: там планируют «выход»
// и начинают «смену», а «слотовые» — это заказы ко времени у покупателя.
export const TABS: { id: ScreenId; label: string; icon: string }[] = [
  { id: 'shift', label: 'Смена', icon: 'home' },
  { id: 'feed', label: 'Лента', icon: 'bell' },
  { id: 'progress', label: 'Прогресс', icon: 'trophy' },
  { id: 'league', label: 'Лига', icon: 'chart' },
  { id: 'team', label: 'Команда', icon: 'team' },
  { id: 'slots', label: 'Выходы', icon: 'calendar' },
];

// Три выхода из пяти можно запланировать на сутки раньше, два открываются
// всем одновременно. Четверг уже занят другим курьером.
const WEEK_SLOTS = [
  { d1: 'Пн', d2: '7 дек', time: '09:00 — 15:00', early: true },
  { d1: 'Вт', d2: '8 дек', time: '14:00 — 20:00', early: false },
  { d1: 'Ср', d2: '9 дек', time: '09:00 — 15:00', early: true },
  { d1: 'Чт', d2: '10 дек', time: '14:00 — 20:00', early: true, other: true },
  { d1: 'Пт', d2: '11 дек', time: '09:00 — 15:00', early: false },
];

/**
 * На экране вечер четверга: раннее планирование уже открыто, общее откроется
 * в пятницу в 12:00. Поэтому выходы общей очереди пока недоступны никому,
 * а ранние доступны только тем, у кого раннее планирование открыто.
 */
function weekSlots(mySlots: string[], earlyOpen: boolean, onHold: boolean) {
  return WEEK_SLOTS.map((r) => ({
    d1: r.d1, d2: r.d2, time: r.time, early: r.early,
    state: (r.other ? 'other'
      : mySlots.includes(r.d1) ? 'mine'
        : onHold ? 'hold'
          : r.early && earlyOpen ? 'free' : 'later') as C.SlotState,
  }));
}

const ROOKIE_CHECKLIST = [
  'Собрать заказ по списку и сверить состав',
  'Проверить сроки годности при сборке',
  'Оформить возврат прямо у двери',
  'Найти подъезд по коду домофона',
  'Что делать, если клиента нет дома',
  'Как сдать тару в конце смены',
  'Холодовая цепь в жару: что нельзя везти дольше 20 минут',
  'Если сломался велосипед посреди маршрута',
  'Если заказ повредился в дороге',
];

/** Название магазина условное: в концепте нет настоящих адресов. */
const STORE_NAME = 'Даркстор «Примерный»';

/** Просевшая ли неделя. Решает движок, а не сценарий. */
const isDip = (s: Snapshot): boolean => s.fixes.length > 0;

export function headOf(state: AppState, screen: ScreenId): [string, string] {
  const { snapshot: s, profile } = state;
  switch (screen) {
    case 'feed': return ['Лента', s.feed.length === 0 ? 'Пока пусто' : `${count(s.feed.length, 'запись', 'записи', 'записей')} за неделю`];
    case 'progress': return ['Твой прогресс', s.level.left === null
      ? s.level.current.name
      : `${s.level.current.name} · до следующего ${count(s.level.left, 'смена', 'смены', 'смен')}`];
    case 'league': return ['Лига', s.isRookie
      ? `Доступна с ${s.rookieShifts}-й смены`
      : s.league ? `${RULES.league.name} · счёт за ${count(RULES.league.windowWeeks, 'неделю', 'недели', 'недель')}` : 'По желанию · сейчас выключена'];
    case 'team': return ['Команда магазина', `${STORE_NAME} · 19 курьеров`];
    case 'slots': return ['Выходы', s.access.title];
    default: return [`Привет, ${profile.name}`, s.isRookie && s.counters.totalShifts > 0
      ? `${profile.sub} · ${s.counters.totalShifts}-я смена`
      : profile.sub];
  }
}

/** День последнего инцидента в журнале — для карточки «после инцидента». */
function lastIncidentDay(state: AppState): string | null {
  for (let i = state.events.length - 1; i >= 0; i--) {
    if (state.events[i].type === 'incident') return state.events[i].at;
  }
  return null;
}

/* ─────────────────────────── СМЕНА ─────────────────────────── */

/** Из чего сложился балл смены: строка на каждую закрытую смену и проверка суммы. */
function scoreBreakdown(s: Snapshot): string {
  if (s.shifts.length === 0) return '';
  const totals = s.shifts.map((x) => x.total);
  return C.stats('Из чего сложился балл смены',
    // День подписан коротко («Пн»): с полным названием строка не помещается в карточку на узком экране
    s.shifts.map((x) => ({
      k: `${x.at}: смена ${x.base}, оценки ${x.ratings}, тара ${x.tare}`,
      v: String(x.total),
    })),
    `За оценки не больше ${RULES.score.ratingCap} баллов за смену. Скорость и число доставок в балл не входят.`,
    `Среднее за ${count(totals.length, 'смену', 'смены', 'смен')}: <b>(${totals.join(' + ')}) / ${totals.length} = ${s.shiftScore}</b>`);
}

function shift(s: Snapshot, rookie: boolean, state: AppState): string {
  const warn = isDip(s);
  const parts: string[] = [];

  const lastShift = s.shifts[s.shifts.length - 1];
  const weather = `Сегодня ${low(state.profile.weather)}. Время в пути не учитывается, спешить не нужно.`;
  parts.push(C.live({
    tone: warn ? 'warn' : 'green',
    text: lastShift ? 'Смена закрыта' : 'Смен на этой неделе ещё не было',
    meta: lastShift ? low(DAY_NAMES[lastShift.at] ?? lastShift.at) : '',
    note: rookie
      ? `${count(s.counters.deliveries, 'заказ', 'заказа', 'заказов')} за первые смены. Если что-то непонятно, спроси наставника. ${weather}`
      : `${count(s.counters.deliveries, 'доставка', 'доставки', 'доставок')} за неделю. ${weather}`,
  }));

  const incidentAt = lastIncidentDay(state);
  if (incidentAt) parts.push(C.incident(incidentAt, state.incidentAck));
  parts.push(C.rest(s.load));
  parts.push(C.summary(s.summary));

  if (rookie) {
    parts.push(C.mentor({
      initial: 'Т', name: 'Тимур А.', role: 'Опора команды · 4 года в магазине',
      note: 'Отвечает на сообщения и звонки в любое время смены. За работу с тобой он получает знак «Провёл новичков».',
    }));
    parts.push(C.checklist({
      label: `Первые ${count(s.rookieShifts, 'смена', 'смены', 'смен')}`, title: 'Что нужно освоить',
      right: `смена ${s.level.done} из ${s.rookieShifts}`,
      items: ROOKIE_CHECKLIST.map((text, i) => ({ text, done: state.checklist.includes(i) })),
    }));
    parts.push(C.note(
      `Первые ${count(s.rookieShifts, 'смена', 'смены', 'смен')} тебя ни с кем не сравнивают, а выходы ты планируешь раньше остальных. Счёт идёт по сменам, поэтому выходить можно в своём темпе.`,
      'shield',
    ));
    return parts.join('');
  }

  const a = s.access;
  parts.push(C.ring({
    label: 'Неделя', tone: warn ? 'warn' : undefined,
    value: s.shiftScore, unit: `балл смены<br>из ${RULES.score.max}`,
    pct: Math.min(100, Math.round((s.shiftScore / RULES.score.max) * 100)),
    stats: [
      { k: 'Оценки клиентов', v: s.rating === null ? '—' : fmtRating(s.rating), mood: s.rating !== null && s.rating >= 4.9 ? 'good' : s.rating !== null && s.rating < 4.8 ? 'warn' : undefined },
      { k: 'Надёжность выходов', v: a.pct === null ? '—' : `${a.pct}%`, mood: a.state === 'paused' ? 'warn' : a.pct !== null ? 'good' : undefined },
      { k: 'Смены без замечаний', v: `${s.counters.cleanShifts} / ${s.counters.shifts}`, mood: s.counters.cleanShifts < s.counters.shifts ? 'warn' : undefined },
      { k: 'Доставки без жалоб', v: `${s.counters.cleanDeliveries} / ${s.counters.deliveries}`, mood: s.counters.damageComplaints > 0 ? 'warn' : 'good' },
      { k: 'Часов за неделю', v: `${fmtHalf(s.load.hours)} / ${s.load.maxHours}`, mood: s.load.hours >= s.load.maxHours ? 'warn' : undefined },
    ],
    note: s.self.average === null
      ? 'Балл смены не влияет на выходы, заказы и оплату.'
      : `Твоё среднее за прошлые недели: ${s.self.average}. Балл смены не влияет на выходы, заказы и оплату.`,
  }));
  parts.push(scoreBreakdown(s));

  if (warn) {
    const rows = disputable(state.events);
    const filed = state.appeals.flatMap((ap) => {
      const d = rows.find((r) => r.index === ap.index);
      return d ? [{ label: d.label, at: d.at, reason: excuseRule(ap.reason)?.label ?? ap.reason }] : [];
    });
    parts.push(C.fixes(
      s.fixes,
      'Уровень и знаки остаются. В понедельник балл смены считается заново.',
      'Не по моей вине',
      filed,
    ));
  }

  return parts.join('');
}

/* ─────────────────────────── ПРОГРЕСС ─────────────────────────── */

function progress(s: Snapshot, rookie: boolean): string {
  const levelIdx = RULES.levels.findIndex((l) => l.id === s.level.current.id);
  const path = RULES.levels.map((l, i) => ({
    name: l.name, meta: i === 0 ? 'с первой смены' : `с ${l.from}-й смены`,
    state: (i < levelIdx ? 'done' : i === levelIdx ? 'now' : '') as '' | 'done' | 'now',
  }));
  const shifts = count(s.level.done, 'закрытая смена', 'закрытые смены', 'закрытых смен');

  const parts: string[] = [
    // На последнем уровне идти больше некуда, поэтому полосы нет
    s.level.next === null || s.level.need === null || s.level.left === null
      ? C.card({ tone: 'green', label: 'Сейчас', title: s.level.current.name, big: true, note: `${shifts}. Это последний уровень.` })
      : C.goal({
        tone: 'green', label: 'Сейчас', title: s.level.current.name, big: true,
        pct: s.level.pct, left: `${s.level.done} из ${s.level.need} смен`,
        right: `до следующего ${count(s.level.left, 'смена', 'смены', 'смен')}`,
      }),
    C.levels(path,
      'Стаж считается по всем закрытым сменам. Пропуск, жалоба и инцидент уровень не понижают.'),
    C.badges(rookie ? 'Первые шаги' : 'Знаки', s.badges, 'how-main'),
    s.earlyBadges.length > 0 ? C.badges('Получено в первые смены', s.earlyBadges, 'how-early') : '',
  ];

  // Замечания, которые сейчас стоят в счёте знака, показываются открыто
  const noted = s.badges.filter((b) => b.misses > 0);
  if (noted.length > 0) {
    const list = noted.map((b) => `«${b.name}»: ${b.misses}`).join(', ');
    parts.push(C.note(
      `Сейчас в счёте знаков есть замечания. ${C.esc(list)}. Знаки при этом не обнуляются, замечание со временем выходит из счёта.`,
      'shield',
    ));
  }

  parts.push(C.praise(s.praise));

  parts.push(rookie
    ? C.note('Первые знаки небольшие, почти все можно получить за первые смены.')
    : C.note('Полученный знак остаётся навсегда. Знака «без происшествий» нет: сообщать об аварии не должно быть невыгодно.'));

  return parts.join('');
}

/* ─────────────────────────── ЛИГА ─────────────────────────── */

function league(s: Snapshot): string {
  if (s.isRookie) {
    return [
      C.unlock('paused', 'Лига пока недоступна', `Её можно будет включить с ${s.rookieShifts}-й смены.`),
      C.card({
        label: 'Почему так', title: 'Сначала обучение',
        note: 'В первые смены новичок быстро учится сам. В общем списке с опытными курьерами он оказался бы внизу, а это отбивает охоту.',
      }),
      C.rulesLink(),
    ].join('');
  }

  const weeks = count(RULES.league.windowWeeks, 'законченную неделю', 'законченные недели', 'законченных недель');

  if (!s.league) {
    return [
      C.selfCard(s.shiftScore, s.self.average),
      scoreBreakdown(s),
      C.leagueInvite(RULES.league.name, RULES.league.cohort.length + 1, weeks),
      C.note('Лига выключена, пока ты сам её не включишь. Сравнение со своим средним доступно всем.'),
      C.rulesLink(),
    ].join('');
  }

  const l = s.league;
  return [
    l.score === null
      ? C.card({ tone: 'flat', label: l.name, title: 'Счёт появится после первой законченной недели', note: 'Текущая неделя в счёт лиги не входит.' })
      : C.card({
        tone: 'flat', label: l.name, title: `Средний балл смены за ${count(l.weeks, 'неделю', 'недели', 'недель')}: ${l.score}`,
        note: `${count(l.size, 'курьер', 'курьера', 'курьеров')} того же района и транспорта. В счёт идут законченные недели, текущая в него не входит.`,
      }),
    l.third === null ? '' : C.thirds(l),
    C.note('Мест и имён в лиге нет. На выходы, заказы и оплату лига не влияет.', 'shield'),
    C.selfCard(s.shiftScore, s.self.average),
    scoreBreakdown(s),
    C.leagueLeave(),
    C.rulesLink(),
  ].join('');
}

/* ─────────────────────────── КОМАНДА ─────────────────────────── */

/** Заказы остальных курьеров магазина за неделю: всего и без замечаний. */
const STORE_OTHERS = { all: 720, clean: 705 };

function team(s: Snapshot, rookie: boolean): string {
  // Заказы новичка в долю магазина не входят
  const goal = storeGoal(
    STORE_OTHERS.clean + (rookie ? 0 : s.counters.cleanDeliveries),
    STORE_OTHERS.all + (rookie ? 0 : s.counters.deliveries),
    RULES,
  );
  const first = count(s.rookieShifts, 'смена', 'смены', 'смен');
  // Полоса показывает путь от 95% до цели: иначе 97,7 и 98,1 выглядят одинаково
  const pct = goal.reached ? 100
    : Math.max(0, Math.min(99, Math.floor(((goal.pct - 95) / (goal.targetPct - 95)) * 100)));
  const now = `${goal.pctText}% при цели ${goal.targetPct}%`;

  return [
    C.goal({
      tone: 'green', label: 'Цель магазина на неделю', title: 'Заказы без замечаний',
      note: `${STORE_NAME}. Считаются заказы всех курьеров магазина`,
      pct, left: `${goal.clean} из ${goal.all} ${plural(goal.all, 'заказа', 'заказов', 'заказов')} без замечаний`, right: now,
    }),
    rookie
      ? C.card({ tone: 'flat', label: 'Твои заказы', title: 'Пока не в общем счёте', note: `Первые ${first} твои заказы в долю магазина не входят.` })
      : '',
    goal.reached
      ? C.card({ tone: 'green', label: 'Цель достигнута', title: 'Завтрак для команды в понедельник', note: 'Пример; решает компания. Его получают все курьеры магазина.' })
      : C.card({ tone: 'green', label: 'Если цель будет достигнута', title: 'Завтрак для команды в понедельник', note: `Сейчас ${now}. Пример; решает компания.` }),
    C.praise(s.praise),
    C.note('Цель магазина одинаковая каждую неделю. Считается доля заказов без замечаний, а не их количество. Вклад отдельных курьеров не показывается.', 'team'),
  ].join('');
}

/* ─────────────────────────── ВЫХОДЫ ─────────────────────────── */

function slots(s: Snapshot, state: AppState): string {
  const a = s.access;
  const r = RULES.reliability;
  const weeks = count(r.windowWeeks, 'неделю', 'недели', 'недель');
  const parts: string[] = [C.unlock(a.state, a.title, a.sub)];

  if (a.hold) parts.push(C.unlock('paused', 'Планирование новых выходов приостановлено', a.hold.text));
  if (a.warning) parts.push(C.note(C.esc(a.warning), 'alert', 'warn'));
  if (a.state === 'paused') parts.push(C.recover(a));

  parts.push(C.slots('Следующая неделя', weekSlots(state.mySlots, a.state === 'open', a.hold !== null)));

  if (s.isRookie) {
    parts.push(C.card({
      tone: 'green', label: `Первые ${count(s.rookieShifts, 'смена', 'смены', 'смен')}`, title: 'Раннее планирование без условий',
      note: 'В первые недели удобное расписание особенно важно, поэтому новички планируют выходы вместе с самыми надёжными курьерами.',
    }));
  }

  parts.push(C.stats('Надёжность выходов', [
    { k: `Запланировано за ${weeks}`, v: fmtHalf(a.booked) },
    { k: 'Отработано', v: fmtHalf(a.kept) },
    { k: 'Доля', v: a.pct === null ? '—' : `${a.pct}% при пороге ${a.thresholdPct}%` },
  ],
    a.spare.text,
    `Отмена не позже чем за ${count(r.freeCancelHours, 'час', 'часа', 'часов')} до выхода бесплатная. Более поздняя отмена считается как половина пропуска. Порог одинаковый для всех курьеров.`));

  parts.push(C.card({
    label: 'Что не учитывается', title: 'Пропуски не по твоей вине',
    note: 'Выход отменила компания, сбой приложения, штормовое предупреждение, инцидент или болезнь. Укажи причину в «Не по моей вине».',
  }));
  parts.push(C.rulesLink());

  return parts.join('');
}

/* ─────────────────────────── ЛЕНТА ─────────────────────────── */

function feedScreen(s: Snapshot, unread: number): string {
  const wins = s.feed.filter((f) => f.kind === 'badge' || f.kind === 'level' || f.kind === 'access').length;

  return [
    C.rulesLink(`Правила · версия ${RULES.version}. Что изменилось`),
    C.card({
      tone: unread > 0 ? 'green' : 'flat',
      label: 'За неделю',
      title: unread > 0
        ? count(unread, 'новое событие', 'новых события', 'новых событий')
        : 'Всё просмотрено',
      note: wins > 0
        ? `Среди них ${count(wins, 'веха', 'вехи', 'вех')}: знаки, уровень и раннее планирование отмечены отдельно.`
        : 'Вех пока нет. Они появятся, когда ты получишь знак, поднимется уровень или изменится раннее планирование.',
    }),
    C.nudges(s.nudges),
    C.feed(s.feed, unread),
    C.note('В ленте видно всё, что произошло за неделю, включая полученные знаки и изменения раннего планирования.'),
  ].join('');
}

/* ─────────────────────────── СБОРКА ─────────────────────────── */

export function renderScreen(state: AppState, screen: ScreenId): string {
  const s = state.snapshot;
  const rookie = s.isRookie;
  switch (screen) {
    case 'feed': return feedScreen(s, state.unreadFeed);
    case 'progress': return progress(s, rookie);
    case 'league': return league(s);
    case 'team': return team(s, rookie);
    case 'slots': return slots(s, state);
    default: return shift(s, rookie, state);
  }
}
