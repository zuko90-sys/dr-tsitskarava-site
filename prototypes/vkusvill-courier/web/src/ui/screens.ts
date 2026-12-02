import { RULES } from '../engine/rules';
import { low } from '../engine/text';
import type { Snapshot } from '../engine/types';
import type { AppState } from '../state/store';
import * as C from './components';
import { plural } from './components';
import { disputable, excuseRule } from '../state/appeals';

export const SCREENS = ['shift', 'feed', 'progress', 'league', 'team', 'slots'] as const;
export type ScreenId = (typeof SCREENS)[number];

export const TABS: { id: ScreenId; label: string; icon: string }[] = [
  { id: 'shift', label: 'Смена', icon: 'home' },
  { id: 'feed', label: 'Лента', icon: 'bell' },
  { id: 'progress', label: 'Прогресс', icon: 'trophy' },
  { id: 'league', label: 'Лига', icon: 'chart' },
  { id: 'team', label: 'Команда', icon: 'team' },
  { id: 'slots', label: 'Слоты', icon: 'calendar' },
];

// Три слота из пяти — в раннем окне, два открываются всем одновременно.
// Чт уже занят другим курьером.
const WEEK_SLOTS = [
  { d1: 'Пн', d2: '7 дек', time: '09:00 — 15:00', early: true },
  { d1: 'Вт', d2: '8 дек', time: '14:00 — 20:00', early: false },
  { d1: 'Ср', d2: '9 дек', time: '09:00 — 15:00', early: true },
  { d1: 'Чт', d2: '10 дек', time: '14:00 — 20:00', early: true, other: true },
  { d1: 'Пт', d2: '11 дек', time: '09:00 — 15:00', early: false },
];

