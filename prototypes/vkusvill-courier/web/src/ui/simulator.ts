import { DAY_NAMES, DAY_ORDER, onDay } from '../engine/days';
import { pointRuleFor } from '../engine/engine';
import { RULES } from '../engine/rules';
import { cap, count, fmtHours, low } from '../engine/text';
import type { CourierEvent } from '../engine/types';
import { COURSE_LESSONS, ROOKIE_LESSONS } from '../state/scenarios';
import {
  batch, can, colleagueTook, getState, nextDay, pushEvent, remind, resetScenario, undo, REMINDERS,
  type AppState, type DayOutcome, type ExitStatus, type ReminderKind, type TodayInput,
} from '../state/store';
import { esc } from './components';

/**
 * Симулятор: пульт ведущего показа. Здесь только состав кнопок и их логика.
 * Кнопки трёх родов: события сегодняшнего дня, итог следующего дня,
 * напоминания и передача выхода. После нажатия остаётся строка «что изменилось»,
 * собранная сравнением состояния до и после.
 */

/** Как называется экран с лентой в строке «что изменилось». */
const FEED_NAME = '«Событиях»';

const COLLEAGUES = ['Марина К.', 'Тимур А.', 'Женя Л.', 'Настя Ш.'];
// Слова без рода: их получает и Айгуль, и Ислам
const THANKS = [
  'Спасибо за подмену на вечернем выходе',
  'Спасибо за помощь с тарой',
  'Спасибо за подсказку с адресом',
  'Спасибо за помощь с новичком',
  'Спасибо, с холодильником очень помогло',
];

/** По кругу, а не случайно: одинаковая последовательность нажатий даёт одинаковый журнал. */
const turn = <T,>(list: readonly T[], n: number): T => list[n % list.length];

/** Следующий непройденный урок: у новичка из его списка, у остальных из коротких уроков. null: пройдены все. */
function nextLesson(s: AppState): string | null {
  const list = s.snapshot.isRookie ? ROOKIE_LESSONS : COURSE_LESSONS;
  const passed = new Set(s.events.flatMap((e) => (e.type === 'training' ? [e.topic] : [])));
  return list.find((topic) => !passed.has(topic)) ?? null;
}

/** Баллы события из таблицы правил: «+6» или «0». */
function pointsOf(input: TodayInput): string {
  const add = pointRuleFor({ ...input, at: DAY_ORDER[0] } as CourierEvent, RULES)?.add ?? 0;
  return add > 0 ? `+${add}` : '0';
}

/* ─────────────────────────── ЧТО ИЗМЕНИЛОСЬ ─────────────────────────── */

const EXIT_WORD: Record<ExitStatus, string> = {
  planned: 'запланирован',
  confirmed: 'подтверждён',
  handing: 'передаётся коллегам',
  handed: 'взял коллега, пропуска нет',
  cancelled: 'отменён бесплатно',
  late: 'отменён позже срока',
  attended: 'отработан',
  missed: 'пропущен',
};

const pct = (n: number | null): string => (n === null ? '—' : `${n}%`);
const noDot = (text: string): string => text.replace(/\.$/, '');

/** Как читать сравнение: для события дня важно объяснить, почему балл остался прежним. */
export interface Reading {
  /** Нажато событие дня: если балл и надёжность прежние, сказать об этом и назвать причину. */
  explain?: boolean;
  /** Причина словами кнопки. Без неё причина берётся из строки ленты у самого события. */
  quiet?: string;
}

/**
 * Что изменилось между двумя состояниями, по частям: день, балл смены,
 * надёжность, раннее планирование, пауза, уровень, знаки, отдых, выходы,
 * напоминание, заявки, новые строки ленты.
 */
