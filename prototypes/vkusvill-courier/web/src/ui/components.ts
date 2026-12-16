import { DAY_NAMES, dayIndex, onDay } from '../engine/days';
import { RULES } from '../engine/rules';
import { cap, count, fill, fmtHalf, fmtHours, low, plural } from '../engine/text';
import type {
  AccessState, BadgeRule, BadgeState, BucketId, FeedEntry, LeagueState, LevelState, LoadState,
  DisputeKind, ExcuseId, Praise, ShiftScore, StoreGoal, Third,
} from '../engine/types';
import {
  NOTE_MAX, excuseRule, excusesFor,
  type Appeal, type Disputable,
} from '../state/appeals';
import type { Ask, Category, ExitStatus, ExitView, IncidentView, ReminderKind, ScreenId, SlotView } from '../state/store';
import { icon } from './icons';

/* Экранирование: имена, пояснения и тексты правил попадают на экран как текст, а не как разметка. */
export function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

const dayName = (at: string): string => DAY_NAMES[at] ?? at;

/** Строка из двух и более предложений кончается точкой. Одиночная подпись остаётся без точки. */
export const full = (text: string): string =>
  (/[.!?…] [А-ЯЁ«]/.test(text) && !/[.!?…:]$/.test(text) ? `${text}.` : text);
const plus = (n: number): string => (n > 0 ? `+${n}` : '0');

/* ─────────────────────────── СЛОВА ИЗ ПРАВИЛ ─────────────────────────── */

const R = RULES.reliability;

/** Срок словами: «сутки» или «12 часов». */
const span = (hours: number): string => (hours === 24 ? 'сутки' : count(hours, 'час', 'часа', 'часов'));

/** Срок бесплатной отмены: «не позже чем за сутки до выхода». */
const FREE_CANCEL = `не позже чем за ${span(R.freeCancelHours)} до выхода`;

/** Вес поздней отмены: «половина пропуска». */
const LATE_WEIGHT = R.lateCancelWeight === 0.5 ? 'половина пропуска' : `${fmtHalf(R.lateCancelWeight)} пропуска`;

const WINDOW = count(R.windowWeeks, 'неделю', 'недели', 'недель');
const REST_DAYS = count(RULES.load.restAfterDays, 'рабочего дня', 'рабочих дней', 'рабочих дней');

/** Срок ответа куратора одной фразой. */
const APPEAL_TERM = `Ответ обычно за ${count(RULES.appeals.targetDays, 'рабочий день', 'рабочих дня', 'рабочих дней')}, не позже ${count(RULES.appeals.maxDays, 'дня', 'дней', 'дней')}.`;

/** Одна оговорка на весь раздел: что ни на что не влияет. */
const NO_EFFECT = 'На выходы, заказы и оплату';

export const CATEGORY_NAME: Record<Category, string> = {
  self: 'Самозанятый', partner: 'От партнёра', staff: 'Штатный',
};
const COURIER_KIND: Record<Category, string> = {
  self: 'Самозанятый курьер', partner: 'Курьер от партнёра', staff: 'Штатный курьер',
};
const RULES_FOR: Record<Category, string> = {
  self: 'самозанятых курьеров', partner: 'курьеров от партнёра', staff: 'штатных курьеров',
};

/* ─────────────────────────── КАРТОЧКИ ─────────────────────────── */

type Tone = 'green' | 'warn' | 'flat' | undefined;
const toneClass = (t: Tone): string =>
  (t === 'green' ? ' card--green' : t === 'warn' ? ' card--warn' : t === 'flat' ? ' card--flat' : '');

/** Атрибут, по которому карточку находит слой показа: подсветка шага маршрута. */
const mark = (id?: string): string => (id ? ` data-card="${esc(id)}"` : '');

/**
 * Карточка. Заголовок карточки — h3: у экрана есть свой h2 в шапке.
 * Текст label, title и note экранируется, body вставляется как готовая разметка.
 */
export function card(o: {
  id?: string; label?: string; title?: string; note?: string; tone?: Tone; big?: boolean; body?: string;
}): string {
  const label = o.label
    ? (o.title ? `<p class="card__label">${esc(o.label)}</p>` : `<h3 class="card__label">${esc(o.label)}</h3>`)
    : '';
  return `<section class="card${toneClass(o.tone)}"${mark(o.id)}>`
    + label
    + (o.title ? `<h3 class="card__title${o.big ? ' card__title--lg' : ''}">${esc(o.title)}</h3>` : '')
    + (o.note ? `<p class="card__note">${esc(o.note)}</p>` : '')
    + (o.body ?? '')
    + '</section>';
}

/** Полоса прогресса с подписью для скринридера. */
function bar(pct: number, label: string): string {
  const value = Math.max(0, Math.min(100, Math.round(pct)));
  return `<div class="bar" role="progressbar" aria-label="${esc(label)}" `
    + `aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}" style="--pct:${value}%">`
    + '<span class="bar__fill"></span></div>';
}

const legend = (left: string, right: string): string =>
  `<div class="bar-legend"><span class="num">${esc(left)}</span><span class="num">${esc(right)}</span></div>`;

/** Строки «название … значение». */
function statList(items: { k: string; v: string; mood?: 'good' | 'warn' }[]): string {
  return '<ul class="stat-list">'
    + items.map((s) => `<li class="stat"><span class="stat__k">${esc(s.k)}</span><span class="stat__line"></span>`
      + `<span class="stat__v${s.mood ? ` stat__v--${s.mood}` : ''} num">${esc(s.v)}</span></li>`).join('')
    + '</ul>';
}

export function note(text: string, iconName = 'info'): string {
  return `<p class="note-chip">${icon(iconName, 2)}<span>${esc(text)}</span></p>`;
}

/** Строка-кнопка: открывает шторку или экран. */
function rowLink(o: { attrs: string; icon: string; title: string; sub?: string; id?: string; tone?: 'warn' }): string {
  return `<button class="rowlink${o.tone === 'warn' ? ' rowlink--warn' : ''}" type="button" ${o.attrs}${mark(o.id)}>`
    + `<span class="rowlink__ic">${icon(o.icon, 2)}</span>`
    + `<span class="rowlink__body"><span class="rowlink__t">${esc(o.title)}</span>`
    + (o.sub ? `<span class="rowlink__s">${esc(o.sub)}</span>` : '')
    + `</span><span class="rowlink__go">${icon('next', 2)}</span></button>`;
}

/** Ссылка на правила: открывает шторку. */
export function rulesLink(): string {
  return rowLink({
    attrs: 'data-sheet-open="rules"', icon: 'book', id: 'rules-link',
    title: `Правила · версия ${RULES.version}`, sub: 'Баллы, уровни, знаки, надёжность, отмены, отдых',
  });
}

/* ─────────────────────────── ПРОФИЛЬ И ЗАГЛУШКИ ─────────────────────────── */

/** Кто вошёл: имя, магазин и категория курьера. */
export function profileHead(o: { name: string; initial: string; sub: string; category: Category }): string {
  return '<section class="card card--flat who">'
    + `<span class="who__av" aria-hidden="true">${esc(o.initial)}</span>`
    + `<div><h3 class="who__n">${esc(o.name)}</h3>`
    + `<p class="who__s">${esc(o.sub)}</p>`
    + `<p class="who__s">${esc(COURIER_KIND[o.category])}</p></div>`
    + '</section>';
}

/** Новая карточка в профиле: вход в раздел «Мой прогресс» с короткой сводкой. */
export function progressEntry(o: {
  screen: ScreenId; level: string; score: number; max: number; closed: number; reliability: number | null; unread: number;
}): string {
  const news = o.unread > 0
    ? count(o.unread, 'новое событие', 'новых события', 'новых событий')
    : 'Новых событий нет';
  return `<button class="entry" type="button" data-screen="${esc(o.screen)}" data-card="progress-entry">`
    + '<span class="entry__head"><span class="entry__t">Мой прогресс</span>'
    + '<span class="entry__new">новое</span>'
    + `<span class="entry__go">${icon('next', 2)}</span></span>`
    + '<span class="entry__grid">'
    + `<span class="entry__cell"><span class="entry__k">Уровень</span><span class="entry__v">${esc(o.level)}</span></span>`
    + `<span class="entry__cell"><span class="entry__k">Балл смены</span><span class="entry__v num">${o.closed > 0 ? `${o.score} из ${o.max}` : '—'}</span></span>`
    + `<span class="entry__cell"><span class="entry__k">Надёжность</span><span class="entry__v num">${o.reliability === null ? '—' : `${o.reliability}%`}</span></span>`
    + '</span>'
    + `<span class="entry__news${o.unread > 0 ? ' entry__news--on' : ''}">${icon('bell', 2)}${esc(news)}</span>`
    + '</button>';
}

/** Пункты действующего приложения: они есть и сейчас, концепт их не меняет. */
export function legacyList(items: string[]): string {
  return '<section class="legacy" aria-label="Уже есть в приложении">'
    + '<h3 class="legacy__h">Уже есть в приложении</h3><ul class="legacy__list">'
    + items.map((t) => `<li class="legacy__i"><span>${esc(t)}</span>${icon('next', 2)}</li>`).join('')
    + '</ul></section>';
}

/** Экран действующего приложения, который концепт не трогает. */
export function stub(line: string): string {
  return '<section class="stub" data-card="stub">'
    + `<span class="stub__ic">${icon('info', 1.8)}</span>`
    + '<h3 class="stub__t">Этот экран концепт не меняет</h3>'
    + `<p class="stub__s">${esc(line)}</p></section>`;
}

/* ─────────────────────────── НЕДЕЛЯ ─────────────────────────── */

