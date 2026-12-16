import { DAY_NAMES, dayIndex, onDay } from '../engine/days';
import { RULES } from '../engine/rules';
import { cap, count, fmtHalf, fmtHours, low, plural } from '../engine/text';
import type {
  AccessState, BadgeState, BucketId, ExcuseId, FeedEntry, LeagueState, LoadState, Nudge, Praise, Third,
} from '../engine/types';
import {
  DECLINE_TEMPLATES, NOTE_MAX, excusesFor,
  type Appeal, type AppealStats, type Disputable, type QueueItem,
} from '../state/appeals';
import type { Ask, ExitStatus, ExitView, ReminderKind, SlotView } from '../state/store';
import { icon } from './icons';

/* Экранирование: в данные попадают имена и тексты правил, а не разметка. */
export function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

const dayName = (at: string): string => DAY_NAMES[at] ?? at;
const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

/** Срок ответа на обращение одной фразой, из правил. */
const APPEAL_TERM = `ответ обычно за ${count(RULES.appeals.targetDays, 'рабочий день', 'рабочих дня', 'рабочих дней')}, не позже ${count(RULES.appeals.maxDays, 'дня', 'дней', 'дней')}`;

type Tone = 'green' | 'warn' | 'flat' | undefined;
const toneClass = (t: Tone): string =>
  t === 'green' ? ' card--green' : t === 'warn' ? ' card--warn' : t === 'flat' ? ' card--flat' : '';

export function card(opts: {
  label?: string; title?: string; note?: string; tone?: Tone; big?: boolean; body?: string;
}): string {
  return `<div class="card${toneClass(opts.tone)}">`
    + (opts.label ? `<p class="card__label">${esc(opts.label)}</p>` : '')
    + (opts.title ? `<p class="card__title${opts.big ? ' card__title--lg' : ''}">${esc(opts.title)}</p>` : '')
    + (opts.body ?? '')
    + (opts.note ? `<p class="card__note">${opts.note}</p>` : '')
    + '</div>';
}

export function live(opts: { text: string; meta: string; note?: string; tone?: Tone }): string {
  return `<div class="card${toneClass(opts.tone)}">`
    + '<div class="live"><span class="live__dot"></span>'
    + `<span class="live__text">${esc(opts.text)}</span>`
    + `<span class="live__meta num">${esc(opts.meta)}</span></div>`
    + (opts.note ? `<p class="card__note">${esc(opts.note)}</p>` : '')
    + '</div>';
}

/** Неделя словами — абзац, собранный движком из тех же цифр, что и экраны. */
export function summary(text: string): string {
  return '<div class="card"><p class="card__label">Неделя словами</p>'
    + `<p class="summary">${esc(text)}</p></div>`;
}

export function ring(opts: {
  label: string; value: number; unit: string; pct: number; tone?: Tone; note?: string;
  stats: { k: string; v: string; mood?: 'good' | 'warn' }[];
}): string {
  const dash = Math.round(283 - (283 * Math.max(0, Math.min(100, opts.pct))) / 100);
  return `<div class="card"><p class="card__label">${esc(opts.label)}</p>`
    + `<div class="ring-row"><div class="ring${opts.tone === 'warn' ? ' ring--warn' : ''}" style="--dash:${dash}">`
    + '<svg viewBox="0 0 100 100" aria-hidden="true">'
    + '<circle class="ring__track" cx="50" cy="50" r="45"></circle>'
    + '<circle class="ring__fill" cx="50" cy="50" r="45"></circle></svg>'
    + `<div class="ring__center"><div class="ring__big num">${opts.value}</div>`
    + `<div class="ring__small">${opts.unit}</div></div></div>`
    + '<ul class="stat-list">'
    + opts.stats.map((s) => '<li class="stat">'
      + `<span class="stat__k">${esc(s.k)}</span><span class="stat__line"></span>`
      + `<span class="stat__v${s.mood ? ` stat__v--${s.mood}` : ''} num">${esc(s.v)}</span></li>`).join('')
    + '</ul></div>'
    + (opts.note ? `<p class="card__note">${esc(opts.note)}</p>` : '')
    + '</div>';
}

export function bar(pct: number, tone?: Tone): string {
  return `<div class="bar${tone === 'warn' ? ' bar--warn' : ''}" style="--pct:${pct}%">`
    + '<span class="bar__fill"></span></div>';
}

export function goal(opts: {
  label: string; title: string; pct: number; left: string; right: string;
  reward?: string; tone?: Tone; big?: boolean; note?: string;
}): string {
  return `<div class="card${toneClass(opts.tone)}">`
    + `<p class="card__label">${esc(opts.label)}</p>`
    + `<p class="card__title${opts.big ? ' card__title--lg' : ''}">${esc(opts.title)}</p>`
    + (opts.note ? `<p class="card__note">${esc(opts.note)}</p>` : '')
    + bar(opts.pct, opts.tone)
    + `<div class="bar-legend"><span class="num">${esc(opts.left)}</span><span>${esc(opts.right)}</span></div>`
    + (opts.reward ? `<p class="reward">${icon('spark', 2)}<span>${esc(opts.reward)}</span></p>` : '')
    + '</div>';
}

export function note(text: string, iconName = 'info', tone?: 'warn'): string {
  return `<p class="note-chip${tone === 'warn' ? ' note-chip--warn' : ''}">`
    + `${icon(iconName, 2)}<span>${text}</span></p>`;
}

/** Ссылка на правила: откуда цифры и что менялось. Открывает шторку. */
export function rulesLink(text = `Правила · версия ${RULES.version} · что изменилось`): string {
  return `<button class="rules-link" type="button" data-sheet-open="rules">${icon('book', 2)}<span>${esc(text)}</span></button>`;
}

