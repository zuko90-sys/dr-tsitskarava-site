import { RULES } from '../engine/rules';
import type { CourierEvent } from '../engine/types';
import { getState, pushEvent, resetScenario, today, undoEvent } from '../state/store';

interface Button {
  label: string;
  hint: string;
  make: () => CourierEvent;
  minus?: boolean;
}

const COLLEAGUES = ['Марина К.', 'Тимур А.', 'Женя Л.', 'Настя Ш.'];
const THANKS = [
  'Спасибо, что подменил на вечернем слоте',
  'Выручил с тарой, я бы не успела',
  'Довёз мой забытый заказ — спасибо',
  'Спасибо за помощь с новичком',
];
const LESSONS = ['Упаковка хрупкого', 'Сложные адреса и домофоны', 'Что делать при падении', 'Холодовая цепь в жару'];

/** По кругу, а не случайно: одинаковая последовательность нажатий даёт одинаковый журнал. */
const pick = <T,>(arr: T[]): T => arr[getState().events.length % arr.length];

const GROUPS: { label: string; items: Button[] }[] = [
  {
    label: 'Смена и слоты',
    items: [
      { label: 'Закрыл смену', hint: '+12 · закрывает день', make: () => ({ type: 'shift_closed', at: today(), clean: true }) },
      { label: 'Смена с замечанием', hint: '+6', make: () => ({ type: 'shift_closed', at: today(), clean: false }) },
      { label: 'Вышел на слот', hint: 'в надёжность', make: () => ({ type: 'slot_attended', at: today() }) },
      { label: 'Отказался за сутки', hint: 'бесплатно', make: () => ({ type: 'slot_missed', at: today(), warnedAhead: true }) },
      { label: 'Отказался поздно', hint: '½ пропуска', minus: true, make: () => ({ type: 'slot_missed', at: today(), warnedAhead: true, late: true }) },
      { label: 'Не вышел на слот', hint: 'пропуск', minus: true, make: () => ({ type: 'slot_missed', at: today(), warnedAhead: false }) },
    ],
  },
  {
    label: 'Доставки',
    items: [
      { label: 'Доставка без жалоб', hint: '', make: () => ({ type: 'delivery', at: today(), clean: true }) },
      { label: 'Оценка 5', hint: '+2', make: () => ({ type: 'rating', at: today(), stars: 5 }) },
      { label: 'Оценка 5 с комплиментом', hint: '+2', make: () => ({ type: 'rating', at: today(), stars: 5, compliment: pick(RULES.compliments).id }) },
      { label: 'Оценка 3', hint: '0', make: () => ({ type: 'rating', at: today(), stars: 3 }) },
      { label: 'Оценка 1', hint: '−3', minus: true, make: () => ({ type: 'rating', at: today(), stars: 1 }) },
      { label: 'Жалоба на упаковку', hint: '−5', minus: true, make: () => ({ type: 'complaint', at: today(), kind: 'damage' }) },
      { label: 'Жалоба на опоздание', hint: '0 · не в счёт', make: () => ({ type: 'complaint', at: today(), kind: 'late' }) },
    ],
  },
  {
    label: 'Тара, люди, обучение',
    items: [
      { label: 'Вся тара сдана', hint: '+4', make: () => ({ type: 'tare_returned', at: today(), all: true }) },
      { label: 'Тара сдана не вся', hint: '0', minus: true, make: () => ({ type: 'tare_returned', at: today(), all: false }) },
      { label: 'Выручил коллегу', hint: '+6', make: () => ({ type: 'helped', at: today() }) },
      { label: 'Провёл новичка', hint: '+10', make: () => ({ type: 'mentored', at: today() }) },
      { label: 'Спасибо от коллеги', hint: '0 · в знак', make: () => ({ type: 'kudos', at: today(), from: pick(COLLEAGUES), text: pick(THANKS) }) },
      { label: 'Прошёл урок', hint: '0 · в знак', make: () => ({ type: 'training', at: today(), topic: pick(LESSONS) }) },
      { label: 'Падение или ДТП', hint: 'без последствий', make: () => ({ type: 'incident', at: today() }) },
    ],
  },
];

export function renderSimulator(): string {
  const s = getState();
  const base = s.events.length;
  const a = s.snapshot.access;

  return '<aside class="sim" aria-label="Симулятор событий">'
    + '<h2>Подать событие</h2>'
    + '<p class="sim__lead">Всё на экране пересчитывается из журнала событий. '
    + 'Нажмите любую кнопку и посмотрите, что изменится: балл, знаки, надёжность слотов, раннее окно. '
    + `Сейчас в журнале ${today()}: «Закрыл смену» завершает день, дальше идёт следующий.</p>`
    + GROUPS.map((g, gi) => `<div class="sim__group"><p class="sim__label">${g.label}</p><div class="sim__row">`
      + g.items.map((b, bi) => `<button class="ev${b.minus ? ' ev--minus' : ''}" type="button" `
        + `data-ev="${gi}:${bi}">${b.label}${b.hint ? ` <b>${b.hint}</b>` : ''}</button>`).join('')
      + '</div></div>').join('')
    + '<div class="sim__stat"><span>Событий в журнале</span>'
    + `<b class="num">${base}</b></div>`
    + '<div class="sim__stat"><span>Балл недели</span>'
    + `<b class="num">${s.snapshot.weekPoints}</b></div>`
    + '<div class="sim__stat"><span>Надёжность слотов</span>'
    + `<b class="num">${a.pct === null ? '—' : `${a.pct}%`}${a.state === 'paused' ? ' · окно на паузе' : ''}</b></div>`
    + '<div class="sim__stat"><span>Дней подряд · часов</span>'
    + `<b class="num">${s.snapshot.load.daysInRow} · ${s.snapshot.load.hours}</b></div>`
    + '<div class="sim__foot">'
    + '<button class="ev ev--ghost" type="button" data-sim="undo">Отменить последнее</button>'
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
    if (sim === 'undo') { undoEvent(); return; }
    if (sim === 'reset') { resetScenario(); return; }

    const ref = btn.dataset.ev;
    if (!ref) return;
    const [gi, bi] = ref.split(':').map(Number);
    const item = GROUPS[gi]?.items[bi];
    if (item) pushEvent(item.make());
  });
}