const REMARK: Record<NonNullable<ShiftScore['remark']>, string> = {
  store: 'замечание магазина при закрытии',
  complaint: 'учтённая жалоба за этот день',
};

/**
 * Кольцо с баллом смены и разбор под ним: три части балла по закрытым сменам,
 * балл каждой смены и проверка среднего. Числа разбора целые, поэтому сходятся с кольцом.
 */
export function score(o: {
  value: number; max: number; warn: boolean; shifts: ShiftScore[];
  parts: { name: string; got: number; of: number }[];
}): string {
  const closed = o.shifts.length;
  const pct = o.max > 0 ? Math.max(0, Math.min(100, Math.round((o.value / o.max) * 100))) : 0;
  const dash = Math.round(283 - (283 * pct) / 100);
  const ring = `<div class="ring${o.warn ? ' ring--warn' : ''}" role="progressbar" aria-label="Балл смены" `
    + `aria-valuemin="0" aria-valuemax="${o.max}" aria-valuenow="${o.value}" style="--dash:${dash}">`
    + '<svg viewBox="0 0 100 100" aria-hidden="true">'
    + '<circle class="ring__track" cx="50" cy="50" r="45"></circle>'
    + '<circle class="ring__fill" cx="50" cy="50" r="45"></circle></svg>'
    + `<div class="ring__center"><div class="ring__big num">${closed > 0 ? o.value : '—'}</div>`
    + `<div class="ring__small">из ${o.max}</div></div></div>`;

  if (closed === 0) {
    return '<section class="card" data-card="score"><p class="card__label">Эта неделя</p>'
      + `<div class="ring-row">${ring}<div class="ring-side"><h3 class="card__title">Балл смены</h3>`
      + '<p class="card__note">Закрытых смен на этой неделе пока нет. Балл появится после первой.</p></div></div>'
      + `<p class="card__note">${NO_EFFECT} балл не влияет.</p></section>`;
  }

  const totals = o.shifts.map((s) => s.total);
  const remarks = o.shifts.filter((s) => s.remark !== null)
    .map((s) => `${dayName(s.at)}: смена с замечанием, ${REMARK[s.remark!]}.`);

  return '<section class="card" data-card="score"><p class="card__label">Эта неделя</p>'
    + `<div class="ring-row">${ring}<div class="ring-side"><h3 class="card__title">Балл смены</h3>`
    + `<p class="card__note">Среднее за ${count(closed, 'закрытую смену', 'закрытые смены', 'закрытых смен')}.</p></div></div>`
    + '<p class="card__sub">Из чего сложился</p>'
    + statList(o.parts.map((p) => ({ k: p.name, v: `${p.got} из ${p.of}`, mood: p.got < p.of ? undefined : 'good' })))
    + '<ul class="days" aria-label="Балл каждой смены">'
    + o.shifts.map((s) => `<li class="daychip${s.remark ? ' daychip--warn' : ''}"><span>${esc(s.at)}</span><b class="num">${s.total}</b></li>`).join('')
    + '</ul>'
    + (closed > 1 ? `<p class="trace num">(${totals.join(' + ')}) : ${closed} = <b>${o.value}</b></p>` : '')
    + remarks.map((t) => `<p class="card__note">${esc(t)}</p>`).join('')
    + `<p class="card__note">${NO_EFFECT} балл не влияет. Скорость и число доставок в него не входят.</p>`
    + '</section>';
}

/** Сравнение только с собой: со своим средним за прошлые недели. */
export function selfCompare(value: number, average: number | null, closed: number): string {
  if (average === null) return '';
  const title = closed === 0 ? `Твоё среднее: ${average}`
    : value > average ? `Балл смены ${value}: выше твоего среднего`
      : value === average ? `Балл смены ${value}: как твоё среднее`
        : `Балл смены ${value}: пока ниже твоего среднего`;
  return card({
    id: 'self', tone: 'flat', label: 'Сравнение с собой', title,
    note: `Твоё среднее за прошлые недели: ${average}. Других курьеров здесь нет.`,
  });
}

/**
 * Нагрузка и отдых. Единственное место, где приложение просит работать меньше:
 * после рабочих дней подряд, при большом числе часов за неделю и после длинного дня.
 */
export function load(l: LoadState, offer: ExitView | null): string {
  const rows = statList([
    { k: 'Часов за неделю', v: fmtHalf(l.hours), mood: l.restReason === 'hours' ? 'warn' : undefined },
    { k: 'Рабочих дней подряд', v: String(l.daysInRow), mood: l.restReason === 'days' ? 'warn' : undefined },
  ]);
  const advice: string[] = [];
  let action = '';
  if (l.restReason === 'days') {
    advice.push(`${cap(count(l.daysInRow, 'рабочий день', 'рабочих дня', 'рабочих дней'))} подряд. Пора отдохнуть.`);
    if (offer) {
      const which = offer.when === 'today' ? 'сегодняшний' : offer.when === 'tomorrow' ? 'завтрашний' : 'следующий';
      advice.push(`${cap(which)} выход можно отменить без последствий в любой момент.`);
      action = `<button class="btn btn--warn" type="button" data-rest>${icon('moon', 2)}Отменить ${which} выход</button>`;
    }
  } else if (l.restReason === 'hours') {
    advice.push(`${cap(fmtHours(l.hours))} за неделю. Пора отдохнуть.`);
  }
  if (l.longDay) advice.push(`${cap(fmtHours(l.longDay.hours))} за день. На сегодня лучше закончить.`);

  const warn = advice.length > 0;
  return `<section class="card${warn ? ' card--warn' : ' card--flat'}" data-card="load">`
    + '<h3 class="card__label">Нагрузка и отдых</h3>'
    + advice.map((t, i) => (i === 0 ? `<p class="card__title">${esc(t)}</p>` : `<p class="card__note">${esc(t)}</p>`)).join('')
    + rows
    + (warn ? '' : `<p class="card__note">После ${REST_DAYS} подряд или ${count(l.maxHours, 'часа', 'часов', 'часов')} за неделю приложение предложит отдохнуть.</p>`)
    + action
    + '</section>';
}

/**
 * Инцидент: падение или ДТП. Пока курьер не отметил, что в порядке, показан
 * порядок действий. Инцидент ни на что не влияет, и это сказано прямо.
 * lifted — события этого дня, снятые без заявки.
 */
export function incident(view: IncidentView, lifted: string[]): string {
  const day = dayName(view.at);
  const off = lifted.length > 0
    ? `<p class="card__note"><b>Не учтено без заявки:</b> ${esc(lifted.join(', '))}.</p>`
    : `<p class="card__note">Жалобы и оценки ниже ${RULES.ratings.lowBelow} за этот день не учитываются. Заявка не нужна.</p>`;
  const none = '<p class="card__note">На балл, знаки и выходы инцидент не влияет.</p>';
  if (view.acked) {
    return '<section class="card card--flat" data-card="incident"><p class="card__label">Инцидент</p>'
      + `<h3 class="card__title">${esc(day)}: отмечено, что ты в порядке</h3>${off}${none}</section>`;
  }
  const steps: [string, string][] = [
    ['Ты в порядке?', 'Если нет, сначала позвони 112. Заказ подождёт.'],
    ['Сообщи куратору.', 'Позвони ему или на Горячую линию. Заказ заберёт коллега, клиенту напишет поддержка.'],
    ['Заказ повреждён?', `Жалобы и оценки ниже ${RULES.ratings.lowBelow} за этот день не учитываются. Заявка не нужна.`],
  ];
  return '<section class="card card--warn" data-card="incident"><p class="card__label">Инцидент</p>'
    + `<h3 class="card__title">${esc(day)}: падение или ДТП</h3>`
    + '<ol class="steps">'
    + steps.map(([t, d], i) => `<li class="steps__i"><span class="fix__n num">${i + 1}</span>`
      + `<span><b>${esc(t)}</b> ${esc(d)}</span></li>`).join('')
    + '</ol>'
    + (lifted.length > 0 ? off : '')
    + none
    + `<button class="btn btn--ok" type="button" data-ack="${view.index}">${icon('check', 2.5)}Я в порядке</button>`
    + '</section>';
}

/** На что обратить внимание: только то, что можно оспорить. Заявки, которые ждут куратора, показаны здесь же. */
export function fixes(items: { title: string; text: string }[], pending: { label: string; at: string }[]): string {
  if (items.length === 0) return '';
  return '<section class="card card--warn" data-card="fixes"><p class="card__label">На что обратить внимание</p>'
    + `<h3 class="card__title">${count(items.length, 'пункт', 'пункта', 'пунктов')}</h3>`
    + '<div class="fix">'
    + items.map((f, i) => `<div class="fix__i"><span class="fix__n num">${i + 1}</span>`
      + `<span><b>${esc(f.title)}.</b> ${esc(f.text)}</span></div>`).join('')
    + '</div>'
    + pending.map((p) => `<p class="appeal-status">${icon('clock', 2)}`
      + `<span>${esc(p.label)}, ${esc(low(dayName(p.at)))}: заявка на рассмотрении.</span></p>`).join('')
    + '<p class="card__note">Уровень и знаки остаются. В понедельник балл смены считается заново.</p>'
    + '</section>';
}

/** Постоянный вход в «Не по моей вине»: есть на «Неделе» всегда. */
export function appealEntry(open: number, pending: number): string {
  const parts: string[] = [];
  if (open > 0) parts.push(`Можно указать причину у ${count(open, 'события', 'событий', 'событий')}`);
  if (pending > 0) parts.push(`На рассмотрении: ${pending}`);
  return rowLink({
    attrs: 'data-sheet-open="appeal"', icon: 'shield', id: 'appeal-entry', tone: open > 0 ? 'warn' : undefined,
    title: 'Не по моей вине',
    sub: parts.length > 0 ? full(parts.join('. ')) : 'Жалоба, оценка, замечание или пропуск записаны не по твоей вине? Укажи причину.',
  });
}

