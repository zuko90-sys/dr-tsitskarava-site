import { pointRuleFor } from '../engine/engine';
import { RULES } from '../engine/rules';
import type { CourierEvent } from '../engine/types';
import { getState, pushEvent, resetScenario, today, undoEvent, weekOver } from '../state/store';

interface Button {
  label: string;
  /** Подпись на кнопке. Если её нет, показываются баллы события из правил. */
  hint?: string;
  make: () => CourierEvent;
  minus?: boolean;
}

const COLLEAGUES = ['Марина К.', 'Тимур А.', 'Женя Л.', 'Настя Ш.'];
const THANKS = [
  'Спасибо, что подменил на вечернем выходе',
  'Выручил с тарой, я бы не успела',
  'Довёз мой забытый заказ, спасибо',
  'Спасибо за помощь с новичком',
];
const LESSONS = ['Упаковка хрупкого', 'Сложные адреса и домофоны', 'Что делать при падении', 'Холодовая цепь в жару'];

/** По кругу, а не случайно: одинаковая последовательность нажатий даёт одинаковый журнал. */
const pick = <T,>(arr: T[]): T => arr[getState().events.length % arr.length];

const GROUPS: { label: string; items: Button[] }[] = [
  {
    label: 'Смена и выходы',
    items: [
      { label: 'Закрыл смену', make: () => ({ type: 'shift_closed', at: today(), clean: true }) },
      { label: 'Смена с замечанием', make: () => ({ type: 'shift_closed', at: today(), clean: false }) },
      { label: 'Вышел по плану', hint: 'в надёжность', make: () => ({ type: 'slot_attended', at: today() }) },
      { label: 'Отменил выход за сутки', hint: 'бесплатно', make: () => ({ type: 'slot_missed', at: today(), warnedAhead: true }) },
      { label: 'Отменил выход поздно', hint: '½ пропуска', minus: true, make: () => ({ type: 'slot_missed', at: today(), warnedAhead: true, late: true }) },
      { label: 'Пропустил выход', hint: 'пропуск', minus: true, make: () => ({ type: 'slot_missed', at: today(), warnedAhead: false }) },
      { label: 'Передал выход коллеге', hint: 'не в счёт', make: () => ({ type: 'slot_handed', at: today() }) },
    ],
  },
  {
    label: 'Доставки',
    items: [
      { label: 'Доставка', hint: 'в знаки', make: () => ({ type: 'delivery', at: today() }) },
      { label: 'Оценка 5', make: () => ({ type: 'rating', at: today(), stars: 5 }) },
      { label: 'Оценка 5 с комплиментом', make: () => ({ type: 'rating', at: today(), stars: 5, compliment: pick(RULES.compliments).id }) },
      { label: 'Оценка 3', make: () => ({ type: 'rating', at: today(), stars: 3 }) },
      { label: 'Оценка 1', minus: true, make: () => ({ type: 'rating', at: today(), stars: 1 }) },
      { label: 'Жалоба на повреждение', hint: 'смена с замечанием', minus: true, make: () => ({ type: 'complaint', at: today(), kind: 'damage' }) },
      { label: 'Жалоба на опоздание', hint: 'не учитывается', make: () => ({ type: 'complaint', at: today(), kind: 'late' }) },
    ],
  },
  {
    label: 'Тара, коллеги, обучение',
    items: [
      { label: 'Вся тара сдана', make: () => ({ type: 'tare_returned', at: today(), all: true }) },
      { label: 'Тара сдана не вся', minus: true, make: () => ({ type: 'tare_returned', at: today(), all: false }) },
      { label: 'Выручил коллегу', hint: 'в знак', make: () => ({ type: 'helped', at: today() }) },
      { label: 'Провёл новичка', hint: 'в знак', make: () => ({ type: 'mentored', at: today() }) },
      { label: 'Спасибо от коллеги', hint: 'в знак', make: () => ({ type: 'kudos', at: today(), from: pick(COLLEAGUES), text: pick(THANKS) }) },
      { label: 'Прошёл урок', hint: 'в знак', make: () => ({ type: 'training', at: today(), topic: pick(LESSONS) }) },
      { label: 'Падение или ДТП', hint: 'без последствий', make: () => ({ type: 'incident', at: today() }) },
    ],
  },
];

/** Подпись кнопки: своя или баллы события из таблицы правил. */
function hintOf(b: Button): string {
  if (b.hint !== undefined) return b.hint;
  const add = pointRuleFor(b.make(), RULES)?.add ?? 0;
  return add > 0 ? `+${add}` : '0';
}

export function renderSimulator(): string {
  const s = getState();
  const base = s.events.length;
  const a = s.snapshot.access;
  const over = weekOver();

  return '<aside class="sim" aria-label="Симулятор событий">'
    + '<h2>Подать событие</h2>'
    + '<p class="sim__lead">Всё на экране считается из журнала событий. '
    + 'Нажмите любую кнопку, и балл смены, знаки, надёжность выходов и раннее планирование пересчитаются. '
    + (over
      ? 'Неделя закончилась. Сбросьте сценарий, чтобы начать заново.</p>'
      : `Новое событие запишется на день «${today()}». Кнопка «Закрыл смену» завершает день.</p>`)
    + GROUPS.map((g, gi) => `<div class="sim__group"><p class="sim__label">${g.label}</p><div class="sim__row">`
      + g.items.map((b, bi) => {
        const hint = hintOf(b);
        return `<button class="ev${b.minus ? ' ev--minus' : ''}" type="button" `
          + `data-ev="${gi}:${bi}"${over ? ' disabled' : ''}>${b.label}${hint ? ` <b>${hint}</b>` : ''}</button>`;
      }).join('')
      + '</div></div>').join('')
    + '<div class="sim__stat"><span>Событий в журнале</span>'
    + `<b class="num">${base}</b></div>`
    + '<div class="sim__stat"><span>Балл смены</span>'
    + `<b class="num">${s.snapshot.shiftScore}</b></div>`
    + '<div class="sim__stat"><span>Надёжность выходов</span>'
    + `<b class="num">${a.pct === null ? '—' : `${a.pct}%`}${a.state === 'paused' ? ' · планирование на паузе' : ''}</b></div>`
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