export function changes(before: AppState, after: AppState, reading: Reading = {}): string[] {
  const out: string[] = [];
  const b = before.snapshot;
  const a = after.snapshot;

  if (after.day !== before.day || (before.pending === null) !== (after.pending === null)) {
    const day = low(DAY_NAMES[after.day] ?? after.day);
    out.push(after.pending
      ? `Сегодня ${day}, до выхода ${count(REMINDERS.hours, 'час', 'часа', 'часов')}`
      : `Сегодня ${day}, вечер`);
  }

  // Новые строки ленты: те, что зависят от событий, которых раньше в журнале не было
  const rows = a.feed.filter((f) => f.upTo >= before.events.length);
  const moved = a.shiftScore !== b.shiftScore || a.access.pct !== b.access.pct;
  const quietly = reading.explain === true && !moved && after.events.length > before.events.length;

  if (a.shiftScore !== b.shiftScore) out.push(`Балл смены ${b.shiftScore} → ${a.shiftScore}`);
  if (a.access.pct !== b.access.pct) out.push(`Надёжность ${pct(b.access.pct)} → ${pct(a.access.pct)}`);
  if (quietly) {
    out.push(`Балл смены не изменился: ${a.shiftScore}`);
    // Строка самого события стоит среди новых последней: вехи идут в ленте выше неё
    const why = reading.quiet ?? rows[rows.length - 1]?.detail;
    if (why) out.push(noDot(why));
  }

  if (a.access.state !== b.access.state) out.push(a.access.title);
  if (a.access.hold && !b.access.hold) out.push(`Планирование новых выходов приостановлено, откроется ${onDay(a.access.hold.resumes)}`);
  if (!a.access.hold && b.access.hold) out.push('Планирование новых выходов снова открыто');
  if (a.access.spare.left !== b.access.spare.left) out.push(a.access.spare.text);

  if (a.level.current.id !== b.level.current.id) out.push(`Новый уровень: «${a.level.current.name}»`);

  const was = new Map([...b.badges, ...b.earlyBadges].map((x) => [x.id, x]));
  const stepped: string[] = [];
  for (const badge of [...a.badges, ...a.earlyBadges]) {
    const old = was.get(badge.id);
    if (badge.earned && !old?.earned) out.push(`Знак «${badge.name}» получен`);
    else if (!badge.earned && old && badge.done !== old.done) stepped.push(`Знак «${badge.name}»: ${badge.done} из ${badge.need}`);
  }
  // У событий без баллов видно, в какой знак они идут
  if (quietly) out.push(...stepped.slice(0, 1));

  if (a.load.rest && !b.load.rest) {
    out.push(a.load.restReason === 'days'
      ? `${cap(count(a.load.daysInRow, 'рабочий день', 'рабочих дня', 'рабочих дней'))} подряд: карточка отдыха`
      : `${cap(fmtHours(a.load.hours))} за неделю: карточка отдыха`);
  }
  if (!a.load.rest && b.load.rest) out.push('Карточка отдыха убрана');
  if (a.load.longDay && !b.load.longDay) out.push(`${cap(fmtHours(a.load.longDay.hours))} за день: совет закончить`);

  for (const exit of after.exits) {
    const old = before.exits.find((x) => x.at === exit.at);
    if (old && old.status !== exit.status) out.push(`Выход ${onDay(exit.at)}: ${EXIT_WORD[exit.status]}`);
  }
  if (after.reminder && (before.reminder?.kind !== after.reminder.kind || before.reminder.exit.at !== after.reminder.exit.at)) {
    out.push('На экране курьера напоминание');
  }

  const waiting = (s: AppState): number => s.queue.filter((q) => q.own && q.status === 'pending').length;
  if (waiting(after) !== waiting(before)) out.push(`Заявок курьера у куратора: ${waiting(after)}`);

  if (rows.length === 1) out.push(`Новая строка в ${FEED_NAME}`);
  if (rows.length > 1) out.push(`Новых строк в ${FEED_NAME}: ${rows.length}`);

  return out;
}

const line = (parts: string[]): string => (parts.length > 0 ? parts.join(' · ') : 'На экране ничего не изменилось');

/* ─────────────────────────── КНОПКИ ─────────────────────────── */

type GroupId = 'today' | 'day' | 'exits';