/** Неделя словами: два предложения сразу, остальное по кнопке «Подробнее». */
export function summary(lead: string, full: string, open: boolean): string {
  const more = full.length > lead.length;
  return '<section class="card card--flat" data-card="summary"><h3 class="card__label">Неделя словами</h3>'
    + `<p class="summary">${esc(open ? full : lead)}</p>`
    + (more ? `<button class="more" type="button" data-ui="summary" aria-expanded="${open}">${open ? 'Свернуть' : 'Подробнее'}</button>` : '')
    + '</section>';
}

/* ─────────────────────────── ПЕРВЫЕ 30 СМЕН ─────────────────────────── */

export interface Milestone {
  /** Номер смены, на которой стоит отметка. */
  at: number;
  title: string;
  text: string;
}

/**
 * Дорожка первых смен. Отметки стоят на равном расстоянии, флажок «ты здесь»
 * показывает число закрытых смен. Нажатие на отметку открывает, что на ней происходит.
 */
export function firstShifts(o: { done: number; total: number; marks: Milestone[]; open: number }): string {
  const n = o.marks.length;
  const center = (i: number): number => ((i + 0.5) / n) * 100;
  // Где стоит флажок: между соседними отметками, по доле пройденного между ними
  let pos = center(0) * Math.min(1, o.done / Math.max(1, o.marks[0]?.at ?? 1));
  for (let i = 0; i < n; i++) {
    const cur = o.marks[i];
    const next = o.marks[i + 1];
    if (o.done >= cur.at) {
      pos = next && o.done < next.at
        ? center(i) + ((o.done - cur.at) / (next.at - cur.at)) * (center(i + 1) - center(i))
        : center(i);
    }
  }
  const shown = o.marks[o.open] ?? o.marks[0];
  return '<section class="card" data-card="first-shifts">'
    + `<p class="card__label">Первые ${count(o.total, 'смена', 'смены', 'смен')}</p>`
    + `<h3 class="card__title">${plural(o.done, 'Закрыта', 'Закрыто', 'Закрыто')} ${count(o.done, 'смена', 'смены', 'смен')} из ${o.total}</h3>`
    + `<div class="track" style="--pos:${pos.toFixed(1)}%">`
    + `<span class="track__here num" aria-hidden="true">ты здесь · ${o.done}</span>`
    + '<span class="track__line" aria-hidden="true"><i></i></span>'
    + '<div class="track__marks" role="tablist" aria-label="Отметки первых смен">'
    + o.marks.map((m, i) => {
      const passed = o.done >= m.at;
      return `<button class="track__m${passed ? ' is-done' : ''}" type="button" role="tab" id="mark-${i}" data-mark="${i}" `
        + `aria-selected="${i === o.open}" aria-controls="track-box"${i === o.open ? '' : ' tabindex="-1"'} `
        + `aria-label="${m.at}-я смена${passed ? ', пройдена' : ''}">`
        + `<span class="track__dot">${passed ? icon('check', 3.2) : ''}</span>`
        + `<span class="track__n num">${m.at}</span></button>`;
    }).join('')
    + '</div></div>'
    + (shown
      ? `<div class="track__box" id="track-box" role="tabpanel" aria-labelledby="mark-${o.marks.indexOf(shown)}"><b>${esc(shown.title)}</b> ${esc(shown.text)}</div>`
      : '')
    + '</section>';
}

/** Уроки первых смен. Пункт отмечен, когда в журнале есть урок с тем же названием: снять отметку нельзя. */
export function lessons(items: { done: boolean; text: string }[]): string {
  const done = items.filter((i) => i.done).length;
  return '<section class="card" data-card="lessons"><p class="card__label">Уроки первых смен</p>'
    + '<h3 class="card__title">Что нужно освоить</h3>'
    + bar(items.length > 0 ? (done / items.length) * 100 : 0, 'Пройдено уроков')
    + legend(`${done} из ${items.length}`, 'пройденный урок виден в «Событиях»')
    + '<div class="check">'
    + items.map((i, idx) => `<button class="check__i${i.done ? ' done' : ''}" type="button" data-check="${idx}" aria-pressed="${i.done}"${i.done ? ' disabled' : ''}>`
      + `<span class="check__box">${i.done ? icon('check', 3.5) : ''}</span>`
      + `<span>${esc(i.text)}</span></button>`).join('')
    + '</div></section>';
}

/* ─────────────────────────── ПРОГРЕСС ─────────────────────────── */

const levelFrom = (from: number, first: boolean): string => (first ? 'с первой смены' : `с ${from}-й смены`);

/** Текущий уровень. На последнем уровне идти больше некуда, поэтому полосы нет. */
export function level(l: LevelState): string {
  const shifts = count(l.done, 'закрытая смена', 'закрытые смены', 'закрытых смен');
  if (l.next === null || l.need === null || l.left === null) {
    return card({ id: 'level', tone: 'green', label: 'Уровень', title: l.current.name, big: true, note: `${cap(shifts)}. Это последний уровень.` });
  }
  return `<section class="card card--green" data-card="level"><p class="card__label">Уровень</p>`
    + `<h3 class="card__title card__title--lg">${esc(l.current.name)}</h3>`
    + bar(l.pct, `До уровня «${l.next.name}»`)
    + legend(`${l.done} из ${count(l.need, 'смены', 'смен', 'смен')}`, `до следующего ${count(l.left, 'смена', 'смены', 'смен')}`)
    + `<p class="card__note">Дальше: «${esc(l.next.name)}».</p>`
    + '</section>';
}

/** Все уровни по порядку и что даёт каждый. */
export function levelPerks(currentId: string, category: Category): string {
  // Курьеру партнёра награды и роли назначает его компания: заказчик их не обещает
  const partner = category === 'partner';
  const now = RULES.levels.findIndex((l) => l.id === currentId);
  return '<section class="card" data-card="level-perks"><h3 class="card__label">Что даёт уровень</h3><ul class="levels">'
    + RULES.levels.map((l, i) => {
      const state = i < now ? 'done' : i === now ? 'now' : '';
      const pip = state === 'done' ? icon('check', 3.5) : state === 'now' ? '<i></i>' : '';
      return `<li class="level ${state}"><span class="level__pip">${pip}</span>`
        + `<span class="level__body"><span class="level__n">${esc(l.name)}${state === 'now' ? ' <em>сейчас</em>' : ''}</span>`
        + `<span class="level__p">${esc(partner ? (i === 0 ? 'Первые смены: сравнения с другими нет.' : 'Награды уровня определяет твоя компания.') : l.perk ?? 'Первые смены: раннее планирование без условий, сравнения с другими нет.')}</span></span>`
        + `<span class="level__meta num">${esc(levelFrom(l.from, i === 0))}</span></li>`;
    }).join('')
    + '</ul>'
    + `<p class="card__note">${esc(partner ? 'На выходы, заказы и оплату уровень не влияет.' : RULES.levelPerksNote)}</p>`
    + '<p class="card__note">Уровень считается по всем закрытым сменам. Пропуск, жалоба и инцидент его не понижают.</p>'
    + '</section>';
}

/** Четыре шкалы раздела одной таблицей: что считаем, за какой срок и что это даёт. */
export function scales(rows: { what: string; term: string; gives: string }[]): string {
  return '<section class="card card--flat" data-card="scales"><h3 class="card__label">Как устроен раздел</h3>'
    + '<table class="scales"><thead><tr><th scope="col">Что считаем</th><th scope="col">За какой срок</th><th scope="col">Что это даёт</th></tr></thead><tbody>'
    + rows.map((r) => `<tr><th scope="row">${esc(r.what)}</th><td>${esc(r.term)}</td><td>${esc(r.gives)}</td></tr>`).join('')
    + '</tbody></table></section>';
}

/**
 * Сетка знаков. Полученный знак отмечен галочкой и словом, а не только цветом.
 * Условие знака открывается по нажатию: open — id раскрытого знака.
 */
export function badges(label: string, items: BadgeState[], group: string, open: string | null): string {
  if (items.length === 0) return '';
  const shown = items.find((b) => `${group}:${b.id}` === open);
  // Блок пояснения есть в разметке всегда: на него ссылается aria-controls каждого знака
  let how = `<div class="badge__how" id="how-${esc(group)}" hidden></div>`;
  if (shown) {
    const tier = shown.tier && shown.earned
      ? ` Ступень ${shown.tier.reached} из ${shown.tier.of}.${shown.tier.next === null ? '' : ` До следующей: ${shown.tier.total} из ${shown.tier.next}.`}`
      : '';
    how = `<div class="badge__how" id="how-${esc(group)}"><b>${esc(shown.name)}.</b> ${esc(shown.how)}`
      + (shown.earned ? ' <b>Получен.</b> Знак остаётся у тебя.' : ` Сейчас ${shown.done} из ${shown.need}.`)
      + esc(tier)
      + (shown.misses > 0 ? ` В счёте замечаний: ${shown.misses}. Со временем они выйдут из счёта, знак не обнуляется.` : '')
      + '</div>';
  }
  return `<section class="card" data-card="badges-${esc(group)}"><h3 class="card__label">${esc(label)}</h3><div class="badges">`
    + items.map((b) => {
      const key = `${group}:${b.id}`;
      const state = b.earned
        ? (b.tier && b.tier.reached > 1 ? `ступень ${b.tier.reached} из ${b.tier.of}` : 'получен')
        : `${b.done} из ${b.need}`;
      return `<button class="badge${b.earned ? '' : ' locked'}" type="button" data-badge="${esc(key)}" `
        + `aria-expanded="${key === open}" aria-controls="how-${esc(group)}">`
        + `<span class="badge__ic">${icon(b.icon)}${b.earned ? `<i class="badge__ok">${icon('check', 3.5)}</i>` : ''}</span>`
        + `<span class="badge__n">${esc(b.name)}</span>`
        + `<span class="badge__s num">${esc(state)}</span></button>`;
    }).join('')
    + `</div>${how}</section>`;
}

