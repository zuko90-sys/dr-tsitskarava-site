import { RULES } from '../engine/rules';
import { count } from '../engine/text';
import type { ExcuseId } from '../engine/types';
import { DECLINE_TEMPLATES } from '../state/appeals';
import { SCENARIOS } from '../state/scenarios';
import {
  ackIncident, askCancelExit, askHandExit, batch, closeSheet, confirmAsk, confirmExit, contest, decideQueue,
  dismissAsk, getState, openSheet, passLesson, pickDispute, setRole, setScenario, setScreen, subscribe,
  takeRest, toggleLeague, toggleSlot,
  type AppState, type Role, type ScreenId, type SheetId,
} from '../state/store';
import { curatorCard, esc } from './components';
import { icon } from './icons';
import {
  SECTIONS, TABS, freshUi, headOf, inSection, nowLabel, renderReminder, renderScreen, renderSheet,
  screenName, sheetKey, tabOf, type Ui,
} from './screens';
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
let installPrompt: InstallPrompt | null = null;
/** Заявка, для которой куратор сейчас пишет причину отказа. */
let declining: string | null = null;

/** Мелкое состояние экрана телефона. Сбрасывается вместе со сценарием. */
let ui: Ui = freshUi();
let uiFor = '';

/** Что было на экране при прошлой отрисовке: от этого зависит, что сохранять. */
let last: { screen: ScreenId | null; sheet: string | null; opener: string | null } = { screen: null, sheet: null, opener: null };

const isIos = (): boolean =>
  /iP(hone|ad|od)/.test(navigator.userAgent) && !(navigator as { standalone?: boolean }).standalone;

/** Телефон курьера: строка состояния, шапка, сегменты раздела, экран, нижняя панель и шторка. */
function phone(state: AppState): string {
  const screen = state.screen;
  const head = headOf(state);
  const section = inSection(screen);
  const tab = tabOf(screen);
  const unread = state.unreadFeed;
  const dot = (label: string): string => (unread > 0
    ? `<span class="tab__dot num" aria-label="${label}: ${unread}">${Math.min(99, unread)}</span>` : '');

  return '<div class="phone"><div class="app">'
    + `<div class="status"><span class="num">${esc(nowLabel(state))}</span>`
    + '<span class="status__tag">концепт · данные вымышлены</span></div>'

    + '<header class="appbar">'
    + (head.back
      ? `<button class="appbar__back" type="button" data-screen="${head.back}" aria-label="Назад в профиль">${icon('back', 2.2)}</button>`
      : '')
    + `<div class="appbar__text"><h2 class="appbar__title">${esc(head.title)}</h2>`
    + `<p class="appbar__sub">${esc(head.sub)}</p></div>`
    + `<div class="avatar" aria-hidden="true">${esc(state.profile.initial)}</div></header>`

    + (section
      ? '<div class="segs" role="tablist" aria-label="Мой прогресс">'
        + SECTIONS.map((x) => `<button class="seg" type="button" role="tab" id="seg-${x.id}" data-screen="${x.id}" `
          + `aria-selected="${x.id === screen}" aria-controls="panel"${x.id === screen ? '' : ' tabindex="-1"'}>`
          + `${x.label}${x.id === 'feed' ? dot('новых событий') : ''}</button>`).join('')
        + '</div>'
      : '')

    + renderReminder(state)

    + '<div class="viewport" id="viewport">'
    + `<div class="screen" id="panel"${section ? ` role="tabpanel" aria-labelledby="seg-${screen}"` : ''}>`
    + renderScreen(state, ui)
    + '</div></div>'
    + '<p class="sr" role="status" aria-live="polite" id="announce"></p>'

    + '<nav class="tabbar" aria-label="Разделы приложения">'
    + TABS.map((t) => `<button class="tab" type="button" data-screen="${t.id}"${t.id === tab ? ' aria-current="page"' : ''}>`
      + `${icon(t.icon, 1.8)}<span>${t.label}</span>${t.id === 'profile' && !section ? dot('новых событий в «Моём прогрессе»') : ''}</button>`).join('')
    + '</nav>'
    + renderSheet(state)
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
      ? `<div class="phone"><div class="app"><div class="viewport viewport--solo"><div class="screen">${curatorCard(state.queue, state.appealStats, declining)}</div></div></div></div>`
      : phone(state))
    + renderSimulator()
    + '</div>'

    + '<p class="hint">Слева приложение, справа симулятор событий. '
    + 'Все цифры на экране движок правил считает из журнала: '
    + 'нажмите любое событие, и они пересчитаются. На знаки в «Прогрессе» можно нажать.'
    + (isIos() ? ' На iPhone страницу можно поставить на экран «Домой»: Поделиться → «На экран „Домой“».' : '')
    + '</p>';
}

/** По чему найти тот же элемент после перерисовки: тег и его data-атрибуты. */
function selectorOf(el: Element | null): string | null {
  if (!(el instanceof HTMLElement) || !mount.contains(el)) return null;
  const data = Object.entries(el.dataset)
    .map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(v ?? '')}"]`).join('');
  return data ? `${el.tagName.toLowerCase()}${data}` : null;
}

