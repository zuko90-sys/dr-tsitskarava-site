import { count } from '../engine/text';
import { SCENARIOS } from '../state/scenarios';
import {
  CATEGORIES, ROLES, closeSheet, getState, openSheet, setCategory, setPanel, setRole, setScenario, setScreen,
  type AppState, type Category, type PanelTab, type Role, type ScreenId, type SheetId,
} from '../state/store';
import { CATEGORY_NAME, esc } from './components';
import { curatorPage } from './curator';
import { icon } from './icons';
import { managerPage } from './manager';
import { eventsTab } from './simulator';
import { TOUR, fileDemoClaim, openAppealDemo, openSpot, type Step, type Target } from './tour';

/**
 * Слой показа: всё, что на странице вокруг телефона. Шапка с пометкой концепта,
 * переключатель роли, переключатели сценария и категории курьера, панель
 * с вкладками «Что посмотреть» и «События», страницы куратора и руководителя.
 *
 * На ноутбуке панель стоит рядом с телефоном и прокручивается внутри себя.
 * На телефоне та же панель закреплена внизу: свёрнута до двух вкладок и
 * раскрывается шторкой, а экран приложения сжимается до оставшейся высоты.
 */

/** Что слой показа просит у приложения. */
export interface Host {
  /** Выполнить действия и перерисовать страницу один раз, даже если состояние не изменилось. */
  act: (fn: () => void) => void;
}

/** Сколько минут занимает маршрут показа. */
const TOUR_MINUTES = 3;

/** Сколько миллисекунд держится подсветка карточки. Совпадает с длиной анимации .is-lit. */
const LIT_MS = 2600;

const ROLE: Record<Role, { name: string; sub: string }> = {
  courier: { name: 'Курьер', sub: 'приложение' },
  curator: { name: 'Куратор', sub: 'заявки магазина' },
  manager: { name: 'Руководитель', sub: 'цели и пилот' },
};

let host: Host;

/** Карточка-вступление на телефоне. null: раскрыта, пока маршрут не начат. */
let introOpen: boolean | null = null;
/** Панель на телефоне раскрыта шторкой. На ноутбуке она раскрыта всегда. */
let dockOpen = false;
/** Какое место текущего шага показано последним. */
let spotAt = 0;
/** После перерисовки прокрутить страницу к экрану приложения. */
let toPhone = false;
/** После перерисовки прокрутить панель так, чтобы открытый шаг был виден целиком. */
let toStep = false;

interface Lit {
  query: string;
  inSheet: boolean;
  since: number;
  /** Экран уже прокручен к карточке. */
  placed: boolean;
}
let lit: Lit | null = null;

const narrow = (): boolean => window.matchMedia('(max-width: 719px)').matches;
/** Окно ниже телефона (см. стили): страница прокручивается, и телефон может стоять за краем окна. */
const low = (): boolean => window.matchMedia('(max-height: 759.98px)').matches;
const calm = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Запомнить, что подсветить после перерисовки. */
function light(target: Target | null): void {
  const query = target?.card ? `[data-card="${CSS.escape(target.card)}"]` : target?.cls ? `.${target.cls}` : null;
  lit = target && query ? { query, inSheet: target.inSheet, since: performance.now(), placed: false } : null;
}

/* ─────────────────────────── ШАПКА ─────────────────────────── */

function top(state: AppState, install: boolean): string {
  return '<header class="top">'
    + '<div class="top__line">'
    + '<p class="stamp"><span>Концепт · не официальный продукт ВкусВилл · данные вымышлены</span></p>'
    + (install ? `<button class="install" type="button" data-install>${icon('download', 2)}Установить</button>` : '')
    + '<div class="roles"><span class="roles__cap" id="roles-cap">Кто смотрит</span>'
    + '<div class="roles__row" role="group" aria-labelledby="roles-cap">'
    + ROLES.map((r) => `<button class="role" type="button" data-role="${r}" aria-pressed="${r === state.role}">`
      + `<b>${ROLE[r].name}</b><span>${ROLE[r].sub}</span></button>`).join('')
    + '</div></div>'
    + '</div>'
    + '<h1 class="top__title">Мотивация курьера: концепт раздела для курьерского приложения</h1>'
    + '<p class="top__lead">Помогает удержать новичков, сократить пропуски выходов и замечания к заказам. '
    + 'Скорость и число заказов за смену не поощряет.</p>'
    + '</header>';
}