/** Тёплые слова: спасибо коллег и клиентов, комплименты к оценкам. Баллов за них нет. */
export function praise(items: Praise[], quotes: { from: string; text: string }[]): string {
  const body = items.length === 0
    ? '<p class="card__note">Пока нет. Здесь появятся спасибо от коллег и клиентов и комплименты к оценкам.</p>'
    : '<div class="chips">'
      + items.map((p) => `<span class="chip">${icon('heart', 2)}${esc(p.label)}<b class="num">× ${p.count}</b></span>`).join('')
      + '</div>'
      + quotes.map((q) => `<p class="quote"><b>${esc(q.from)}:</b> ${esc(full(`«${q.text}»`))}</p>`).join('')
      + '<p class="card__note">Баллов за тёплые слова нет. Они идут в знаки и остаются здесь.</p>';
  return `<section class="card" data-card="praise"><h3 class="card__label">Тёплые слова за неделю</h3>${body}</section>`;
}

const THIRDS: [Third, string][] = [['top', 'Верхняя треть'], ['mid', 'Средняя треть'], ['low', 'Нижняя треть']];

/**
 * Лига, по желанию. Выключена, пока курьер сам её не включит. Включённая
 * показывает треть: без мест и без имён, своих и чужих.
 */
export function league(o: {
  state: 'rookie' | 'off' | 'on'; league: LeagueState | null; name: string; size: number; rookieShifts: number;
}): string {
  const weeks = count(RULES.league.windowWeeks, 'законченную неделю', 'законченные недели', 'законченных недель');
  const head = '<section class="card card--flat" data-card="league"><p class="card__label">Лига, по желанию</p>';
  const none = `<p class="card__note">Мест и имён в лиге нет. ${NO_EFFECT} она не влияет.</p>`;

  if (o.state === 'rookie') {
    return head
      + '<h3 class="card__title">Пока без сравнения с другими</h3>'
      + `<p class="card__note">Лигу можно будет включить с ${o.rookieShifts}-й смены, если захочешь.</p></section>`;
  }
  if (o.state === 'off' || !o.league) {
    return head
      + '<h3 class="card__title">Лига выключена</h3>'
      + `<p class="card__note">Её можно включить, если хочется сравнить себя с другими. ${esc(o.name)}: ${count(o.size, 'курьер', 'курьера', 'курьеров')} из твоего района на том же транспорте. `
      + `Сравнивается средний балл смены за ${esc(weeks)}. Видна только твоя треть.</p>`
      + none
      + `<button class="btn btn--ok" type="button" data-league>${icon('chart', 2)}Включить лигу</button>`
      + '</section>';
  }
  const l = o.league;
  const title = l.score === null
    ? 'Треть появится после первой законченной недели'
    : `Средний балл смены за ${count(l.weeks, 'неделю', 'недели', 'недель')}: ${l.score}`;
  const rows = l.third === null ? '' : '<div class="thirds">'
    + THIRDS.map(([id, name], i) => `<div class="rank${id === l.third ? ' me' : ''}">`
      + `<span class="rank__who">${name}</span>`
      + `<span class="rank__pts num">${id === l.third ? 'ты здесь' : count(l.thirds[i], 'курьер', 'курьера', 'курьеров')}</span></div>`).join('')
    + '</div>';
  return head
    + `<h3 class="card__title">${esc(title)}</h3>`
    + `<p class="card__note">${esc(l.name)}: ${count(l.size, 'курьер', 'курьера', 'курьеров')}. Считаются законченные недели, текущая не входит.</p>`
    + rows + none
    + `<button class="btn" type="button" data-league>${icon('x', 2)}Выйти из лиги</button>`
    + '</section>';
}

/* ─────────────────────────── КОМАНДА ─────────────────────────── */

/** Цель магазина на неделю: доля заказов без замечаний. Сравнение и текст строятся из одного числа. */
export function storeGoal(o: { goal: StoreGoal; store: string; rookie: boolean; rookieShifts: number; pct: number }): string {
  const g = o.goal;
  const who = o.rookie
    ? `${o.store}. Считаются заказы курьеров после первых ${count(o.rookieShifts, 'смены', 'смен', 'смен')}.`
    : `${o.store}. Считаются заказы всех курьеров магазина.`;
  return `<section class="card card--green" data-card="store-goal"><p class="card__label">Цель магазина на неделю</p>`
    + `<h3 class="card__title">${g.targetPct}% заказов без замечаний</h3>`
    + bar(o.pct, 'Цель магазина')
    + legend(`${g.clean} из ${count(g.all, 'заказа', 'заказов', 'заказов')}`, g.reached ? `${g.pctText}%: цель выполнена` : `${g.pctText}%, нужно ${g.targetPct}%`)
    + `<p class="card__note">${esc(who)}</p>`
    + `<p class="reward">${icon('spark', 2)}<span>${g.reached ? 'Цель выполнена: завтрак для команды в понедельник.' : 'Если цель будет выполнена: завтрак для команды в понедельник.'} Пример; решает компания.</span></p>`
    + '</section>';
}

/** Наставник новичка: к кому идти с вопросом в первые смены. */
export function mentor(o: { name: string; role: string; initial: string; note: string }): string {
  return '<section class="card" data-card="mentor"><p class="card__label">Твой наставник</p>'
    + `<div class="mentor"><span class="mentor__av" aria-hidden="true">${esc(o.initial)}</span>`
    + `<div><h3 class="mentor__n">${esc(o.name)}</h3><p class="mentor__r">${esc(o.role)}</p></div>`
    + `<button class="mentor__btn" type="button" data-call aria-label="Позвонить наставнику">${icon('phone', 2)}</button></div>`
    + `<p class="card__note">${esc(o.note)}</p></section>`;
}

/* ─────────────────────────── СОБЫТИЯ ─────────────────────────── */

/** Вымышленный номер заказа: по нему отличают два одинаковых события одного дня. */
const ORDER_BASE = 4100;
const orderNo = (index: number): string => `заказ № ${ORDER_BASE + index}`;

/** К чему относится спорное событие: выход этого дня или заказ с номером. */
const refOf = (d: Disputable): string =>
  (d.kind === 'slot' ? `${dayName(d.at)}, выход` : d.kind === 'store' ? `${dayName(d.at)}, смена` : `${dayName(d.at)}, ${orderNo(d.index)}`);

/** Выделение строки. Раннее планирование бывает и хорошей новостью, и предупреждением. */
function kindClass(e: FeedEntry): string {
  switch (e.kind) {
    case 'excused': return ' feed__i--void';
    case 'kudos': return ' feed__i--warm';
    case 'badge': case 'level': return ' feed__i--win';
    case 'access': return e.icon === 'locked' ? ' feed__i--warn' : ' feed__i--win';
    case 'rest': return ' feed__i--warn';
    default: return '';
  }
}

/**
 * События недели по дням, новые сверху. У строки стоит её вклад в балл.
 * Снятое событие зачёркнуто, у спорного есть вход в «Не по моей вине».
 * limit — сколько последних дней показать; остальные открывает кнопка «Вся неделя».
 */
export function feed(o: {
  items: FeedEntry[]; isNew: (row: FeedEntry) => boolean; limit: number | null;
  rows: Disputable[]; appeals: Appeal[];
}): string {
  if (o.items.length === 0) {
    return card({ id: 'feed-empty', tone: 'flat', label: 'События', note: 'Пока пусто. События появятся после первой смены.' });
  }

  const days: { at: string; rows: FeedEntry[] }[] = [];
  for (const e of o.items) {
    const day = days.find((d) => d.at === e.at);
    if (day) day.rows.push(e);
    else days.push({ at: e.at, rows: [e] });
  }
  days.sort((a, b) => dayIndex(b.at) - dayIndex(a.at));
  // День с новым событием виден всегда, даже если он старше показанных
  const limit = o.limit;
  const shown = limit === null ? days : days.filter((d, i) => i < limit || d.rows.some(o.isNew));

  const row = (e: FeedEntry): string => {
    const dispute = e.index === undefined ? undefined : o.rows.find((d) => d.index === e.index);
    const filed = e.index === undefined ? undefined : o.appeals.find((a) => a.index === e.index);
    const voided = e.kind === 'excused';

    let value = '';
    if (e.kind === 'points') {
      // Отрицательных баллов нет: у строки либо вклад, либо пометка «без баллов»
      value = e.delta > 0 ? `<span class="feed__d num">${plus(e.delta)}</span>`
        : '<span class="feed__d feed__d--zero">без баллов</span>';
    }

    let action = '';
    if (dispute && dispute.excused === undefined) {
      if (filed?.status === 'pending') {
        action = `<span class="feed__state">${icon('clock', 2)}На рассмотрении</span>`;
      } else if (filed?.status === 'declined') {
        action = `<span class="feed__state">${icon('x', 2)}Отказано: ${esc(filed.reply ?? '')} Можно не согласиться: напиши на Горячую линию.</span>`;
      } else if (e.disputable) {
        action = `<button class="feed__btn" type="button" data-dispute="${dispute.index}">Не по моей вине</button>`;
      }
    }
    const ref = dispute && dispute.kind !== 'slot' && dispute.kind !== 'store' ? `<span class="feed__sub num">${esc(cap(orderNo(dispute.index)))}</span>` : '';
    const title = `${esc(e.text)}${e.count > 1 ? ` <em>× ${e.count}</em>` : ''}`;

    return `<li class="feed__i${kindClass(e)}${o.isNew(e) ? ' feed__i--new' : ''}">`
      + `<span class="feed__ic">${icon(e.icon)}</span>`
      + '<span class="feed__body">'
      + `<span class="feed__t">${voided ? `<s>${title}</s>` : title}${o.isNew(e) ? '<span class="sr"> (новое)</span>' : ''}</span>`
      + ref
      + (e.detail ? `<span class="feed__sub">${esc(full(e.detail))}</span>` : '')
      + (filed?.note ? `<span class="feed__sub">Твоё пояснение: «${esc(filed.note)}»</span>` : '')
      + action
      + '</span>' + value + '</li>';
  };

  return shown.map((d) => `<section class="card" data-card="feed-${esc(d.at)}"><h3 class="card__label">${esc(dayName(d.at))}</h3><ul class="feed">`
    + d.rows.map(row).join('')
    + '</ul></section>').join('')
    + (days.length > shown.length
      ? `<button class="more more--wide" type="button" data-ui="feed" aria-expanded="false">Вся неделя · ещё ${count(days.length - shown.length, 'день', 'дня', 'дней')}</button>`
      : '');
}

