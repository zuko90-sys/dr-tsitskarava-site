import { DAY_NAMES } from '../engine/days';
import { RULES } from '../engine/rules';
import { count, plural } from '../engine/text';
import type {
  AccessState, BadgeState, BucketId, FeedEntry, LeagueState, LoadState, Nudge, Praise, Third,
} from '../engine/types';
import { excusesFor, type Appeal, type Disputable } from '../state/appeals';
import { icon } from './icons';

export { plural } from '../engine/text';

/* Экранирование: в данные попадают имена и тексты правил, а не разметка.
   Исключение — поля how/name знаков, где <br> и <b> заданы намеренно. */
export function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

export const num = (n: number): string => `<span class="num">${n}</span>`;

const dayName = (at: string): string => DAY_NAMES[at] ?? at;
const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));
/** Слоты считаются с половинками: поздний отказ — половина пропуска. */
export const half = (n: number): string => String(n).replace('.', ',');

/** Срок ответа на обращение — одной фразой, из правил. */
const APPEAL_TERM = `ответ обычно за ${RULES.appeals.targetDays} рабочих дня, не позже ${RULES.appeals.maxDays} дней`;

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
export function rulesLink(text = `Правила · версия ${RULES.version} · что изменилось ${RULES.since}`): string {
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

export function badges(label: string, items: BadgeState[]): string {
  return `<div class="card"><p class="card__label">${esc(label)}</p><div class="badges">`
    + items.map((b) => {
      const locked = !b.earned;
      // Прогресс показывается прямо на знаке: скрытое правило читается как обман.
      const progress = b.earned ? '' : `<br>${b.done} из ${b.need}`;
      const how = b.how
        + (b.earned ? ' <b>Получен</b> — и остаётся с тобой.' : '')
        + (b.misses > 0 ? ` Сейчас в счёте ${b.misses} с замечанием — со временем они выйдут сами, ничего не обнуляется.` : '');
      return `<button class="badge${locked ? ' locked' : ''}" type="button" aria-expanded="false" aria-controls="how-box" `
        + `data-how="${how.replace(/"/g, '&quot;')}">`
        + `<span class="badge__ic">${icon(b.icon)}</span>`
        + `<span class="badge__n">${b.name}${progress}</span></button>`;
    }).join('')
    + '</div><div class="badge__how" id="how-box" data-how-box hidden></div></div>';
}

/** Тёплые слова: комплименты клиентов и спасибо с точки. Баллов не стоят — потому им и верят. */
export function praise(items: Praise[]): string {
  if (items.length === 0) return '';
  return '<div class="card"><p class="card__label">Тёплые слова за неделю</p><div class="chips">'
    + items.map((p) => `<span class="chip">${icon('heart', 2)}${esc(p.label)}<b class="num">× ${p.count}</b></span>`).join('')
    + '</div><p class="card__note">Комплименты пишут клиенты, спасибо — коллеги. Видишь их только ты. '
    + 'Ни то ни другое не стоит баллов, поэтому их не выпрашивают.</p></div>';
}

/**
 * Сравнение только с собой. В полевых исследованиях обратная связь
 * «я против себя» помогала всем и сильнее всего — отстающим, а сравнение
 * с другими помогало сильным и вредило остальным.
 */
export function selfCard(week: number, average: number | null): string {
  if (average === null) return '';
  return card({
    tone: 'flat', label: 'Только с собой',
    title: week >= average ? `Эта неделя — ${week}: выше твоего среднего` : `Эта неделя — пока ${week}`,
    note: `Твоё среднее за прошлые недели — <b>${average}</b>. Чужих цифр здесь нет: балл нужен тебе, а не таблице.`,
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
export function leagueInvite(name: string, size: number, weeks: number): string {
  return '<div class="card"><p class="card__label">По желанию</p>'
    + '<p class="card__title">Лига выключена</p>'
    + `<p class="card__note">Если хочется сравнить себя с другими, лигу можно включить: ${esc(name)}, ${size} курьера того же района `
    + `и транспорта, счёт за ${weeks} недели. Покажем только треть, в которой ты находишься, — без мест и без имён. `
    + 'На слоты, заказы и оплату лига не влияет никак.</p>'
    + `<button class="appeal appeal--ok" type="button" data-league>${icon('chart', 2)}Включить лигу</button>`
    + '</div>';
}

export function leagueLeave(): string {
  return '<div class="card card--flat"><p class="card__label">Участие</p>'
    + '<p class="card__note" style="margin-top:6px">Выйти можно в любой момент и без последствий: лига ничего не даёт и ничего не отнимает, кроме отметки в профиле.</p>'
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
 * Пауза раннего окна — с путём назад. Срок восстановления виден сразу,
 * и запись о неявке можно оспорить: её разбирает человек.
 */
export function recover(a: AccessState): string {
  const pct = Math.min(100, Math.round(((a.pct ?? 0) / a.thresholdPct) * 100));
  return '<div class="card card--warn"><p class="card__label">Как вернуть раннее окно</p>'
    + `<p class="card__title">Ещё ${count(a.toRecover, 'выход', 'выхода', 'выходов')} без пропуска</p>`
    + bar(pct, 'warn')
    + `<div class="bar-legend"><span class="num">${a.pct}% сейчас</span><span class="num">порог ${a.thresholdPct}%</span></div>`
    + `<p class="card__note">Пауза временная. Доля считается за ${RULES.reliability.windowWeeks} недели, и старые пропуски выходят из счёта сами. `
    + 'Если неявка записана по ошибке или была причина — отметь это: запись разберёт человек.</p>'
    + `<button class="appeal" type="button" data-sheet-open="appeal">${icon('alert', 2)}Не по моей вине</button>`
    + '</div>';
}

export type SlotState = 'free' | 'mine' | 'other' | 'later';

/**
 * Слоты следующей недели. «Взять» и «Твой» — настоящие кнопки: выбор
 * хранится и переживает перезагрузку. Часть слотов открывается в раннем
 * окне, остальные — всем одновременно, чтобы тем, у кого окна нет,
 * не доставались одни неудобные часы.
 */
export function slots(
  label: string,
  rows: { d1: string; d2: string; time: string; state: SlotState; early: boolean }[],
): string {
  return `<div class="card card--flat"><p class="card__label">${esc(label)}</p><div style="margin-top:12px">`
    + rows.map((r) => {
      const control = r.state === 'other'
        ? '<span class="slot__pill slot__pill--muted">Занят</span>'
        : r.state === 'later'
          ? '<span class="slot__pill slot__pill--muted">с пт 12:00</span>'
          : r.state === 'mine'
            ? `<button class="slot__pill slot__pill--mine" type="button" data-slot="${esc(r.d1)}" aria-label="Отпустить слот ${esc(r.d1)}">${icon('check', 3)}Твой</button>`
            : `<button class="slot__pill" type="button" data-slot="${esc(r.d1)}" aria-label="Взять слот ${esc(r.d1)}">Взять</button>`;
      return `<div class="slot${r.state === 'other' ? ' taken' : ''}">`
        + `<span class="slot__day"><span class="slot__d1">${esc(r.d1)}</span><br>`
        + `<span class="slot__d2">${esc(r.d2)}</span></span>`
        + `<span class="slot__time"><span class="num">${esc(r.time)}</span><br>`
        + `<span class="slot__tag">${r.early ? 'раннее окно' : 'общая очередь'}</span></span>`
        + control + '</div>';
    }).join('')
    + '</div></div>';
}

export function fixes(
  items: { title: string; text: string }[], noteText: string,
  appeal?: string, filed?: { label: string; at: string; reason: string }[],
): string {
  return '<div class="card card--warn"><p class="card__label">Что подтянуть</p>'
    + `<p class="card__title">${items.length} ${plural(items.length, 'вещь', 'вещи', 'вещей')}, ${plural(items.length, 'поправимая', 'все поправимые', 'все поправимые')}</p>`
    + '<div class="fix">'
    + items.map((f, i) => `<div class="fix__i"><span class="fix__n num">${i + 1}</span>`
      + `<span><b>${esc(f.title)}.</b> ${esc(f.text)}</span></div>`).join('')
    + '</div>'
    + `<p class="card__note">${esc(noteText)}</p>`
    + (filed && filed.length > 0
      ? filed.map((f) => `<p class="appeal-status">${icon('clock', 2)}`
        + `<span>«${esc(f.label)}» (${esc(f.at)}) — у управляющего: ${esc(f.reason.toLowerCase())}. ${esc(APPEAL_TERM.charAt(0).toUpperCase() + APPEAL_TERM.slice(1))}</span></p>`).join('')
      : '')
    + (appeal ? `<button class="appeal" type="button" data-sheet-open="appeal">${icon('alert', 2)}${esc(appeal)}</button>` : '')
    + '</div>';
}

/* ─────────────────────────── НАГРУЗКА И ИНЦИДЕНТ ─────────────────────────── */

/** Единственная карточка в приложении, которая просит работать меньше. */
export function rest(load: LoadState): string {
  if (!load.rest) return '';
  return '<div class="card card--warn"><p class="card__label">Нагрузка</p>'
    + `<p class="card__title">${count(load.daysInRow, 'день', 'дня', 'дней')} подряд</p>`
    + `<p class="card__note">${load.hours} ${plural(load.hours, 'час', 'часа', 'часов')} за неделю из ${load.maxHours} допустимых. `
    + 'Возьми выходной. Отказ от завтрашнего слота, сделанный сегодня, бесплатен: в надёжность он не идёт, баллы не снимаются.</p>'
    + `<button class="appeal" type="button" data-rest>${icon('moon', 2)}Освободить завтрашний слот</button>`
    + '</div>';
}

/**
 * Порядок действий после падения или ДТП. Показывается, пока курьер
 * не отметил, что в порядке. У инцидента нет последствий — ни в баллах,
 * ни в знаках, — и это сказано здесь прямо, чтобы о нём не было причин молчать.
 */
export function incident(at: string, acked: boolean): string {
  if (acked) {
    return '<div class="card card--flat"><p class="card__label">Инцидент</p>'
      + `<p class="card__title">${esc(dayName(at))}: отмечен, ты в порядке</p>`
      + '<p class="card__note">Баллы не снижены, знаки не обнулены — последствий у инцидента нет. '
      + 'Жалобы и оценки за этот день можно отметить как «не по моей вине».</p></div>';
  }
  const steps = [
    ['Ты в порядке?', 'Если нет — сначала 112, потом всё остальное. Заказ подождёт.'],
    ['Позвони на точку', 'Заказ заберёт коллега. Клиенту напишет поддержка — не ты.'],
    ['Заказ повреждён?', 'Отметь в приложении. Жалобы по нему не считаются: причина «инцидент в этот день» подтверждается сама.'],
  ];
  return '<div class="card card--warn"><p class="card__label">После инцидента</p>'
    + `<p class="card__title">${esc(dayName(at))}: падение или ДТП</p>`
    + '<ol class="steps">'
    + steps.map(([t, d], i) => `<li class="steps__i"><span class="fix__n num">${i + 1}</span>`
      + `<span><b>${esc(t)}</b> ${esc(d)}</span></li>`).join('')
    + '</ol>'
    + '<p class="card__note">У инцидента нет последствий: баллы не снимаются, знаки не обнуляются. Сообщить о нём всегда выгоднее, чем промолчать.</p>'
    + `<button class="appeal appeal--ok" type="button" data-ack>${icon('check', 2.5)}Я в порядке</button>`
    + '</div>';
}

/* ─────────────────────────── ОБЖАЛОВАНИЕ ─────────────────────────── */

/**
 * Шторка «не по моей вине». Заявка не меняет баллы — меняет их решение,
 * и оно приходит как пометка в журнале. Причины, которые подтверждает
 * система, применяются сразу; остальные ждут управляющего. Демо-кнопка
 * «решение управляющего» показывает ровно это: пометка встаёт, и всё
 * пересчитывается само.
 */
export function appealSheet(items: Disputable[], appeals: Appeal[], picked: number | null): string {
  const reasonLabel = (id: string): string => RULES.excuses.find((x) => x.id === id)?.label ?? id;

  const rows = items.length === 0
    ? '<p class="card__note">За эту неделю нет ни жалоб, ни низких оценок, ни пропусков — оспаривать нечего.</p>'
    : items.map((d) => {
      const filed = appeals.find((a) => a.index === d.index);
      const head = `<span class="dispute__body"><span class="dispute__t">${esc(d.label)}</span>`
        + `<span class="dispute__m">${esc(d.at)} · ${esc(d.effect)}</span></span>`;

      if (d.excused !== undefined) {
        const rule = RULES.excuses.find((x) => x.id === d.excused);
        return `<div class="dispute dispute--done">${head}`
          + `<span class="dispute__state dispute__state--ok">${icon('shield', 2)}Не учтено</span>`
          + `<span class="dispute__why">${esc(reasonLabel(d.excused))} · ${rule?.auto ? `подтверждено ${esc(rule.proof)}` : 'решение управляющего'}</span>`
          + '</div>';
      }
      if (filed) {
        return `<div class="dispute dispute--filed">${head}`
          + `<span class="dispute__state">${icon('clock', 2)}На рассмотрении</span>`
          + `<span class="dispute__why">${esc(reasonLabel(filed.reason))} · управляющий точки, ${esc(APPEAL_TERM)}</span>`
          + `<button class="ev" type="button" data-appeal-resolve="${d.index}">Решение управляющего: не по вине (демо)</button>`
          + '</div>';
      }
      if (picked === d.index) {
        return `<div class="dispute dispute--open">${head}`
          + '<p class="dispute__ask">Что случилось?</p>'
          + '<div class="reasons">'
          + excusesFor(d.scope).map((x) => `<button class="reason" type="button" data-reason="${x.id}" data-index="${d.index}">`
            + `<span class="reason__t">${esc(x.label)}</span>`
            + `<span class="reason__p">${x.auto ? `сразу, ${esc(x.proof)}` : esc(x.proof)}</span></button>`).join('')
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
    + '<p class="sheet__lead">Выбери событие и назови причину. То, что система проверяет сама — снятый слот, сборку на точке, '
    + 'погоду, сбой приложения, инцидент, — она применяет сразу. Остальное уходит управляющему точки: '
    + `${esc(APPEAL_TERM)}, отказ — только с письменной причиной. Пока идёт разбор, ничего не меняется.</p>`
    + `<div class="sheet__list">${rows}</div>`
    + '<p class="note-chip">' + icon('info', 2)
    + '<span>Событие остаётся в журнале с пометкой и причиной — и перестаёт считаться. Балл, знаки и надёжность слотов пересчитываются сами. '
    + 'Вручную никто ничего не правит, поэтому «забыли поправить» здесь невозможно.</span></p>'
    // Система отчитывается о себе: без этих цифр «можно оспорить» — только слова
    + '<p class="note-chip">' + icon('chart', 2)
    + '<span>За прошлый месяц на этой точке: 41 обращение, 13 решено в пользу курьера, средний срок ответа — 2 дня.</span></p>'
    + '<button class="ev sheet__close" type="button" data-sheet-close>Закрыть</button>'
    + '</section>';
}

/* ─────────────────────────── ПРАВИЛА ─────────────────────────── */

const BUCKET_NAME: Record<BucketId, string> = {
  ratings: 'Оценки клиентов', shifts: 'Смены', tare: 'Возврат тары', help: 'Помощь и обучение',
};

/**
 * Правила целиком, с историей изменений. Это не справка, а обязательство:
 * всё, что считает движок, курьер может прочитать здесь до того, как это
 * повлияет на его неделю.
 */
export function rulesSheet(): string {
  const r = RULES.reliability;
  const row = (k: string, v: string, cls = ''): string =>
    `<div class="rules__row"><span>${esc(k)}</span><b class="${cls}">${esc(v)}</b></div>`;

  const byBucket = (Object.keys(BUCKET_NAME) as BucketId[]).map((b) =>
    `<p class="rules__h">${esc(BUCKET_NAME[b])}</p>`
    + RULES.points.filter((p) => p.bucket === b).map((p) =>
      row(p.label, signed(p.add), `num${p.add < 0 ? ' minus' : ''}`)).join(''));

  return '<div class="sheet-back" data-sheet-close></div>'
    + '<section class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">'
    + '<div class="sheet__grip" aria-hidden="true"></div>'
    + `<h2 class="sheet__title" id="sheet-title">Правила · версия ${esc(RULES.version)}</h2>`
    + `<p class="sheet__lead">Действуют с ${esc(RULES.since)}, объявлены ${esc(RULES.announced)}. Всё, что считает приложение, описано здесь; `
    + `об изменении сообщаем не позже чем за ${RULES.noticeDays} дней до того, как оно начнёт действовать.</p>`

    + '<div class="rules"><p class="rules__h">Что изменилось</p>'
    + RULES.changes.map((c) => `<div class="rules__change"><span class="rules__date num">${esc(c.date)} · v${esc(c.version)}</span>`
      + `<span>${esc(c.text)}</span></div>`).join('')
    + '</div>'

    + `<div class="rules"><p class="rules__h">Балл недели — личный ориентир</p>${byBucket.join('')}`
    + `<p class="card__note">Строка не уходит в минус. Балл недели — сумма строк. Худшая оценка недели ниже ${RULES.ratings.dropWorstBelow} в счёт не идёт. `
    + 'От балла не зависят ни слоты, ни заказы, ни оплата.</p></div>'

    + '<div class="rules"><p class="rules__h">Уровни — зачётными сменами</p>'
    + RULES.levels.map((l) => row(l.name, String(l.shifts), 'num')).join('')
    + '<p class="card__note">Зачётная — смена без замечаний. Пропуск, жалоба и инцидент шаг не отнимают. Уровень — это стаж и признание, не привилегия.</p></div>'

    + '<div class="rules"><p class="rules__h">Раннее окно бронирования</p>'
    + row(`Вышел на свои слоты за ${r.windowWeeks} недели, не меньше`, `${r.thresholdPct}%`, 'num')
    + row('Отказ бесплатен, если до слота не меньше', `${r.freeCancelHours} часов`, 'num')
    + row('Отказ позже срока', `${half(r.lateCancelWeight)} пропуска`, 'num')
    + row('Фора раннего окна', `${r.headStartHours} часа`, 'num')
    + row('Слотов в раннем окне', `${r.earlySharePct}%`, 'num')
    + row('Новичкам окно открыто без условий', `${RULES.rookieShifts} смен`, 'num')
    + '<p class="card__note">Считается одно: вышел ли ты на слот, который сам забронировал. Порог один для всех и не зависит от того, как работают другие. '
    + 'Остальные слоты открываются всем одновременно. Пауза временная, запись о неявке можно оспорить.</p></div>'

    + '<div class="rules"><p class="rules__h">Не по моей вине</p>'
    + RULES.excuses.map((x) => row(x.label, x.auto ? 'сразу' : 'управляющий', 'rules__who')).join('')
    + `<p class="card__note">Событие остаётся в журнале с причиной и не считается. «Сразу» — подтверждает система по своим данным; `
    + `«управляющий» — решение человека: ${esc(APPEAL_TERM)}, отказ — с письменной причиной.</p></div>`

    + '<div class="rules"><p class="rules__h">Лига — по желанию</p>'
    + row('Включается', 'самим курьером')
    + row('Счёт', `за ${RULES.league.windowWeeks} недели`)
    + row('Что видно', 'только треть')
    + '<p class="card__note">Без мест и без имён. На слоты, заказы и оплату не влияет. Выйти можно в любой момент.</p></div>'

    + '<div class="rules"><p class="rules__h">Нагрузка</p>'
    + row('Часов в неделю, после которых счётчик красный', String(RULES.load.maxWeekHours), 'num')
    + row('Дней подряд, после которых приложение предложит выходной', String(RULES.load.restAfterDays), 'num')
    + '</div>'

    + '<div class="rules"><p class="rules__h">Чего в правилах нет</p>'
    + '<div class="rules__none"><span>Скорости доставки и времени в пути — ни в баллах, ни в знаках, ни в жалобах, ни в комплиментах.</span>'
    + '<span>Знаков и серий, которые обнуляются. Знака «без происшествий».</span>'
    + '<span>Баллов за выход на слот и вычетов за неявку.</span>'
    + '<span>Влияния баллов, уровня и лиги на слоты, количество заказов и оплату.</span>'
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
    case 'badge': case 'level': case 'goal': return ' feed__i--win';
    case 'access': return e.icon === 'locked' ? ' feed__i--warn' : ' feed__i--win';
    case 'rest': return ' feed__i--warn';
    default: return '';
  }
}

/**
 * Лента, сгруппированная по дням. Вехи — знак, уровень, раннее окно —
 * выделены: ради них лента и нужна, иначе всё меняется молча и курьер
 * узнаёт об этом случайно, открыв нужный экран.
 */
export function feed(items: FeedEntry[], unread: number): string {
  if (items.length === 0) {
    return card({ label: 'Лента', note: 'Пока пусто. Подайте событие в симуляторе — оно появится здесь.' });
  }

  const days: { at: string; rows: FeedEntry[] }[] = [];
  for (const e of items) {
    const last = days[days.length - 1];
    if (last && last.at === e.at) last.rows.push(e);
    else days.push({ at: e.at, rows: [e] });
  }

  return days.map((d) => '<div class="card"><p class="card__label">'
    + `${esc(dayName(d.at))}</p><div class="feed">`
    + d.rows.map((e, i) => {
      const isNew = unread > 0 && days[0] === d && i < unread;
      let val = '';
      if (e.kind === 'points') {
        const cls = e.delta > 0 ? '' : e.delta < 0 ? ' feed__d--minus' : ' feed__d--zero';
        val = `<span class="feed__d${cls}">${e.delta === 0 ? '—' : signed(e.delta)}</span>`;
      } else if (e.kind === 'excused' && e.delta !== 0) {
        // Сколько это стоило бы — зачёркнуто. Событие видно, но не в счёт
        val = `<span class="feed__d feed__d--void"><s>${signed(e.delta)}</s></span>`;
      }
      return `<div class="feed__i${kindClass(e)}${isNew ? ' feed__i--new' : ''}">`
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
    + opts.items.map((i, idx) => `<button class="check__i${i.done ? ' done' : ''}" type="button" data-check="${idx}" aria-pressed="${i.done}">`
      + `<span class="check__box">${i.done ? icon('check', 3.5) : ''}</span>`
      + `<span>${esc(i.text)}</span></button>`).join('')
    + '</div></div>';
}