/* ─────────────────────────── ПЕРЕКЛЮЧАТЕЛИ НАД ТЕЛЕФОНОМ ─────────────────────────── */

function pick(caption: string, attr: string, items: { id: string; label: string }[], current: string): string {
  return `<div class="pick"><span class="pick__cap" id="pick-${attr}">${esc(caption)}</span>`
    + `<div class="pick__row" role="group" aria-labelledby="pick-${attr}">`
    + items.map((x) => `<button class="pick__b" type="button" data-${attr}="${esc(x.id)}" `
      + `aria-pressed="${x.id === current}">${esc(x.label)}</button>`).join('')
    + '</div></div>';
}

function controls(state: AppState): string {
  return '<div class="controls">'
    + pick('Сценарий', 'scenario', SCENARIOS.map((s) => ({ id: s.id, label: s.label })), state.scenarioId)
    + pick('Категория курьера', 'category', CATEGORIES.map((c) => ({ id: c, label: CATEGORY_NAME[c] })), state.category)
    + '</div>';
}

/* ─────────────────────────── МАРШРУТ ПОКАЗА ─────────────────────────── */

const src = '<span class="src">из отчёта</span>';

/** Номер шага, цель и название: общая шапка шага для панели и для карточки-вступления. */
function stepHead(s: Step, i: number, at: number | null): string {
  const done = at !== null && i < at;
  return `<span class="step__n num">${done ? icon('check', 2.8) : i + 1}</span>`
    + `<span class="step__t">${esc(s.title)}</span>`
    + `<span class="step__goal">${esc(s.goal)}</span>`;
}

function stepItem(s: Step, i: number, at: number | null): string {
  const on = i === at;
  const last = i === TOUR.length - 1;
  const body = !on ? '' : `<p class="step__see">${esc(s.see)}</p>`
    + (s.absent
      ? `<ul class="step__absent">${s.absent.map((a) => `<li><b>${esc(a.what)}</b> ${esc(a.why)} ${src}</li>`).join('')}</ul>`
      : '')
    + (s.try
      ? `<p class="step__try"><b>Попробуйте.</b> ${esc(s.try)}`
        + `${s.tryInEvents ? ' <button class="linkish" type="button" data-panel="events">Открыть «События»</button>' : ''}</p>`
      : '')
    + (s.quickClaim ? '<p class="step__try"><button class="btn" type="button" data-demo-quick>Подать заявку за курьера и открыть куратора</button></p>' : '')
    + '<div class="step__spots"><span class="step__cap">Показать:</span>'
    + s.spots.map((x, j) => `<button class="spot" type="button" data-spot="${i}:${j}"`
      + `${j === spotAt ? ' aria-current="true"' : ''}>${esc(x.label)}</button>`).join('')
    + '</div>';
  const nav = !on ? '' : '<div class="step__nav">'
    + (i > 0 ? `<button class="btn" type="button" data-step="${i - 1}">Назад</button>` : '')
    + (last
      ? '<button class="btn btn--ok" type="button" data-role="manager">Что получит компания</button>'
      : `<button class="btn btn--ok" type="button" data-step="${i + 1}">Дальше: шаг ${i + 2}</button>`)
    + '</div>';

  return `<li class="step${on ? ' is-on' : ''}">`
    + `<button class="step__go" type="button" data-step="${i}"${on ? ' aria-current="step"' : ''}>${stepHead(s, i, at)}</button>`
    + body
    + `<p class="step__why"><span><b>Почему так.</b> ${esc(on ? `${s.why} ${s.more}` : s.why)}</span>${src}</p>`
    + nav
    + '</li>';
}