/* ─────────────────────────── ВЫХОДЫ ─────────────────────────── */

const EXIT_STATE: Record<ExitStatus, string> = {
  planned: 'Запланирован',
  confirmed: 'Подтверждён',
  handing: 'Передаётся коллеге',
  handed: 'Взял коллега',
  cancelled: 'Отменён вовремя',
  late: 'Отменён позже срока',
  attended: 'Отработан',
  missed: 'Пропущен',
};

/** Когда выход: «сегодня», «завтра, в пятницу», «в субботу». */
const exitWhen = (e: ExitView): string =>
  (e.when === 'today' ? 'сегодня' : e.when === 'tomorrow' ? `завтра, ${onDay(e.at)}` : onDay(e.at));

/** Чем обернётся отмена сейчас: фразы из срока и правил. */
function cancelLines(e: ExitView): string[] {
  if (e.cancel === 'free' && e.deadline) return [`Отменить без последствий можно ${onDay(e.deadline.day)} до ${e.deadline.time}.`];
  if (e.cancel === 'rest') return [`После ${REST_DAYS} подряд отмена на надёжность не влияет.`];
  if (e.cancel === 'late') return [
      e.deadline ? `Отменить без последствий можно было ${onDay(e.deadline.day)} до ${e.deadline.time}.` : 'Срок отмены без последствий прошёл.',
      `Отмена сейчас снизит надёжность как ${LATE_WEIGHT}.`,
    ];
  return [];
}

/**
 * Состояние раннего планирования одной карточкой: открыто или на паузе,
 * запасной пропуск, пауза после причины «Болею» и путь назад.
 */
export function planning(a: AccessState, rookie: boolean): string {
  const paused = a.state === 'paused';
  const numbers = `Надёжность выходов ${a.pct}%, нужно ${a.thresholdPct}%.`;
  const sub = a.reason === 'newcomer' ? a.sub
    : a.reason === 'reliable' ? `Ранние выходы открываются тебе ${onDay(R.earlyOpens.day)} в ${R.earlyOpens.time}.`
      : a.reason === 'spare' ? `${numbers} Действует запасной пропуск.`
        : `${numbers} Выходы откроются тебе ${onDay(R.generalOpens.day)} в ${R.generalOpens.time}, на сутки позже раннего срока. На заказы и ставку пауза не влияет.`;
  const lines: string[] = [];
  if (paused) lines.push(`Вернётся через ${count(a.toRecover, 'выход', 'выхода', 'выходов')} без пропуска.`);
  if (!rookie && a.spare.text) lines.push(`${a.spare.text}.`);
  if (a.warning) lines.push(a.warning);
  const appeal = paused ? `<button class="more" type="button" data-sheet-open="appeal">${icon('shield', 2)}Не по моей вине</button>` : '';
  const bold = (items: string[]): string => items.map((t) => `<p class="unlock__s unlock__s--b">${esc(t)}</p>`).join('');

  // Пауза после причины «Болею» важнее остального: пока она идёт, новые выходы не запланировать
  if (a.hold) {
    const days = count(a.hold.days, 'день', 'дня', 'дней');
    return '<section class="unlock unlock--warn" data-card="planning">'
      + `<span class="unlock__ic">${icon('moon', 2)}</span>`
      + '<div class="unlock__body"><h3 class="unlock__t">Планирование новых выходов приостановлено</h3>'
      + `<p class="unlock__s">После причины «Болею» новые выходы не планируются ${esc(days)} со дня пропуска: это время на восстановление. Снова откроется ${esc(onDay(a.hold.resumes))}. Запланированные выходы остаются за тобой.</p>`
      + bold([paused ? `${a.title}. ${numbers}` : `${a.title}.`, ...lines])
      + appeal
      + '</div></section>';
  }

  return `<section class="unlock${paused ? ' unlock--warn' : ''}" data-card="planning">`
    + `<span class="unlock__ic">${icon(paused ? 'locked' : 'lock', 2)}</span>`
    + `<div class="unlock__body"><h3 class="unlock__t">${esc(a.title)}</h3>`
    + `<p class="unlock__s">${esc(sub)}</p>`
    + bold(lines)
    + appeal
    + '</div></section>';
}

/** Вместо раннего планирования: курьеру партнёра выходы назначает его компания, у штатного график по договору. */
export function assigned(category: Exclude<Category, 'self'>): string {
  const partner = category === 'partner';
  return '<section class="unlock unlock--off" data-card="planning">'
    + `<span class="unlock__ic">${icon('calendar', 2)}</span>`
    + `<div class="unlock__body"><h3 class="unlock__t">${partner ? 'Выходы тебе назначает твоя компания' : 'График по трудовому договору'}</h3>`
    + `<p class="unlock__s">${partner
      ? 'Раннего планирования нет. Надёжность выходов показана справочно.'
      : 'Выходы стоят в графике. Раннего планирования нет, надёжность выходов показана справочно.'}</p>`
    + '</div></section>';
}

/**
 * Ближайший выход: когда, что с ним, срок бесплатной отмены и три действия.
 * Напоминание встроено в эту же карточку. Курьер партнёра и штатный выход
 * только подтверждают: отмену и замену они согласуют там, где им ставят выходы.
 */
export function exitCard(o: {
  exit: ExitView | null; others: ExitView[]; remind: ReminderKind | null; hours: number; category: Category;
}): string {
  const list = o.others.length === 0 ? '' : '<ul class="stat-list stat-list--more" aria-label="Другие выходы этой недели">'
    // День коротко («Вс»): с полным названием строка не помещается рядом с длинным состоянием
    + o.others.map((e) => `<li class="stat"><span class="stat__k stat__k--solid num">${esc(e.at)}, ${esc(e.time)}</span>`
      + `<span class="stat__line"></span><span class="stat__v">${esc(low(EXIT_STATE[e.status]))}</span></li>`).join('')
    + '</ul>';

  const e = o.exit;
  if (!e) {
    return '<section class="card card--flat" data-card="next-exit"><p class="card__label">Ближайший выход</p>'
      + `<h3 class="card__title">На этой неделе выходов больше нет</h3>${list}</section>`;
  }

  const head = o.remind === 'hours' ? `Напоминание: до выхода ${count(o.hours, 'час', 'часа', 'часов')}`
    : o.remind === 'day' ? 'Напоминание: завтра выход' : 'Ближайший выход';
  const self = o.category === 'self';
  const lines = self ? cancelLines(e) : [o.category === 'partner'
    ? 'Отмену или замену согласуй со своей компанией.'
    : 'Перенос согласуй с куратором.'];
  if (e.status === 'handing') lines.unshift('Выход видят курьеры магазина. Пока его не взяли, он остаётся за тобой.');
  if (o.remind) lines.unshift('Всё в силе?');

  return `<section class="card${o.remind ? ' card--green' : ''}" data-card="next-exit">`
    + `<div class="card__head"><p class="card__label">${esc(head)}</p>`
    + `<p class="pill pill--${e.status === 'confirmed' ? 'ok' : e.status === 'handing' ? 'warn' : 'plain'}">${esc(EXIT_STATE[e.status])}</p></div>`
    + `<h3 class="card__title">${esc(cap(exitWhen(e)))}, <span class="num">${esc(e.time)}</span></h3>`
    + `<p class="card__note">${esc(lines.join(' '))}</p>`
    + '<div class="actions">'
    + (e.status === 'confirmed' ? '' : `<button class="btn btn--ok" type="button" data-exit-confirm="${esc(e.at)}">${e.status === 'handing' ? 'Оставить за собой' : 'Подтверждаю'}</button>`)
    + (self && e.status !== 'handing' ? `<button class="btn" type="button" data-exit-hand="${esc(e.at)}">Передать коллеге</button>` : '')
    + (self ? `<button class="btn" type="button" data-exit-cancel="${esc(e.at)}">Отменить</button>` : '')
    + '</div>'
    + list
    + '</section>';
}