export function levels(items: { name: string; meta: string; state: '' | 'done' | 'now' }[], noteText?: string): string {
  return '<div class="card"><p class="card__label">Путь</p><ul class="levels">'
    + items.map((l) => {
      const inner = l.state === 'done' ? icon('check', 3.5) : l.state === 'now' ? '<i></i>' : '';
      return `<li class="level ${l.state}"><span class="level__pip">${inner}</span>${esc(l.name)}`
        + `<span class="level__meta num">${esc(l.meta)}</span></li>`;
    }).join('')
    + '</ul>' + (noteText ? `<p class="card__note">${esc(noteText)}</p>` : '') + '</div>';
}

export function badges(label: string, items: BadgeState[], boxId: string): string {
  return `<div class="card"><p class="card__label">${esc(label)}</p><div class="badges">`
    + items.map((b) => {
      const locked = !b.earned;
      // Прогресс показывается прямо на знаке: скрытое правило читается как обман.
      const progress = b.earned ? '' : `<br>${b.done} из ${b.need}`;
      const tier = b.tier && b.earned
        ? ` Ступень ${b.tier.reached} из ${b.tier.of}.${b.tier.next === null ? '' : ` До следующей: ${b.tier.total} из ${b.tier.next}.`}`
        : '';
      const how = esc(b.how)
        + (b.earned ? ' <b>Получен.</b> Знак остаётся у тебя.' : '')
        + esc(tier)
        + (b.misses > 0 ? ` Сейчас в счёте замечаний: ${b.misses}. Со временем они выйдут из счёта, знак не обнуляется.` : '');
      return `<button class="badge${locked ? ' locked' : ''}" type="button" aria-expanded="false" aria-controls="${esc(boxId)}" `
        + `data-how="${how.replace(/"/g, '&quot;')}">`
        + `<span class="badge__ic">${icon(b.icon)}</span>`
        + `<span class="badge__n">${esc(b.name)}${progress}</span></button>`;
    }).join('')
    + `</div><div class="badge__how" id="${esc(boxId)}" data-how-box hidden></div></div>`;
}

/** Тёплые слова: комплименты и спасибо клиентов, спасибо коллег. Баллов за них нет. */
export function praise(items: Praise[]): string {
  if (items.length === 0) return '';
  return '<div class="card"><p class="card__label">Тёплые слова за неделю</p><div class="chips">'
    + items.map((p) => `<span class="chip">${icon('heart', 2)}${esc(p.label)}<b class="num">× ${p.count}</b></span>`).join('')
    + '</div><p class="card__note">Комплименты и «спасибо» оставляют клиенты, «спасибо» пишут и коллеги. '
    + 'Их видишь только ты, баллов за них нет.</p></div>';
}

/**
 * Сравнение только с собой. В полевых исследованиях обратная связь
 * «я против себя» помогала всем и сильнее всего — отстающим, а сравнение
 * с другими помогало сильным и вредило остальным.
 */
export function selfCard(score: number, average: number | null): string {
  if (average === null) return '';
  return card({
    tone: 'flat', label: 'Только с собой',
    title: score > average ? `Балл смены ${score}: выше твоего среднего`
      : score === average ? `Балл смены ${score}: как твоё среднее`
        : `Балл смены ${score}: пока ниже твоего среднего`,
    note: `Твоё среднее за прошлые недели: <b>${average}</b>. Здесь показаны только твои числа.`,
  });
}

const THIRDS: [Third, string][] = [['top', 'Верхняя треть'], ['mid', 'Средняя треть'], ['low', 'Нижняя треть']];

/** Лига показывает треть, а не место: без имён, своих и чужих. */
export function thirds(l: LeagueState): string {
  return '<div class="card" style="padding:12px">'
    + THIRDS.map(([id, name], i) => `<div class="rank${id === l.third ? ' me' : ''}">`
      + `<span class="rank__who">${name}</span>`
      + `<span class="rank__pts">${id === l.third ? 'ты здесь' : count(l.thirds[i], 'курьер', 'курьера', 'курьеров')}</span></div>`).join('')
    + '</div>';
}

/** Приглашение в лигу. Кнопка, а не настройка по умолчанию: участие — решение курьера. */
export function leagueInvite(name: string, size: number, weeks: string): string {
  return '<div class="card"><p class="card__label">По желанию</p>'
    + '<p class="card__title">Лига выключена</p>'
    + `<p class="card__note">Лигу можно включить, если хочется сравнить себя с другими. ${esc(name)}: ${count(size, 'курьер', 'курьера', 'курьеров')} того же района `
    + `и транспорта, счёт ведётся за ${esc(weeks)}. Ты увидишь свою треть, без мест и имён. `
    + 'На выходы, заказы и оплату лига не влияет.</p>'
    + `<button class="appeal appeal--ok" type="button" data-league>${icon('chart', 2)}Включить лигу</button>`
    + '</div>';
}

export function leagueLeave(): string {
  return '<div class="card card--flat"><p class="card__label">Участие</p>'
    + '<p class="card__note" style="margin-top:6px">Выйти можно в любой момент. Лига ни на что не влияет.</p>'
    + `<button class="appeal" type="button" data-league>${icon('x', 2)}Выйти из лиги</button>`
    + '</div>';
}

export function stats(label: string, items: { k: string; v: string }[], noteText?: string, trace?: string): string {
  return `<div class="card"><p class="card__label">${esc(label)}</p>`
    + '<ul class="stat-list" style="margin-top:12px">'
    + items.map((s) => `<li class="stat"><span class="stat__k">${esc(s.k)}</span>`
      + `<span class="stat__line"></span><span class="stat__v num">${esc(s.v)}</span></li>`).join('')
    + '</ul>'
    + (noteText ? `<p class="card__note">${esc(noteText)}</p>` : '')
    + (trace ? `<p class="trace">${trace}</p>` : '')
    + '</div>';
}

