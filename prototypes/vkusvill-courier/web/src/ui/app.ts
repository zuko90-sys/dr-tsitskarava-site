import type { ExcuseId } from '../engine/types';
import { DECLINE_TEMPLATES, disputable, systemFinds } from '../state/appeals';
import { SCENARIOS, scenarioById } from '../state/scenarios';
import {
  ackIncident, askCancelExit, closeSheet, confirmAsk, confirmExit, contest, decideQueue, dismissAsk,
  getState, handExit, openSheet, passLesson, pickDispute, setRole, setScenario, setScreen, subscribe,
  takeRest, toggleLeague, toggleSlot,
  type AppState, type Role, type SheetId,
} from '../state/store';
import { appealSheet, curatorCard, rulesSheet } from './components';
import { icon } from './icons';
import { headOf, renderScreen, SCREENS, TABS, type ScreenId } from './screens';
import { bindSimulator, renderSimulator } from './simulator';

/** Роли, у которых уже есть свой экран. Страница руководителя появится вместе со слоем показа. */
const ROLE_TABS: { id: Role; label: string }[] = [
  { id: 'courier', label: 'Курьер' },
  { id: 'curator', label: 'Куратор' },
];

/** Chrome отдаёт это событие, когда страницу можно поставить на экран «Домой». */
interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
}

let mount: HTMLElement;
let lastScreen: ScreenId = 'shift';
let lastSheet: SheetId | null = null;
let installPrompt: InstallPrompt | null = null;
/** Заявка, для которой куратор сейчас пишет причину отказа. */
let declining: string | null = null;

const isIos = (): boolean =>
  /iP(hone|ad|od)/.test(navigator.userAgent) && !(navigator as { standalone?: boolean }).standalone;

/** Телефон курьера: шапка, экран, вкладки и шторка. */
function phone(state: AppState): string {
  const screen = state.screen;
  const [title, sub] = headOf(state, screen);

  return '<div class="phone"><div class="app">'
    + '<div class="status" aria-hidden="true"><span class="num">9:41</span>'
    + '<span class="status__icons"><i></i><i></i><i></i></span></div>'
    + '<div class="appbar"><div>'
    + `<div class="appbar__title">${title}</div>`
    + `<div class="appbar__sub">${sub}</div></div>`
    + `<div class="avatar" aria-hidden="true">${state.profile.initial}</div></div>`
    + `<div class="viewport" id="viewport"><section class="screen" id="panel" role="tabpanel" `
    + `aria-labelledby="t-${screen}">${renderScreen(state, screen)}</section></div>`
    + '<p class="sr" role="status" aria-live="polite" id="announce"></p>'
    + '<nav class="tabbar" role="tablist" aria-label="Разделы приложения">'
    + TABS.map((t) => {
      const dot = t.id === 'feed' && state.unreadFeed > 0
        ? `<span class="tab__dot num" aria-label="новых событий: ${state.unreadFeed}">${Math.min(99, state.unreadFeed)}</span>`
        : '';
      return `<button class="tab" type="button" role="tab" id="t-${t.id}" `
        + `aria-selected="${t.id === screen}" aria-controls="panel" data-screen="${t.id}"`
        + `${t.id === screen ? '' : ' tabindex="-1"'}>${icon(t.icon, 1.7)}`
        + `<span>${t.label}</span>${dot}</button>`;
    }).join('')
    + '</nav>'
    + (state.sheet === 'appeal'
      ? appealSheet(disputable(state.events, scenarioById(state.scenarioId).ctx), state.appeals, state.picked,
        (index, reason) => systemFinds(scenarioById(state.scenarioId), state.events, index, reason))
      : state.sheet === 'rules' ? rulesSheet() : '')
    + '</div></div>';
}