/** Напоминание о выходе на остальных экранах: узкая полоса над экраном. */
export function reminderBar(kind: ReminderKind, e: ExitView, hours: number, screen: ScreenId): string {
  const text = kind === 'hours'
    ? `До выхода ${count(hours, 'час', 'часа', 'часов')}: сегодня, ${e.time}. Всё в силе?`
    : `Завтра выход: ${onDay(e.at)}, ${e.time}. Всё в силе?`;
  return '<section class="remind" aria-label="Напоминание о выходе" data-card="reminder">'
    + `<p class="remind__t">${icon('bell', 2)}<span class="num">${esc(text)}</span></p>`
    + '<div class="actions">'
    + (e.status === 'confirmed' ? '' : `<button class="btn btn--ok" type="button" data-exit-confirm="${esc(e.at)}">Подтверждаю</button>`)
    + `<button class="btn" type="button" data-screen="${esc(screen)}">К выходу</button>`
    + '</div></section>';
}

/**
 * Выходы следующей недели: только день и время, без календарных чисел.
 * Метка говорит, когда выход открывается: по раннему планированию или сразу для всех.
 */
export function nextWeek(rows: SlotView[]): string {
  return '<section class="card card--flat" data-card="next-week"><h3 class="card__label">Следующая неделя</h3><ul class="slots">'
    + rows.map((r) => {
      const control = r.state === 'taken'
        ? '<span class="slot__pill slot__pill--muted">Выход взят</span>'
        : r.state === 'later'
          ? `<span class="slot__pill slot__pill--muted num">${r.opens ? `с ${esc(r.opens.day.toLowerCase())} ${esc(r.opens.time)}` : 'позже'}</span>`
          : r.state === 'hold'
            ? '<span class="slot__pill slot__pill--muted">Пауза</span>'
            : r.state === 'mine'
              ? `<button class="slot__pill slot__pill--mine" type="button" data-slot="${esc(r.day)}" aria-label="Выход ${esc(onDay(r.day))} запланирован. Отказаться">${icon('check', 3)}Запланирован</button>`
              : `<button class="slot__pill" type="button" data-slot="${esc(r.day)}" aria-label="Запланировать выход ${esc(onDay(r.day))}">Запланировать</button>`;
      return `<li class="slot${r.state === 'taken' ? ' taken' : ''}">`
        + `<span class="slot__day">${esc(r.day)}</span>`
        + `<span class="slot__time"><span class="num">${esc(r.time)}</span>`
        + `<span class="slot__tag">${r.early ? 'раннее планирование' : 'для всех'}</span></span>`
        + control + '</li>';
    }).join('')
    + '</ul></section>';
}

/** Три строки надёжности и вход в шторку «Как считается». */
export function reliability(a: AccessState, category: Category): string {
  const self = category === 'self';
  const rookie = a.reason === 'newcomer';
  const pct = a.pct === null ? '—' : self && !rookie ? `${a.pct}%, нужно ${a.thresholdPct}%` : `${a.pct}%`;
  return '<section class="card" data-card="reliability">'
    + '<div class="card__head"><h3 class="card__label">Надёжность выходов</h3>'
    + `<button class="more" type="button" data-sheet-open="reliability">Как считается${icon('next', 2.2)}</button></div>`
    + statList([
      { k: `Запланировано за ${WINDOW}`, v: fmtHalf(a.booked) },
      { k: 'Отработано', v: fmtHalf(a.kept) },
      { k: 'Надёжность', v: pct, mood: !self || a.pct === null ? undefined : a.state === 'paused' ? 'warn' : 'good' },
    ])
    + (self ? '' : `<p class="card__note">Справочно. ${NO_EFFECT} не влияет.</p>`)
    + (self && rookie ? `<p class="card__note">Порог ${a.thresholdPct}% начнёт действовать с ${(RULES.levels[1]?.from ?? 0) + 1}-й смены.</p>` : '')
    + '</section>';
}

/* ─────────────────────────── ШТОРКИ ─────────────────────────── */

/** Общая рамка шторки: заголовок и кнопка «Закрыть» вверху, под ними содержимое. */
function sheet(title: string, body: string, kind: string): string {
  return '<div class="sheet-back" data-sheet-close></div>'
    + `<section class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1" data-sheet="${esc(kind)}">`
    + '<div class="sheet__head">'
    + `<h2 class="sheet__title" id="sheet-title">${esc(title)}</h2>`
    + `<button class="sheet__x" type="button" data-sheet-close aria-label="Закрыть">${icon('x', 2.2)}</button>`
    + '</div>'
    + `<div class="sheet__body" tabindex="0" role="region" aria-labelledby="sheet-title">${body}</div>`
    + '</section>';
}

const rule = (k: string, v: string): string =>
  `<div class="rules__row"><span>${esc(k)}</span><b class="num">${esc(v)}</b></div>`;
/** Блок правил. id нужен блоку, к которому ведёт шаг маршрута показа. */
const rulesBlock = (title: string, body: string, id?: string): string =>
  `<section class="rules"${mark(id)}><h3 class="rules__h">${esc(title)}</h3>${body}</section>`;
const text = (t: string): string => `<p class="card__note">${esc(t)}</p>`;

/** Условие знака с числами из правила. */
function badgeHow(b: BadgeRule): string {
  const values: Record<string, number> = { need: b.need, size: b.window?.size ?? b.need };
  (b.tiers ?? []).forEach((t, i) => { values[`tier${i + 1}`] = t; });
  return fill(b.how, values);
}

const BUCKET_NAME: Record<BucketId, string> = { shifts: 'Смена', ratings: 'Оценки клиентов', tare: 'Тара' };

/** Сколько даёт часть балла за одну смену: наибольшее по строкам таблицы, у оценок — потолок. */
export function bucketMax(bucket: BucketId): number {
  if (bucket === 'ratings') return RULES.score.ratingCap;
  return Math.max(0, ...RULES.points.filter((p) => p.bucket === bucket).map((p) => p.add));
}

export const bucketName = (bucket: BucketId): string => BUCKET_NAME[bucket];

/** Чем подтверждается причина. У курьера партнёра и штатного планирования нет, поэтому о паузе им не говорят. */
function proofOf(id: ExcuseId, category: Category): string {
  if (id === 'health' && category !== 'self') return 'справка не нужна';
  return excuseRule(id)?.proof ?? '';
}

/** Баллы за смену без замечаний и с замечанием: из таблицы правил. */
const shiftAdd = (clean: boolean): number =>
  RULES.points.find((p) => p.on === 'shift_closed' && p.match?.clean === clean)?.add ?? 0;
const SHIFT_CLEAN = shiftAdd(true);
const SHIFT_NOTED = shiftAdd(false);

/** Кто подтверждает причину: подпись в правилах. */
const CHECK_NAME = { system: 'система', curator: 'куратор', none: 'сразу' } as const;

/**
 * Правила целиком: всё, что считает раздел, с числами из rules.ts.
 * История изменений подписана как пример и стоит в конце.
 */