/**
 * Перерисовка. Разметка собирается заново, но то, что человек видит, остаётся
 * на месте: прокрутка экрана и шторки, фокус клавиатуры. Экран въезжает,
 * а кольцо и полосы рисуются с нуля только при смене экрана.
 */
function paint(state: AppState): void {
  if (uiFor !== state.scenarioId) { ui = freshUi(); uiFor = state.scenarioId; }

  const screen = state.role === 'courier' ? state.screen : null;
  const sheet = state.role === 'courier' ? sheetKey(state) : null;
  const sameScreen = screen !== null && screen === last.screen;
  const sameSheet = sheet !== null && sheet === last.sheet;
  const scroll = sameScreen ? mount.querySelector('#viewport')?.scrollTop ?? 0 : 0;
  const sheetScroll = sameSheet ? mount.querySelector('.sheet__body')?.scrollTop ?? 0 : 0;
  const focused = selectorOf(document.activeElement);
  // Шторка открывается: запоминаем, откуда, чтобы вернуть туда фокус
  if (sheet !== null && last.sheet === null) last.opener = focused;

  mount.innerHTML = shell(state);

  const panel = mount.querySelector<HTMLElement>('#panel');
  const viewport = mount.querySelector<HTMLElement>('#viewport');
  if (sameScreen) {
    panel?.classList.add('is-still');
    mount.querySelectorAll('.ring, .bar').forEach((el) => el.classList.add('is-drawn', 'is-still'));
    if (viewport) viewport.scrollTop = scroll;
  } else {
    // Кольца и полосы анимируются только после вставки в документ
    requestAnimationFrame(() => requestAnimationFrame(() => {
      mount.querySelectorAll('.ring, .bar').forEach((el) => el.classList.add('is-drawn'));
    }));
    const announce = mount.querySelector('#announce');
    if (announce && screen) announce.textContent = screenName(screen);
  }

  const sheetEl = mount.querySelector<HTMLElement>('.sheet');
  if (sheetEl && sameSheet) {
    sheetEl.classList.add('is-still');
    mount.querySelector('.sheet-back')?.classList.add('is-still');
    const body = sheetEl.querySelector<HTMLElement>('.sheet__body');
    if (body) body.scrollTop = sheetScroll;
  }

  // Фокус идёт за шторкой: открылась — внутрь, закрылась — обратно на кнопку,
  // которая её открыла. В остальных случаях он остаётся на том же элементе.
  const again = focused ? mount.querySelector<HTMLElement>(focused) : null;
  if (sheetEl && !sameSheet) {
    sheetEl.focus({ preventScroll: true });
  } else if (!sheetEl && last.sheet !== null) {
    const opener = last.opener ? mount.querySelector<HTMLElement>(last.opener) : null;
    (opener ?? mount.querySelector<HTMLElement>('.tab[aria-current="page"]'))?.focus({ preventScroll: true });
    last.opener = null;
  } else if (again) {
    again.focus({ preventScroll: true });
  }

  last = { screen, sheet, opener: last.opener };
}