function tourTab(state: AppState): string {
  const at = state.tourStep;
  return '<div class="tour">'
    + '<div class="tour__top"><p class="panel__lead">В телефоне то, что видит курьер. '
    + 'Нажмите шаг: откроется нужный экран, а карточка подсветится.</p>'
    + (at === null ? '<button class="btn btn--ok tour__start" type="button" data-step="0">Начать с шага 1</button>' : '')
    + '</div>'
    + `<ol class="tour__list">${TOUR.map((s, i) => stepItem(s, i, at)).join('')}</ol>`
    + '<p class="tour__after">Числа с пометкой «из отчёта» взяты из открытых источников и по первоисточникам ещё не сверены. '
    + 'Список для сверки дан в приложении А отчёта.</p>'
    + '<p class="tour__after">Цели компании, показатели пилота и вопросы собраны в роли «Руководитель». '
    + '<button class="linkish" type="button" data-role="manager">Открыть</button></p>'
    + '</div>';
}

/** Карточка над экраном приложения на телефоне: что это за страница и пять шагов. */
function intro(state: AppState, ios: boolean): string {
  const open = introOpen ?? state.tourStep === null;
  const minutes = count(TOUR_MINUTES, 'минута', 'минуты', 'минут');
  return `<section class="intro${open ? ' is-open' : ''}">`
    + `<button class="intro__head" type="button" data-intro aria-expanded="${open}" aria-controls="intro-body">`
    + `<span class="intro__t">Что это и что посмотреть · ${minutes}</span>${icon(open ? 'up' : 'down', 2.2)}</button>`
    + `<div class="intro__body" id="intro-body"${open ? '' : ' hidden'}>`
    + '<p>Это концепт раздела «Мой прогресс» для приложения курьера. '
    + 'Ниже экран приложения: его можно листать и нажимать.</p>'
    + `<p>${count(TOUR.length, 'шаг', 'шага', 'шагов')} показывают главное:</p>`
    + `<ol class="intro__steps">${TOUR.map((s, i) => `<li><button class="step__go" type="button" data-step="${i}"`
      + `${i === state.tourStep ? ' aria-current="step"' : ''}>${stepHead(s, i, state.tourStep)}</button></li>`).join('')}</ol>`
    + '<p>Кнопка «События» внизу добавляет оценку, жалобу или пропуск выхода. Цифры пересчитаются сразу.</p>'
    + (ios ? '<p>На iPhone страницу можно поставить на экран «Домой»: «Поделиться», затем «На экран „Домой“».</p>' : '')
    + '</div></section>';
}

/* ─────────────────────────── ПАНЕЛЬ ─────────────────────────── */

function panel(state: AppState): string {
  const at = state.tourStep;
  const tabs: { id: PanelTab; label: string; sub: string }[] = [
    {
      id: 'tour', label: 'Что посмотреть',
      sub: at === null
        ? `${count(TOUR.length, 'шаг', 'шага', 'шагов')} · ${count(TOUR_MINUTES, 'минута', 'минуты', 'минут')}`
        : `шаг ${at + 1} из ${TOUR.length}`,
    },
    { id: 'events', label: 'События', sub: 'оценка, жалоба, пропуск' },
  ];
  return '<aside class="panel" aria-label="Панель показа">'
    + '<div class="panel__tabs"><div class="panel__list" role="tablist" aria-label="Панель показа">'
    + tabs.map((t) => `<button class="ptab" type="button" role="tab" id="ptab-${t.id}" data-panel="${t.id}" `
      + `aria-selected="${t.id === state.panel}" aria-controls="ppanel"${t.id === state.panel ? '' : ' tabindex="-1"'}>`
      + `<b>${t.label}</b><span>${esc(t.sub)}</span></button>`).join('')
    + '</div>'
    + `<button class="panel__close" type="button" data-dock-close aria-label="Свернуть панель">${icon('down', 2.2)}</button>`
    + '</div>'
    + `<div class="panel__body" id="ppanel" role="tabpanel" tabindex="-1" aria-labelledby="ptab-${state.panel}" data-keep="panel:${state.panel}">`
    + (state.panel === 'events' ? eventsTab(state) : tourTab(state))
    + '</div></aside>';
}