export function rulesSheet(category: Category): string {
  const self = category === 'self';
  const first = count(RULES.levels[1]?.from ?? 0, 'смена', 'смены', 'смен');
  const days = (n: number): string => count(n, 'день', 'дня', 'дней');

  // Строки с баллами по частям; оценки без баллов собраны в одну строку
  const points = (Object.keys(BUCKET_NAME) as BucketId[]).map((b) => {
    const rows = RULES.points.filter((p) => p.bucket === b);
    const paid = rows.filter((p) => p.add > 0).map((p) => rule(p.label, plus(p.add)));
    const free = rows.filter((p) => p.add === 0);
    const zero = b === 'ratings' && free.length > 1
      ? [rule(`Оценка ${Math.max(...free.map((p) => Number(p.match?.stars ?? 0)))} и ниже`, '0')]
      : free.map((p) => rule(p.label, '0'));
    const limit = b === 'ratings' ? [rule('Оценки за одну смену, не больше', plus(RULES.score.ratingCap))] : [];
    return `<p class="rules__sub">${esc(BUCKET_NAME[b])}</p>${[...paid, ...zero, ...limit].join('')}`;
  }).join('');

  // К каким событиям подходит причина: по таблице disputes из правил
  const kinds = Object.keys(RULES.disputes) as DisputeKind[];
  const kindName: Record<DisputeKind, string> = {
    damage: 'жалоба на повреждение',
    order: `другая жалоба, оценка 1–${RULES.ratings.disputableUpTo}`,
    slot: 'пропущенный выход, поздняя отмена',
    store: 'замечание магазина, тара сдана не вся',
  };
  const fits = (id: ExcuseId): string => {
    const own = kinds.filter((k) => RULES.disputes[k].includes(id));
    return own.length === kinds.length ? 'любое спорное событие' : own.map((k) => kindName[k]).join('; ');
  };

  const versions = [...new Set(RULES.changes.map((c) => c.version))];

  const body = `<p class="sheet__for">Правила для: <b>${esc(RULES_FOR[category])}</b></p>`
    + `<p class="sheet__lead">О любом изменении правил сообщаем не позже чем за ${days(RULES.noticeDays)} до начала.</p>`
    + '<p class="sheet__for">Сроки, подарки и пороги в этих правилах показаны как пример. Их утверждает компания.</p>'

    + rulesBlock('Балл смены', points
      + text(`Одна закрытая смена даёт до ${RULES.score.max} баллов. Балл смены равен среднему за закрытые смены недели.`)
      + text('Смена считается с замечанием, если магазин оставил замечание при закрытии. Или если за этот день есть учтённая жалоба. Жалоба на опоздание не учитывается.')
      + text('Замечание оставляет куратор при закрытии смены и пишет причину. Ты видишь её в «Событиях» и можешь оспорить.')
      + text(`Отрицательных баллов и удержаний из оплаты нет. Учтённая жалоба или замечание уменьшают балл смены: ${SHIFT_NOTED} вместо ${SHIFT_CLEAN}. Их можно оспорить.`)
      + text(`Худшая оценка недели ниже ${RULES.ratings.dropWorstBelow} в среднюю оценку недели не входит.`)
      + text('Без баллов: выход, помощь коллеге, смена с новичком, «спасибо», урок, тест по ПДД.')
      + text('Выходы идут в надёжность, остальное идёт в знаки и в «Тёплые слова».'))

    + rulesBlock('Уровни', RULES.levels.map((l, i) => rule(l.name, levelFrom(l.from, i === 0))).join('')
      + (category === 'partner'
        ? text('Награды уровня определяет твоя компания. На выходы, заказы и оплату уровень не влияет.')
        : RULES.levels.filter((l) => l.perk).map((l) => `<div class="rules__change"><span class="rules__date">${esc(l.name)}</span>`
          + `<span>${esc(l.perk ?? '')}</span></div>`).join('')
          + text(RULES.levelPerksNote))
      + text(`Уровень считается по всем закрытым сменам. Первые ${first} идёт уровень «${RULES.levels[0].name}». Пропуск, жалоба и инцидент уровень не понижают.`))

    + rulesBlock('Знаки', RULES.badges.map((b) => `<div class="rules__change"><span class="rules__date">${esc(b.name)}</span>`
      + `<span>${esc(badgeHow(b))}</span></div>`).join('')
      + `<p class="rules__sub">В первые ${esc(first)}</p>`
      + RULES.rookieBadges.filter((b) => !RULES.badges.some((m) => m.id === b.id)).map((b) => `<div class="rules__change"><span class="rules__date">${esc(b.name)}</span>`
        + `<span>${esc(badgeHow(b))}</span></div>`).join('')
      + text('Полученный знак остаётся навсегда. Знаки не обнуляются. Знака «без происшествий» нет.'))

    + rulesBlock('Надёжность выходов и отмены', text(`Надёжность выходов показывает долю отработанных выходов от запланированных за ${WINDOW}.`)
      + rule('Выход отработан', 'идёт в плюс')
      + rule(`Отмена ${FREE_CANCEL}`, 'не учитывается')
      + rule('Поздняя отмена', LATE_WEIGHT)
      + rule('Пропущенный выход', 'пропуск')
      + rule('Выход взял коллега', 'не учитывается')
      + text(`Отмена ${FREE_CANCEL} на надёжность не влияет. Позже срока это поздняя отмена.`)
      + (RULES.load.freeCancelAfterRest ? text(`После ${REST_DAYS} подряд следующий выход можно отменить без последствий в любой момент.`) : '')
      + text('Процент округляется вниз. Оценки, жалобы и балл смены в надёжность не входят.')
      + (self ? '' : text(`Для этой категории надёжность показана справочно. ${NO_EFFECT} не влияет.`)))

    + (self
      ? rulesBlock('Раннее планирование', rule('Открыто при надёжности выходов не ниже', `${R.thresholdPct}%`)
        + rule(`Запасной пропуск за ${WINDOW}`, count(R.spareMisses, 'пропуск', 'пропуска', 'пропусков'))
        + rule('Ранние выходы открываются', `${onDay(R.earlyOpens.day)} в ${R.earlyOpens.time}`)
        + rule('Остальные выходы открываются всем', `${onDay(R.generalOpens.day)} в ${R.generalOpens.time}`)
        + rule('Доля ранних выходов', `${R.earlySharePct}%`)
        + rule(`Первые ${first}`, 'открыто без условий')
        + rule('Приложение предупредит новичка о надёжности', `с ${R.rookieWarnFrom}-й смены`)
        + rule('Пауза планирования после причины «Болею»', `${days(R.sickHoldDays)} со дня пропуска`)
        + text(`Один пропуск за ${WINDOW} не ставит раннее планирование на паузу, даже если надёжность ниже ${R.thresholdPct}%. В проценте он считается.`)
        + text(`Порог одинаковый для всех. ${100 - R.earlySharePct}% выходов открываются всем одновременно. Незанятые ранние выходы тоже остаются доступны.`)
        + text('Пауза временная. Старые пропуски выходят из расчёта. На заказы и ставку пауза не влияет.'))
      : rulesBlock('Планирование выходов', text(category === 'partner'
        ? 'Выходы тебе назначает твоя компания. Раннего планирования нет.'
        : 'График задаёт трудовой договор. Раннего планирования нет.')))

    + rulesBlock('Отдых', rule('Приложение предложит отдохнуть', `после ${REST_DAYS} подряд`)
      + rule('Или', `с ${count(RULES.load.maxWeekHours, 'часа', 'часов', 'часов')} за неделю`)
      + rule('Напомнит о перерыве', `в смене от ${count(RULES.load.breakAfterHours, 'часа', 'часов', 'часов')}`)
      + rule('Посоветует закончить', `от ${count(RULES.load.stopAfterHours, 'часа', 'часов', 'часов')} за день`)
      + text('Рабочим считается день с закрытой сменой или доставкой.'))

    + rulesBlock('Не по моей вине', RULES.excuses.map((x) => '<div class="rules__change">'
      + `<span class="rules__pair"><span>${esc(x.label)}</span><b class="rules__who">${CHECK_NAME[x.check]}</b></span>`
      + `<span class="rules__fit">Подходит: ${esc(fits(x.id))}</span></div>`).join('')
      + text('«Система» сверяет причину со своими данными за этот день. Если данных нет, заявку смотрит куратор.')
      + text(`${APPEAL_TERM} Пока ответа нет, событие учитывается как раньше.`)
      + text('Куратор может отказать только с письменной причиной. Можно не согласиться: напиши на Горячую линию.')
      + text('Замечание магазина и запись о таре тоже можно оспорить. Такую заявку всегда разбирает куратор.')
      + text(`Жалобы и оценки ниже ${RULES.ratings.lowBelow} за день инцидента не учитываются без заявки.`)
      + (category === 'partner' ? text('Решения о сменах и оплате принимает твоя компания.') : ''))

    + rulesBlock('Цель магазина', rule('Заказов без замечаний за неделю, не меньше', `${RULES.team.targetPct}%`)
      + text(`Заказы первых ${count(RULES.levels[1]?.from ?? 0, 'смены', 'смен', 'смен')} в цель не входят. Сколько заказов привёз каждый, не считается.`))

    + rulesBlock('Что мы записываем', text('Выходы, закрытые смены, оценки и жалобы клиентов, записи о таре, заявки «Не по моей вине».')
      + text('Скорость и маршрут в раздел не входят.')
      + text('Пример; состав записей и срок хранения утверждает компания.'))

    + (self
      ? rulesBlock('Лига, по желанию', rule('Кто включает и выключает', 'только ты')
        + rule('Что видно', 'только своя треть')
        + text(`Сравнивается средний балл смены за ${count(RULES.league.windowWeeks, 'законченную неделю', 'законченные недели', 'законченных недель')}.`)
        + text(`Мест и имён нет. Первые ${first} лиги нет.`))
      : rulesBlock('Лига', text('Для этой категории лиги нет.')))

    + rulesBlock('Чего в правилах нет', '<ul class="rules__none">'
      + ['Скорости доставки, времени в пути, числа заказов за смену и за неделю.',
        'Отрицательных баллов и удержаний из оплаты.',
        'Знаков и серий, которые обнуляются.',
        `Влияния балла, уровня, знаков и лиги на выходы, заказы и оплату.`,
        'Последствий за инцидент.',
        'Решений об ограничении доступа без человека.'].map((t) => `<li>${esc(t)}</li>`).join('')
      + '</ul>', 'rules-none')

    + rulesBlock(RULES.changesLabel, versions.map((v) => `<p class="rules__sub">Версия ${esc(v)} · объявлено за ${days(RULES.noticeDays)} до начала</p>`
      + '<ul class="rules__none">'
      + RULES.changes.filter((c) => c.version === v).map((c) => `<li>${esc(c.text)}</li>`).join('')
      + '</ul>').join(''));

  return sheet(`Правила · версия ${RULES.version}`, body, 'rules');
}

/** Как считается надёжность выходов: числа курьера и правило простыми строками. */
export function reliabilitySheet(a: AccessState, category: Category, rookieShifts: number): string {
  const self = category === 'self';
  const now = a.pct === null
    ? 'Запланированных выходов пока не было.'
    : `Отработано ${fmtHalf(a.kept)} из ${fmtHalf(a.booked)} запланированных выходов за ${WINDOW}: ${a.pct}%.`;
  const body = `<p class="sheet__lead">${esc(now)}</p>`
    + rulesBlock('Что входит в расчёт', rule('Выход отработан', 'идёт в плюс')
      + rule('Отмена ' + FREE_CANCEL, 'не учитывается')
      + rule('Поздняя отмена', LATE_WEIGHT)
      + rule('Пропущенный выход', 'пропуск')
      + rule('Выход взял коллега', 'не учитывается')
      + (RULES.load.freeCancelAfterRest ? rule(`Отмена после ${REST_DAYS} подряд`, 'не учитывается') : '')
      + text('Процент округляется вниз. Оценки, жалобы и балл смены сюда не входят.'))
    + (self
      ? rulesBlock('Раннее планирование', rule('Нужна надёжность не ниже', `${a.thresholdPct}%`)
        + rule(`Запасной пропуск за ${WINDOW}`, count(a.spare.total, 'пропуск', 'пропуска', 'пропусков'))
        + rule('Ранние выходы открываются', `${onDay(R.earlyOpens.day)} в ${R.earlyOpens.time}`)
        + rule('Остальные выходы открываются всем', `${onDay(R.generalOpens.day)} в ${R.generalOpens.time}`)
        + rule(`Первые ${count(rookieShifts, 'смена', 'смены', 'смен')}`, 'открыто без условий')
        + text(`Один пропуск за ${WINDOW} паузу не включает, даже если надёжность ниже ${a.thresholdPct}%. В проценте он считается.`)
        + text('Порог одинаковый для всех. Пауза временная. Старые пропуски выходят из расчёта.')
        + text('На заказы и ставку пауза не влияет.'))
      : rulesBlock('Для твоей категории', text(`Надёжность показана справочно. ${NO_EFFECT} не влияет.`)))
    + rulesBlock('Когда пропуск не считается', text(`${excusesFor('slot').filter((x) => x.id !== 'other').map((x) => x.label).join('. ')}.`)
      + text('Причину можно указать в «Не по моей вине».')
      + `<button class="btn btn--warn" type="button" data-sheet-open="appeal">${icon('shield', 2)}Не по моей вине</button>`);
  return sheet('Как считается надёжность', body, 'reliability');
}