export function unlock(state: AccessState['state'], title: string, sub: string): string {
  const paused = state === 'paused';
  return `<div class="unlock${paused ? ' unlock--warn' : ''}"><span class="unlock__ic">${icon(paused ? 'locked' : 'lock', 2)}</span>`
    + `<div><p class="unlock__t">${esc(title)}</p><p class="unlock__s">${esc(sub)}</p></div></div>`;
}

/**
 * Пауза раннего планирования с путём назад. Срок восстановления виден сразу,
 * а запись о пропуске можно оспорить.
 */
export function recover(a: AccessState): string {
  // Полоса не доходит до конца, пока порог не достигнут
  const pct = Math.min(99, Math.floor(((a.pct ?? 0) / a.thresholdPct) * 100));
  return '<div class="card card--warn"><p class="card__label">Как вернуть раннее планирование</p>'
    + `<p class="card__title">Ещё ${count(a.toRecover, 'выход', 'выхода', 'выходов')} без пропуска</p>`
    + bar(pct, 'warn')
    + `<div class="bar-legend"><span class="num">${a.pct}% сейчас</span><span class="num">порог ${a.thresholdPct}%</span></div>`
    + `<p class="card__note">Пауза временная: доля считается за ${count(RULES.reliability.windowWeeks, 'неделю', 'недели', 'недель')}, и старые пропуски выходят из счёта. `
    + 'Если пропуск записан по ошибке или у него была причина, отметь это.</p>'
    + `<button class="appeal" type="button" data-sheet-open="appeal">${icon('alert', 2)}Не по моей вине</button>`
    + '</div>';
}

/**
 * Выходы следующей недели: только день и время, без календарных чисел.
 * «Выбрать» и «Твой» — настоящие кнопки: выбор хранится и переживает перезагрузку.
 * Часть выходов открывается раньше, остальные всем одновременно.
 */
export function slots(label: string, rows: SlotView[]): string {
  return `<div class="card card--flat"><p class="card__label">${esc(label)}</p><div style="margin-top:12px">`
    + rows.map((r) => {
      const control = r.state === 'taken'
        ? '<span class="slot__pill slot__pill--muted">Занят</span>'
        : r.state === 'later'
          ? `<span class="slot__pill slot__pill--muted">${r.opens ? `с ${esc(r.opens.day.toLowerCase())} ${esc(r.opens.time)}` : 'позже'}</span>`
          : r.state === 'hold'
            ? '<span class="slot__pill slot__pill--muted">Пауза</span>'
            : r.state === 'mine'
              ? `<button class="slot__pill slot__pill--mine" type="button" data-slot="${esc(r.day)}" aria-label="Отпустить выход ${esc(onDay(r.day))}">${icon('check', 3)}Твой</button>`
              : `<button class="slot__pill" type="button" data-slot="${esc(r.day)}" aria-label="Запланировать выход ${esc(onDay(r.day))}">Выбрать</button>`;
      return `<div class="slot${r.state === 'taken' ? ' taken' : ''}">`
        + `<span class="slot__day"><span class="slot__d1">${esc(r.day)}</span></span>`
        + `<span class="slot__time"><span class="num">${esc(r.time)}</span><br>`
        + `<span class="slot__tag">${r.early ? 'ранний' : 'общий'}</span></span>`
        + control + '</div>';
    }).join('')
    + '</div></div>';
}

/* ─────────────────────────── ВЫХОДЫ ЭТОЙ НЕДЕЛИ ─────────────────────────── */

const EXIT_STATE: Record<ExitStatus, string> = {
  planned: 'Запланирован',
  confirmed: 'Подтверждён',
  handing: 'Передаётся: коллеги видят выход',
  handed: 'Взял коллега. В надёжности не учитывается',
  cancelled: 'Отменён бесплатно',
  late: 'Отменён позже срока: половина пропуска',
  attended: 'Отработан',
  missed: 'Пропущен',
};

/** Когда выход: «сегодня», «завтра, в пятницу», «в субботу». */
const exitWhen = (e: ExitView): string =>
  (e.when === 'today' ? 'сегодня' : e.when === 'tomorrow' ? `завтра, ${onDay(e.at)}` : onDay(e.at));

/** Чем обернётся отмена сейчас: одна фраза из срока и правил. */
function cancelLine(e: ExitView): string {
  const weight = RULES.reliability.lateCancelWeight;
  const late = `отмена считается как ${weight === 0.5 ? 'половина' : fmtHalf(weight)} пропуска`;
  if (e.cancel === 'free' && e.deadline) return `Бесплатно отменить можно ${onDay(e.deadline.day)} до ${e.deadline.time}.`;
  if (e.cancel === 'rest') return `После ${count(RULES.load.restAfterDays, 'рабочего дня', 'рабочих дней', 'рабочих дней')} подряд отмена бесплатная.`;
  if (e.cancel === 'late') return `Срок бесплатной отмены прошёл: сейчас ${late}. Передача коллеге бесплатная.`;
  return '';
}

/** Три действия с выходом: подтвердить, передать коллеге, отменить. */
function exitActions(e: ExitView): string {
  return '<div class="sim__row" style="margin-top:12px">'
    + (e.status === 'confirmed' ? '' : `<button class="ev" type="button" data-exit-confirm="${esc(e.at)}">Подтверждаю</button>`)
    + (e.status === 'handing' ? '' : `<button class="ev" type="button" data-exit-hand="${esc(e.at)}">Передать коллеге</button>`)
    + `<button class="ev ev--ghost" type="button" data-exit-cancel="${esc(e.at)}">Отменить</button>`
    + '</div>';
}

