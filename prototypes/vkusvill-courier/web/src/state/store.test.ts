import { beforeEach, describe, expect, it } from 'vitest';
import { isExcused } from '../engine/engine';
import { disputable, excusesFor, shiftAppeals, systemFinds } from './appeals';
import { ROOKIE_LESSONS, scenarioById } from './scenarios';
import {
  ackIncident, contest, getState, pickDispute, pushEvent, resetScenario, resolveAppeal,
  setScenario, takeRest, today, toggleCheck, toggleLeague, toggleSlot, weekOver,
} from './store';

/* В node нет localStorage. Хранилище переживает это через try/catch,
   поэтому здесь проверяется сама логика, без браузера. */

const open = () => disputable(getState().events).filter((d) => d.excused === undefined);
const complaints = () => open().filter((d) => d.kind === 'damage');
const misses = () => open().filter((d) => d.kind === 'slot');
const lowRatings = () => open().filter((d) => d.kind === 'order' && d.note === undefined);

describe('спорные события', () => {
  it('находит всё, что можно оспорить, и ничего лишнего', () => {
    const found = disputable([
      { type: 'complaint', at: 'Ср', kind: 'damage' },                    // 0: смена с замечанием
      { type: 'complaint', at: 'Ср', kind: 'late' },                      // 1: не учитывается, спорить не о чем
      { type: 'rating', at: 'Ср', stars: 2 },                             // 2: оценка 1–2
      { type: 'rating', at: 'Ср', stars: 1 },                             // 3: худшая оценка недели, но оспорить можно
      { type: 'rating', at: 'Ср', stars: 3 },                             // 4: тройку не оспаривают
      { type: 'slot_missed', at: 'Чт', warnedAhead: false },              // 5: в надёжность
      { type: 'slot_missed', at: 'Пт', warnedAhead: true },               // 6: отмена вовремя, бесплатно
      { type: 'slot_missed', at: 'Пт', warnedAhead: true, late: true },   // 7: в надёжность
      { type: 'shift_closed', at: 'Пт', clean: true },                    // 8
    ]);
    expect(found.map((d) => d.index)).toEqual([0, 2, 3, 5, 7]);
    // Подпись берётся из тех же правил, по которым считался балл
    expect(found[0].label).toBe('Жалоба на повреждение');
    expect(found[0].kind).toBe('damage');
    expect(found[0].effect).toBe('смена этого дня считается с замечанием');
    expect(found[1].kind).toBe('order');
    expect(found[1].note).toBeUndefined();
    expect(found[2].effect).toBe('худшая оценка недели, сейчас не учитывается');
    expect(found[2].note).toBe('Если причина подтвердится, не будет учтена и следующая худшая оценка.');
    expect(found[3].kind).toBe('slot');
    expect(found[3].effect).toBe('учитывается в надёжности выходов');
  });

  it('уже снятые события остаются в списке с причиной', () => {
    const found = disputable([{ type: 'complaint', at: 'Ср', kind: 'damage', excused: 'weather' }]);
    expect(found).toHaveLength(1);
    expect(found[0].excused).toBe('weather');
  });

  it('причина, которая к событию не подходит, его не снимает', () => {
    const found = disputable([{ type: 'complaint', at: 'Ср', kind: 'damage', excused: 'health' }]);
    expect(found[0].excused).toBeUndefined();
  });

  it('жалобы и низкие оценки за день инцидента стоят в списке уже снятыми', () => {
    const found = disputable([
      { type: 'incident', at: 'Ср' },
      { type: 'complaint', at: 'Ср', kind: 'damage' },
      { type: 'rating', at: 'Ср', stars: 2 },
      { type: 'complaint', at: 'Чт', kind: 'damage' },
    ]);
    expect(found.map((d) => d.excused)).toEqual(['incident', 'incident', undefined]);
  });

  it('в просевшей неделе есть что оспорить: пропуск, жалоба и оценки', () => {
    const all = disputable(scenarioById('dip').events);
    const left = all.filter((d) => d.excused === undefined);
    expect(left.filter((d) => d.kind === 'slot')).toHaveLength(1);
    expect(left.filter((d) => d.kind === 'damage')).toHaveLength(1);
    expect(left.filter((d) => d.kind === 'order')).toHaveLength(2);
    // Две жалобы и оценка за среду сняты без заявки: в среду был инцидент
    expect(all.filter((d) => d.excused === 'incident')).toHaveLength(3);
  });

  it('причины зависят от вида события', () => {
    const slot = excusesFor('slot').map((x) => x.id);
    const order = excusesFor('order').map((x) => x.id);
    const damage = excusesFor('damage').map((x) => x.id);
    expect(slot).toEqual(['company', 'health', 'app_failure', 'weather', 'incident', 'other']);
    expect(order).toEqual(['customer', 'store_delay', 'app_failure', 'incident', 'weather', 'other']);
    expect(damage).toEqual(['packing', 'incident', 'weather', 'other']);
  });

  it('система подтверждает причину только при совпадении со своими данными за этот день', () => {
    const dip = scenarioById('dip');
    const miss = dip.events.findIndex((e) => e.type === 'slot_missed');
    expect(dip.events[miss].at).toBe('Вт');
    expect(systemFinds(dip, dip.events, miss, 'company')).toBe('выход во вторник перенесла компания');
    expect(systemFinds(dip, dip.events, miss, 'app_failure')).toBeNull();
    expect(systemFinds(dip, dip.events, miss, 'weather')).toBeNull();
    // Инцидент сверяется с журналом: во вторник его не было, в среду был
    expect(systemFinds(dip, dip.events, miss, 'incident')).toBeNull();
    const wed = dip.events.findIndex((e) => e.type === 'complaint' && e.at === 'Ср');
    expect(systemFinds(dip, dip.events, wed, 'incident')).toBe('в этот день отмечен инцидент');
    expect(systemFinds(dip, dip.events, wed, 'weather')).toBe('штормовое предупреждение на среду');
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

  it('причина с данными системы применяется сразу: событие остаётся, но не учитывается', () => {
    const size = getState().events.length;
    const target = lowRatings()[0];
    expect(getState().snapshot.counters.lowRatings).toBe(1);
    contest(target.index, 'store_delay');   // в четверг заказы собирали с опозданием
    const s = getState();
    expect(s.events).toHaveLength(size);
    expect(isExcused(s.events[target.index])).toBe(true);
    expect(s.appeals).toEqual([]);
    expect(s.snapshot.counters.lowRatings).toBe(0);
    expect(s.snapshot.fixes.map((f) => f.id)).not.toContain('ratings');
  });

  it('причина без данных системы уходит куратору и до решения ничего не меняет', () => {
    const before = getState().snapshot;
    const target = complaints()[0];
    contest(target.index, 'weather');       // штормовое предупреждение было в среду, жалоба за четверг
    expect(getState().appeals).toEqual([{ index: target.index, reason: 'weather' }]);
    expect(isExcused(getState().events[target.index])).toBe(false);
    expect(getState().snapshot.shiftScore).toBe(before.shiftScore);

    resetScenario();
    const miss = misses()[0];
    contest(miss.index, 'app_failure');     // сбоя во вторник система не нашла
    expect(getState().appeals).toEqual([{ index: miss.index, reason: 'app_failure' }]);
    expect(getState().snapshot.access.state).toBe('paused');

    resetScenario();
    contest(complaints()[0].index, 'incident');   // инцидент был в среду, а жалоба за четверг
    expect(getState().appeals).toHaveLength(1);
    expect(getState().events.some(isExcused)).toBe(false);
  });

  it('причина для куратора становится заявкой, и до решения балл не меняется', () => {
    const before = getState().snapshot.shiftScore;
    const target = complaints()[0];
    contest(target.index, 'packing');
    expect(getState().appeals).toEqual([{ index: target.index, reason: 'packing' }]);
    expect(getState().snapshot.shiftScore).toBe(before);
    expect(isExcused(getState().events[target.index])).toBe(false);
  });

  it('решение куратора ставит пометку: смена четверга снова без замечаний', () => {
    const before = getState().snapshot;
    expect(before.shiftScore).toBe(72);
    const target = complaints()[0];
    contest(target.index, 'packing');
    resolveAppeal(target.index);
    const after = getState();
    expect(after.appeals).toEqual([]);
    expect(isExcused(after.events[target.index])).toBe(true);
    expect(after.snapshot.weekPoints).toBe(before.weekPoints + 25);
    expect(after.snapshot.shiftScore).toBe(80);
    expect(after.snapshot.counters.cleanShifts).toBe(3);
    expect(after.snapshot.feed.some((f) => f.kind === 'excused' && f.detail === 'Не учтено: повреждено при сборке или упаковке в магазине')).toBe(true);
  });

  it('повторная заявка на то же событие не дублируется, снятое событие не оспаривается снова', () => {
    const target = complaints()[0];
    contest(target.index, 'other');
    contest(target.index, 'other');
    expect(getState().appeals).toHaveLength(1);
    resolveAppeal(target.index);
    contest(target.index, 'other');
    expect(getState().appeals).toHaveLength(0);
  });

  it('неизвестная и неподходящая причины не принимаются', () => {
    const order = complaints()[0];
    const slot = misses()[0];
    contest(order.index, 'unknown' as never);
    contest(order.index, 'company');   // «выход отменила компания» жалобу не объясняет
    contest(order.index, 'health');    // болезнь объясняет только пропущенный выход
    contest(slot.index, 'customer');   // «клиент не открыл» пропущенный выход не объясняет
    expect(getState().appeals).toEqual([]);
    expect(isExcused(getState().events[order.index])).toBe(false);
    expect(isExcused(getState().events[slot.index])).toBe(false);
  });

  it('снятый пропуск возвращает раннее планирование, балл при этом не меняется', () => {
    // 16 из 18 выходов за четыре недели: 88%, запасной пропуск уже использован
    const before = getState().snapshot;
    expect(before.access.state).toBe('paused');
    expect(before.access.pct).toBe(88);
    expect(before.access.spare.left).toBe(0);

    contest(misses()[0].index, 'company');   // выход во вторник перенесла компания
    const s = getState().snapshot;
    expect(s.access.state).toBe('open');     // 16 из 17: 94%
    expect(s.access.booked).toBe(17);
    expect(s.access.pct).toBe(94);
    expect(s.shiftScore).toBe(before.shiftScore);
    // Паузы в пересчитанном журнале не было вовсе, поэтому и вех о ней нет
    expect(s.feed.some((f) => f.kind === 'access')).toBe(false);
  });

  it('причина «Заболел» принимается сразу и приостанавливает планирование на три дня', () => {
    const miss = misses()[0];
    contest(miss.index, 'health');
    const s = getState();
    expect(isExcused(s.events[miss.index])).toBe(true);
    expect(s.appeals).toEqual([]);
    expect(s.snapshot.access.state).toBe('open');
    // Пропуск был во вторник, сегодня четверг: остался один день паузы
    expect(s.snapshot.access.hold).toMatchObject({ from: 'Вт', days: 3, daysLeft: 1, resumes: 'Пт' });
    expect(s.snapshot.feed.some((f) => f.text === 'Планирование новых выходов приостановлено')).toBe(true);

    // Пока пауза действует, новый выход запланировать нельзя
    toggleSlot('Пн');
    expect(getState().mySlots).toEqual([]);
  });

  it('заявки на события, добавленные в панели, тоже работают', () => {
    const before = getState().snapshot.weekPoints;
    pushEvent({ type: 'complaint', at: 'Пн', kind: 'damage' });
    const added = getState().events.length - 1;
    expect(getState().snapshot.weekPoints).toBe(before - 25);   // смена понедельника стала с замечанием
    contest(added, 'other');
    expect(getState().snapshot.weekPoints).toBe(before - 25);
    resolveAppeal(added);
    expect(getState().snapshot.weekPoints).toBe(before);
  });

  it('событие, добавленное на пятницу, система подтверждает по предупреждению на пятницу', () => {
    pushEvent({ type: 'slot_missed', at: 'Пт', warnedAhead: false });
    const added = getState().events.length - 1;
    expect(getState().snapshot.counters.missedSlots).toBe(2);
    contest(added, 'app_failure');          // сбоя в пятницу система не нашла
    expect(getState().appeals).toEqual([{ index: added, reason: 'app_failure' }]);
    resetScenario();
    pushEvent({ type: 'slot_missed', at: 'Пт', warnedAhead: false });
    contest(added, 'weather');              // штормовое предупреждение на пятницу объявлено
    expect(getState().appeals).toEqual([]);
    expect(getState().events[added]).toMatchObject({ excused: 'weather' });
    expect(getState().snapshot.counters.missedSlots).toBe(1);
  });

  it('список причин раскрывается и сворачивается', () => {
    const target = disputable(getState().events)[0];
    pickDispute(target.index);
    expect(getState().picked).toBe(target.index);
    pickDispute(target.index);
    expect(getState().picked).toBeNull();
  });

  it('сброс сценария очищает заявки и пометки', () => {
    contest(complaints()[0].index, 'other');
    contest(misses()[0].index, 'company');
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

  it('закрытая смена завершает день: следующее событие ложится на следующий', () => {
    expect(today()).toBe('Пт');
    pushEvent({ type: 'delivery', at: today() });
    expect(today()).toBe('Пт');
    pushEvent({ type: 'shift_closed', at: today(), clean: true });
    expect(today()).toBe('Сб');
  });

  it('после закрытого воскресенья неделя закончена: новый день не начинается', () => {
    for (const at of ['Пт', 'Сб', 'Вс']) {
      expect(weekOver()).toBe(false);
      pushEvent({ type: 'shift_closed', at, clean: true });
    }
    expect(weekOver()).toBe(true);
    expect(today()).toBe('Вс');
    const size = getState().events.length;
    pushEvent({ type: 'shift_closed', at: today(), clean: true });
    pushEvent({ type: 'rating', at: today(), stars: 5 });
    expect(getState().events).toHaveLength(size);
    expect(getState().snapshot.counters.shifts).toBe(7);
  });

  it('шестой рабочий день подряд включает подсказку про отдых, отменённый выход её снимает', () => {
    expect(getState().snapshot.load.daysInRow).toBe(5);
    expect(getState().snapshot.load.rest).toBe(false);
    pushEvent({ type: 'shift_closed', at: today(), clean: true });
    expect(getState().snapshot.load.daysInRow).toBe(6);
    expect(getState().snapshot.load.rest).toBe(true);
    expect(getState().snapshot.load.restReason).toBe('days');
    expect(getState().snapshot.feed[0].kind).toBe('rest');

    const score = getState().snapshot.shiftScore;
    const booked = getState().snapshot.access.booked;
    takeRest();
    const last = getState().events[getState().events.length - 1];
    expect(last).toEqual({ type: 'slot_missed', at: 'Сб', warnedAhead: true });
    expect(getState().snapshot.load.rest).toBe(false);
    // День отдыха ничего не стоит: ни баллов, ни надёжности
    expect(getState().snapshot.shiftScore).toBe(score);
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

  it('события текущей недели треть не меняют: в счёт идут законченные недели', () => {
    toggleLeague();
    const before = getState().snapshot.league;
    pushEvent({ type: 'complaint', at: 'Пн', kind: 'damage' });
    pushEvent({ type: 'shift_closed', at: 'Пт', clean: false });
    expect(getState().snapshot.league).toEqual(before);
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

describe('хранилище: выходы следующей недели и чек-лист', () => {
  beforeEach(() => {
    setScenario('steady');
    resetScenario();
  });

  it('выход планируется и отменяется повторным нажатием', () => {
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

  it('отмеченные с самого начала пункты чек-листа — это уроки из журнала новичка', () => {
    setScenario('rookie');
    const passed = getState().events.flatMap((e) => (e.type === 'training' ? [ROOKIE_LESSONS.indexOf(e.topic)] : []));
    expect(passed).toEqual([0, 1, 2, 3]);
    expect(getState().checklist).toEqual(passed);
  });

  it('сброс сценария возвращает выходы и чек-лист к исходным', () => {
    toggleSlot('Пт');
    toggleCheck(7);
    resetScenario();
    expect(getState().mySlots).toEqual([]);
    expect(getState().checklist).toEqual([0, 1, 2, 3]);
  });
});