interface Def {
  id: string;
  group: GroupId;
  label: string;
  /** Короткая подпись: баллы из правил или слово о том, куда идёт событие. */
  hint: string;
  /** Событие с последствием для курьера. */
  minus?: boolean;
  /** Кнопка есть не у всех: у новичка нет смены с новичком. */
  show?: (s: AppState) => boolean;
  enabled: (s: AppState) => boolean;
  run: (s: AppState) => boolean;
  /** Что изменилось после нажатия: строка из сравнения состояния до и после. */
  describe: (before: AppState, after: AppState) => string;
}

function eventButton(
  id: string, label: string, hint: string, make: (s: AppState) => TodayInput | null,
  opts: { minus?: boolean; quiet?: string; show?: (s: AppState) => boolean } = {},
): Def {
  return {
    id, group: 'today', label, hint,
    minus: opts.minus, show: opts.show,
    enabled: (s) => {
      const input = make(s);
      return input !== null && can({ t: 'event', event: { ...input, at: s.day } as CourierEvent });
    },
    run: (s) => {
      const input = make(s);
      return input !== null && pushEvent(input);
    },
    describe: (before, after) => line(changes(before, after, { explain: true, quiet: opts.quiet })),
  };
}

function dayButton(outcome: DayOutcome, label: string, hint: string, minus = false): Def {
  return {
    id: `day-${outcome}`, group: 'day', label, hint, minus,
    enabled: () => can({ t: 'day', outcome }),
    run: () => nextDay(outcome),
    describe: (before, after) => line(changes(before, after)),
  };
}

/** За сколько до выхода приходит напоминание, словами: «сутки», «2 часа». */
const aheadOf = (hours: number): string => (hours === 24 ? 'сутки' : count(hours, 'час', 'часа', 'часов'));

function remindButton(kind: ReminderKind): Def {
  return {
    id: `remind-${kind}`, group: 'exits',
    label: `Напоминание за ${aheadOf(REMINDERS[kind])}`,
    hint: kind === 'day' ? 'накануне выхода' : 'утро дня выхода',
    enabled: () => can({ t: 'remind', kind }),
    run: () => remind(kind),
    describe: (before, after) => line(changes(before, after)),
  };
}

const NO_POINTS = 'без баллов';

function defs(): Def[] {
  const n = (s: AppState): number => s.events.length;
  const stars = (value: 1 | 3 | 4 | 5): TodayInput => ({ type: 'rating', stars: value });
  return [
    eventButton('r5', 'Оценка 5', pointsOf(stars(5)), () => stars(5)),
    eventButton('r5c', 'Оценка 5 с комплиментом', pointsOf(stars(5)),
      (s) => ({ type: 'rating', stars: 5, compliment: turn(RULES.compliments, n(s)).id })),
    eventButton('r4', 'Оценка 4', pointsOf(stars(4)), () => stars(4)),
    eventButton('r3', 'Оценка 3', pointsOf(stars(3)), () => stars(3)),
    eventButton('r1', 'Оценка 1', pointsOf(stars(1)), () => stars(1), { minus: true }),
    eventButton('c-damage', 'Жалоба на повреждение', 'замечание к смене', () => ({ type: 'complaint', kind: 'damage' }), { minus: true }),
    eventButton('c-other', 'Другая жалоба', 'замечание к смене', () => ({ type: 'complaint', kind: 'other' }), { minus: true }),
    eventButton('c-late', 'Жалоба на опоздание', 'не учитывается', () => ({ type: 'complaint', kind: 'late' })),
    eventButton('delivery', 'Доставка', 'в балл не входит', () => ({ type: 'delivery' }), { quiet: 'Число доставок в балл не входит' }),
    eventButton('helped', 'Помощь коллеге', NO_POINTS, () => ({ type: 'helped' })),
    eventButton('mentored', 'Смена с новичком', NO_POINTS, () => ({ type: 'mentored' }), { show: (s) => !s.snapshot.isRookie }),
    // Имя и слова идут по кругу с разным шагом, поэтому пары не повторяются
    eventButton('kudos', 'Спасибо от коллеги', NO_POINTS,
      (s) => ({ type: 'kudos', from: turn(COLLEAGUES, n(s)), text: turn(THANKS, n(s)) }), { quiet: 'Спасибо баллов не даёт' }),
    eventButton('client', 'Спасибо от клиента', NO_POINTS, () => ({ type: 'client_thanks' })),
    eventButton('lesson', 'Урок пройден', NO_POINTS, (s) => {
      const topic = nextLesson(s);
      return topic === null ? null : { type: 'training', topic };
    }, { quiet: 'Урок баллов не даёт' }),
    eventButton('incident', 'Падение или ДТП', 'ни на что не влияет', () => ({ type: 'incident' })),

    dayButton('clean', 'Смена без замечаний', 'выход отработан'),
    dayButton('noted', 'Замечание магазина', 'выход отработан'),
    dayButton('tare', 'Тара сдана не вся', 'выход отработан'),
    dayButton('long', `Смена ${count(RULES.load.stopAfterHours, 'час', 'часа', 'часов')}`, 'длинный день'),
    dayButton('missed', 'Выход пропущен', 'в надёжность', true),
    dayButton('off', 'День без выхода', 'выхода нет'),

    remindButton('day'),
    remindButton('hours'),
    {
      id: 'taken', group: 'exits', label: 'Коллега взял выход', hint: 'без пропуска',
      enabled: () => can({ t: 'taken' }),
      run: () => colleagueTook(),
      describe: (before, after) => line(changes(before, after)),
    },
  ];
}