/* ─────────────────────────── СТРАНИЦА ─────────────────────────── */

/**
 * Страница целиком. phone — готовая разметка телефона курьера;
 * install — браузер готов поставить страницу на экран «Домой»; ios — показать подсказку для iPhone.
 */
export function page(state: AppState, phone: string, opts: { install: boolean; ios: boolean }): string {
  const role = state.role;
  const main = role === 'curator' ? curatorPage(state)
    : role === 'manager' ? managerPage()
      : '<main class="stage">'
        + intro(state, opts.ios)
        + controls(state)
        + `<div class="stage__row"><div class="stage__phone" id="phone">${phone}</div>${panel(state)}</div>`
        + '</main>';
  return `<div class="page page--${role}${role === 'courier' && dockOpen ? ' is-dock' : ''}">${top(state, opts.install)}${main}</div>`;
}

/**
 * После перерисовки: прокрутить страницу к телефону, найти карточку шага,
 * прокрутить к ней экран и подсветить. Подсветка переживает перерисовки:
 * анимация продолжается с того места, где была.
 */
export function settle(root: HTMLElement, sameScreen: boolean): void {
  if (toPhone) {
    toPhone = false;
    root.querySelector('#phone')?.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
  }
  if (toStep) {
    toStep = false;
    const body = root.querySelector<HTMLElement>('.panel__body');
    const step = body?.querySelector<HTMLElement>('.step.is-on');
    if (body && step) {
      const box = body.getBoundingClientRect();
      const at = step.getBoundingClientRect();
      // Шаг выше окна панели или не помещается снизу: ставим его к верхнему краю, если он длиннее окна
      const down = at.bottom + 12 - box.bottom;
      const up = at.top - 12 - box.top;
      if (up < 0 || down > 0) body.scrollTop += up < 0 || at.height + 24 > box.height ? up : down;
    }
  }
  if (!lit) return;
  const age = performance.now() - lit.since;
  if (age > LIT_MS) { lit = null; return; }
  const scope = root.querySelector<HTMLElement>(lit.inSheet ? '.sheet__body' : '#viewport');
  const el = scope?.querySelector<HTMLElement>(lit.query);
  if (!scope || !el) return;
  el.classList.add('is-lit');
  el.style.animationDelay = `${-Math.round(age)}ms`;
  // Анимация гаснет сама; рамку для тех, у кого анимации выключены, нужно снять
  window.setTimeout(() => el.classList.remove('is-lit'), LIT_MS - age);
  if (lit.placed) return;
  lit.placed = true;
  const y = scope.scrollTop + el.getBoundingClientRect().top - scope.getBoundingClientRect().top - 12;
  scope.scrollTo({ top: Math.max(0, y), behavior: sameScreen && !calm() ? 'smooth' : 'auto' });
}

/* ─────────────────────────── ДЕЙСТВИЯ ─────────────────────────── */

/** Открыть место шага маршрута и подсветить его. */
function go(stepIndex: number, spotIndex: number): void {
  host.act(() => {
    const target = openSpot(stepIndex, spotIndex);
    spotAt = spotIndex;
    introOpen = false;
    toStep = true;
    light(target);
    if (target === null) { dockOpen = false; return; }
    if (narrow()) {
      // Шторке приложения нужна вся высота экрана, поэтому панель сворачивается
      dockOpen = !target.inSheet;
      toPhone = true;
    } else if (low()) {
      toPhone = true;
    }
  });
  if (getState().role !== 'courier') window.scrollTo(0, 0);
}