function shell(state: AppState): string {
  const curator = state.role === 'curator';

  return '<div class="deck">'
    + '<p class="stamp">Концепт · не официальный продукт ВкусВилл'
    + '<span class="stamp__more"> · данные вымышлены</span></p>'
    + '<div class="deck__row">'
    + '<div class="profiles" role="group" aria-label="Сценарий недели">'
    + SCENARIOS.map((s) => `<button class="profile" type="button" data-scenario="${s.id}" `
      + `aria-pressed="${s.id === state.scenarioId}">${s.label}</button>`).join('')
    + '</div>'
    + '<div class="profiles" role="group" aria-label="Кто смотрит">'
    + ROLE_TABS.map((r) => `<button class="profile" type="button" data-role="${r.id}" `
      + `aria-pressed="${curator ? r.id === 'curator' : r.id === 'courier'}">${r.label}</button>`).join('')
    + '</div>'
    + (installPrompt ? `<button class="install" type="button" data-install>${icon('download', 2)}Установить</button>` : '')
    + '</div></div>'

    + '<div class="stage">'
    + (curator
      ? `<div class="phone"><div class="app"><div class="viewport"><section class="screen">${curatorCard(state.queue, state.appealStats, declining)}</section></div></div></div>`
      : phone(state))
    + renderSimulator()
    + '</div>'

    + '<p class="hint">Слева приложение, справа симулятор событий. '
    + 'Все цифры на экране движок правил считает из журнала: '
    + 'нажмите любое событие, и они пересчитаются. На знаки в «Прогрессе» можно нажать.'
    + (isIos() ? ' На iPhone страницу можно поставить на экран «Домой»: Поделиться → «На экран „Домой“».' : '')
    + '</p>';
}

function paint(state: AppState): void {
  const screen = state.screen;
  const dir = SCREENS.indexOf(screen) >= SCREENS.indexOf(lastScreen) ? '14px' : '-14px';
  lastScreen = screen;

  mount.innerHTML = shell(state);
  const panel = mount.querySelector<HTMLElement>('#panel');
  panel?.style.setProperty('--from', dir);

  // Кольца и полосы анимируются только после вставки в документ
  requestAnimationFrame(() => requestAnimationFrame(() => {
    mount.querySelectorAll('.ring, .bar').forEach((el) => el.classList.add('is-drawn'));
  }));

  const announce = mount.querySelector('#announce');
  if (announce) announce.textContent = TABS.find((t) => t.id === screen)?.label ?? '';

  // Фокус идёт за шторкой: открылась — внутрь, закрылась — обратно на кнопку,
  // которая её открыла. Иначе с клавиатуры и из скринридера шторки нет.
  if (state.sheet && state.sheet !== lastSheet) {
    mount.querySelector<HTMLElement>('.sheet')?.focus();
  } else if (!state.sheet && lastSheet) {
    const back = mount.querySelector<HTMLElement>(`[data-sheet-open="${lastSheet}"]`)
      ?? mount.querySelector<HTMLElement>('.tab[aria-selected="true"]');
    back?.focus();
  }
  lastSheet = state.sheet;
}

