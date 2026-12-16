import { RULES } from '../engine/rules';
import { count } from '../engine/text';
import type { ExcuseId } from '../engine/types';
import {
  ackIncident, askCancelExit, askHandExit, batch, closeSheet, confirmAsk, confirmExit, contest,
  dismissAsk, getState, logFull, openSheet, passLesson, pickDispute, setScreen, subscribe,
  takeRest, toggleLeague, toggleSlot,
  type AppState, type ScreenId, type SheetId,
} from '../state/store';
import { esc } from './components';
import { bindCurator } from './curator';
import { icon } from './icons';
import { announce, clearToast, installLive, placeToast, toast } from './live';
import { bindPresenter, collapsePanel, page, settle, type Host } from './presenter';
import {
  SECTIONS, TABS, freshUi, headOf, inSection, nowLabel, renderReminder, renderScreen, renderSheet,
  screenName, sheetKey, tabOf, type Ui,
} from './screens';
import { bindSimulator } from './simulator';
import { typeset } from './typo';

/**
 * Приложение: телефон курьера и общая перерисовка страницы. Всё, что вокруг
 * телефона (шапка, роли, панель показа, страницы куратора и руководителя),
 * собирает слой показа: presenter.ts.
 */

/** Chrome отдаёт это событие, когда страницу можно поставить на экран «Домой». */
interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
}

let mount: HTMLElement;
let installPrompt: InstallPrompt | null = null;
/** Сколько раз страница перерисована: по счётчику видно, вызвало ли действие перерисовку. */
let paints = 0;

/** Мелкое состояние экрана телефона. Сбрасывается вместе со сценарием. */
let ui: Ui = freshUi();
let uiFor = '';

/** Элемент в фокусе: как найти его после перерисовки и куда встать, если его больше нет. */
interface FocusKey {
  key: string | null;
  anchors: string[];
}

/** Что было на экране при прошлой отрисовке: от этого зависит, что сохранять. */
let last: { screen: ScreenId | null; sheet: string | null; opener: FocusKey | null; reminder: string | null } = {
  screen: null, sheet: null, opener: null, reminder: null,
};

const calm = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

    + '<nav class="tabbar" aria-label="Разделы приложения">'
    + TABS.map((t) => `<button class="tab" type="button" data-screen="${t.id}"${t.id === tab ? ' aria-current="page"' : ''}>`
      + `${icon(t.icon, 1.8)}<span>${t.label}</span>${t.id === 'profile' && !section ? dot('новых событий в «Моём прогрессе»') : ''}</button>`).join('')
    + '</nav>'
    + renderSheet(state)
    + '</div></div>';
}

/** Поля, текст которых живёт только в разметке: пояснение к заявке и причина отказа. */
const DRAFTS = 'textarea[data-note], textarea[data-reply]';

/** По чему найти тот же элемент после перерисовки: тег и его data-атрибуты, а без них id. */
function selectorOf(el: Element | null): string | null {
  if (!(el instanceof HTMLElement) || !mount.contains(el)) return null;
  const data = Object.entries(el.dataset)
    .map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(v ?? '')}"]`).join('');
  if (data) return `${el.tagName.toLowerCase()}${data}`;
  return el.id ? `#${CSS.escape(el.id)}` : null;
}

/** Области, внутри которых фокус остаётся, когда его кнопка исчезла: шторка, экран, панель показа, страница роли. */
const SCOPES = ['.sheet', '#panel', '.panel__body', 'main'];

/** Запасные места для фокуса: карточка, в которой стоял элемент, и область вокруг неё. */
function focusKey(el: Element | null): FocusKey {
  const key = selectorOf(el);
  if (!(el instanceof HTMLElement) || !mount.contains(el)) return { key, anchors: [] };
  const anchors: string[] = [];
  const card = el.parentElement?.closest<HTMLElement>('[data-card]');
  if (card) anchors.push(`[data-card="${CSS.escape(card.dataset.card ?? '')}"]`);
  const scope = SCOPES.find((q) => el.closest(q));
  if (scope) anchors.push(scope);
  return { key, anchors };
}

/** Одна и та же кнопка может стоять в разметке дважды (панель и карточка для телефона): нужна видимая. */
const shown = (query: string): HTMLElement | null =>
  [...mount.querySelectorAll<HTMLElement>(query)].find((el) => el.getClientRects().length > 0) ?? null;