/** Ближайший выход со сроком бесплатной отмены и тремя действиями. */
export function exitCard(e: ExitView | null): string {
  if (!e) {
    return card({ tone: 'flat', label: 'Ближайший выход', title: 'На этой неделе выходов больше нет' });
  }
  return '<div class="card"><p class="card__label">Ближайший выход</p>'
    + `<p class="card__title">${esc(cap(exitWhen(e)))}, <span class="num">${esc(e.time)}</span></p>`
    + `<p class="card__note">${esc(EXIT_STATE[e.status])}. ${esc(cancelLine(e))}</p>`
    + exitActions(e)
    + '</div>';
}

/** Все запланированные выходы остатка недели с их состоянием. */
export function weekExits(items: ExitView[]): string {
  if (items.length === 0) return '';
  return '<div class="card card--flat"><p class="card__label">Эта неделя</p><ul class="stat-list" style="margin-top:12px">'
    + items.map((e) => `<li class="stat"><span class="stat__k">${esc(e.at)}, ${esc(e.time)}</span>`
      + `<span class="stat__line"></span><span class="stat__v">${esc(EXIT_STATE[e.status].split(/[.:]/)[0])}</span></li>`).join('')
    + '</ul></div>';
}

/** Напоминание о выходе: приходит до начала смены, действия те же, что в карточке выхода. */
export function reminder(kind: ReminderKind, e: ExitView, hours: number): string {
  const title = kind === 'hours'
    ? `До выхода ${count(hours, 'час', 'часа', 'часов')}: ${e.time}`
    : `Завтра выход: ${e.time}`;
  return '<div class="card card--green"><p class="card__label">Напоминание</p>'
    + `<p class="card__title">${esc(title)}</p>`
    + `<p class="card__note">Всё в силе? ${esc(cancelLine(e))}</p>`
    + exitActions(e)
    + '</div>';
}

/** Вопрос перед отменой выхода или отказом от выхода следующей недели. */
export function askCard(ask: Ask, exit: ExitView | null, paused: boolean): string {
  const text = ask.kind === 'cancel'
    ? `Отменить выход ${exit ? onDay(exit.at) : ''}? ${exit ? cancelLine(exit) : ''}`
    : `Отпустить выход ${onDay(ask.day)}? ${paused
      ? 'Раннее планирование на паузе: снова выбрать его получится, когда откроются общие выходы.'
      : 'Его сможет выбрать другой курьер.'}`;
  return '<div class="card card--warn" role="alertdialog" aria-label="Подтверждение">'
    + `<p class="card__title">${esc(text)}</p>`
    + '<div class="sim__row" style="margin-top:12px">'
    + `<button class="ev" type="button" data-ask-yes>${ask.kind === 'cancel' ? 'Отменить выход' : 'Отпустить'}</button>`
    + '<button class="ev ev--ghost" type="button" data-ask-no>Оставить</button>'
    + '</div></div>';
}

export function fixes(
  items: { title: string; text: string }[], noteText: string,
  appeal?: string, filed?: { label: string; at: string; reason: string }[],
): string {
  return '<div class="card card--warn"><p class="card__label">Что подтянуть</p>'
    + `<p class="card__title">${count(items.length, 'вещь', 'вещи', 'вещей')}, ${plural(items.length, 'поправимая', 'все поправимые', 'все поправимые')}</p>`
    + '<div class="fix">'
    + items.map((f, i) => `<div class="fix__i"><span class="fix__n num">${i + 1}</span>`
      + `<span><b>${esc(f.title)}.</b> ${esc(f.text)}</span></div>`).join('')
    + '</div>'
    + `<p class="card__note">${esc(noteText)}</p>`
    + (filed && filed.length > 0
      ? filed.map((f) => `<p class="appeal-status">${icon('clock', 2)}`
        + `<span>«${esc(f.label)}» (${esc(f.at)}) у куратора: ${esc(low(f.reason))}. ${esc(APPEAL_TERM.charAt(0).toUpperCase() + APPEAL_TERM.slice(1))}.</span></p>`).join('')
      : '')
    + (appeal ? `<button class="appeal" type="button" data-sheet-open="appeal">${icon('alert', 2)}${esc(appeal)}</button>` : '')
    + '</div>';
}

/* ─────────────────────────── НАГРУЗКА И ИНЦИДЕНТ ─────────────────────────── */

/**
 * Карточки нагрузки. Только они просят работать меньше: после рабочих дней
 * подряд, при потолке часов за неделю и после длинного дня.
 */
export function rest(load: LoadState, offer: ExitView | null): string {
  const parts: string[] = [];
  const week = `${fmtHours(load.hours)} за неделю, потолок ${load.maxHours}.`;
  if (load.restReason === 'days') {
    // Кнопка есть, только когда есть что отменить: ближайший выход, отмена которого сейчас бесплатная
    const which = offer?.when === 'today' ? 'Сегодняшний' : 'Завтрашний';
    parts.push('<div class="card card--warn"><p class="card__label">Нагрузка</p>'
      + `<p class="card__title">${count(load.daysInRow, 'день', 'дня', 'дней')} подряд</p>`
      + `<p class="card__note">${esc(week)} Пора отдохнуть.${offer ? ` ${which} выход можно отменить бесплатно.` : ''}</p>`
      + (offer ? `<button class="appeal" type="button" data-rest>${icon('moon', 2)}Отменить ${which.toLowerCase()} выход</button>` : '')
      + '</div>');
  } else if (load.restReason === 'hours') {
    parts.push('<div class="card card--warn"><p class="card__label">Нагрузка</p>'
      + `<p class="card__title">${esc(fmtHours(load.hours))} за неделю</p>`
      + `<p class="card__note">Потолок недели ${load.maxHours} часов. Пора отдохнуть.</p>`
      + '</div>');
  }
  if (load.longDay) {
    parts.push('<div class="card card--warn"><p class="card__label">Нагрузка</p>'
      + `<p class="card__title">${esc(fmtHours(load.longDay.hours))} за день</p>`
      + '<p class="card__note">На сегодня лучше закончить.</p></div>');
  }
  return parts.join('');
}