/**
 * Показать в телефоне курьера экран, шторку и карточку: из строки «что изменилось»,
 * от куратора и руководителя.
 */
function show(place: { screen: ScreenId; card: string; sheet: SheetId | null; category: Category | null }): void {
  const fromOtherRole = getState().role !== 'courier';
  host.act(() => {
    setRole('courier');
    if (place.category) setCategory(place.category);
    setScreen(place.screen);
    if (place.sheet) openSheet(place.sheet);
    else closeSheet();
    light({ card: place.card, inSheet: place.sheet !== null });
    if (narrow()) {
      // Шторке приложения нужна вся высота экрана
      if (place.sheet) dockOpen = false;
      toPhone = true;
    } else if (low()) {
      toPhone = true;
    }
  });
  if (fromOtherRole && !narrow() && !low()) window.scrollTo(0, 0);
}

export function bindPresenter(root: HTMLElement, h: Host): void {
  host = h;

  root.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest) return;

    const role = target.closest<HTMLElement>('[data-role]');
    if (role?.dataset.role) {
      const next = role.dataset.role as Role;
      const changed = next !== getState().role;
      host.act(() => { dockOpen = false; setRole(next); });
      if (changed) window.scrollTo(0, 0);
      return;
    }
    const scenario = target.closest<HTMLElement>('[data-scenario]');
    if (scenario?.dataset.scenario) {
      const id = scenario.dataset.scenario;
      host.act(() => { lit = null; setScenario(id); });
      return;
    }
    const category = target.closest<HTMLElement>('[data-category]');
    if (category?.dataset.category) {
      const id = category.dataset.category as Category;
      host.act(() => setCategory(id));
      return;
    }

    const tab = target.closest<HTMLElement>('[data-panel]');
    if (tab?.dataset.panel) {
      const id = tab.dataset.panel as PanelTab;
      host.act(() => {
        setPanel(id);
        if (narrow() && !dockOpen) { dockOpen = true; toPhone = true; }
      });
      return;
    }
    if (target.closest('[data-dock-close]')) { host.act(() => { dockOpen = false; }); return; }
    if (target.closest('[data-intro]')) {
      host.act(() => { introOpen = !(introOpen ?? getState().tourStep === null); });
      return;
    }

    const step = target.closest<HTMLElement>('[data-step]');
    if (step?.dataset.step) { go(Number(step.dataset.step), 0); return; }
    const spot = target.closest<HTMLElement>('[data-spot]');
    if (spot?.dataset.spot) {
      const [i, j] = spot.dataset.spot.split(':').map(Number);
      go(i, j);
      return;
    }

    const place = target.closest<HTMLElement>('[data-show-screen]');
    if (place?.dataset.showScreen) {
      const d = place.dataset;
      show({
        screen: d.showScreen as ScreenId,
        card: d.showCard ?? '',
        sheet: (d.showSheet as SheetId | undefined) ?? null,
        category: (d.showCategory as Category | undefined) ?? null,
      });
      return;
    }
    if (target.closest('[data-demo-quick]')) {
      let ok = false;
      host.act(() => { ok = fileDemoClaim(); if (ok) { introOpen = false; dockOpen = false; } });
      if (ok) window.scrollTo(0, 0);
      return;
    }
    if (target.closest('[data-demo-claim]')) {
      host.act(() => {
        light(openAppealDemo());
        introOpen = false;
        dockOpen = false;
        if (narrow() || low()) toPhone = true;
      });
      if (!narrow() && !low()) window.scrollTo(0, 0);
    }
  });
}

/** Свернуть панель на телефоне: по Escape, когда в приложении нечего закрывать. */
export function collapsePanel(): void {
  if (dockOpen) host.act(() => { dockOpen = false; });
}