const isOff = (el: HTMLElement): boolean => el instanceof HTMLButtonElement && el.disabled;

/**
 * Вернуть фокус после перерисовки. Тот же элемент, если он остался. Если кнопка
 * выключилась, соседняя включённая. Если её больше нет, карточка или область,
 * где она стояла: следующий Tab продолжит с того же места.
 */
function refocus(at: FocusKey): boolean {
  const same = at.key ? shown(at.key) : null;
  if (same && !isOff(same)) { same.focus({ preventScroll: true }); return true; }
  if (same?.parentElement) {
    const row = [...same.parentElement.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.tagName === same.tagName);
    const from = row.indexOf(same);
    const next = [...row.slice(from + 1), ...row.slice(0, from).reverse()].find((el) => !isOff(el));
    if (next) { next.focus({ preventScroll: true }); return true; }
  }
  for (const query of at.anchors) {
    const el = shown(query);
    if (!el) continue;
    // Карточка и область сами в обход по Tab не входят: фокус на них ставится только отсюда
    if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
    el.focus({ preventScroll: true });
    return true;
  }
  return false;
}

/** Прокрутить область так, чтобы элемент был виден целиком. Страница при этом не двигается. */
function reveal(el: HTMLElement | null, scope: HTMLElement | null): void {
  if (!el || !scope) return;
  const box = scope.getBoundingClientRect();
  const at = el.getBoundingClientRect();
  const pad = 10;
  const up = at.top - pad - box.top;
  const down = at.bottom + pad - box.bottom;
  // Элемент выше окна области: к его началу. Ниже: настолько, чтобы показать конец, но не увести начало
  const delta = up < 0 ? up : down > 0 ? Math.min(down, up) : 0;
  if (delta !== 0) scope.scrollBy({ top: delta, behavior: calm() ? 'auto' : 'smooth' });
}

/**
 * Перерисовка. Разметка собирается заново, но то, что человек видит, остаётся
 * на месте: прокрутка экрана и шторки, фокус клавиатуры. Экран въезжает,
 * а кольцо и полосы рисуются с нуля только при смене экрана.
 */
function paint(state: AppState): void {
  paints++;
  if (uiFor !== state.scenarioId) { ui = freshUi(); uiFor = state.scenarioId; }

  const screen = state.role === 'courier' ? state.screen : null;
  const sheet = state.role === 'courier' ? sheetKey(state) : null;
  const sameScreen = screen !== null && screen === last.screen;
  const sameSheet = sheet !== null && sheet === last.sheet;
  const scroll = sameScreen ? mount.querySelector('#viewport')?.scrollTop ?? 0 : 0;
  const sheetScroll = sameSheet ? mount.querySelector('.sheet__body')?.scrollTop ?? 0 : 0;
  const focused = focusKey(document.activeElement);
  // Шторка открывается: запоминаем, откуда, чтобы вернуть туда фокус
  if (sheet !== null && last.sheet === null) last.opener = focused;
  // Сообщение о прошлом действии не должно закрывать кнопки новой шторки или страницы другой роли
  if ((sheet !== null && sheet !== last.sheet) || (screen === null && last.screen !== null)) clearToast();
  // Прокрутка панелей слоя показа и недописанный текст в полях
  const kept = new Map<string, number>();
  mount.querySelectorAll<HTMLElement>('[data-keep]').forEach((el) => kept.set(el.dataset.keep ?? '', el.scrollTop));
  const drafts = new Map<string, string>();
  mount.querySelectorAll<HTMLTextAreaElement>(DRAFTS).forEach((el) => {
    const key = selectorOf(el);
    if (key && el.value) drafts.set(key, el.value);
  });

  mount.innerHTML = page(state, state.role === 'courier' ? phone(state) : '', {
    install: installPrompt !== null,
    ios: isIos(),
  });
  typeset(mount);

  mount.querySelectorAll<HTMLElement>('[data-keep]').forEach((el) => {
    const top = kept.get(el.dataset.keep ?? '');
    if (top) el.scrollTop = top;
  });
  drafts.forEach((value, key) => {
    const field = mount.querySelector<HTMLTextAreaElement>(key);
    if (field) field.value = value;
  });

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
    // Название нового экрана для скринридера; при первой отрисовке страницы оно не нужно
    if (screen && paints > 1) announce(screenName(screen));
  }

  const sheetEl = mount.querySelector<HTMLElement>('.sheet');
  if (sheetEl && sameSheet) {
    sheetEl.classList.add('is-still');
    mount.querySelector('.sheet-back')?.classList.add('is-still');
    const body = sheetEl.querySelector<HTMLElement>('.sheet__body');
    if (body) body.scrollTop = sheetScroll;
  }

  // Пока открыта шторка, всё под ней выключено: ни мышью, ни клавишей Tab туда не попасть
  mount.querySelectorAll<HTMLElement>('.app > :not(.sheet):not(.sheet-back)').forEach((el) => { el.inert = sheetEl !== null; });

  // Фокус идёт за шторкой: открылась — внутрь, закрылась — обратно на кнопку,
  // которая её открыла. В остальных случаях он остаётся на том же элементе.
  if (sheetEl && !sameSheet) {
    sheetEl.focus({ preventScroll: true });
  } else if (!sheetEl && last.sheet !== null) {
    if (!last.opener || !refocus(last.opener)) mount.querySelector<HTMLElement>('.tab[aria-current="page"]')?.focus({ preventScroll: true });
    last.opener = null;
  } else {
    refocus(focused);
  }

  // Новое напоминание о выходе объявляется: оно появляется без действия курьера
  const reminder = state.role === 'courier' && state.reminder ? `${state.reminder.kind}:${state.reminder.exit.at}` : null;
  if (reminder !== null && reminder !== last.reminder && paints > 1) {
    const text = mount.querySelector('.remind__t')?.textContent ?? mount.querySelector('[data-card="next-exit"] .card__label')?.textContent;
    if (text) announce(text);
  }

  last = { screen, sheet, opener: last.opener, reminder };
  settle(mount, sameScreen);
  placeToast();
}