/**
 * Порядок действий после падения или ДТП. Показывается, пока курьер
 * не отметил, что в порядке. Инцидент ни на что не влияет, и это сказано
 * прямо, чтобы о нём не было причин молчать.
 */
export function incident(at: string, acked: boolean, index: number): string {
  const lifted = 'Жалобы и оценки ниже четырёх за этот день не учитываются без заявки.';
  if (acked) {
    return '<div class="card card--flat"><p class="card__label">Инцидент</p>'
      + `<p class="card__title">${esc(dayName(at))}: отмечен, ты в порядке</p>`
      + `<p class="card__note">Инцидент ни на что не влияет. ${lifted}</p></div>`;
  }
  const steps = [
    ['Ты в порядке?', 'Если нет, сначала позвони 112. Заказ подождёт.'],
    ['Сообщи куратору', 'Позвони куратору или на Горячую линию. Заказ заберёт коллега, клиенту напишет поддержка.'],
    ['Заказ повреждён?', `Отметь это в приложении. ${lifted}`],
  ];
  return '<div class="card card--warn"><p class="card__label">После инцидента</p>'
    + `<p class="card__title">${esc(dayName(at))}: падение или ДТП</p>`
    + '<ol class="steps">'
    + steps.map(([t, d], i) => `<li class="steps__i"><span class="fix__n num">${i + 1}</span>`
      + `<span><b>${esc(t)}</b> ${esc(d)}</span></li>`).join('')
    + '</ol>'
    + '<p class="card__note">Инцидент ни на что не влияет: ни на балл, ни на знаки, ни на выходы.</p>'
    + `<button class="appeal appeal--ok" type="button" data-ack="${index}">${icon('check', 2.5)}Я в порядке</button>`
    + '</div>';
}

/* ─────────────────────────── ОБЖАЛОВАНИЕ ─────────────────────────── */

/** Кто подтверждает причину: подпись в списке причин и в правилах. */
const CHECK_NAME = { system: 'система', curator: 'куратор', none: 'сразу' } as const;

/**
 * Шторка «не по моей вине». Заявка сама ничего не меняет: меняет решение,
 * и оно приходит как пометка в журнале. Причину «Заболел» приложение принимает
 * сразу. Причину, которую подтверждает система, она сверяет со своими данными
 * за этот день, а без совпадения передаёт заявку куратору. Куратор может
 * согласиться или отказать с письменной причиной.
 */
export function appealSheet(
  items: Disputable[], appeals: Appeal[], picked: number | null,
  found: (index: number, reason: ExcuseId) => string | null,
): string {
  const reasonLabel = (id: string): string => RULES.excuses.find((x) => x.id === id)?.label ?? id;

  const rows = items.length === 0
    ? '<p class="card__note">На этой неделе нет жалоб, оценок 1–2 и пропусков.</p>'
    : items.map((d) => {
      const filed = appeals.find((a) => a.index === d.index);
      const head = `<span class="dispute__body"><span class="dispute__t">${esc(d.label)}</span>`
        + `<span class="dispute__m">${esc(dayName(d.at))}${d.excused === undefined ? ` · ${esc(d.effect)}` : ''}</span></span>`
        + (d.note && d.excused === undefined ? `<span class="dispute__why">${esc(d.note)}</span>` : '');
      const said = filed?.note ? ` Твоё пояснение: «${esc(filed.note)}».` : '';

      if (d.excused !== undefined) {
        const rule = RULES.excuses.find((x) => x.id === d.excused);
        // Причину системы подтверждают её данные за этот день: они и названы
        const data = filed?.found ?? (rule?.check === 'system' ? found(d.index, d.excused) : null);
        const who = rule?.check === 'none' ? esc(cap(rule.proof))
          : data !== null ? `Подтверждено: ${esc(data)}` : 'Решение куратора: не по вине курьера';
        return `<div class="dispute dispute--done">${head}`
          + `<span class="dispute__state dispute__state--ok">${icon('shield', 2)}Не учтено</span>`
          + `<span class="dispute__why">${esc(reasonLabel(d.excused))}. ${who}.${said}</span>`
          + '</div>';
      }
      if (filed?.status === 'declined') {
        return `<div class="dispute dispute--filed">${head}`
          + `<span class="dispute__state">${icon('x', 2)}Отказано</span>`
          + `<span class="dispute__why">${esc(reasonLabel(filed.reason))}. Отказано: ${esc(filed.reply ?? '')} `
          + `Не согласен — напиши на Горячую линию.${said}</span>`
          + '</div>';
      }
      if (filed) {
        const missed = filed.missed
          ? `Система не нашла ${esc(filed.missed)}. Заявка передана куратору: ${esc(APPEAL_TERM)}.`
          : `Проверяет куратор: ${esc(APPEAL_TERM)}.`;
        return `<div class="dispute dispute--filed">${head}`
          + `<span class="dispute__state">${icon('clock', 2)}На рассмотрении</span>`
          + `<span class="dispute__why">${esc(reasonLabel(filed.reason))}. ${missed}${said}</span>`
          + '</div>';
      }
      if (picked === d.index) {
        return `<div class="dispute dispute--open">${head}`
          + '<p class="dispute__ask">Что случилось?</p>'
          + '<div class="reasons">'
          + excusesFor(d.kind).map((x) => (x.id === 'other'
            // У причины «Другое» пояснение обязательно: без него куратору нечего проверять
            ? `<div class="reason"><span class="reason__t">${esc(x.label)}</span>`
              + `<span class="reason__p">${esc(x.proof)}</span>`
              + `<textarea class="reason__note" rows="2" maxlength="${NOTE_MAX}" data-note="${d.index}" `
              + `aria-label="Что случилось, до ${NOTE_MAX} знаков" placeholder="Напиши, что случилось"></textarea>`
              + `<button class="ev" type="button" data-reason="other" data-index="${d.index}">Отправить куратору</button></div>`
            : `<button class="reason" type="button" data-reason="${x.id}" data-index="${d.index}">`
              + `<span class="reason__t">${esc(x.label)}</span>`
              + `<span class="reason__p">${x.check === 'system' ? `проверит система ${esc(x.proof)}` : esc(x.proof)}</span></button>`)).join('')
          + '</div>'
          + `<button class="ev ev--ghost" type="button" data-pick="${d.index}">Отмена</button>`
          + '</div>';
      }
      return `<div class="dispute">${head}`
        + `<button class="ev" type="button" data-pick="${d.index}">Не по моей вине</button>`
        + '</div>';
    }).join('');

  return '<div class="sheet-back" data-sheet-close></div>'
    + '<section class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">'
    + '<div class="sheet__grip" aria-hidden="true"></div>'
    + '<h2 class="sheet__title" id="sheet-title">Не по моей вине</h2>'
    + '<p class="sheet__lead">Выбери событие и укажи причину. Часть причин система проверяет сама по своим данным за этот день. '
    + `Если данных нет, заявку смотрит куратор: ${esc(APPEAL_TERM)}. До решения ничего не меняется.</p>`
    + `<div class="sheet__list">${rows}</div>`
    + '<p class="note-chip">' + icon('info', 2)
    + '<span>Событие остаётся в журнале с причиной, но больше не учитывается. '
    + 'Балл смены, знаки и надёжность выходов пересчитываются сами.</span></p>'
    + '<button class="ev sheet__close" type="button" data-sheet-close>Закрыть</button>'
    + '</section>';
}

