import { DAY_NAMES } from '../engine/days';
import { RULES } from '../engine/rules';
import { count, low } from '../engine/text';
import { DECLINE_TEMPLATES, NOTE_MAX, ownQueueIndex, type QueueItem } from '../state/appeals';
import { decideQueue, type AppState } from '../state/store';
import { esc } from './components';
import { icon } from './icons';
import type { Host } from './presenter';

/**
 * Роль «Куратор»: заявки магазина. Очередь заявок «Не по моей вине», которые
 * не подтвердила система, два решения и три счётчика. Отказ бывает только
 * с письменной причиной. Решение сразу видно в телефоне курьера.
 */

/** Заявка, для которой сейчас открыто поле причины отказа. */
let declining: string | null = null;
/** Куратор нажал «Отказать» с пустой причиной. */
let blank = false;

/** Как хранилище называет последнее действие, если это решение куратора: см. labelOf в store.ts. */
export const CURATOR_UNDO = 'решение куратора';

const TERM = `${count(RULES.appeals.targetDays, 'рабочий день', 'рабочих дня', 'рабочих дней')}, `
  + `предел ${count(RULES.appeals.maxDays, 'день', 'дня', 'дней')}`;

function claim(q: QueueItem): string {
  const day = low(DAY_NAMES[q.at] ?? q.at);
  const head = '<div class="claim__head">'
    + `<p class="claim__t">${esc(q.label)}, ${esc(day)}</p>`
    + `<p class="claim__who">${esc(q.who)}${q.own ? ' <span class="tag tag--own">курьер из показа</span>' : ''}</p>`
    + '</div>'
    + `<p class="claim__line"><span>Причина курьера</span>${esc(q.reasonLabel)}</p>`
    + (q.note ? `<p class="claim__line"><span>Пояснение</span>«${esc(q.note)}»</p>` : '')
    + (q.missed ? `<p class="claim__line"><span>Система</span>Не нашла ${esc(q.missed)}.</p>` : '');

  if (q.status === 'approved') {
    return `<li class="claim claim--ok">${head}`
      + `<p class="claim__state claim__state--ok">${icon('shield', 2)}Не по вине курьера. Событие больше не учитывается.</p>`
      + seen(q) + '</li>';
  }
  if (q.status === 'declined') {
    return `<li class="claim claim--no">${head}`
      + `<p class="claim__state">${icon('x', 2)}Отказано: ${esc(q.reply ?? '')}</p>`
      + seen(q) + '</li>';
  }

  const wait = q.waitDays === 0 ? 'Подана сегодня' : `Ждёт ${count(q.waitDays, 'день', 'дня', 'дней')}`;
  if (declining === q.id) {
    return `<li class="claim claim--open">${head}`
      + `<label class="claim__ask" for="reply-${esc(q.id)}">Причина отказа. Курьер увидит её целиком.</label>`
      + `<textarea class="reason__note" id="reply-${esc(q.id)}" rows="2" maxlength="${NOTE_MAX}" data-reply="${esc(q.id)}"`
      + `${blank ? ' aria-invalid="true" aria-describedby="reply-error"' : ''}></textarea>`
      + (blank ? '<p class="claim__error" id="reply-error" role="alert">Отказ бывает только с письменной причиной.</p>' : '')
      + '<p class="claim__cap">Готовые причины</p><div class="claim__templates">'
      + DECLINE_TEMPLATES.map((t, i) => `<button class="reason" type="button" data-template="${i}" data-for="${esc(q.id)}">`
        + `<span class="reason__p">${esc(t)}</span></button>`).join('')
      + '</div><div class="claim__actions">'
      + `<button class="btn btn--warn" type="button" data-decline-send="${esc(q.id)}">Отказать с этой причиной</button>`
      + '<button class="btn" type="button" data-decline-open="">Назад</button>'
      + '</div></li>';
  }
  return `<li class="claim${q.own ? ' claim--own' : ''}">${head}`
    + `<p class="claim__wait">${icon('clock', 2)}${esc(wait)}</p>`
    + '<div class="claim__actions">'
    + `<button class="btn btn--ok" type="button" data-approve="${esc(q.id)}">Не по вине курьера</button>`
    + `<button class="btn" type="button" data-decline-open="${esc(q.id)}">Отказать</button>`
    + '</div></li>';
}

/** У решённой заявки курьера из показа: кнопка открывает его телефон на этой заявке. */
function seen(q: QueueItem): string {
  const index = ownQueueIndex(q.id);
  if (index === null) return '';
  return '<div class="claim__actions">'
    + `<button class="btn" type="button" data-show-screen="week" data-show-sheet="appeal" data-show-card="dispute-${index}">`
    + 'Показать в телефоне курьера</button></div>';
}