/** Короткое сообщение поверх телефона — для действий, которых в демо нет. */
function toast(msg: string): void {
  const app = mount.querySelector('.app');
  if (!app) return;
  app.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  app.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

function step(delta: number): void {
  const i = SCREENS.indexOf(getState().screen) + delta;
  if (i < 0 || i >= SCREENS.length) return;
  setScreen(SCREENS[i]);
}

export function start(root: HTMLElement): void {
  mount = root;

  // Все обработчики делегированы: разметка полностью пересобирается на каждый рендер
  root.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest) return;

    const sheetOpen = target.closest<HTMLElement>('[data-sheet-open]');
    if (sheetOpen?.dataset.sheetOpen) { openSheet(sheetOpen.dataset.sheetOpen as SheetId); return; }
    if (target.closest('[data-sheet-close]')) { closeSheet(); return; }

    const pick = target.closest<HTMLElement>('[data-pick]');
    if (pick) { pickDispute(Number(pick.dataset.pick)); return; }
    const reason = target.closest<HTMLElement>('[data-reason]');
    if (reason?.dataset.reason) {
      const index = Number(reason.dataset.index);
      const id = reason.dataset.reason as ExcuseId;
      // У причины «Другое» пояснение берётся из поля рядом с кнопкой
      const note = id === 'other' ? root.querySelector<HTMLTextAreaElement>(`[data-note="${index}"]`)?.value : undefined;
      if (!contest(index, id, note) && id === 'other') toast('Напиши, что случилось: без пояснения куратору нечего проверять.');
      return;
    }

    // Действия куратора
    const role = target.closest<HTMLElement>('[data-role]');
    if (role?.dataset.role) { declining = null; setRole(role.dataset.role as Role); return; }
    const approve = target.closest<HTMLElement>('[data-approve]');
    if (approve?.dataset.approve) { decideQueue(approve.dataset.approve, true); return; }
    const declineOpen = target.closest<HTMLElement>('[data-decline-open]');
    if (declineOpen) { declining = declineOpen.dataset.declineOpen || null; paint(getState()); return; }
    const template = target.closest<HTMLElement>('[data-template]');
    if (template) {
      const field = root.querySelector<HTMLTextAreaElement>(`[data-reply="${template.dataset.for}"]`);
      if (field) field.value = DECLINE_TEMPLATES[Number(template.dataset.template)] ?? '';
      return;
    }
    const declineSend = target.closest<HTMLElement>('[data-decline-send]');
    if (declineSend?.dataset.declineSend) {
      const id = declineSend.dataset.declineSend;
      const reply = root.querySelector<HTMLTextAreaElement>(`[data-reply="${id}"]`)?.value ?? '';
      if (decideQueue(id, false, reply)) declining = null;
      else toast('Отказ бывает только с письменной причиной.');
      return;
    }

    // Выходы этой недели: подтвердить, передать, отменить
    const exitConfirm = target.closest<HTMLElement>('[data-exit-confirm]');
    if (exitConfirm?.dataset.exitConfirm) { confirmExit(exitConfirm.dataset.exitConfirm); return; }
    const exitHand = target.closest<HTMLElement>('[data-exit-hand]');
    if (exitHand?.dataset.exitHand) {
      if (handExit(exitHand.dataset.exitHand)) toast('Выход видят курьеры магазина. Пока его не взяли, он остаётся за тобой.');
      return;
    }
    const exitCancel = target.closest<HTMLElement>('[data-exit-cancel]');
    if (exitCancel?.dataset.exitCancel) { askCancelExit(exitCancel.dataset.exitCancel); return; }
    if (target.closest('[data-ask-yes]')) { confirmAsk(); return; }
    if (target.closest('[data-ask-no]')) { dismissAsk(); return; }

    // Сообщение показывается, только если выход действительно отменён
    if (target.closest('[data-rest]')) {
      if (takeRest()) toast('Выход отменён бесплатно. В надёжности он не учитывается.');
      return;
    }
    const ack = target.closest<HTMLElement>('[data-ack]');
    if (ack) { ackIncident(Number(ack.dataset.ack)); return; }
    if (target.closest('[data-league]')) {
      toggleLeague();
      toast(getState().leagueOptIn
        ? 'Лига включена. Выйти можно в любой момент.'
        : 'Лига выключена. Последствий нет.');
      return;
    }
    if (target.closest('[data-install]')) { void install(); return; }

    const slot = target.closest<HTMLElement>('[data-slot]');
    if (slot?.dataset.slot) { toggleSlot(slot.dataset.slot); return; }
    const check = target.closest<HTMLElement>('[data-check]');
    if (check) { passLesson(Number(check.dataset.check)); return; }
    if (target.closest('[data-call]')) {
      toast('В демо звонки отключены. В настоящем приложении отсюда можно позвонить наставнику.');
      return;
    }

    const tab = target.closest<HTMLElement>('.tab');
    if (tab?.dataset.screen) { setScreen(tab.dataset.screen as ScreenId); return; }

    const scenario = target.closest<HTMLElement>('[data-scenario]');
    if (scenario?.dataset.scenario) { setScenario(scenario.dataset.scenario); return; }

    const badge = target.closest<HTMLElement>('.badge');
    if (badge) {
      const box = root.querySelector<HTMLElement>('[data-how-box]');
      const wasOpen = badge.getAttribute('aria-expanded') === 'true';
      root.querySelectorAll('.badge').forEach((b) => b.setAttribute('aria-expanded', 'false'));
      if (!box) return;
      if (wasOpen) { box.hidden = true; box.innerHTML = ''; return; }
      badge.setAttribute('aria-expanded', 'true');
      box.innerHTML = badge.dataset.how ?? '';
      box.hidden = false;
    }
  });

  bindSimulator(root);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeSheet(); return; }
    // Пока открыта шторка или идёт набор текста, стрелки не листают экраны
    if (getState().sheet !== null || (e.target as HTMLElement | null)?.closest?.('textarea, input')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
  });

  // Свайп по области экрана
  let x0: number | null = null;
  let y0 = 0;
  root.addEventListener('touchstart', (e) => {
    if (!(e.target as HTMLElement)?.closest?.('#viewport') || e.touches.length !== 1) { x0 = null; return; }
    x0 = e.touches[0].clientX;
    y0 = e.touches[0].clientY;
  }, { passive: true });
  root.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - x0;
    const dy = t.clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.6) step(dx < 0 ? 1 : -1);
  }, { passive: true });

  // Установка на экран «Домой»: кнопка появляется, только когда браузер готов
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e as InstallPrompt;
    paint(getState());
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    paint(getState());
  });

  subscribe(paint);
  paint(getState());
}

async function install(): Promise<void> {
  const p = installPrompt;
  if (!p) return;
  installPrompt = null;
  paint(getState());
  try { await p.prompt(); } catch { /* пользователь передумал — это нормально */ }
}