let cache: Def[] | null = null;
const all = (): Def[] => (cache ??= defs());

/* ─────────────────────────── ЧТО ВИДИТ СЛОЙ ПОКАЗА ─────────────────────────── */

export interface SimButton {
  id: string;
  label: string;
  hint: string;
  minus: boolean;
  enabled: boolean;
}

export interface SimGroup {
  id: GroupId;
  label: string;
  /** Одна строка под заголовком: на какой день лягут события и что запланировано. */
  note: string;
  buttons: SimButton[];
}

function groupHead(id: GroupId, s: AppState): { label: string; note: string } {
  const dayName = (at: string): string => low(DAY_NAMES[at] ?? at);
  if (id === 'today') {
    const note: Record<AppState['dayKind'], string> = {
      before: 'Утро: выход ещё впереди. Событие ляжет на сегодня.',
      worked: 'Вечер: смена закрыта. Событие ляжет на сегодня.',
      free: 'Сегодня без смены: оценки, жалобы и доставки отнести не к чему.',
    };
    return { label: `Сегодня, ${dayName(s.day)}`, note: note[s.dayKind] };
  }
  if (id === 'day') {
    if (s.next === null) return { label: 'Следующий день', note: 'Неделя закончилась. Чтобы начать заново, нажмите «Сбросить сценарий».' };
    const exit = s.next.exit;
    const plan = exit?.active ? `Запланирован выход ${exit.time}.` : 'Выхода на этот день нет.';
    return s.pending
      ? { label: `Итог дня: ${dayName(s.next.day)}`, note: plan }
      : { label: `Следующий день: ${dayName(s.next.day)}`, note: plan };
  }
  const near = s.nextExit;
  return {
    label: 'Напоминания и передача',
    note: near ? `Ближайший выход ${onDay(near.at)}, ${near.time}.` : 'Выходов на этой неделе больше нет.',
  };
}

/** Кнопки симулятора для этого состояния, по группам. */
export function simGroups(s: AppState = getState()): SimGroup[] {
  return (['today', 'day', 'exits'] as const).map((id) => ({
    id,
    ...groupHead(id, s),
    buttons: all()
      .filter((d) => d.group === id && (d.show === undefined || d.show(s)))
      .map((d) => ({ id: d.id, label: d.label, hint: d.hint, minus: d.minus === true, enabled: d.enabled(s) })),
  }));
}

/** Что изменилось после нажатия кнопки id: строка из сравнения состояния до и после. */
export function describePress(id: string, before: AppState, after: AppState): string {
  return all().find((d) => d.id === id)?.describe(before, after) ?? line(changes(before, after));
}

export interface SimNote {
  /** Что нажали. */
  label: string;
  /** Что изменилось. */
  text: string;
}