/** Действия слоя показа: после них страница перерисовывается один раз, даже если хранилище промолчало. */
const host: Host = {
  act(fn) {
    const before = paints;
    batch(fn);
    if (paints === before) paint(getState());
  },
};

/** Перейти к соседнему сегменту раздела «Мой прогресс». */
function stepSection(delta: number): boolean {
  const i = SECTIONS.findIndex((x) => x.id === getState().screen);
  const next = SECTIONS[i + delta];
  if (i === -1 || !next) return false;
  setScreen(next.id);
  return true;
}

/** Событие в шторке раскрыто: список причин виден целиком, фокус на первой причине. */
function showOpenDispute(): void {
  const open = mount.querySelector<HTMLElement>('.dispute--open');
  if (!open) return;
  open.querySelector<HTMLElement>('button.reason, textarea')?.focus({ preventScroll: true });
  reveal(open, mount.querySelector<HTMLElement>('.sheet__body'));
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
    // У курьера партнёра и штатного планирования нет, поэтому о паузе им не говорят
    if (getState().category !== 'self') return 'Принято, справка не нужна.';
    return `Принято, справка не нужна. Новые выходы не планируются ${count(RULES.reliability.sickHoldDays, 'день', 'дня', 'дней')} со дня пропуска.`;
  }
  return 'Заявка у куратора. До ответа событие учитывается как раньше.';
}

/** Кнопки телефона, которые меняют журнал показа. */
const ACTIONS = '[data-reason], [data-exit-confirm], [data-ask-yes], [data-rest], [data-ack], [data-league], [data-slot], [data-check]';

