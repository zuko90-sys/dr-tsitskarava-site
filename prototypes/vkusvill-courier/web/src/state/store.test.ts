import { beforeEach, describe, expect, it } from 'vitest';
import { isExcused } from '../engine/engine';
import { disputable, excusesFor, shiftAppeals } from './appeals';
import { scenarioById } from './scenarios';
import {
  ackIncident, contest, getState, pickDispute, pushEvent, resetScenario, resolveAppeal,
  setScenario, takeRest, today, toggleCheck, toggleLeague, toggleSlot,
} from './store';

/* В node нет localStorage — store переживает это через try/catch,
   поэтому здесь тестируется сама логика, без браузера. */

const complaints = () => disputable(getState().events).filter((d) => d.label.includes('Жалоба'));
const noShows = () => disputable(getState().events).filter((d) => d.label.includes('Пропущенный выход'));

describe('спорные события', () => {
  it('находит всё, что идёт в минус, и ничего лишнего', () => {
    const found = disputable([
      { type: 'complaint', at: 'Ср', kind: 'damage' },                    // 0 — в балл
      { type: 'complaint', at: 'Ср', kind: 'late' },                      // 1 — не считается, спорить не о чем
      { type: 'rating', at: 'Ср', stars: 2 },                             // 2 — в балл
      { type: 'rating', at: 'Ср', stars: 1 },                             // 3 — худшая оценка недели, и так отброшена
      { type: 'rating', at: 'Ср', stars: 4 },                             // 4
      { type: 'slot_missed', at: 'Чт', warnedAhead: false },              // 5 — в надёжность
      { type: 'slot_missed', at: 'Пт', warnedAhead: true },               // 6 — отказ вовремя, бесплатно
      { type: 'slot_missed', at: 'Пт', warnedAhead: true, late: true },   // 7 — в надёжность
      { type: 'shift_closed', at: 'Пт', clean: true },                    // 8
    ]);
    expect(found.map((d) => d.index)).toEqual([0, 2, 5, 7]);
    // Подпись и вес берутся из тех же правил, по которым считался балл
    expect(found[0].label).toBe('Жалоба на повреждение');
    expect(found[0].delta).toBe(-5);
    expect(found[0].scope).toBe('order');
    expect(found[2].scope).toBe('slot');
    expect(found[2].effect).toBe('учитывается в надёжности выходов');
  });

  it('уже неучтённые события остаются в списке — с причиной', () => {
    const found = disputable([{ type: 'complaint', at: 'Ср', kind: 'damage', excused: 'weather' }]);
    expect(found).toHaveLength(1);
    expect(found[0].excused).toBe('weather');
  });

  it('в просевшей неделе есть что оспорить: 3 жалобы и 2 неявки', () => {
    const found = disputable(scenarioById('dip').events);
    expect(found.filter((d) => d.label.includes('Жалоба'))).toHaveLength(3);
    expect(found.filter((d) => d.label.includes('Пропущенный выход'))).toHaveLength(2);
  });

  it('причины предлагаются по делу: слоту — свои, заказу — свои', () => {
    const slot = excusesFor('slot').map((x) => x.id);
    const order = excusesFor('order').map((x) => x.id);
    expect(slot).toContain('company');
    expect(slot).not.toContain('customer');
    expect(slot).not.toContain('store_delay');
    expect(order).toContain('store_delay');
    expect(order).not.toContain('company');
    expect(slot).toContain('health');
    expect(order).toContain('health');
  });

  it('сдвигает индексы заявок после удаления события', () => {
    const a = (index: number) => ({ index, reason: 'other' as const });
    expect(shiftAppeals([a(2), a(5), a(9)], 5)).toEqual([a(2), a(8)]);
    expect(shiftAppeals([a(2), a(5), a(9)], 0)).toEqual([a(1), a(4), a(8)]);
    expect(shiftAppeals([a(2)], 7)).toEqual([a(2)]);
  });
});

