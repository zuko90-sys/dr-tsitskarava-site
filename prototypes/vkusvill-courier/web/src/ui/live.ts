import { nb } from './typo';

/**
 * Живые области: сообщение поверх экрана приложения и строка для скринридера.
 *
 * Обе стоят в body, вне пересобираемой разметки. Скринридер объявляет только
 * изменение текста в области, которая уже была на странице, а разметка страницы
 * при каждом действии собирается заново. Поэтому области создаются один раз
 * и дальше в них меняется только текст.
 */

/** Сколько миллисекунд видно сообщение: короткое и длинное. */
const TOAST_MS = 3200;
const TOAST_LONG_MS = 4800;
const LONG_FROM = 60;
/** Длина затухания. Совпадает с transition у .toast в стилях. */
const FADE_MS = 250;

let toastEl: HTMLElement | null = null;
let sayEl: HTMLElement | null = null;
let timer = 0;

function region(cls: string): HTMLElement {
  const el = document.createElement('div');
  el.className = cls;
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-atomic', 'true');
  document.body.appendChild(el);
  return el;
}

/** Создать области заранее: к первому сообщению они уже должны быть на странице. */
export function installLive(): void {
  toastEl ??= region('toast');
  sayEl ??= region('sr');
  window.addEventListener('resize', placeToast);
  window.addEventListener('scroll', placeToast, { passive: true });
}

/** Сказать скринридеру, не показывая на экране: название экрана, строка «что изменилось». */
export function announce(text: string): void {
  if (!sayEl) return;
  // Тот же текст второй раз подряд иначе не прозвучит
  sayEl.textContent = '';
  const el = sayEl;
  requestAnimationFrame(() => { el.textContent = text; });
}

/**
 * Поставить сообщение на ширину экрана приложения, над его нижней панелью.
 * Если экрана приложения нет (куратор, руководитель), сообщение стоит внизу окна.
 */
export function placeToast(): void {
  const t = toastEl;
  if (!t || !t.classList.contains('is-on')) return;
  const app = document.querySelector<HTMLElement>('.app');
  const gap = 12;
  if (!app) {
    const width = Math.min(380, window.innerWidth - gap * 2);
    t.style.left = `${(window.innerWidth - width) / 2}px`;
    t.style.width = `${width}px`;
    t.style.bottom = `${gap}px`;
    return;
  }
  const box = app.getBoundingClientRect();
  const tabbar = app.querySelector<HTMLElement>('.tabbar');
  const floor = tabbar && tabbar.getClientRects().length > 0 ? tabbar.getBoundingClientRect().top : box.bottom;
  // Закреплённая панель показа на телефоне закрывает низ окна: сообщение встаёт над ней
  const dock = document.querySelector<HTMLElement>('.panel');
  const dockTop = dock && getComputedStyle(dock).position === 'fixed' ? dock.getBoundingClientRect().top : window.innerHeight;
  const bottom = Math.max(window.innerHeight - Math.min(floor, dockTop) + 10, gap);
  t.style.left = `${box.left + gap}px`;
  t.style.width = `${box.width - gap * 2}px`;
  // Экран приложения может быть прокручен за верх окна: сообщение остаётся в окне
  t.style.bottom = `${Math.min(bottom, window.innerHeight - 60)}px`;
}

/**
 * Убрать сообщение сразу. Оно относилось к экрану под ним: когда поверх
 * открывается шторка или вместо телефона встаёт страница другой роли,
 * старое сообщение закрывало бы чужие кнопки.
 */
export function clearToast(): void {
  const t = toastEl;
  if (!t) return;
  window.clearTimeout(timer);
  t.classList.remove('is-on');
  t.textContent = '';
}

/** Короткое сообщение поверх экрана приложения: что сейчас произошло. Переживает перерисовку. */
export function toast(text: string): void {
  const t = toastEl;
  if (!t) return;
  window.clearTimeout(timer);
  t.textContent = nb(text);
  t.classList.add('is-on');
  placeToast();
  timer = window.setTimeout(() => {
    t.classList.remove('is-on');
    // Текст убирается после затухания, иначе сообщение гаснет пустым
    timer = window.setTimeout(() => { t.textContent = ''; }, FADE_MS);
  }, text.length > LONG_FROM ? TOAST_LONG_MS : TOAST_MS);
}