/* ─────────────────────────── КУРАТОР ─────────────────────────── */

/**
 * Заявки магазина глазами куратора. Он может согласиться или отказать,
 * отказ бывает только с письменной причиной. declining — заявка, для которой
 * сейчас открыто поле причины отказа.
 */
export function curatorCard(queue: QueueItem[], stats: AppealStats, declining: string | null): string {
  const row = (q: QueueItem): string => {
    const head = `<span class="dispute__body"><span class="dispute__t">${esc(q.who)}: ${esc(low(q.label))}</span>`
      + `<span class="dispute__m">${esc(dayName(q.at))} · ${esc(q.reasonLabel)}</span></span>`
      + (q.note ? `<span class="dispute__why">Пояснение курьера: «${esc(q.note)}»</span>` : '')
      + (q.missed ? `<span class="dispute__why">Система не нашла ${esc(q.missed)}.</span>` : '');
    if (q.status === 'approved') {
      return `<div class="dispute dispute--done">${head}`
        + `<span class="dispute__state dispute__state--ok">${icon('shield', 2)}Не по вине курьера</span></div>`;
    }
    if (q.status === 'declined') {
      return `<div class="dispute dispute--filed">${head}`
        + `<span class="dispute__state">${icon('x', 2)}Отказано</span>`
        + `<span class="dispute__why">${esc(q.reply ?? '')}</span></div>`;
    }
    const wait = q.waitDays === 0 ? 'подана сегодня' : `ждёт ${count(q.waitDays, 'день', 'дня', 'дней')}`;
    if (declining === q.id) {
      return `<div class="dispute dispute--open">${head}`
        + '<p class="dispute__ask">Причина отказа. Курьер увидит её целиком.</p>'
        + `<textarea class="reason__note" rows="2" maxlength="${NOTE_MAX}" data-reply="${esc(q.id)}" aria-label="Причина отказа"></textarea>`
        + '<div class="reasons">'
        + DECLINE_TEMPLATES.map((t, i) => `<button class="reason" type="button" data-template="${i}" data-for="${esc(q.id)}">`
          + `<span class="reason__p">${esc(t)}</span></button>`).join('')
        + '</div>'
        + `<button class="ev" type="button" data-decline-send="${esc(q.id)}">Отказать</button>`
        + '<button class="ev ev--ghost" type="button" data-decline-open="">Назад</button>'
        + '</div>';
    }
    return `<div class="dispute dispute--filed">${head}`
      + `<span class="dispute__state">${icon('clock', 2)}${esc(cap(wait))}</span>`
      + `<button class="ev" type="button" data-approve="${esc(q.id)}">Не по вине курьера</button>`
      + `<button class="ev ev--ghost" type="button" data-decline-open="${esc(q.id)}">Отказать</button>`
      + '</div>';
  };

  return '<div class="card"><p class="card__label">Куратор · пример</p>'
    + '<p class="card__title">Заявки магазина</p>'
    + '<ul class="stat-list" style="margin-top:12px">'
    + `<li class="stat"><span class="stat__k">Обращений за месяц</span><span class="stat__line"></span><span class="stat__v num">${stats.month}</span></li>`
    + `<li class="stat"><span class="stat__k">Решено в пользу курьера</span><span class="stat__line"></span><span class="stat__v num">${stats.upheld}</span></li>`
    + `<li class="stat"><span class="stat__k">Средний срок ответа, дней</span><span class="stat__line"></span><span class="stat__v num">${esc(stats.avgText)}</span></li>`
    + '</ul>'
    + `<p class="card__note">Цель ответа: ${count(RULES.appeals.targetDays, 'рабочий день', 'рабочих дня', 'рабочих дней')}, предел ${count(RULES.appeals.maxDays, 'день', 'дня', 'дней')}. Решение сразу видно курьеру.</p>`
    + `<div class="sheet__list" style="margin-top:12px">${queue.map(row).join('')}</div>`
    + '</div>';
}

/* ─────────────────────────── ПРАВИЛА ─────────────────────────── */

const BUCKET_NAME: Record<BucketId, string> = {
  shifts: 'Смена', ratings: 'Оценки клиентов', tare: 'Возврат тары',
};

/**
 * Правила целиком, с историей изменений. Всё, что считает движок, курьер
 * может прочитать здесь до того, как это скажется на его неделе.
 */