/** Чего в очереди не хватает и как это получить. */
function howTo(queue: QueueItem[]): string {
  const own = queue.filter((q) => q.own);
  const pending = queue.filter((q) => q.status === 'pending');
  if (own.some((q) => q.status === 'pending')) return '';
  const text = pending.length === 0
    ? 'Очередь пуста: все заявки разобраны. Новая появится, когда курьер назовёт причину, которую система не может подтвердить сама.'
    : own.length === 0
      ? 'Заявки курьера из показа здесь пока нет: ниже заявки-примеры от других курьеров. '
        + 'Подайте заявку за курьера, и она встанет в очередь первой.'
      : 'Заявка курьера из показа разобрана. Можно подать ещё одну.';
  return `<div class="empty"><p>${esc(text)}</p>`
    + '<button class="btn btn--ok" type="button" data-demo-claim>Подать заявку за курьера (демо)</button></div>';
}

export function curatorPage(state: AppState): string {
  const stats = state.appealStats;
  const pending = state.queue.filter((q) => q.status === 'pending').length;
  const decided = state.queue.length - pending;
  const tiles: [string, string][] = [
    [String(stats.month), 'обращений за месяц'],
    [String(stats.upheld), 'решено в пользу курьера'],
    [stats.avgText, 'средний срок ответа, дней'],
  ];

  return '<main class="desk">'
    + '<section class="desk__card">'
    + '<p class="eyebrow">Роль «Куратор» <span class="tag">пример</span></p>'
    + '<h2 class="desk__title">Заявки магазина</h2>'
    + '<p class="desk__lead">Сюда приходят заявки «Не по моей вине», которые система не подтвердила сама. '
    + 'Куратор соглашается или отказывает с письменной причиной. Курьер видит решение сразу.</p>'
    + `<ul class="tiles">${tiles.map(([v, k]) => `<li class="tile"><b class="num">${esc(v)}</b><span>${esc(k)}</span></li>`).join('')}</ul>`
    + `<p class="desk__note">Счётчики меняются от решений на этой странице. Срок ответа: ${TERM}. Числа и имена здесь вымышлены.</p>`

    // Решённая заявка остаётся на своём месте: результат виден там же, где нажата кнопка
    + `<h3 class="desk__h">Ждут ответа: ${pending}${decided > 0 ? ` · решено в показе: ${decided}` : ''}</h3>`
    + howTo(state.queue)
    + `<ul class="queue">${state.queue.map(claim).join('')}</ul>`
    // Отменить здесь можно только своё решение: действия курьера отменяются во вкладке «События»
    + (state.canUndo && state.undoLabel === CURATOR_UNDO
      ? '<div class="desk__foot"><button class="btn" type="button" data-sim="undo">Отменить последнее решение</button></div>'
      : '')
    + '</section></main>';
}

export function bindCurator(root: HTMLElement, host: Host): void {
  root.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest) return;

    const approve = target.closest<HTMLElement>('[data-approve]');
    if (approve?.dataset.approve) {
      const id = approve.dataset.approve;
      host.act(() => { declining = null; blank = false; decideQueue(id, true); });
      return;
    }
    const open = target.closest<HTMLElement>('[data-decline-open]');
    if (open) {
      host.act(() => { declining = open.dataset.declineOpen || null; blank = false; });
      if (declining) root.querySelector<HTMLTextAreaElement>(`[data-reply="${CSS.escape(declining)}"]`)?.focus();
      return;
    }
    // Готовая причина подставляется в поле: её можно дописать перед отправкой
    const template = target.closest<HTMLElement>('[data-template]');
    if (template) {
      const field = root.querySelector<HTMLTextAreaElement>(`[data-reply="${CSS.escape(template.dataset.for ?? '')}"]`);
      if (field) { field.value = DECLINE_TEMPLATES[Number(template.dataset.template)] ?? ''; field.focus(); }
      return;
    }
    const send = target.closest<HTMLElement>('[data-decline-send]');
    if (send?.dataset.declineSend) {
      const id = send.dataset.declineSend;
      const field = root.querySelector<HTMLTextAreaElement>(`[data-reply="${CSS.escape(id)}"]`);
      const reply = field?.value ?? '';
      host.act(() => {
        if (decideQueue(id, false, reply)) { declining = null; blank = false; } else blank = true;
      });
      if (blank) root.querySelector<HTMLTextAreaElement>(`[data-reply="${CSS.escape(id)}"]`)?.focus();
    }
  });
}