/**
 * На экране — четверг, вечер: раннее окно уже открыто, общее откроется
 * в пятницу в 12:00. Поэтому слоты общей очереди пока ни у кого не берутся,
 * а слоты раннего окна берутся только у тех, у кого оно есть.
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
    case 'team': return ['Команда точки', 'Профсоюзная, 43 · 19 курьеров'];
    case 'slots': return ['Слоты', s.access.title];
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

  // Погода — единственное, что здесь говорится про время: его не считают
  const weather = `Сегодня ${low(state.profile.weather)}. Время в пути не считается — не спеши.`;
  parts.push(C.live({
    tone: warn ? 'warn' : 'green',
    text: 'Смена идёт',
    meta: rookie ? 'до 15:00' : 'до 18:00',
    note: rookie
      ? `${s.counters.deliveries} заказов за первые смены. Спрашивай что угодно. ${weather}`
      : `${s.counters.deliveries} доставок за неделю. ${weather}`,
  }));

  const incidentAt = lastIncidentDay(state);
  if (incidentAt) parts.push(C.incident(incidentAt, state.incidentAck));
  parts.push(C.rest(s.load));
  parts.push(C.summary(s.summary));

  if (rookie) {
    parts.push(C.mentor({
      initial: 'Т', name: 'Тимур Ахмедов', role: 'Знаток района · 4 года на точке',
      note: 'Пишет и берёт трубку в любое время смены. За тебя ему идёт знак «Наставник».',
    }));
    parts.push(C.checklist({
      label: `Первые ${RULES.rookieShifts} смен`, title: 'Освоиться без спешки',
      right: `смена ${s.level.done} из ${RULES.rookieShifts}`,
      items: ROOKIE_CHECKLIST.map((text, i) => ({ text, done: state.checklist.includes(i) })),
    }));
    parts.push(C.note(
      `Первые ${RULES.rookieShifts} смен тебя ни с кем не сравнивают, а слоты ты бронируешь в раннем окне — наравне с самыми надёжными. Считаются смены, а не дни: если выходишь раз в неделю, времени хватит.`,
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
      { k: 'Надёжность слотов', v: a.pct === null ? '—' : `${a.pct}%`, mood: a.state === 'paused' ? 'warn' : a.pct !== null ? 'good' : undefined },
      { k: 'Смены без замечаний', v: `${s.counters.cleanShifts} / ${s.counters.shifts}`, mood: s.counters.cleanShifts < s.counters.shifts ? 'warn' : undefined },
      { k: 'Доставки без жалоб', v: `${s.counters.cleanDeliveries} / ${s.counters.deliveries}`, mood: s.counters.damageComplaints > 0 ? 'warn' : 'good' },
      { k: 'Часов за неделю', v: `${s.load.hours} / ${s.load.maxHours}`, mood: s.load.hours > s.load.maxHours ? 'warn' : undefined },
    ],
    note: s.self.average === null ? undefined
      : `Твоё среднее за прошлые недели — ${s.self.average}. Балл — личный ориентир: от него не зависят ни слоты, ни заказы, ни оплата.`,
  }));

  if (warn) {
    const rows = disputable(state.events);
    const filed = state.appeals.flatMap((ap) => {
      const d = rows.find((r) => r.index === ap.index);
      return d ? [{ label: d.label, at: d.at, reason: excuseRule(ap.reason)?.label ?? ap.reason }] : [];
    });
    parts.push(C.fixes(
      s.fixes,
      'Плохая неделя не тянется дальше: уровень и знаки остаются, балл в понедельник начинается заново.',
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
      'Зачётная — смена, отработанная полностью и без замечаний. Пропуск, жалоба и инцидент путь не откатывают — просто не добавляют шаг.'),
    C.badges(rookie ? 'Первые шаги' : 'Знаки', s.badges),
  ];

  // Замечания в счёте знаков показываются открыто — вместе с тем, что они временные
  const spoiled = s.badges.filter((b) => b.misses > 0 && !b.earned);
  if (spoiled.length > 0) {
    const list = spoiled.map((b) => `«${b.name.replace(/<br>/g, ' ')}» — ${b.misses}`).join(', ');
    parts.push(C.note(
      `Замечания в счёте: ${list}. Знаки не обнуляются: замечание занимает одно место среди последних доставок или смен и со временем выходит из счёта само.`,
      'shield',
    ));
  }

  parts.push(C.praise(s.praise));

  parts.push(rookie
    ? C.note('Первые шаги — маленькие и почти все достижимые. Пустой экран в первый день демотивирует сильнее, чем отсутствие наград вообще.')
    : C.note('Полученный знак остаётся навсегда. Знака «без происшествий» нет намеренно: он делал бы сообщение об аварии невыгодным.'));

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
    'Время в пути, скорость доставки и выход на слот в баллы не входят. Совсем.',
    `Сумма строк: <b>${s.buckets.ratings} + ${s.buckets.shifts} + ${s.buckets.tare} + ${s.buckets.help} = ${s.weekPoints}</b>. `
    + 'Это и есть балл в кольце на «Смене» — цифры не разъезжаются, потому что считает один движок.');
}

function league(s: Snapshot): string {
  if (s.isRookie) {
    return [
      C.unlock('paused', 'Лига пока недоступна', `Включить её можно после ${RULES.rookieShifts} смен — и только по желанию.`),
      C.card({
        label: 'Почему так', title: 'Сначала научиться',
        note: 'В первые смены точность растёт сама. Если поставить новичка рядом с людьми, у которых 300 смен, он увидит только то, что он внизу, — и уйдёт. В исследованиях сравнение с другими сильнее всего вредило именно неопытным.',
      }),
      C.note('Отток курьеров сосредоточен в первых неделях. Всё, что в этот период сравнивает человека с другими, работает против удержания.', 'shield'),
      C.rulesLink(),
    ].join('');
  }

  if (!s.league) {
    return [
      C.selfCard(s.weekPoints, s.self.average),
      pointsBreakdown(s),
      C.leagueInvite(RULES.league.name, RULES.league.cohort.length + 1, RULES.league.windowWeeks),
      C.note('Почему лига выключена по умолчанию: в полевых исследованиях сравнение с другими помогало сильным и вредило отстающим. Поэтому это эксперимент по желанию, а не часть программы — а сравнение с собой есть у всех.'),
      C.rulesLink(),
    ].join('');
  }

  const l = s.league;
  return [
    C.card({
      tone: 'flat', label: l.name, title: `Средний балл за ${RULES.league.windowWeeks} недели — ${l.score}`,
      note: `${l.size} курьера · велосипед · стаж от полугода. Одна плохая неделя место не решает: счёт идёт за ${RULES.league.windowWeeks}.`,
    }),
    C.thirds(l),
    C.note('Ни мест, ни имён — ни твоих, ни чужих. Верхняя треть получает отметку в профиле на следующий месяц, и только её: на слоты, заказы и оплату лига не влияет.', 'shield'),
    C.selfCard(s.weekPoints, s.self.average),
    pointsBreakdown(s),
    C.leagueLeave(),
    C.rulesLink(),
  ].join('');
}

/* ─────────────────────────── КОМАНДА ─────────────────────────── */

/** Заказы остальных курьеров точки за неделю: всего и без замечаний. */
const POINT_OTHERS = { all: 720, clean: 705 };
/** Цель точки — доля заказов без замечаний, а не их количество. */
const POINT_TARGET_PCT = 98;