describe('хранилище: не по моей вине', () => {
  beforeEach(() => {
    setScenario('dip');
    resetScenario();
  });

  it('причина, которую подтверждает система, применяется сразу: событие остаётся, балл растёт', () => {
    const before = getState().snapshot.weekPoints;
    const size = getState().events.length;
    const target = complaints()[0];
    contest(target.index, 'store_delay');
    const s = getState();
    expect(s.events).toHaveLength(size);
    expect(isExcused(s.events[target.index])).toBe(true);
    expect(s.appeals).toEqual([]);
    // Жалоба стоила −5 в строке оценок; строка не в нуле, значит балл вырос ровно на 5
    expect(s.snapshot.weekPoints).toBe(before + 5);
  });

  it('причина для управляющего — заявка, и до решения балл не меняется', () => {
    const before = getState().snapshot.weekPoints;
    const target = complaints()[0];
    contest(target.index, 'customer');
    expect(getState().appeals).toEqual([{ index: target.index, reason: 'customer' }]);
    expect(getState().snapshot.weekPoints).toBe(before);
    expect(isExcused(getState().events[target.index])).toBe(false);
  });

  it('решение управляющего ставит пометку, и всё пересчитывается само', () => {
    const before = getState().snapshot.weekPoints;
    const target = complaints()[0];
    contest(target.index, 'other');
    resolveAppeal(target.index);
    const after = getState();
    expect(after.appeals).toEqual([]);
    expect(isExcused(after.events[target.index])).toBe(true);
    expect(after.snapshot.weekPoints).toBe(before + 5);
    expect(after.snapshot.feed.some((f) => f.kind === 'excused')).toBe(true);
  });

  it('повторная заявка на то же событие не дублируется, неучтённое не оспаривается снова', () => {
    const target = complaints()[0];
    contest(target.index, 'other');
    contest(target.index, 'other');
    expect(getState().appeals).toHaveLength(1);
    resolveAppeal(target.index);
    contest(target.index, 'other');
    expect(getState().appeals).toHaveLength(0);
  });

  it('неизвестная и неподходящая причины игнорируются', () => {
    const order = complaints()[0];
    const slot = noShows()[0];
    contest(order.index, 'unknown' as never);
    contest(order.index, 'company');   // «слот сняла компания» жалобу не объясняет
    contest(slot.index, 'customer');   // «клиент не открыл» неявку не объясняет
    expect(getState().appeals).toEqual([]);
    expect(isExcused(getState().events[order.index])).toBe(false);
    expect(isExcused(getState().events[slot.index])).toBe(false);
  });

  it('снятые неявки возвращают раннее окно — без единого балла', () => {
    // 17 из 20 слотов за четыре недели — 85%, окно на паузе
    expect(getState().snapshot.access.state).toBe('paused');
    const points = getState().snapshot.weekPoints;

    contest(noShows()[0].index, 'weather');
    // 17 из 19 — 89%: одной снятой неявки ещё мало
    expect(getState().snapshot.access.state).toBe('paused');

    contest(noShows().find((d) => d.excused === undefined)!.index, 'company');
    const access = getState().snapshot.access;
    expect(access.state).toBe('open');   // 17 из 18 — 94%
    expect(access.booked).toBe(18);
    expect(getState().snapshot.weekPoints).toBe(points);
    expect(getState().snapshot.feed.some((f) => f.kind === 'access' && f.text === 'Раннее планирование открыто')).toBe(false);
  });

  it('заявки на события, добавленные симулятором, тоже работают', () => {
    pushEvent({ type: 'complaint', at: 'Пт', kind: 'damage' });
    const added = getState().events.length - 1;
    contest(added, 'other');
    const before = getState().snapshot.weekPoints;
    resolveAppeal(added);
    expect(getState().snapshot.weekPoints).toBe(before + 5);
  });

  it('раскрытие причин переключается', () => {
    const target = disputable(getState().events)[0];
    pickDispute(target.index);
    expect(getState().picked).toBe(target.index);
    pickDispute(target.index);
    expect(getState().picked).toBeNull();
  });

  it('сброс сценария очищает заявки и пометки', () => {
    contest(complaints()[0].index, 'other');
    contest(noShows()[0].index, 'weather');
    resetScenario();
    expect(getState().appeals).toEqual([]);
    expect(getState().events.some(isExcused)).toBe(false);
  });
});