/** Короткое сообщение поверх экрана приложения: что сейчас произошло. */
function toast(msg: string): void {
  const app = mount.querySelector('.app');
  if (!app) return;
  app.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  app.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

/** Перейти к соседнему сегменту раздела «Мой прогресс». */
function stepSection(delta: number): boolean {
  const i = SECTIONS.findIndex((x) => x.id === getState().screen);
  const next = SECTIONS[i + delta];
  if (i === -1 || !next) return false;
  setScreen(next.id);
  return true;
}

/** Закрыть то, что сейчас поверх экрана: вопрос о выходе или шторку. */
function closeTop(): void {
  if (getState().ask) dismissAsk();
  else closeSheet();
}

/** Что сказать курьеру после заявки: подтверждено сразу, принято правилом или ушло куратору. */
function contestToast(index: number): string {
  const appeal = getState().appeals.find((a) => a.index === index);
  if (appeal?.by === 'system') return 'Подтверждено. Событие больше не учитывается.';
  if (appeal?.by === 'rule') {
    return `Принято, справка не нужна. Планирование новых выходов приостановлено на ${count(RULES.reliability.sickHoldDays, 'день', 'дня', 'дней')}.`;
  }
  return 'Заявка передана куратору. Пока ответа нет, событие учитывается как раньше.';
}

export function start(root: HTMLElement): void {
  mount = root;

  // Все обработчики делегированы: разметка полностью пересобирается на каждый рендер
  root.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest) return;

    const sheetOpen = target.closest<HTMLElement>('[data-sheet-open]');
    if (sheetOpen?.dataset.sheetOpen) { openSheet(sheetOpen.dataset.sheetOpen as SheetId); return; }
    if (target.closest('[data-sheet-close]')) { closeTop(); return; }

    // Спорная строка в «Событиях»: шторка открывается сразу на этом событии
    const dispute = target.closest<HTMLElement>('[data-dispute]');
    if (dispute) {
      const index = Number(dispute.dataset.dispute);
      batch(() => { openSheet('appeal'); pickDispute(index); });
      return;
    }
    const pick = target.closest<HTMLElement>('[data-pick]');
    if (pick) { pickDispute(Number(pick.dataset.pick)); return; }
    const reason = target.closest<HTMLElement>('[data-reason]');
    if (reason?.dataset.reason) {
      const index = Number(reason.dataset.index);
      const id = reason.dataset.reason as ExcuseId;
      // У причины «Другое» пояснение берётся из поля рядом с кнопкой
      const note = id === 'other' ? root.querySelector<HTMLTextAreaElement>(`[data-note="${index}"]`)?.value : undefined;
      if (contest(index, id, note)) toast(contestToast(index));
      else if (id === 'other') toast('Напиши, что случилось. Без пояснения куратору нечего проверять.');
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

    // Выходы этой недели: подтвердить сразу, передать и отменить — после вопроса
    const exitConfirm = target.closest<HTMLElement>('[data-exit-confirm]');
    if (exitConfirm?.dataset.exitConfirm) {
      if (confirmExit(exitConfirm.dataset.exitConfirm)) toast('Выход подтверждён.');
      return;
    }
    const exitHand = target.closest<HTMLElement>('[data-exit-hand]');
    if (exitHand?.dataset.exitHand) { askHandExit(exitHand.dataset.exitHand); return; }
    const exitCancel = target.closest<HTMLElement>('[data-exit-cancel]');
    if (exitCancel?.dataset.exitCancel) { askCancelExit(exitCancel.dataset.exitCancel); return; }
    if (target.closest('[data-ask-yes]')) {
      const ask = getState().ask;
      if (confirmAsk() && ask?.kind === 'hand') toast('Выход видят курьеры магазина. Пока его не взяли, он остаётся за тобой.');
      return;
    }
    if (target.closest('[data-ask-no]')) { dismissAsk(); return; }

    // Сообщение показывается, только если выход действительно отменён
    if (target.closest('[data-rest]')) {
      if (takeRest()) toast('Выход отменён бесплатно. В надёжности он не учитывается.');
      return;
    }
    const ack = target.closest<HTMLElement>('[data-ack]');
    if (ack) { ackIncident(Number(ack.dataset.ack)); return; }
    if (target.closest('[data-league]')) {
      if (toggleLeague()) {
        toast(getState().leagueOptIn
          ? 'Лига включена. Выйти можно в любой момент.'
          : 'Лига выключена. Включить снова можно в любой момент.');
      }
      return;
    }
    if (target.closest('[data-install]')) { void install(); return; }

    const slot = target.closest<HTMLElement>('[data-slot]');
    if (slot?.dataset.slot) {
      if (toggleSlot(slot.dataset.slot)) toast('Выход запланирован.');
      return;
    }
    const check = target.closest<HTMLElement>('[data-check]');
    if (check) {
      if (passLesson(Number(check.dataset.check))) toast('Урок пройден. Он записан в «Событиях».');
      return;
    }
    if (target.closest('[data-call]')) {
      toast('В концепте звонки отключены. В приложении отсюда можно позвонить наставнику.');
      return;
    }

    // Мелкое состояние экрана: сводка, вся неделя событий, отметка дорожки, знак
    const toggle = target.closest<HTMLElement>('[data-ui]');
    if (toggle) {
      if (toggle.dataset.ui === 'summary') ui.summary = !ui.summary;
      if (toggle.dataset.ui === 'feed') ui.feedAll = true;
      paint(getState());
      return;
    }
    const markBtn = target.closest<HTMLElement>('[data-mark]');
    if (markBtn) { ui.mark = Number(markBtn.dataset.mark); paint(getState()); return; }
    const badge = target.closest<HTMLElement>('[data-badge]');
    if (badge?.dataset.badge) {
      ui.badge = ui.badge === badge.dataset.badge ? null : badge.dataset.badge;
      paint(getState());
      if (ui.badge) mount.querySelector('.badge__how')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }

    const go = target.closest<HTMLElement>('[data-screen]');
    if (go?.dataset.screen) { setScreen(go.dataset.screen as ScreenId); return; }

    const scenario = target.closest<HTMLElement>('[data-scenario]');
    if (scenario?.dataset.scenario) { setScenario(scenario.dataset.scenario); }
  });

  bindSimulator(root);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeTop(); return; }
    // Стрелки листают сегменты раздела, только когда фокус стоит на одном из них
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (!(e.target as HTMLElement | null)?.closest?.('.segs')) return;
    if (e.key === 'ArrowRight' && stepSection(1)) e.preventDefault();
    else if (e.key === 'ArrowLeft' && stepSection(-1)) e.preventDefault();
  });

  // Свайп по области экрана листает сегменты раздела «Мой прогресс»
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
    if (getState().sheet === null && getState().ask === null
      && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.6) stepSection(dx < 0 ? 1 : -1);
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