function team(s: Snapshot, rookie: boolean): string {
  // Заказы новичка в долю точки не входят — ни в плюс, ни в минус.
  const all = POINT_OTHERS.all + (rookie ? 0 : s.counters.deliveries);
  const clean = POINT_OTHERS.clean + (rookie ? 0 : s.counters.cleanDeliveries);
  const share = (clean / all) * 100;
  const reached = share >= POINT_TARGET_PCT;
  const shareText = share.toFixed(1).replace('.', ',');
  // Полоса показывает путь от 95% до цели: иначе 97,7 и 98,1 выглядят одинаково
  const pct = Math.max(0, Math.min(100, Math.round(((share - 95) / (POINT_TARGET_PCT - 95)) * 100)));

  return [
    C.goal({
      tone: 'green', label: 'Цель точки на неделю', title: 'Неделя бережной доставки',
      note: 'Профсоюзная, 43 — вся точка целиком, 19 курьеров',
      pct, left: `${clean} из ${all} заказов без замечаний`, right: `${shareText}% при цели ${POINT_TARGET_PCT}%`,
    }),
    rookie
      ? C.card({ tone: 'flat', label: 'Твои заказы', title: 'Пока не в общем счёте', note: `Первые ${RULES.rookieShifts} смен твои заказы в долю точки не входят — ни в плюс, ни в минус. Учиться можно, не думая о том, что подводишь команду.` })
      : '',
    reached
      ? C.card({ tone: 'green', label: 'Взяли', title: 'Завтрак на точке в понедельник', note: 'Его получает вся смена — и те, у кого неделя не задалась.' })
      : C.card({ tone: 'green', label: 'Если дотянем', title: 'Завтрак на точке в понедельник', note: `Сейчас ${shareText}% при цели ${POINT_TARGET_PCT}%. Получит вся смена — не только те, у кого всё гладко.` }),
    C.praise(s.praise),
    C.note('Цель точки — порог, а не соревнование. Считается доля заказов без замечаний, а не их количество: объём на точке зависит от загрузки, а не от старания. Таблицы вкладов нет, точки между собой не сравниваются — кто «тянет вниз», не видно никому.', 'team'),
  ].join('');
}

/* ─────────────────────────── СЛОТЫ ─────────────────────────── */

function slots(s: Snapshot, state: AppState): string {
  const a = s.access;
  const r = RULES.reliability;
  const parts: string[] = [C.unlock(a.state, a.title, a.sub)];

  if (a.state === 'paused') parts.push(C.recover(a));

  parts.push(C.slots('Следующая неделя', weekSlots(state.mySlots, a.state === 'open')));
  parts.push(C.note(
    `Сейчас четверг, вечер. Слоты раннего окна открыты с 12:00 тем, у кого оно есть. Остальные слоты откроются в пятницу в 12:00 всем сразу — чтобы без раннего окна не оставались одни неудобные часы.`,
    'clock',
  ));

  if (s.isRookie) {
    parts.push(C.card({
      tone: 'green', label: `Первые ${RULES.rookieShifts} смен`, title: 'Раннее окно — без условий',
      note: 'Удобное расписание важнее всего именно в начале: в первые недели решается, останется ли человек. Поэтому новички бронируют наравне с самыми надёжными.',
    }));
  }

  parts.push(C.stats('Надёжность слотов', [
    { k: `Забронировано за ${r.windowWeeks} недели`, v: String(a.booked) },
    { k: 'Отработано', v: C.half(a.kept) },
    { k: 'Доля', v: a.pct === null ? '—' : `${a.pct}% при пороге ${a.thresholdPct}%` },
  ],
    'Считается одно: вышел ли ты на слот, который сам забронировал. Оценки клиентов, жалобы, тара и баллы недели сюда не входят.',
    `Отказ не позже чем за ${r.freeCancelHours} часа до слота — бесплатный и в счёт не идёт. Отказ позже — половина пропуска. Порог один для всех и не зависит от того, как работают другие.`));

  parts.push(C.card({
    label: 'Что не идёт в счёт', title: 'Не по твоей вине — не пропуск',
    note: 'Слот сняла или перенесла компания, сбой приложения, штормовое предупреждение, инцидент, болезнь — без справки. Отметь причину в «Не по моей вине»: то, что система видит сама, применяется сразу.',
  }));
  parts.push(C.card({
    tone: 'flat', label: 'Обещание с двух сторон', title: 'Слот — обязательство и для компании',
    note: 'Если слот сняла компания или он прошёл без заказов, надёжность не страдает. Чем компенсировать такой час — решение компании: в концепте это место оставлено открытым.',
  }));
  parts.push(C.note(
    'Раннее окно — для курьеров, которые бронируют слоты сами. Штатным график задаёт работодатель, курьерам партнёрских компаний смены распределяет их компания.',
    'team',
  ));
  parts.push(C.rulesLink());

  return parts.join('');
}

/* ─────────────────────────── ЛЕНТА ─────────────────────────── */

function feedScreen(s: Snapshot, unread: number): string {
  const wins = s.feed.filter((f) => f.kind !== 'points' && f.kind !== 'kudos' && f.kind !== 'excused').length;

  return [
    C.rulesLink(`Правила обновлены ${RULES.since} — что изменилось`),
    C.card({
      tone: unread > 0 ? 'green' : 'flat',
      label: 'За неделю',
      title: unread > 0
        ? `${unread} ${plural(unread, 'новое событие', 'новых события', 'новых событий')}`
        : 'Всё просмотрено',
      note: wins > 0
        ? `Среди них ${wins} ${plural(wins, 'веха', 'вехи', 'вех')}: знаки, уровень и раннее окно отмечены отдельно.`
        : 'Вех пока нет — они появятся, когда закроется знак, поднимется уровень или изменится раннее окно.',
    }),
    C.nudges(s.nudges),
    C.feed(s.feed, unread),
    C.note(
      'Лента — единственное место, где видно, что вообще произошло. Без неё всё меняется молча: знак закрылся, а человек об этом не узнал.',
    ),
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