describe('хранилище: дни, отдых, инцидент', () => {
  beforeEach(() => {
    setScenario('steady');
    resetScenario();
  });

  it('закрытая смена завершает день: следующее событие — на следующий', () => {
    expect(today()).toBe('Сб');
    pushEvent({ type: 'delivery', at: today(), clean: true });
    expect(today()).toBe('Сб');
    pushEvent({ type: 'shift_closed', at: today(), clean: true });
    expect(today()).toBe('Вс');
  });

  it('шестая смена подряд включает подсказку про выходной, освобождённый слот её снимает', () => {
    expect(getState().snapshot.load.daysInRow).toBe(5);
    expect(getState().snapshot.load.rest).toBe(false);
    pushEvent({ type: 'shift_closed', at: today(), clean: true });
    expect(getState().snapshot.load.daysInRow).toBe(6);
    expect(getState().snapshot.load.rest).toBe(true);
    expect(getState().snapshot.feed[0].kind).toBe('rest');

    const points = getState().snapshot.weekPoints;
    const booked = getState().snapshot.access.booked;
    takeRest();
    const last = getState().events[getState().events.length - 1];
    expect(last).toEqual({ type: 'slot_missed', at: 'Вс', warnedAhead: true });
    expect(getState().snapshot.load.rest).toBe(false);
    // Выходной ничего не стоит: ни баллов, ни надёжности
    expect(getState().snapshot.weekPoints).toBe(points);
    expect(getState().snapshot.access.booked).toBe(booked);
    expect(getState().snapshot.access.pct).toBe(100);
  });

  it('отметка «я в порядке» ставится один раз и сбрасывается со сценарием', () => {
    expect(getState().incidentAck).toBe(false);
    ackIncident();
    expect(getState().incidentAck).toBe(true);
    resetScenario();
    expect(getState().incidentAck).toBe(false);
  });
});

describe('хранилище: лига по желанию', () => {
  beforeEach(() => {
    setScenario('steady');
    resetScenario();
  });

  it('по умолчанию выключена и включается только самим курьером', () => {
    expect(getState().leagueOptIn).toBe(false);
    expect(getState().snapshot.league).toBeNull();
    toggleLeague();
    expect(getState().leagueOptIn).toBe(true);
    expect(getState().snapshot.league?.third).toBe('top');
  });

  it('выйти можно в любой момент, и это ничего не меняет в остальном', () => {
    const before = getState().snapshot;
    toggleLeague();
    toggleLeague();
    expect(getState().snapshot).toEqual(before);
  });

  it('смена сценария — другой курьер: его согласие не переносится', () => {
    toggleLeague();
    setScenario('dip');
    expect(getState().leagueOptIn).toBe(false);
    expect(getState().snapshot.league).toBeNull();
  });

  it('новичку лига не считается, даже если он её включил', () => {
    setScenario('rookie');
    toggleLeague();
    expect(getState().snapshot.league).toBeNull();
  });
});

describe('хранилище: слоты и чек-лист', () => {
  beforeEach(() => {
    setScenario('steady');
    resetScenario();
  });

  it('слот берётся и отпускается повторным нажатием', () => {
    toggleSlot('Пн');
    expect(getState().mySlots).toEqual(['Пн']);
    toggleSlot('Ср');
    expect(getState().mySlots).toEqual(['Пн', 'Ср']);
    toggleSlot('Пн');
    expect(getState().mySlots).toEqual(['Ср']);
  });

  it('пункт чек-листа отмечается и снимается', () => {
    expect(getState().checklist).toEqual([0, 1, 2, 3]);
    toggleCheck(4);
    expect(getState().checklist).toContain(4);
    toggleCheck(0);
    expect(getState().checklist).not.toContain(0);
  });

  it('сброс сценария возвращает слоты и чек-лист к исходным', () => {
    toggleSlot('Пт');
    toggleCheck(7);
    resetScenario();
    expect(getState().mySlots).toEqual([]);
    expect(getState().checklist).toEqual([0, 1, 2, 3]);
  });
});