/**
 * Шторка «Не по моей вине». Заявка сама ничего не меняет: меняет решение.
 * Причину «Болею» приложение принимает сразу. Причину, которую подтверждает
 * система, она сверяет со своими данными за этот день, а без совпадения
 * передаёт заявку куратору. Куратор может согласиться или отказать с письменной причиной.
 */
export function appealSheet(o: {
  items: Disputable[]; appeals: Appeal[]; picked: number | null; category: Category;
}): string {
  const reasonLabel = (id: string): string => RULES.excuses.find((x) => x.id === id)?.label ?? id;
  const state = (cls: string, ic: string, t: string): string =>
    `<span class="dispute__state${cls}">${icon(ic, 2)}${esc(t)}</span>`;

  const rows = o.items.length === 0
    ? `<p class="card__note">На этой неделе нет жалоб, оценок 1–${RULES.ratings.disputableUpTo}, замечаний магазина и пропусков.</p>`
    : o.items.map((d) => {
      const filed = o.appeals.find((a) => a.index === d.index);
      const head = `<span class="dispute__body"><span class="dispute__t">${esc(d.label)}</span>`
        + `<span class="dispute__m num">${esc(refOf(d))}</span>`
        + (d.excused === undefined ? `<span class="dispute__m">${esc(cap(d.effect))}</span>` : '')
        + '</span>';
      const said = filed?.note ? `<span class="dispute__why">Твоё пояснение: «${esc(filed.note)}»</span>` : '';
      // Адрес строки: по нему слой показа подсвечивает событие и решение куратора
      const at = mark(`dispute-${d.index}`);

      if (d.excused !== undefined) {
        const label = reasonLabel(d.excused);
        if (filed?.by === 'system') {
          return `<div class="dispute dispute--done"${at}>${head}${state(' dispute__state--ok', 'check', 'Подтверждено')}`
            + `<span class="dispute__why">${esc(label)}. Подтверждено: ${esc(filed.found ?? 'данные системы')}. Событие не учитывается.</span>${said}</div>`;
        }
        if (filed?.by === 'curator') {
          return `<div class="dispute dispute--done"${at}>${head}${state(' dispute__state--ok', 'check', 'Подтверждено')}`
            + `<span class="dispute__why">${esc(label)}. Куратор подтвердил: не по твоей вине. Событие не учитывается.</span>${said}</div>`;
        }
        const why = filed?.by === 'rule'
          ? `${label}: ${proofOf(d.excused, o.category)}.`
          : d.excused === 'incident' ? 'Инцидент в этот день. Снято без заявки.' : `${label}.`;
        return `<div class="dispute dispute--done"${at}>${head}${state(' dispute__state--ok', 'shield', 'Не учтено')}`
          + `<span class="dispute__why">${esc(why)}</span>${said}</div>`;
      }
      if (filed?.status === 'declined') {
        return `<div class="dispute dispute--filed"${at}>${head}${state('', 'x', 'Отказано')}`
          + `<span class="dispute__why">${esc(reasonLabel(filed.reason))}. Отказано: ${esc(filed.reply ?? '')}</span>`
          + '<span class="dispute__why">Можно не согласиться: напиши на Горячую линию.</span>'
          + `${said}</div>`;
      }
      if (filed) {
        const where = filed.missed
          ? `Система не нашла ${filed.missed}. Заявка передана куратору.`
          : 'Заявка у куратора.';
        return `<div class="dispute dispute--filed"${at}>${head}${state('', 'clock', 'На рассмотрении')}`
          + `<span class="dispute__why">${esc(reasonLabel(filed.reason))}. ${esc(where)} ${esc(APPEAL_TERM)}</span>${said}</div>`;
      }
      if (o.picked === d.index) {
        return `<div class="dispute dispute--open"${at}>${head}`
          + (d.note ? `<span class="dispute__why">${esc(d.note)}</span>` : '')
          + '<p class="dispute__ask">Что случилось?</p>'
          + '<div class="reasons">'
          + excusesFor(d.kind).map((x) => (x.id === 'other'
            // У причины «Другое» пояснение обязательно: без него куратору нечего проверять
            ? `<div class="reason reason--other"><label class="reason__t" for="note-${d.index}">${esc(x.label)}</label>`
              + `<span class="reason__p">${esc(cap(x.proof))}</span>`
              + `<textarea class="reason__note" id="note-${d.index}" rows="2" maxlength="${NOTE_MAX}" data-note="${d.index}" `
              + `placeholder="Напиши, что случилось. До ${NOTE_MAX} знаков"></textarea>`
              + `<button class="btn btn--ok" type="button" data-reason="other" data-index="${d.index}">Отправить куратору</button></div>`
            : `<button class="reason" type="button" data-reason="${x.id}" data-index="${d.index}">`
              + `<span class="reason__t">${esc(x.label)}</span>`
              + `<span class="reason__p">${esc(cap(x.check === 'system' ? `проверит система ${x.proof}` : proofOf(x.id, o.category)))}</span></button>`)).join('')
          + '</div>'
          + `<button class="btn" type="button" data-pick="${d.index}">Свернуть</button>`
          + '</div>';
      }
      return `<div class="dispute"${at}>${head}`
        + (d.note ? `<span class="dispute__why">${esc(d.note)}</span>` : '')
        + `<button class="btn btn--warn" type="button" data-pick="${d.index}">Указать причину</button>`
        + '</div>';
    }).join('');

  const body = '<p class="sheet__lead">Выбери событие и причину. Часть причин система сверяет со своими данными и подтверждает сразу. '
    + `Остальные смотрит куратор. ${esc(APPEAL_TERM)} Пока ответа нет, событие учитывается как раньше.</p>`
    + '<p class="sheet__for">Ответ не устроил? Напиши на Горячую линию.</p>'
    + (o.category === 'partner' ? '<p class="sheet__for">Решения о сменах и оплате принимает твоя компания.</p>' : '')
    + `<div class="sheet__list">${rows}</div>`
    + note('Событие остаётся в «Событиях» с причиной, но больше не учитывается. Запись магазина считается исправленной. Балл смены, знаки и надёжность пересчитываются сами.');
  return sheet('Не по моей вине', body, 'appeal');
}

/**
 * Вопрос перед действием с выходом: отмена, передача коллеге или отказ
 * от выхода следующей недели. Курьер видит последствие до того, как нажмёт.
 */
export function askSheet(o: { ask: Ask; exit: ExitView | null; slot: SlotView | null; paused: boolean }): string {
  const actions = (yes: string, extra = '', tone = 'ok'): string => '<div class="actions actions--sheet">'
    + `<button class="btn btn--${tone}" type="button" data-ask-yes>${esc(yes)}</button>${extra}`
    + '<button class="btn" type="button" data-ask-no>Оставить как есть</button></div>';
  const what = (e: ExitView | null): string =>
    (e ? `<p class="sheet__lead num"><b>${esc(cap(exitWhen(e)))}, ${esc(e.time)}</b></p>` : '');

  if (o.ask.kind === 'hand') {
    return sheet('Передать выход коллеге?', what(o.exit)
      + text('Выход увидят курьеры магазина.')
      + text('Когда коллега его возьмёт, выход снимется с тебя без пропуска.')
      + text('Пока выход не взяли, он остаётся за тобой.')
      + actions('Передать коллеге'), 'ask');
  }
  if (o.ask.kind === 'cancel') {
    const late = o.exit?.cancel === 'late';
    const hand = late && o.exit && o.exit.status !== 'handing'
      ? `<button class="btn" type="button" data-exit-hand="${esc(o.exit.at)}">Передать коллеге</button>` : '';
    return sheet('Отменить выход?', what(o.exit)
      + (o.exit ? cancelLines(o.exit).map(text).join('') : '')
      + (late ? text('Передать выход коллеге можно без потерь.') : text('В надёжности выходов такая отмена не учитывается.'))
      + actions('Отменить выход', hand, late ? 'warn' : 'ok'), 'ask');
  }
  const s = o.slot;
  return sheet('Отказаться от выхода?', (s ? `<p class="sheet__lead num"><b>${esc(cap(onDay(s.day)))} на следующей неделе, ${esc(s.time)}</b></p>` : '')
    + text('Выход сможет запланировать другой курьер.')
    + (o.paused ? text('Раннее планирование на паузе: снова запланировать этот выход получится, когда выходы откроются всем.') : '')
    + text('В надёжности выходов это не учитывается.')
    + actions('Отказаться от выхода'), 'ask');
}