export function rulesSheet(): string {
  const r = RULES.reliability;
  const first = count(RULES.levels[1]?.from ?? 0, 'смена', 'смены', 'смен');
  const weeks = count(r.windowWeeks, 'неделю', 'недели', 'недель');
  const row = (k: string, v: string, cls = ''): string =>
    `<div class="rules__row"><span>${esc(k)}</span><b class="${cls}">${esc(v)}</b></div>`;

  const byBucket = (Object.keys(BUCKET_NAME) as BucketId[]).map((b) =>
    `<p class="rules__h">${esc(BUCKET_NAME[b])}</p>`
    + RULES.points.filter((p) => p.bucket === b).map((p) => row(p.label, signed(p.add), 'num')).join(''));

  const announced = `объявлено за ${count(RULES.noticeDays, 'день', 'дня', 'дней')} до начала`;

  return '<div class="sheet-back" data-sheet-close></div>'
    + '<section class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">'
    + '<div class="sheet__grip" aria-hidden="true"></div>'
    + `<h2 class="sheet__title" id="sheet-title">Правила · версия ${esc(RULES.version)}</h2>`
    + '<p class="sheet__lead">Здесь всё, что считает раздел. '
    + `Об изменениях сообщаем не позже чем за ${count(RULES.noticeDays, 'день', 'дня', 'дней')} до начала.</p>`

    + `<div class="rules"><p class="rules__h">${esc(RULES.changesLabel)}</p>`
    + RULES.changes.map((c) => `<div class="rules__change"><span class="rules__date num">v${esc(c.version)} · ${esc(announced)}</span>`
      + `<span>${esc(c.text)}</span></div>`).join('')
    + '</div>'

    + `<div class="rules"><p class="rules__h">Балл смены</p>${byBucket.join('')}`
    + `<p class="card__note">Одна закрытая смена даёт до ${RULES.score.max} баллов. За оценки не больше ${signed(RULES.score.ratingCap)} за смену. `
    + 'Балл смены равен среднему за закрытые смены недели. Жалоба баллов не снимает, но смена этого дня считается с замечанием. '
    + `Худшая оценка недели ниже ${RULES.ratings.dropWorstBelow} не учитывается. Балл не влияет на выходы, заказы и оплату.</p></div>`

    + '<div class="rules"><p class="rules__h">Уровни</p>'
    + RULES.levels.map((l, i) => row(l.name, i === 0 ? 'с первой смены' : `с ${l.from}-й смены`, 'num')).join('')
    + `<p class="card__note">Стаж считается по всем закрытым сменам. Режим новичка длится первые ${esc(first)}. Пропуск, жалоба и инцидент уровень не понижают.</p></div>`

    + '<div class="rules"><p class="rules__h">Что даёт уровень</p>'
    + RULES.levels.filter((l) => l.perk).map((l) => `<div class="rules__change"><span class="rules__date">${esc(l.name)}</span>`
      + `<span>${esc(l.perk ?? '')}</span></div>`).join('')
    + `<p class="card__note">${esc(RULES.levelPerksNote)}</p></div>`

    + '<div class="rules"><p class="rules__h">Раннее планирование выходов</p>'
    + row(`Отработано запланированных выходов за ${weeks}, не меньше`, `${r.thresholdPct}%`, 'num')
    + row(`Запасной пропуск за ${weeks}`, count(r.spareMisses, 'пропуск', 'пропуска', 'пропусков'), 'num')
    + row('Отмена бесплатная, если до выхода не меньше', count(r.freeCancelHours, 'часа', 'часов', 'часов'), 'num')
    + row('Отмена позже срока', `${fmtHalf(r.lateCancelWeight)} пропуска`, 'num')
    + (RULES.load.freeCancelAfterRest
      ? row(`Отмена следующего выхода после ${count(RULES.load.restAfterDays, 'рабочего дня', 'рабочих дней', 'рабочих дней')} подряд`, 'бесплатно в любой момент')
      : '')
    + row('Ранние выходы открываются', `${onDay(r.earlyOpens.day)} в ${r.earlyOpens.time}`)
    + row('Общие выходы открываются', `${onDay(r.generalOpens.day)} в ${r.generalOpens.time}`)
    + row('Доля выходов, доступных раньше', `${r.earlySharePct}%`, 'num')
    + row('Новичкам раннее планирование открыто первые', first, 'num')
    + row('Пауза планирования после причины «Заболел»', count(r.sickHoldDays, 'день', 'дня', 'дней'), 'num')
    + '<p class="card__note">Учитывается только то, отработан ли выход, который ты сам запланировал. Порог одинаковый для всех. '
    + 'Переданный коллеге выход в счёт не входит. Пауза временная, запись о пропуске можно оспорить.</p></div>'

    + '<div class="rules"><p class="rules__h">Не по моей вине</p>'
    + RULES.excuses.map((x) => row(x.label, CHECK_NAME[x.check], 'rules__who')).join('')
    + '<p class="card__note">Событие остаётся в журнале с причиной и не учитывается. «Система» значит, что причина сверяется с данными за этот день. '
    + `«Куратор» значит, что решение принимает человек: ${esc(APPEAL_TERM)}. Отказ приходит с письменной причиной. `
    + `Жалобы и оценки ниже ${RULES.ratings.lowBelow} за день инцидента не учитываются без заявки.</p></div>`

    + '<div class="rules"><p class="rules__h">Цель магазина</p>'
    + row('Заказов без замечаний за неделю, не меньше', `${RULES.team.targetPct}%`, 'num')
    + '</div>'

    + '<div class="rules"><p class="rules__h">Лига (по желанию)</p>'
    + row('Включается', 'самим курьером')
    + row('Счёт', `за ${count(RULES.league.windowWeeks, 'законченную неделю', 'законченные недели', 'законченных недель')}`)
    + row('Что видно', 'только треть')
    + '<p class="card__note">В лиге нет мест и имён. На выходы, заказы и оплату она не влияет. Выйти можно в любой момент.</p></div>'

    + '<div class="rules"><p class="rules__h">Нагрузка</p>'
    + row('Часов в неделю, с которых приложение предложит отдохнуть', String(RULES.load.maxWeekHours), 'num')
    + row('Рабочих дней подряд, после которых приложение предложит отдохнуть', String(RULES.load.restAfterDays), 'num')
    + row('Часов в смене, после которых приложение напомнит о перерыве', String(RULES.load.breakAfterHours), 'num')
    + row('Часов за день, после которых лучше закончить', String(RULES.load.stopAfterHours), 'num')
    + '</div>'

    + '<div class="rules"><p class="rules__h">Чего в правилах нет</p>'
    + '<div class="rules__none"><span>Скорости доставки, времени в пути и числа заказов за смену: их нет в баллах, знаках, жалобах и комплиментах.</span>'
    + '<span>Знаков и серий, которые обнуляются. Знака «без происшествий».</span>'
    + '<span>Баллов за сам выход. Пропущенный выход баллов не снимает.</span>'
    + '<span>Влияния балла, уровня, знаков и лиги на выходы, заказы и оплату.</span>'
    + '<span>Последствий за инцидент.</span>'
    + '<span>Решений о блокировке без человека.</span>'
    + '<span>Игровых уведомлений во время движения.</span></div></div>'

    + '<button class="ev sheet__close" type="button" data-sheet-close>Закрыть</button>'
    + '</section>';
}