let note: (SimNote & { rev: number }) | null = null;

/** Строка «что изменилось» после последнего нажатия. Пропадает, как только мир изменился чем-то ещё. */
export function simNote(s: AppState = getState()): SimNote | null {
  return note !== null && note.rev === s.rev ? { label: note.label, text: note.text } : null;
}

/** Выполнить действие и запомнить, что изменилось. Экран перерисуется один раз, уже со строкой. */
function noted(label: string, run: () => boolean, describe: (before: AppState, after: AppState) => string): boolean {
  let done = false;
  batch(() => {
    const before = getState();
    done = run();
    if (!done) return;
    const after = getState();
    note = { rev: after.rev, label, text: describe(before, after) };
  });
  return done;
}

/** Нажатие кнопки симулятора. false: кнопка сейчас выключена. */
export function pressSim(id: string): boolean {
  const def = all().find((d) => d.id === id);
  if (!def) return false;
  return noted(def.label, () => def.run(getState()), def.describe);
}

/** «Отменить последнее»: только действия показа, события сценария остаются. */
export function undoSim(): boolean {
  const what = getState().undoLabel;
  return noted('Отменено', () => undo(), (before, after) => `${cap(what ?? 'действие')}. ${line(changes(before, after))}`);
}

/** Вернуть сценарий к началу. */
export function resetSim(): void {
  note = null;
  resetScenario();
}

/* ─────────────────────────── РАЗМЕТКА ─────────────────────────── */

export function renderSimulator(): string {
  const s = getState();
  const a = s.snapshot.access;
  const last = simNote(s);

  return '<aside class="sim" aria-label="Симулятор событий">'
    + '<h2>События</h2>'
    + '<p class="sim__lead">Кнопки ниже подают события так, как их записала бы система. '
    + 'Балл смены, знаки и надёжность выходов пересчитываются из журнала.</p>'
    + '<p class="sim__lead" role="status" aria-live="polite">'
    + (last ? `<b>${esc(last.label)}.</b> ${esc(last.text)}` : 'После нажатия здесь будет строка о том, что изменилось.')
    + '</p>'
    + simGroups(s).map((g) => `<div class="sim__group"><p class="sim__label">${esc(g.label)}</p>`
      + `<p class="sim__lead">${esc(g.note)}</p><div class="sim__row">`
      + g.buttons.map((b) => `<button class="ev${b.minus ? ' ev--minus' : ''}" type="button" `
        + `data-ev="${esc(b.id)}"${b.enabled ? '' : ' disabled'}>${esc(b.label)} <b>${esc(b.hint)}</b></button>`).join('')
      + '</div></div>').join('')
    + '<div class="sim__stat"><span>Балл смены</span>'
    + `<b class="num">${s.snapshot.shiftScore}</b></div>`
    + '<div class="sim__stat"><span>Надёжность выходов</span>'
    + `<b class="num">${pct(a.pct)}${a.state === 'paused' ? ' · раннее планирование на паузе' : ''}</b></div>`
    + '<div class="sim__stat"><span>Рабочих дней подряд · часов за неделю</span>'
    + `<b class="num">${s.snapshot.load.daysInRow} · ${s.snapshot.load.hours}</b></div>`
    + '<div class="sim__foot">'
    + `<button class="ev ev--ghost" type="button" data-sim="undo"${s.canUndo ? '' : ' disabled'}>`
    + `${s.undoLabel ? `Отменить: ${esc(s.undoLabel)}` : 'Отменить последнее'}</button>`
    + '<button class="ev ev--ghost" type="button" data-sim="reset">Сбросить сценарий</button>'
    + '</div></aside>';
}

/** Один делегированный обработчик: разметка симулятора пересобирается на каждый рендер. */
export function bindSimulator(root: HTMLElement): void {
  root.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLElement>('[data-ev], [data-sim]');
    if (!btn) return;

    const sim = btn.dataset.sim;
    if (sim === 'undo') { undoSim(); return; }
    if (sim === 'reset') { resetSim(); return; }
    if (btn.dataset.ev) pressSim(btn.dataset.ev);
  });
}