export function start(root: HTMLElement): void {
  mount = root;

  // Все обработчики делегированы: разметка полностью пересобирается на каждый рендер
  root.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest) return;

    const sheetOpen = target.closest<HTMLElement>('[data-sheet-open]');
    if (sheetOpen?.dataset.sheetOpen) { openSheet(sheetOpen.dataset.sheetOpen as SheetId); return; }
    if (target.closest('[data-sheet-close]')) { closeTop(); return; }

    // Журнал показа заполнен: действие не выполнится, и об этом нужно сказать
    if (logFull() && target.closest(ACTIONS)) { toast('Слишком много действий. Сбрось сценарий.'); return; }

    // Спорная строка в «Событиях»: шторка открывается сразу на этом событии
    const dispute = target.closest<HTMLElement>('[data-dispute]');
    if (dispute) {
      const index = Number(dispute.dataset.dispute);
      batch(() => { openSheet('appeal'); pickDispute(index); });
      showOpenDispute();
      return;
    }
    const pick = target.closest<HTMLElement>('[data-pick]');
    if (pick) {
      const index = Number(pick.dataset.pick);
      pickDispute(index);
      if (getState().picked === index) showOpenDispute();
      return;
    }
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
      const late = ask?.kind === 'cancel' && getState().exits.find((x) => x.at === ask.at)?.cancel === 'late';
      if (!confirmAsk()) return;
      if (ask?.kind === 'hand') toast('Выход передаётся. Пока его не взяли, он остаётся за тобой.');
      else if (ask?.kind === 'cancel') {
        toast(late ? 'Выход отменён позже срока. В надёжности это половина пропуска.' : 'Выход отменён. В надёжности он не учитывается.');
      }
      return;
    }
    if (target.closest('[data-ask-no]')) { dismissAsk(); return; }

    // Сообщение показывается, только если выход действительно отменён
    if (target.closest('[data-rest]')) {
      if (takeRest()) toast('Выход отменён. В надёжности он не учитывается.');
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
      toast('В концепте звонки отключены. В приложении это звонок наставнику.');
      return;
    }

    // Мелкое состояние экрана: сводка, вся неделя событий, отметка дорожки, знак
    const toggle = target.closest<HTMLElement>('[data-ui]');
    if (toggle) {
      if (toggle.dataset.ui === 'summary') ui.summary = !ui.summary;
      if (toggle.dataset.ui === 'feed') {
        // Кнопка «Вся неделя» после нажатия исчезает: фокус переходит на первый из открывшихся дней
        const before = mount.querySelectorAll('#panel .feed').length;
        ui.feedAll = true;
        paint(getState());
        const day = mount.querySelectorAll<HTMLElement>('#panel .feed')[before]?.closest<HTMLElement>('.card');
        if (day) { day.tabIndex = -1; day.focus({ preventScroll: true }); }
        return;
      }
      paint(getState());
      return;
    }
    const markBtn = target.closest<HTMLElement>('[data-mark]');
    if (markBtn) { ui.mark = Number(markBtn.dataset.mark); paint(getState()); return; }
    const badge = target.closest<HTMLElement>('[data-badge]');
    if (badge?.dataset.badge) {
      ui.badge = ui.badge === badge.dataset.badge ? null : badge.dataset.badge;
      paint(getState());
      // Пояснение стоит под сеткой знаков и на телефоне оказывается ниже края экрана
      if (ui.badge) {
        const how = mount.querySelector<HTMLElement>('.badge__how:not([hidden])');
        reveal(how, mount.querySelector<HTMLElement>('#viewport'));
        if (how?.textContent) announce(how.textContent);
      }
      return;
    }

    const go = target.closest<HTMLElement>('[data-screen]');
    if (go?.dataset.screen) setScreen(go.dataset.screen as ScreenId);
  });

  bindPresenter(root, host);
  bindCurator(root, host);
  bindSimulator(root);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      // Сначала закрывается то, что открыто в приложении, и только потом панель показа
      const s = getState();
      if (s.ask !== null || s.sheet !== null) closeTop();
      else collapsePanel();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const at = document.activeElement as HTMLElement | null;

    // Шторка удерживает фокус: Tab с последней кнопки ведёт на первую, Shift+Tab с первой — на последнюю
    if (e.key === 'Tab') {
      const sheet = mount.querySelector<HTMLElement>('.sheet');
      if (!sheet || !at || !sheet.contains(at)) return;
      const items = [...sheet.querySelectorAll<HTMLElement>('button, textarea, a[href], [tabindex="0"]')]
        .filter((el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0);
      const first = items[0];
      const end = items[items.length - 1];
      if (!first || !end) { e.preventDefault(); return; }
      if (e.shiftKey && (at === first || at === sheet)) { end.focus(); e.preventDefault(); }
      else if (!e.shiftKey && at === end) { first.focus(); e.preventDefault(); }
      return;
    }

    // Стрелки, Home и End листают вкладки, когда фокус стоит на одной из них:
    // сегменты раздела, отметки первых смен, вкладки панели показа
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0 && e.key !== 'Home' && e.key !== 'End') return;
    const tab = at?.closest<HTMLElement>('[role="tab"]');
    const tabs = tab ? [...(tab.closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])] : [];
    if (!tab || tabs.length === 0) return;
    const next = e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs[tabs.length - 1] : tabs[tabs.indexOf(tab) + step];
    if (!next || next === tab) return;
    e.preventDefault();
    const key = selectorOf(next);
    next.click();
    if (key) shown(key)?.focus({ preventScroll: true });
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

  installLive();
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
