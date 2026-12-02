import { RULES } from '../engine/rules';
import { low } from '../engine/text';
import type { Snapshot } from '../engine/types';
import type { AppState } from '../state/store';
import * as C from './components';
import { plural } from './components';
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
function weekSlots(mySlots: string[], earlyOpen: boolean) {
  return WEEK_SLOTS.map((r) => ({
    d1: r.d1, d2: r.d2, time: r.time, early: r.early,
    state: (r.other ? 'other'
      : mySlots.includes(r.d1) ? 'mine'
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

/** Просевшая ли неделя. Решает движок, а не сценарий. */
const isDip = (s: Snapshot): boolean => s.fixes.length > 0;

export function headOf(state: AppState, screen: ScreenId): [string, string] {
  const { snapshot: s, profile } = state;
  switch (screen) {
    case 'feed': return ['Лента', s.feed.length === 0 ? 'Пока пусто' : `${s.feed.length} ${plural(s.feed.length, 'запись', 'записи', 'записей')} за неделю`];
    case 'progress': return ['Твой прогресс', `${s.level.current.name} · ${s.level.done} из ${s.level.need} смен`];
    case 'league': return ['Лига', s.isRookie
      ? `Доступна после ${RULES.rookieShifts} смен`
      : s.league ? `Юго-Запад · счёт за ${RULES.league.windowWeeks} недели` : 'По желанию · сейчас выключена'];
    case 'team': return ['Команда магазина', 'Профсоюзная, 43 · 19 курьеров'];
    case 'slots': return ['Выходы', s.access.title];
    default: return [`Привет, ${profile.name}`, profile.sub];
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

function shift(s: Snapshot, rookie: boolean, state: AppState): string {
  const warn = isDip(s);
  const parts: string[] = [];

  const weather = `Сегодня ${low(state.profile.weather)}. Время в пути не учитывается, спешить не нужно.`;
  parts.push(C.live({
    tone: warn ? 'warn' : 'green',
    text: 'Смена идёт',
    meta: rookie ? 'до 15:00' : 'до 18:00',
    note: rookie
      ? `${s.counters.deliveries} заказов за первые смены. Если что-то непонятно, спроси наставника. ${weather}`
      : `${s.counters.deliveries} доставок за неделю. ${weather}`,
  }));

  const incidentAt = lastIncidentDay(state);
  if (incidentAt) parts.push(C.incident(incidentAt, state.incidentAck));
  parts.push(C.rest(s.load));
  parts.push(C.summary(s.summary));

  if (rookie) {
    parts.push(C.mentor({
      initial: 'Т', name: 'Тимур Ахмедов', role: 'Знаток района · 4 года в магазине',
      note: 'Отвечает на сообщения и звонки в любое время смены. За работу с тобой он получает знак «Наставник».',
    }));
    parts.push(C.checklist({
      label: `Первые ${RULES.rookieShifts} смен`, title: 'Что нужно освоить',
      right: `смена ${s.level.done} из ${RULES.rookieShifts}`,
      items: ROOKIE_CHECKLIST.map((text, i) => ({ text, done: state.checklist.includes(i) })),
    }));
    parts.push(C.note(
      `Первые ${RULES.rookieShifts} смен тебя ни с кем не сравнивают, а выходы ты планируешь раньше остальных. Считаются смены, а не дни, поэтому срок не зависит от того, как часто ты выходишь.`,
      'shield',
    ));
    return parts.join('');
  }

  const a = s.access;
  parts.push(C.ring({
    label: 'Неделя', tone: warn ? 'warn' : undefined,
    value: s.weekPoints, unit: 'баллов<br>качества',
    // Шкала кольца: 190 баллов — ровная неделя с запасом.
    pct: Math.min(100, Math.round((s.weekPoints / 190) * 100)),
    stats: [
      { k: 'Оценки клиентов', v: s.rating === null ? '—' : s.rating.toFixed(2).replace('.', ','), mood: s.rating !== null && s.rating >= 4.9 ? 'good' : s.rating !== null && s.rating < 4.8 ? 'warn' : undefined },
      { k: 'Надёжность выходов', v: a.pct === null ? '—' : `${a.pct}%`, mood: a.state === 'paused' ? 'warn' : a.pct !== null ? 'good' : undefined },
      { k: 'Смены без замечаний', v: `${s.counters.cleanShifts} / ${s.counters.shifts}`, mood: s.counters.cleanShifts < s.counters.shifts ? 'warn' : undefined },
      { k: 'Доставки без жалоб', v: `${s.counters.cleanDeliveries} / ${s.counters.deliveries}`, mood: s.counters.damageComplaints > 0 ? 'warn' : 'good' },
      { k: 'Часов за неделю', v: `${s.load.hours} / ${s.load.maxHours}`, mood: s.load.hours > s.load.maxHours ? 'warn' : undefined },
    ],
    note: s.self.average === null ? undefined
      : `Твоё среднее за прошлые недели — ${s.self.average}. Балл не влияет на выходы, заказы и оплату.`,
  }));

  if (warn) {
    const rows = disputable(state.events);
    const filed = state.appeals.flatMap((ap) => {
      const d = rows.find((r) => r.index === ap.index);
      return d ? [{ label: d.label, at: d.at, reason: excuseRule(ap.reason)?.label ?? ap.reason }] : [];
    });
    parts.push(C.fixes(
      s.fixes,
      'Уровень и знаки сохраняются. В понедельник балл недели считается с нуля.',
      'Не по моей вине',
      filed,
    ));
  } else {
    parts.push(C.goal({
      tone: 'green', label: 'Цель недели', title: s.goal.title,
      pct: s.goal.pct, left: `${s.goal.done} из ${s.goal.target}`,
      right: s.goal.done >= s.goal.target ? 'выполнена' : 'осталось 2 дня',
      reward: s.goal.reward,
    }));
  }

  return parts.join('');
}

/* ─────────────────────────── ПРОГРЕСС ─────────────────────────── */

function progress(s: Snapshot, rookie: boolean): string {
  const levelIdx = RULES.levels.findIndex((l) => l.id === s.level.current.id);
  const path = RULES.levels.map((l, i) => ({
    name: l.name, meta: `${l.shifts} смен`,
    state: (i < levelIdx ? 'done' : i === levelIdx ? 'now' : '') as '' | 'done' | 'now',
  }));

  const parts: string[] = [
    C.goal({
      tone: 'green', label: 'Сейчас', title: s.level.current.name, big: true,
      pct: s.level.pct, left: `${s.level.done} из ${s.level.need} зачётных смен`,
      right: s.level.next ? `дальше «${s.level.next.name}»` : 'последний уровень',
    }),
    C.levels(path,
      'Зачётной считается смена, отработанная полностью и без замечаний. Пропуск, жалоба и инцидент уровень не понижают.'),
    C.badges(rookie ? 'Первые шаги' : 'Знаки', s.badges),
  ];

  // Замечания, которые сейчас учитывает знак, показываются открыто
  const spoiled = s.badges.filter((b) => b.misses > 0 && !b.earned);
  if (spoiled.length > 0) {
    const list = spoiled.map((b) => `«${b.name.replace(/<br>/g, ' ')}» — ${b.misses}`).join(', ');
    parts.push(C.note(
      `Сейчас учитываются замечания: ${list}. Знаки при этом не обнуляются. Замечание перестаёт учитываться, когда выходит за пределы последних доставок или смен, по которым считается знак.`,
      'shield',
    ));
  }

  parts.push(C.praise(s.praise));

  parts.push(rookie
    ? C.note('Первые знаки небольшие, почти все можно получить за первые смены.')
    : C.note('Полученный знак остаётся навсегда. Знака «без происшествий» нет, чтобы курьеру не было невыгодно сообщать об аварии.'));

  return parts.join('');
}

/* ─────────────────────────── ЛИГА ─────────────────────────── */

function pointsBreakdown(s: Snapshot): string {
  return C.stats('Из чего баллы', [
    { k: 'Оценки клиентов', v: String(s.buckets.ratings) },
    { k: 'Смены', v: String(s.buckets.shifts) },
    { k: 'Возврат тары', v: String(s.buckets.tare) },
    { k: 'Помощь и обучение', v: String(s.buckets.help) },
  ],
    'Время в пути, скорость доставки и сам выход на смену в баллы не входят.',
    `Сумма строк: <b>${s.buckets.ratings} + ${s.buckets.shifts} + ${s.buckets.tare} + ${s.buckets.help} = ${s.weekPoints}</b>. `
    + 'Это тот же балл, что показан на экране «Смена».');
}

function league(s: Snapshot): string {
  if (s.isRookie) {
    return [
      C.unlock('paused', 'Лига пока недоступна', `Её можно будет включить после ${RULES.rookieShifts} смен.`),
      C.card({
        label: 'Почему так', title: 'Сначала обучение',
        note: 'В первые смены новичок быстро учится сам. В общем списке с курьерами, у которых 300 смен, он оказался бы внизу. В исследованиях сравнение с другими сильнее всего вредило неопытным сотрудникам.',
      }),
      C.note('Больше всего курьеров уходит в первые недели работы, поэтому в это время сравнения с другими нет.', 'shield'),
      C.rulesLink(),
    ].join('');
  }

  if (!s.league) {
    return [
      C.selfCard(s.weekPoints, s.self.average),
      pointsBreakdown(s),
      C.leagueInvite(RULES.league.name, RULES.league.cohort.length + 1, RULES.league.windowWeeks),
      C.note('Лига выключена по умолчанию, потому что в полевых исследованиях сравнение с другими помогало сильным сотрудникам и вредило отстающим. Сравнение со своим средним доступно всем.'),
      C.rulesLink(),
    ].join('');
  }

  const l = s.league;
  return [
    C.card({
      tone: 'flat', label: l.name, title: `Средний балл за ${RULES.league.windowWeeks} недели — ${l.score}`,
      note: `${l.size} курьера · велосипед · стаж от полугода. Счёт ведётся за ${RULES.league.windowWeeks} недели, поэтому одна неудачная неделя мало что меняет.`,
    }),
    C.thirds(l),
    C.note('Мест и имён в лиге нет. Курьеры из верхней трети получают отметку в профиле на следующий месяц. На выходы, заказы и оплату лига не влияет.', 'shield'),
    C.selfCard(s.weekPoints, s.self.average),
    pointsBreakdown(s),
    C.leagueLeave(),
    C.rulesLink(),
  ].join('');
}

/* ─────────────────────────── КОМАНДА ─────────────────────────── */

/** Заказы остальных курьеров магазина за неделю: всего и без замечаний. */
const POINT_OTHERS = { all: 720, clean: 705 };
/** Цель магазина — доля заказов без замечаний, а не их количество. */
const POINT_TARGET_PCT = 98;

function team(s: Snapshot, rookie: boolean): string {
  // Заказы новичка в долю магазина не входят
  const all = POINT_OTHERS.all + (rookie ? 0 : s.counters.deliveries);
  const clean = POINT_OTHERS.clean + (rookie ? 0 : s.counters.cleanDeliveries);
  const share = (clean / all) * 100;
  const reached = share >= POINT_TARGET_PCT;
  const shareText = share.toFixed(1).replace('.', ',');
  // Полоса показывает путь от 95% до цели: иначе 97,7 и 98,1 выглядят одинаково
  const pct = Math.max(0, Math.min(100, Math.round(((share - 95) / (POINT_TARGET_PCT - 95)) * 100)));

  return [
    C.goal({
      tone: 'green', label: 'Цель магазина на неделю', title: 'Неделя бережной доставки',
      note: 'Профсоюзная, 43. Считаются заказы всех 19 курьеров',
      pct, left: `${clean} из ${all} заказов без замечаний`, right: `${shareText}% при цели ${POINT_TARGET_PCT}%`,
    }),
    rookie
      ? C.card({ tone: 'flat', label: 'Твои заказы', title: 'Пока не в общем счёте', note: `Первые ${RULES.rookieShifts} смен твои заказы в долю магазина не входят, поэтому на результат команды ты пока не влияешь.` })
      : '',
    reached
      ? C.card({ tone: 'green', label: 'Цель достигнута', title: 'Завтрак для команды в понедельник', note: 'Его получат все курьеры магазина, включая тех, у кого неделя была неудачной.' })
      : C.card({ tone: 'green', label: 'Если цель будет достигнута', title: 'Завтрак для команды в понедельник', note: `Сейчас ${shareText}% при цели ${POINT_TARGET_PCT}%. Завтрак получат все курьеры магазина.` }),
    C.praise(s.praise),
    C.note('Цель магазина — это порог, одинаковый каждую неделю. Считается доля заказов без замечаний. Количество заказов не учитывается, потому что оно зависит от загрузки магазина. Вклад отдельных курьеров не показывается, магазины между собой не сравниваются.', 'team'),
  ].join('');
}

/* ─────────────────────────── ВЫХОДЫ ─────────────────────────── */

function slots(s: Snapshot, state: AppState): string {
  const a = s.access;
  const r = RULES.reliability;
  const parts: string[] = [C.unlock(a.state, a.title, a.sub)];

  if (a.state === 'paused') parts.push(C.recover(a));

  parts.push(C.slots('Следующая неделя', weekSlots(state.mySlots, a.state === 'open')));
  parts.push(C.note(
    'Сейчас вечер четверга. Ранние выходы уже могут планировать те, у кого открыто раннее планирование. Общие выходы откроются всем в пятницу в 12:00, чтобы удобные часы достались и курьерам без раннего планирования.',
    'clock',
  ));

  if (s.isRookie) {
    parts.push(C.card({
      tone: 'green', label: `Первые ${RULES.rookieShifts} смен`, title: 'Раннее планирование без условий',
      note: 'В первые недели удобное расписание особенно важно, поэтому новички планируют выходы вместе с самыми надёжными курьерами.',
    }));
  }

  parts.push(C.stats('Надёжность выходов', [
    { k: `Запланировано за ${r.windowWeeks} недели`, v: String(a.booked) },
    { k: 'Отработано', v: C.half(a.kept) },
    { k: 'Доля', v: a.pct === null ? '—' : `${a.pct}% при пороге ${a.thresholdPct}%` },
  ],
    'Учитывается только то, отработал ли ты выход, который сам запланировал. Оценки клиентов, жалобы, тара и баллы недели на надёжность не влияют.',
    `Отмена не позже чем за ${r.freeCancelHours} часа до выхода бесплатная и не учитывается. Более поздняя отмена считается как половина пропуска. Порог одинаковый для всех курьеров.`));

  parts.push(C.card({
    label: 'Что не учитывается', title: 'Пропуски не по твоей вине',
    note: 'Не учитываются выходы, которые отменила или перенесла компания, и пропуски из-за сбоя приложения, штормового предупреждения, инцидента или болезни (справка не нужна). Укажи причину в разделе «Не по моей вине». Если система может проверить её сама, пропуск перестаёт учитываться сразу.',
  }));
  parts.push(C.card({
    tone: 'flat', label: 'Обязательства компании', title: 'Если выход отменён или прошёл без заказов',
    note: 'Надёжность в таких случаях не снижается. Как компенсировать курьеру такой выход, решает компания. В концепте этот вопрос пока открыт.',
  }));
  parts.push(C.note(
    'Раннее планирование предназначено для курьеров, которые планируют выходы сами. Штатным курьерам график задаёт работодатель, курьерам партнёрских компаний смены распределяет их компания.',
    'team',
  ));
  parts.push(C.rulesLink());

  return parts.join('');
}

/* ─────────────────────────── ЛЕНТА ─────────────────────────── */

function feedScreen(s: Snapshot, unread: number): string {
  const wins = s.feed.filter((f) => f.kind !== 'points' && f.kind !== 'kudos' && f.kind !== 'excused').length;

  return [
    C.rulesLink(`Правила обновлены ${RULES.since}. Что изменилось`),
    C.card({
      tone: unread > 0 ? 'green' : 'flat',
      label: 'За неделю',
      title: unread > 0
        ? `${unread} ${plural(unread, 'новое событие', 'новых события', 'новых событий')}`
        : 'Всё просмотрено',
      note: wins > 0
        ? `Среди них ${wins} ${plural(wins, 'веха', 'вехи', 'вех')}: знаки, уровень и раннее планирование отмечены отдельно.`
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