/** Ближайшие пороги: ради чего имеет смысл следующая смена. */
export function nudges(items: Nudge[]): string {
  if (items.length === 0) return '';
  return '<div class="card"><p class="card__label">Скоро</p><div class="nudges">'
    + items.map((n) => '<div class="nudge">'
      + `<span class="nudge__ic">${icon(n.icon)}</span>`
      + `<div class="nudge__body"><p class="nudge__t">${esc(n.text)}</p>`
      + `<p class="nudge__d">${esc(n.detail)}</p>${bar(n.pct)}</div></div>`).join('')
    + '</div></div>';
}

/** Выделение строки ленты. Раннее окно бывает и хорошей новостью, и предупреждением. */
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
 * Лента, сгруппированная по дням. Вехи — знак, уровень, раннее планирование —
 * выделены: ради них лента и нужна. Записи одного дня собраны в одну карточку,
 * даже если между ними в журнале стоит запись о выходе другого дня.
 * isNew говорит, какие записи появились с прошлого просмотра.
 */
export function feed(items: FeedEntry[], isNew: (row: FeedEntry) => boolean): string {
  if (items.length === 0) {
    return card({ label: 'Лента', note: 'Пока пусто. События появятся здесь после первой смены.' });
  }

  const days: { at: string; rows: FeedEntry[] }[] = [];
  for (const e of items) {
    const day = days.find((d) => d.at === e.at);
    if (day) day.rows.push(e);
    else days.push({ at: e.at, rows: [e] });
  }
  days.sort((a, b) => dayIndex(b.at) - dayIndex(a.at));

  return days.map((d) => '<div class="card"><p class="card__label">'
    + `${esc(dayName(d.at))}</p><div class="feed">`
    + d.rows.map((e) => {
      let val = '';
      if (e.kind === 'points') {
        // Баллы только прибавляются: у строки либо вклад, либо ноль
        val = `<span class="feed__d${e.delta > 0 ? '' : ' feed__d--zero'}">${e.delta > 0 ? signed(e.delta) : '0'}</span>`;
      }
      return `<div class="feed__i${kindClass(e)}${isNew(e) ? ' feed__i--new' : ''}">`
        + `<span class="feed__ic">${icon(e.icon)}</span>`
        + '<span class="feed__body">'
        + `<span class="feed__t">${esc(e.text)}${e.count > 1 ? ` <em>× ${e.count}</em>` : ''}</span>`
        + (e.detail ? `<span class="feed__sub">${esc(e.detail)}</span>` : '')
        + '</span>' + val + '</div>';
    }).join('')
    + '</div></div>').join('');
}

export function mentor(opts: { name: string; role: string; initial: string; note: string }): string {
  return '<div class="card"><p class="card__label">Твой наставник</p>'
    + `<div class="mentor"><span class="mentor__av">${esc(opts.initial)}</span>`
    + `<div><p class="mentor__n">${esc(opts.name)}</p><p class="mentor__r">${esc(opts.role)}</p></div>`
    + `<button class="mentor__btn" type="button" data-call aria-label="Позвонить наставнику">${icon('phone', 2)}</button></div>`
    + `<p class="card__note">${esc(opts.note)}</p></div>`;
}

export function checklist(opts: {
  label: string; title: string; right: string; items: { done: boolean; text: string }[];
}): string {
  const done = opts.items.filter((i) => i.done).length;
  return `<div class="card"><p class="card__label">${esc(opts.label)}</p>`
    + `<p class="card__title">${esc(opts.title)}</p>`
    + bar(Math.round((done / opts.items.length) * 100))
    + `<div class="bar-legend"><span class="num">${done} из ${opts.items.length}</span>`
    + `<span>${esc(opts.right)}</span></div><div class="check">`
    // Пункт отмечается, когда урок пройден: это событие журнала, и снять его нельзя
    + opts.items.map((i, idx) => `<button class="check__i${i.done ? ' done' : ''}" type="button" data-check="${idx}" aria-pressed="${i.done}"${i.done ? ' disabled' : ''}>`
      + `<span class="check__box">${i.done ? icon('check', 3.5) : ''}</span>`
      + `<span>${esc(i.text)}</span></button>`).join('')
    + '</div></div>';
}
