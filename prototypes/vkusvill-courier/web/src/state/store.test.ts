import { beforeEach, describe, expect, it } from 'vitest';
import { DAY_ORDER } from '../engine/days';
import { isExcused } from '../engine/engine';
import { RULES } from '../engine/rules';
import type { CourierEvent } from '../engine/types';
import { changes, describePress, pressSim, simGroups, simNote, undoSim } from '../ui/simulator';
import { DECLINE_TEMPLATES, NOTE_MAX, cleanNote, disputable, excusesFor, ownQueueId, ownQueueIndex, systemFinds } from './appeals';
import { CURATOR_QUEUE, NEXT_WEEK, ROOKIE_LESSONS, SCENARIOS, STORE_APPEALS, exitHours, exitStart, scenarioById } from './scenarios';
import {
  REMINDERS, TOUR_STEPS,
  ackIncident, approveAppeal, askCancelExit, askHandExit, can, cancelExit, closeSheet, colleagueTook, confirmAsk, confirmExit,
  contest, decideQueue, declineAppeal, dismissAsk, getState, handExit, isNewDecision, isNewRow, loadString,
  nextDay, openSheet, passLesson, pickDispute, pickSlot, pushEvent, releaseSlot, remind, resetScenario, saveString,
  setCategory, setPanel, setRole, setScenario, setScreen, setTourStep, takeRest, today, toggleLeague, toggleSlot,
  undo, weekOver,
} from './store';

/* В node нет localStorage. Хранилище переживает это через try/catch,
   поэтому здесь проверяется сама логика, без браузера. Восстановление
   проверяется через saveString и loadString: в браузере те же строки лежат в localStorage. */

/** Начать показ заново с этим сценарием: зритель, экран и журнал действий по умолчанию. */
function start(id: string): void {
  loadString(null);
  setScenario(id);
}

const st = getState;
const snap = () => st().snapshot;
const exit = (at: string) => st().exits.find((e) => e.at === at)!;
const slot = (day: string) => st().slots.find((x) => x.day === day)!;
const lastEvent = () => st().events[st().events.length - 1];
const rows = () => disputable(st().events, scenarioById(st().scenarioId).ctx);
const open = () => rows().filter((d) => d.excused === undefined);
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
    expect(found[1].effect).toBe('входит в среднюю оценку недели');
    expect(found[1].note).toBeUndefined();
    expect(found[2].effect).toBe('худшая оценка недели, сейчас не учитывается');
    expect(found[2].note).toBe('Если причина подтвердится, не будет учтена и следующая худшая оценка.');
    expect(found[3].kind).toBe('slot');
    expect(found[3].effect).toBe('учитывается в надёжности выходов');
  });

  it('отмену, бесплатную после рабочих дней подряд, оспаривать незачем: в списке её нет', () => {
    start('steady');
    nextDay('clean');                              // пятница отработана: шесть рабочих дней подряд
    expect(snap().load.daysInRow).toBe(RULES.load.restAfterDays);
    expect(exit('Сб').cancel).toBe('rest');
    expect(cancelExit('Сб')).toBe(true);
    const index = st().events.length - 1;
    expect(lastEvent()).toEqual({ type: 'slot_missed', at: 'Сб', warnedAhead: true, late: true });
    expect(rows().some((d) => d.index === index)).toBe(false);
    expect(contest(index, 'health')).toBe(false);
    expect(snap().access.pct).toBe(100);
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
    const slotReasons = excusesFor('slot').map((x) => x.id);
    const order = excusesFor('order').map((x) => x.id);
    const damage = excusesFor('damage').map((x) => x.id);
    expect(slotReasons).toEqual(['company', 'health', 'app_failure', 'weather', 'incident', 'other']);
    expect(order).toEqual(['customer', 'store_delay', 'app_failure', 'incident', 'weather', 'other']);
    expect(damage).toEqual(['packing', 'incident', 'weather', 'other']);
    // «Болею» объясняет только выход
    expect(order).not.toContain('health');
    expect(damage).not.toContain('health');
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

  it('пояснение очищается: пробелы по краям убраны, пустое и слишком длинное не принимается', () => {
    expect(cleanNote('  сломался   велосипед \n')).toBe('сломался велосипед');
    expect(cleanNote('   ')).toBeNull();
    expect(cleanNote('я'.repeat(NOTE_MAX))).toHaveLength(NOTE_MAX);
    expect(cleanNote('я'.repeat(NOTE_MAX + 1))).toBeNull();
    expect(cleanNote(42)).toBeNull();
    expect(NOTE_MAX).toBe(200);
  });
});

/* ─────────────────────────── ДЕНЬ И НЕДЕЛЯ ─────────────────────────── */

describe('единое «сегодня» и конец недели', () => {
  beforeEach(() => start('steady'));

  it('у каждого сценария сегодня вечер четверга: день один, выхода впереди нет, следующий день пятница', () => {
    for (const sc of SCENARIOS) {
      start(sc.id);
      expect(today(), sc.label).toBe('Чт');
      expect(st().day, sc.label).toBe(sc.today);
      expect(st().pending, sc.label).toBeNull();
      expect(st().next?.day, sc.label).toBe('Пт');
      expect(weekOver(), sc.label).toBe(false);
      // Журнал сценария не трогается
      expect(st().events, sc.label).toBe(sc.events);
    }
  });

  it('событие симулятора ложится на сегодня, и день от этого не меняется', () => {
    expect(pushEvent({ type: 'rating', stars: 5 })).toBe(true);
    expect(pushEvent({ type: 'complaint', kind: 'damage' })).toBe(true);
    expect(pushEvent({ type: 'incident' })).toBe(true);
    expect(st().events.slice(-3).map((e) => e.at)).toEqual(['Чт', 'Чт', 'Чт']);
    expect(today()).toBe('Чт');
    // Оценка, жалоба и инцидент счёт рабочих дней подряд не трогают
    expect(snap().load.daysInRow).toBe(5);
    pushEvent({ type: 'helped' });
    pushEvent({ type: 'kudos', from: 'Тимур А.', text: 'Спасибо за помощь с тарой' });
    expect(snap().load.daysInRow).toBe(5);
  });

  it('событие нельзя записать на другой день, а выход и смену нельзя подать как событие дня', () => {
    const size = st().events.length;
    pushEvent({ type: 'rating', stars: 5, at: 'Пн' } as never);
    expect(lastEvent().at).toBe('Чт');
    expect(pushEvent({ type: 'shift_closed', clean: true } as never)).toBe(false);
    expect(pushEvent({ type: 'slot_missed', warnedAhead: false } as never)).toBe(false);
    expect(pushEvent({ type: 'tare_returned', all: true } as never)).toBe(false);
    expect(pushEvent({ type: 'rating', stars: 9 } as never)).toBe(false);
    expect(pushEvent({ type: 'rating', stars: 2, excused: 'weather' } as never)).toBe(true);
    // Пометку «не по моей вине» событию даёт только решение по заявке
    expect(isExcused(lastEvent())).toBe(false);
    expect(st().events).toHaveLength(size + 2);
  });

  it('оценку, жалобу и доставку можно подать только в день со сменой: в день без смены их отнести не к чему', () => {
    expect(st().dayKind).toBe('worked');
    nextDay('missed');                            // пятница: выход пропущен, смены нет
    expect(st().dayKind).toBe('free');
    const size = st().events.length;
    expect(pushEvent({ type: 'rating', stars: 5 })).toBe(false);
    expect(pushEvent({ type: 'complaint', kind: 'damage' })).toBe(false);
    expect(pushEvent({ type: 'delivery' })).toBe(false);
    expect(pushEvent({ type: 'mentored' })).toBe(false);
    expect(pushEvent({ type: 'incident' })).toBe(false);
    expect(st().events).toHaveLength(size);
    // Спасибо, помощь и урок от смены не зависят
    expect(pushEvent({ type: 'client_thanks' })).toBe(true);
    expect(pushEvent({ type: 'kudos', from: 'Марина К.', text: 'Спасибо за помощь с тарой' })).toBe(true);
    expect(pushEvent({ type: 'helped' })).toBe(true);
    expect(pushEvent({ type: 'training', topic: 'Упаковка хрупкого' })).toBe(true);
    // Утром дня выхода оценка возможна: она войдёт в балл, когда смена закроется
    remind('hours');
    expect(st().dayKind).toBe('before');
    expect(pushEvent({ type: 'rating', stars: 5 })).toBe(true);
    expect(snap().feed[0].detail).toBe('Войдёт в балл после закрытия смены.');
    nextDay('clean');
    expect(st().dayKind).toBe('worked');
    expect(pushEvent({ type: 'rating', stars: 5 })).toBe(true);
  });

  it('кнопка следующего дня переводит день вперёд и записывает его итог целиком', () => {
    const before = snap();
    expect(nextDay('clean')).toBe(true);
    expect(today()).toBe('Пт');
    const added = st().events.slice(scenarioById('steady').events.length);
    expect(added.every((e) => e.at === 'Пт')).toBe(true);
    expect(added[0]).toEqual({ type: 'slot_attended', at: 'Пт' });
    // Длина смены берётся из времени запланированного выхода
    expect(added[added.length - 1]).toEqual({ type: 'shift_closed', at: 'Пт', clean: true, hours: exitHours('09:00–16:00') });
    expect(snap().counters.shifts).toBe(before.counters.shifts + 1);
    expect(snap().shifts[4]).toMatchObject({ at: 'Пт', base: 50, tare: 20, total: 97, hours: 7 });
    expect(snap().access.booked).toBe(before.access.booked + 1);
    expect(snap().access.pct).toBe(100);
    expect(exit('Пт').status).toBe('attended');
    // Обычный день не роняет балл: он складывается из тех же частей, что и дни сценария
    expect(snap().shiftScore).toBe(96);
  });

  it('у рабочего дня четыре исхода: без замечаний, замечание магазина, тара не вся, длинная смена', () => {
    const totals: Record<string, number> = {};
    for (const outcome of ['clean', 'noted', 'tare', 'long'] as const) {
      start('steady');
      expect(nextDay(outcome)).toBe(true);
      const shift = snap().shifts[4];
      totals[outcome] = shift.total;
      expect(shift.remark).toBe(outcome === 'noted' ? 'store' : null);
      expect(shift.hours).toBe(outcome === 'long' ? RULES.load.stopAfterHours : 7);
    }
    expect(totals).toEqual({ clean: 97, noted: 72, tare: 77, long: 97 });
    // Длинный день даёт карточку «лучше закончить»
    expect(snap().load.longDay).toEqual({ at: 'Пт', hours: RULES.load.stopAfterHours });
  });

  it('пропуск выхода записывается на свой день и идёт в надёжность', () => {
    expect(nextDay('missed')).toBe(true);
    expect(today()).toBe('Пт');
    expect(lastEvent()).toEqual({ type: 'slot_missed', at: 'Пт', warnedAhead: false });
    expect(exit('Пт').status).toBe('missed');
    expect(snap().access).toMatchObject({ booked: 19, kept: 18, pct: 94, state: 'open' });
    expect(snap().access.spare.left).toBe(0);
  });

  it('исход дня должен подходить дню: без выхода нельзя отработать смену, с выходом нельзя взять выходной', () => {
    expect(nextDay('off')).toBe(false);          // на пятницу выход запланирован
    expect(today()).toBe('Чт');
    nextDay('clean');
    nextDay('clean');
    expect(today()).toBe('Сб');
    // На воскресенье выхода нет
    for (const outcome of ['clean', 'noted', 'tare', 'long', 'missed'] as const) expect(nextDay(outcome)).toBe(false);
    expect(today()).toBe('Сб');
    expect(nextDay('off')).toBe(true);
    expect(today()).toBe('Вс');
  });

  it('после воскресенья неделя закончена: нового дня нет, второго понедельника не бывает', () => {
    nextDay('clean');
    nextDay('clean');
    expect(weekOver()).toBe(false);
    nextDay('off');
    expect(weekOver()).toBe(true);
    expect(st().next).toBeNull();
    const size = st().events.length;
    for (const outcome of ['clean', 'noted', 'tare', 'long', 'missed', 'off'] as const) {
      expect(can({ t: 'day', outcome })).toBe(false);
      expect(nextDay(outcome)).toBe(false);
    }
    expect(remind('day')).toBe(false);
    expect(remind('hours')).toBe(false);
    expect(today()).toBe('Вс');
    expect(st().events).toHaveLength(size);
    // Смен за неделю шесть, часов меньше потолка: счёт не уходит во вторую неделю
    expect(snap().counters.shifts).toBe(6);
    expect(snap().load.hours).toBe(42);
    // Дни журнала идут только вперёд
    const days = st().events.map((e) => DAY_ORDER.indexOf(e.at));
    expect([...days].sort((a, b) => a - b)).toEqual(days);
    // Событие сегодняшнего дня подать ещё можно, оно ляжет на воскресенье
    expect(pushEvent({ type: 'client_thanks' })).toBe(true);
    expect(lastEvent().at).toBe('Вс');
  });

  it('день без работы обрывает серию рабочих дней, карточка отдыха пропадает', () => {
    nextDay('clean');
    nextDay('clean');
    expect(snap().load.daysInRow).toBe(7);
    expect(snap().load.rest).toBe(true);
    nextDay('off');
    expect(snap().load.daysInRow).toBe(0);
    expect(snap().load.rest).toBe(false);
  });

  it('после напоминания за два часа наступает утро дня выхода: итог дня записывается на сегодня', () => {
    expect(remind('hours')).toBe(true);
    expect(today()).toBe('Пт');
    expect(st().pending).toMatchObject({ at: 'Пт', when: 'today', status: 'planned' });
    expect(st().next).toMatchObject({ day: 'Пт' });
    // Утром серия рабочих дней держится: сегодня ещё можно выйти
    expect(snap().load.daysInRow).toBe(5);
    expect(nextDay('off')).toBe(false);
    expect(nextDay('clean')).toBe(true);
    expect(today()).toBe('Пт');
    expect(st().pending).toBeNull();
    expect(st().next?.day).toBe('Сб');
    expect(snap().load.daysInRow).toBe(6);
  });
});

/* ─────────────────────────── ВЫХОДЫ ЭТОЙ НЕДЕЛИ ─────────────────────────── */

describe('запланированные выходы и инструменты выхода', () => {
  beforeEach(() => start('steady'));

  it('на остаток недели у курьера есть выходы со сроком бесплатной отмены', () => {
    expect(st().exits.map((e) => [e.at, e.time, e.status, e.when, e.cancel])).toEqual([
      ['Пт', '09:00–16:00', 'planned', 'tomorrow', 'late'],
      ['Сб', '10:00–17:00', 'planned', 'later', 'free'],
    ]);
    // Срок — за freeCancelHours до начала: у пятничного выхода он прошёл сегодня утром
    expect(RULES.reliability.freeCancelHours).toBe(24);
    expect(exit('Пт').deadline).toEqual({ day: 'Чт', time: '09:00', passed: true });
    expect(exit('Сб').deadline).toEqual({ day: 'Пт', time: '10:00', passed: false });
    expect(st().nextExit?.at).toBe('Пт');
    expect(exitStart('10:00–17:00')).toBe(600);
    // Длина выхода считается с точностью до получаса; перевёрнутое или пустое время длины не даёт
    expect(exitHours('09:00–15:30')).toBe(6.5);
    expect(exitHours('10:00–17:00')).toBe(7);
    expect(exitHours('09:00–09:10')).toBe(0);
    expect(exitHours('15:00–09:00')).toBe(0);
    expect(exitHours('')).toBe(0);
    for (const sc of SCENARIOS) {
      start(sc.id);
      expect(st().exits.map((e) => e.at), sc.label).toEqual(sc.planned.map((p) => p.at));
      expect(st().exits.every((e) => e.active), sc.label).toBe(true);
    }
  });

  it('подтверждение меняет только состояние выхода: в журнале и в надёжности ничего нового', () => {
    const size = st().events.length;
    expect(confirmExit('Пт')).toBe(true);
    expect(exit('Пт').status).toBe('confirmed');
    expect(exit('Пт').active).toBe(true);
    expect(st().events).toHaveLength(size);
    expect(confirmExit('Пт')).toBe(false);       // уже подтверждён
    expect(confirmExit('Вс')).toBe(false);       // такого выхода нет
    expect(nextDay('clean')).toBe(true);
    expect(exit('Пт').status).toBe('attended');
  });

  it('передача: выход передаётся, пока его не взял коллега, а потом перестаёт числиться за курьером без пропуска', () => {
    const before = snap().access;
    expect(colleagueTook()).toBe(false);         // передавать пока нечего
    expect(handExit('Пт')).toBe(true);
    expect(exit('Пт').status).toBe('handing');
    expect(exit('Пт').active).toBe(true);        // пока никто не взял, выход за курьером
    expect(st().nextExit?.at).toBe('Пт');
    expect(handExit('Пт')).toBe(false);

    expect(colleagueTook()).toBe(true);
    expect(exit('Пт').status).toBe('handed');
    expect(exit('Пт').active).toBe(false);
    expect(lastEvent()).toEqual({ type: 'slot_handed', at: 'Пт' });
    // Ни пропуска, ни запланированного выхода: надёжность та же
    expect(snap().access).toMatchObject({ booked: before.booked, kept: before.kept, pct: 100 });
    expect(snap().counters.missedSlots).toBe(0);
    expect(st().nextExit?.at).toBe('Сб');
    // Пятница теперь день без выхода
    expect(nextDay('clean')).toBe(false);
    expect(nextDay('off')).toBe(true);
    expect(today()).toBe('Пт');
  });

  it('если выход никто не взял, он остаётся за курьером: можно выйти или подтвердить', () => {
    handExit('Пт');
    expect(confirmExit('Пт')).toBe(true);
    expect(exit('Пт').status).toBe('confirmed');
    expect(colleagueTook()).toBe(false);
    handExit('Пт');
    expect(nextDay('clean')).toBe(true);
    expect(exit('Пт').status).toBe('attended');
  });

  it('отмена завтрашнего выхода позже срока — половина пропуска, отмена за сутки бесплатная', () => {
    expect(cancelExit('Пт')).toBe(true);
    expect(exit('Пт').status).toBe('late');
    expect(lastEvent()).toEqual({ type: 'slot_missed', at: 'Пт', warnedAhead: true, late: true });
    expect(snap().counters.lateCancels).toBe(1);
    expect(snap().access).toMatchObject({ booked: 19, kept: 18.5, pct: 97 });
    expect(cancelExit('Пт')).toBe(false);        // отменён один раз

    expect(cancelExit('Сб')).toBe(true);
    expect(exit('Сб').status).toBe('cancelled');
    expect(lastEvent()).toEqual({ type: 'slot_missed', at: 'Сб', warnedAhead: true });
    expect(snap().access.booked).toBe(19);       // бесплатная отмена в счёт не идёт
    expect(st().nextExit).toBeNull();
    // День не сдвинулся: отмены записаны на дни выходов
    expect(today()).toBe('Чт');
  });

  it('отмена спрашивает подтверждение: без ответа «да» выход остаётся', () => {
    expect(askCancelExit('Вс')).toBe(false);
    expect(askCancelExit('Пт')).toBe(true);
    expect(st().ask).toEqual({ kind: 'cancel', at: 'Пт' });
    dismissAsk();
    expect(st().ask).toBeNull();
    expect(exit('Пт').status).toBe('planned');
    expect(confirmAsk()).toBe(false);            // спрашивать не о чем
    askCancelExit('Пт');
    expect(confirmAsk()).toBe(true);
    expect(st().ask).toBeNull();
    expect(exit('Пт').status).toBe('late');
  });

  it('вопрос об отмене не переживает уход с экрана и смену категории', () => {
    askCancelExit('Пт');
    setScreen('slots');
    expect(st().ask).toBeNull();
    askCancelExit('Пт');
    setCategory('partner');
    expect(st().ask).toBeNull();
    expect(exit('Пт').status).toBe('planned');
  });

  it('когда журнал действий показа полон, ответ «да» ничего не меняет, а вопрос закрывается', () => {
    while (toggleLeague()) { /* заполняем журнал действий до предела */ }
    expect(can({ t: 'league' })).toBe(false);
    expect(askCancelExit('Пт')).toBe(true);
    expect(confirmAsk()).toBe(false);
    expect(st().ask).toBeNull();
    expect(exit('Пт').status).toBe('planned');
    // Отмена последнего действия освобождает место в журнале
    expect(undo()).toBe(true);
    expect(can({ t: 'league' })).toBe(true);
  });

  it('передача спрашивает подтверждение: без ответа «да» выход не передаётся', () => {
    expect(askHandExit('Вс')).toBe(false);       // такого выхода нет
    expect(askHandExit('Пт')).toBe(true);
    expect(st().ask).toEqual({ kind: 'hand', at: 'Пт' });
    dismissAsk();
    expect(exit('Пт').status).toBe('planned');
    askHandExit('Пт');
    expect(confirmAsk()).toBe(true);
    expect(st().ask).toBeNull();
    expect(exit('Пт').status).toBe('handing');
    // Выход уже передаётся: спрашивать второй раз не о чем
    expect(askHandExit('Пт')).toBe(false);
  });

  it('после шести рабочих дней подряд завтрашний выход отменяется бесплатно, один раз и на свой день', () => {
    expect(st().restOffer).toBeNull();
    expect(takeRest()).toBe(false);
    nextDay('clean');                             // пятница: шестой рабочий день подряд
    expect(snap().load).toMatchObject({ daysInRow: 6, rest: true, restReason: 'days' });
    expect(exit('Сб')).toMatchObject({ when: 'tomorrow', cancel: 'rest' });
    expect(st().restOffer?.at).toBe('Сб');

    const size = st().events.length;
    const score = snap().shiftScore;
    const booked = snap().access.booked;
    expect(takeRest()).toBe(true);
    // Запись ложится на субботу, хотя сегодня пятница
    expect(today()).toBe('Пт');
    expect(lastEvent()).toEqual({ type: 'slot_missed', at: 'Сб', warnedAhead: true, late: true });
    expect(exit('Сб').status).toBe('cancelled');
    // Движок такую отмену не учитывает: ни баллов, ни надёжности она не стоит
    expect(snap().counters.lateCancels).toBe(0);
    expect(snap().access.booked).toBe(booked);
    expect(snap().access.pct).toBe(100);
    expect(snap().shiftScore).toBe(score);
    expect(snap().load.rest).toBe(false);
    expect(snap().feed.some((f) => f.at === 'Сб' && f.detail === 'Не учтено: отмена после 6 рабочих дней подряд без последствий')).toBe(true);

    // Повторное нажатие ничего не добавляет
    expect(st().restOffer).toBeNull();
    expect(takeRest()).toBe(false);
    expect(takeRest()).toBe(false);
    expect(st().events).toHaveLength(size + 1);
    // Суббота теперь день без выхода, серия на ней обрывается
    expect(nextDay('off')).toBe(true);
    expect(snap().load.daysInRow).toBe(0);
  });

  it('напоминание за сутки показывает баннер о завтрашнем выходе и пропадает после действия', () => {
    expect(st().reminder).toBeNull();
    expect(remind('day')).toBe(true);
    expect(st().reminder).toMatchObject({ kind: 'day', exit: { at: 'Пт', cancel: 'late' } });
    expect(today()).toBe('Чт');
    expect(remind('day')).toBe(false);           // то же напоминание уже на экране
    expect(confirmExit('Пт')).toBe(true);
    expect(st().reminder).toBeNull();

    remind('day');
    handExit('Пт');
    expect(st().reminder).toBeNull();
    confirmExit('Пт');
    remind('day');
    cancelExit('Пт');
    expect(st().reminder).toBeNull();
    // Теперь ближайший выход послезавтра: напоминать пока рано
    expect(st().nextExit?.at).toBe('Сб');
    expect(remind('day')).toBe(false);
    expect(remind('hours')).toBe(false);
  });

  it('напоминание за два часа: утро дня выхода, действия те же, отмена уже поздняя', () => {
    expect(remind('hours')).toBe(true);
    expect(st().reminder).toMatchObject({ kind: 'hours', exit: { at: 'Пт', when: 'today', cancel: 'late' } });
    expect(REMINDERS).toEqual({ day: 24, hours: 2 });
    expect(remind('day')).toBe(false);           // выход уже сегодня
    expect(handExit('Пт')).toBe(true);
    expect(st().reminder).toBeNull();
    expect(colleagueTook()).toBe(true);
    expect(exit('Пт').status).toBe('handed');
    // Выхода сегодня больше нет: на экране вечер, следующий день суббота
    expect(st().pending).toBeNull();
    expect(st().next?.day).toBe('Сб');
    expect(snap().access.pct).toBe(100);
  });

  it('итог дня убирает напоминание, и выход, который взял коллега, тоже', () => {
    remind('day');
    nextDay('clean');
    expect(st().reminder).toBeNull();

    start('steady');
    handExit('Пт');
    remind('day');                                // выход ещё за курьером: напоминание приходит
    expect(st().reminder?.exit.status).toBe('handing');
    colleagueTook();
    expect(st().reminder).toBeNull();
  });

  it('в просевшей неделе между выходами есть день без выхода: напоминание приходит только накануне', () => {
    start('dip');
    expect(st().exits.map((e) => [e.at, e.cancel])).toEqual([['Пт', 'late'], ['Вс', 'free']]);
    cancelExit('Пт');
    expect(snap().access).toMatchObject({ booked: 19, kept: 16.5, pct: 86 });
    expect(remind('day')).toBe(false);
    nextDay('off');
    expect(remind('day')).toBe(false);
    nextDay('off');
    expect(today()).toBe('Сб');
    expect(remind('day')).toBe(true);
    expect(st().reminder?.exit.at).toBe('Вс');
  });
});

/* ─────────────────────────── ВЫХОДЫ СЛЕДУЮЩЕЙ НЕДЕЛИ ─────────────────────────── */

describe('выходы следующей недели', () => {
  beforeEach(() => start('steady'));

  it('доля ранних выходов совпадает с правилами, календарных чисел нет', () => {
    const early = NEXT_WEEK.filter((s) => s.early).length;
    expect(Math.round((early / NEXT_WEEK.length) * 100)).toBe(RULES.reliability.earlySharePct);
    for (const s of NEXT_WEEK) {
      expect(DAY_ORDER).toContain(s.day);
      expect(s.time).toMatch(/^\d\d:\d\d–\d\d:\d\d$/);
      expect(Object.keys(s).sort().filter((k) => k !== 'taken')).toEqual(['day', 'early', 'time']);
    }
  });

  it('вечером четверга ранние выходы открыты, общие откроются в пятницу в 12:00', () => {
    expect(st().slots.map((x) => [x.day, x.early, x.state])).toEqual([
      ['Пн', true, 'free'], ['Вт', false, 'later'], ['Ср', true, 'free'], ['Чт', true, 'taken'], ['Пт', false, 'later'],
    ]);
    expect(slot('Вт').opens).toEqual(RULES.reliability.generalOpens);
    expect(slot('Пн').opens).toBeNull();
  });

  it('состояние считается от сегодняшнего дня: утром пятницы общие ещё закрыты, вечером открыты всем', () => {
    remind('hours');                              // пятница, 07:00
    expect(slot('Вт').state).toBe('later');
    nextDay('clean');                             // пятница, вечер
    expect(st().slots.map((x) => x.state)).toEqual(['free', 'free', 'free', 'taken', 'free']);
  });

  it('при паузе раннего планирования ранние выходы открываются вместе с общими', () => {
    start('dip');
    expect(snap().access.state).toBe('paused');
    expect(st().slots.map((x) => x.state)).toEqual(['later', 'later', 'later', 'taken', 'later']);
    expect(slot('Пн').opens).toEqual(RULES.reliability.generalOpens);
    expect(pickSlot('Пн')).toBe(false);
    nextDay('clean');
    expect(snap().access.state).toBe('paused');
    expect(slot('Пн').state).toBe('free');
    expect(pickSlot('Пн')).toBe(true);
  });

  it('новичку раннее планирование открыто без условий', () => {
    start('rookie');
    expect(slot('Пн').state).toBe('free');
    expect(pickSlot('Пн')).toBe(true);
  });

  it('выбрать можно только открытый свободный выход', () => {
    expect(pickSlot('Пн')).toBe(true);
    expect(st().mySlots).toEqual(['Пн']);
    expect(slot('Пн').state).toBe('mine');
    expect(pickSlot('Пн')).toBe(false);          // уже выбран
    expect(pickSlot('Вт')).toBe(false);          // общий, ещё не открыт
    expect(pickSlot('Чт')).toBe(false);          // занят другим курьером
    expect(pickSlot('Сб')).toBe(false);          // такого выхода нет
    expect(st().mySlots).toEqual(['Пн']);
  });

  it('отпустить свой выход можно только с подтверждением', () => {
    pickSlot('Пн');
    expect(toggleSlot('Пн')).toBe(false);
    expect(st().mySlots).toEqual(['Пн']);        // нажатие только задаёт вопрос
    expect(st().ask).toEqual({ kind: 'release', day: 'Пн' });
    dismissAsk();
    expect(st().mySlots).toEqual(['Пн']);
    toggleSlot('Пн');
    expect(confirmAsk()).toBe(true);
    expect(st().mySlots).toEqual([]);
    expect(st().ask).toBeNull();
    expect(releaseSlot('Пн')).toBe(false);       // отпускать нечего
    // Свободный выход то же нажатие выбирает сразу
    expect(toggleSlot('Ср')).toBe(true);
    expect(st().mySlots).toEqual(['Ср']);
  });

  it('выбранный выход остаётся за курьером и на паузе раннего планирования, и после пропусков', () => {
    pickSlot('Пн');
    nextDay('missed');
    nextDay('missed');
    expect(snap().access.pct).toBe(90);
    expect(st().mySlots).toEqual(['Пн']);
    expect(slot('Пн').state).toBe('mine');

    start('dip');
    nextDay('clean');                             // пятница: общие выходы открыты, пауза ещё действует
    pickSlot('Пн');
    expect(snap().access.state).toBe('paused');
    expect(slot('Пн').state).toBe('mine');
    // На паузе вопрос перед отказом тот же: одним нажатием выход не потерять
    expect(toggleSlot('Пн')).toBe(false);
    expect(st().mySlots).toEqual(['Пн']);
    expect(st().ask).toEqual({ kind: 'release', day: 'Пн' });
  });

  it('курьеру партнёра и штатному выходы назначает компания: выбрать выход нельзя', () => {
    setCategory('partner');
    expect(pickSlot('Пн')).toBe(false);
    setCategory('staff');
    expect(toggleSlot('Пн')).toBe(false);
    setCategory('self');
    expect(pickSlot('Пн')).toBe(true);
  });
});

/* ─────────────────────────── НЕ ПО МОЕЙ ВИНЕ ─────────────────────────── */

describe('не по моей вине', () => {
  beforeEach(() => start('dip'));

  it('причина с данными системы применяется сразу: событие остаётся, но не учитывается', () => {
    const size = st().events.length;
    const target = lowRatings()[0];
    expect(snap().counters.lowRatings).toBe(1);
    expect(contest(target.index, 'store_delay')).toBe(true);   // в четверг заказы собирали с опозданием
    expect(st().events).toHaveLength(size);
    expect(st().events[target.index]).toMatchObject({ excused: 'store_delay' });
    expect(st().appeals).toEqual([{
      index: target.index, reason: 'store_delay', status: 'approved', by: 'system',
      found: 'заказы в четверг собирали с опозданием',
    }]);
    expect(snap().counters.lowRatings).toBe(0);
    expect(snap().fixes.map((f) => f.id)).not.toContain('ratings');
    // Куратору такая заявка не уходит
    expect(st().queue.filter((q) => q.own)).toEqual([]);
  });

  it('без совпадения с данными системы заявка уходит куратору и до решения ничего не меняет', () => {
    const before = snap();
    const target = complaints()[0];
    expect(contest(target.index, 'weather')).toBe(true);       // предупреждение было на среду, жалоба за четверг
    expect(st().appeals).toEqual([{
      index: target.index, reason: 'weather', status: 'pending', by: 'curator',
      missed: 'штормового предупреждения на этот день',
    }]);
    expect(isExcused(st().events[target.index])).toBe(false);
    expect(snap().shiftScore).toBe(before.shiftScore);
    expect(snap().weekPoints).toBe(before.weekPoints);

    const miss = misses()[0];
    contest(miss.index, 'app_failure');                        // сбоя во вторник система не нашла
    expect(st().appeals[1]).toMatchObject({ status: 'pending', by: 'curator', missed: 'сбоя приложения в этот день' });
    expect(snap().access.state).toBe('paused');
    expect(snap().access.pct).toBe(before.access.pct);
  });

  it('причина «Инцидент в этот день» подтверждается только отметкой об инциденте за этот день', () => {
    const target = complaints()[0];
    expect(target.at).toBe('Чт');
    contest(target.index, 'incident');                         // инцидент был в среду, жалоба за четверг
    expect(st().appeals[0]).toMatchObject({ status: 'pending', by: 'curator', missed: 'отметки об инциденте в этот день' });
    expect(st().events.some(isExcused)).toBe(false);
  });

  it('причину, которую проверяет куратор, система не подтверждает никогда', () => {
    const target = complaints()[0];
    contest(target.index, 'packing');
    expect(st().appeals).toEqual([{ index: target.index, reason: 'packing', status: 'pending', by: 'curator' }]);
    expect(snap().shiftScore).toBe(72);
  });

  it('у причины «Другое» пояснение обязательно, не длиннее 200 знаков', () => {
    const target = complaints()[0];
    expect(contest(target.index, 'other')).toBe(false);
    expect(contest(target.index, 'other', '   ')).toBe(false);
    expect(contest(target.index, 'other', 'я'.repeat(NOTE_MAX + 1))).toBe(false);
    expect(st().appeals).toEqual([]);
    expect(contest(target.index, 'other', '  Пакет порвался у двери, <b>фото</b> есть  ')).toBe(true);
    // Текст хранится как есть, без разметки его делает экран
    expect(st().appeals[0]).toEqual({
      index: target.index, reason: 'other', status: 'pending', by: 'curator',
      note: 'Пакет порвался у двери, <b>фото</b> есть',
    });
    expect(st().queue[0]).toMatchObject({ own: true, note: 'Пакет порвался у двери, <b>фото</b> есть', who: 'Ислам' });
  });

  it('к остальным причинам пояснение можно приложить, но оно не обязательно', () => {
    const target = complaints()[0];
    expect(contest(target.index, 'packing', 'Коробка была мокрая ещё на сборке')).toBe(true);
    expect(st().appeals[0].note).toBe('Коробка была мокрая ещё на сборке');
    const miss = misses()[0];
    expect(contest(miss.index, 'company', '')).toBe(true);     // пустое пояснение не мешает
    expect(st().appeals[1].note).toBeUndefined();
  });

  it('запись магазина: заявка всегда уходит куратору, после согласия смена без замечания и тара засчитана', () => {
    const before = snap();
    const tareRow = rows().find((d) => d.kind === 'store')!;
    expect(tareRow).toMatchObject({ label: 'Тара возвращена не вся', effect: 'за тару в эту смену нет баллов' });
    // Причины от других споров к записи магазина не подходят
    expect(contest(tareRow.index, 'health')).toBe(false);
    expect(contest(tareRow.index, 'packing')).toBe(false);
    expect(contest(tareRow.index, 'store_error')).toBe(true);
    expect(st().appeals[0]).toEqual({ index: tareRow.index, reason: 'store_error', status: 'pending', by: 'curator' });
    expect(snap().weekPoints).toBe(before.weekPoints);
    expect(approveAppeal(tareRow.index)).toBe(true);
    expect(st().events[tareRow.index]).toMatchObject({ type: 'tare_returned', all: false, excused: 'store_error' });
    expect(snap().weekPoints).toBe(before.weekPoints + 20);
    expect(rows().find((d) => d.index === tareRow.index)!.excused).toBe('store_error');
    expect(snap().feed.find((f) => f.index === tareRow.index)).toMatchObject({ text: 'Вся тара возвращена', delta: 20 });

    // Замечание магазина при закрытии пятничной смены
    expect(nextDay('noted')).toBe(true);
    const noted = rows().find((d) => d.kind === 'store' && d.label === 'Смена с замечанием')!;
    const points = snap().weekPoints;
    expect(contest(noted.index, 'other', 'Сумку сдал чистой, есть фото')).toBe(true);
    expect(declineAppeal(noted.index, 'Запись о закрытии смены подтверждена фотографией.')).toBe(true);
    expect(snap().weekPoints).toBe(points);
    expect(rows().find((d) => d.index === noted.index)!.excused).toBeUndefined();
  });

  it('куратор согласился: событие получает пометку, смена четверга снова без замечаний', () => {
    const before = snap();
    expect(before.shiftScore).toBe(72);
    const target = complaints()[0];
    contest(target.index, 'packing');
    expect(approveAppeal(target.index)).toBe(true);
    expect(st().appeals).toEqual([{ index: target.index, reason: 'packing', status: 'approved', by: 'curator', decided: 1 }]);
    expect(st().events[target.index]).toMatchObject({ excused: 'packing' });
    expect(snap().weekPoints).toBe(before.weekPoints + 25);
    expect(snap().shiftScore).toBe(80);
    expect(snap().counters.cleanShifts).toBe(3);
    expect(snap().feed.some((f) => f.kind === 'excused' && f.detail === 'Не учтено: повреждено при сборке или упаковке в магазине')).toBe(true);
    expect(approveAppeal(target.index)).toBe(false);           // решение уже принято
  });

  it('куратор отказал: только с письменной причиной, событие считается как раньше', () => {
    const before = snap();
    const target = complaints()[0];
    contest(target.index, 'packing');
    expect(declineAppeal(target.index, '')).toBe(false);
    expect(declineAppeal(target.index, '   ')).toBe(false);
    expect(declineAppeal(target.index, 'я'.repeat(NOTE_MAX + 1))).toBe(false);
    expect(st().appeals[0].status).toBe('pending');

    expect(declineAppeal(target.index, ` ${DECLINE_TEMPLATES[0]} `)).toBe(true);
    expect(st().appeals).toEqual([{
      index: target.index, reason: 'packing', status: 'declined', by: 'curator', decided: 1, reply: DECLINE_TEMPLATES[0],
    }]);
    expect(isExcused(st().events[target.index])).toBe(false);
    // Ни балл, ни надёжность после отказа не меняются
    expect(snap().shiftScore).toBe(before.shiftScore);
    expect(snap().weekPoints).toBe(before.weekPoints);
    expect(snap().access.pct).toBe(before.access.pct);
    expect(snap().fixes).toEqual(before.fixes);
    // Подать заявку на то же событие ещё раз или передумать нельзя
    expect(contest(target.index, 'other', 'ещё раз')).toBe(false);
    expect(approveAppeal(target.index)).toBe(false);
    expect(declineAppeal(target.index, 'ещё раз')).toBe(false);
    expect(st().appeals).toHaveLength(1);
  });

  it('готовых причин отказа четыре, и каждая проходит как письменная причина', () => {
    expect(DECLINE_TEMPLATES).toHaveLength(4);
    for (const text of DECLINE_TEMPLATES) expect(cleanNote(text)).toBe(text);
  });

  it('повторная заявка на то же событие не дублируется, снятое событие не оспаривается снова', () => {
    const target = complaints()[0];
    expect(contest(target.index, 'packing')).toBe(true);
    expect(contest(target.index, 'packing')).toBe(false);
    expect(contest(target.index, 'weather')).toBe(false);
    expect(st().appeals).toHaveLength(1);
    approveAppeal(target.index);
    expect(contest(target.index, 'packing')).toBe(false);
    expect(st().appeals).toHaveLength(1);
  });

  it('неизвестная и неподходящая причины не принимаются, как и событие, которое нельзя оспорить', () => {
    const order = complaints()[0];
    const miss = misses()[0];
    expect(contest(order.index, 'unknown' as never)).toBe(false);
    expect(contest(order.index, 'company')).toBe(false);   // «выход отменила компания» жалобу не объясняет
    expect(contest(order.index, 'health')).toBe(false);    // болезнь объясняет только пропущенный выход
    expect(contest(miss.index, 'customer')).toBe(false);   // «клиент не открыл» пропущенный выход не объясняет
    expect(contest(0, 'weather')).toBe(false);             // событие 0 — выход, на который курьер вышел
    expect(contest(9999, 'weather')).toBe(false);
    expect(st().appeals).toEqual([]);
    expect(st().events.some(isExcused)).toBe(false);
  });

  it('снятый пропуск возвращает раннее планирование, балл при этом не меняется', () => {
    // 16 из 18 выходов за четыре недели: 88%, запасной пропуск уже использован
    const before = snap();
    expect(before.access).toMatchObject({ state: 'paused', pct: 88 });
    expect(before.access.spare.left).toBe(0);

    contest(misses()[0].index, 'company');       // выход во вторник перенесла компания
    expect(snap().access).toMatchObject({ state: 'open', booked: 17, pct: 94 });
    expect(snap().shiftScore).toBe(before.shiftScore);
    // Паузы в пересчитанном журнале не было вовсе, поэтому и вех о ней нет
    expect(snap().feed.some((f) => f.kind === 'access')).toBe(false);
    // Ранние выходы снова открыты
    expect(slot('Пн').state).toBe('free');
  });

  it('пропуск, записанный в показе, система подтверждает по своим данным за этот день', () => {
    nextDay('missed');                            // пятница: пропуск
    const added = misses().find((d) => d.at === 'Пт')!;
    expect(snap().counters.missedSlots).toBe(2);
    contest(added.index, 'app_failure');          // сбоя в пятницу система не нашла
    expect(st().appeals[0].status).toBe('pending');
    undo();
    contest(added.index, 'weather');              // штормовое предупреждение на пятницу объявлено
    expect(st().appeals[0]).toMatchObject({ status: 'approved', by: 'system', found: 'штормовое предупреждение на пятницу' });
    expect(snap().counters.missedSlots).toBe(1);
  });

  it('заявка на событие, добавленное в показе, работает так же', () => {
    start('steady');
    const before = snap().weekPoints;
    pushEvent({ type: 'complaint', kind: 'damage' });
    const added = st().events.length - 1;
    expect(snap().weekPoints).toBe(before - 25);  // смена четверга стала с замечанием
    contest(added, 'other', 'Заказ повредили до меня');
    expect(snap().weekPoints).toBe(before - 25);
    approveAppeal(added);
    expect(snap().weekPoints).toBe(before);
  });

  it('список причин раскрывается и сворачивается, шторка открывается и закрывается', () => {
    const target = rows()[0];
    openSheet('appeal');
    expect(st().sheet).toBe('appeal');
    pickDispute(target.index);
    expect(st().picked).toBe(target.index);
    pickDispute(target.index);
    expect(st().picked).toBeNull();
    pickDispute(target.index);
    closeSheet();
    expect(st().sheet).toBeNull();
    expect(st().picked).toBeNull();
  });

  it('сброс сценария очищает заявки и пометки', () => {
    contest(complaints()[0].index, 'other', 'пояснение');
    contest(misses()[0].index, 'company');
    resetScenario();
    expect(st().appeals).toEqual([]);
    expect(st().events.some(isExcused)).toBe(false);
    expect(st().events).toBe(scenarioById('dip').events);
  });
});

describe('причина «Болею»', () => {
  beforeEach(() => start('dip'));

  it('принимается сразу, без справки, и приостанавливает планирование новых выходов на три дня', () => {
    const miss = misses()[0];
    expect(contest(miss.index, 'health')).toBe(true);
    expect(st().appeals).toEqual([{ index: miss.index, reason: 'health', status: 'approved', by: 'rule' }]);
    expect(st().events[miss.index]).toMatchObject({ excused: 'health' });
    expect(snap().access.state).toBe('open');
    expect(RULES.reliability.sickHoldDays).toBe(3);
    // Пропуск был во вторник, сегодня четверг: остался один день паузы
    expect(snap().access.hold).toMatchObject({ from: 'Вт', days: 3, daysLeft: 1, resumes: 'Пт' });
    expect(snap().feed.some((f) => f.text === 'Планирование новых выходов приостановлено')).toBe(true);
  });

  it('пока пауза действует, новый выход выбрать нельзя, а в пятницу планирование открывается', () => {
    contest(misses()[0].index, 'health');
    expect(st().slots.map((x) => x.state)).toEqual(['hold', 'hold', 'hold', 'taken', 'hold']);
    expect(pickSlot('Пн')).toBe(false);
    expect(toggleSlot('Пн')).toBe(false);
    expect(st().mySlots).toEqual([]);
    nextDay('clean');
    expect(today()).toBe('Пт');
    expect(snap().access.hold).toBeNull();
    expect(pickSlot('Пн')).toBe(true);
  });

  it('уже выбранные выходы на время паузы остаются, отпустить их можно', () => {
    start('steady');
    pickSlot('Пн');
    cancelExit('Пт');                             // поздняя отмена завтрашнего выхода
    const late = misses()[0];
    expect(late.at).toBe('Пт');
    expect(snap().access.pct).toBe(97);
    expect(contest(late.index, 'health')).toBe(true);
    // Отмена больше не учитывается, пауза считается от дня выхода
    expect(snap().access.pct).toBe(100);
    expect(snap().access.hold).toMatchObject({ from: 'Пт', daysLeft: 3, resumes: 'Пн' });
    expect(st().mySlots).toEqual(['Пн']);
    expect(slot('Пн').state).toBe('mine');
    expect(slot('Ср').state).toBe('hold');
    expect(releaseSlot('Пн')).toBe(true);
    expect(pickSlot('Пн')).toBe(false);          // вернуть его до конца паузы нельзя
  });

  it('к жалобе и оценке не применяется', () => {
    expect(contest(complaints()[0].index, 'health')).toBe(false);
    expect(contest(lowRatings()[0].index, 'health')).toBe(false);
    expect(snap().access.hold).toBeNull();
  });
});

/* ─────────────────────────── КУРАТОР ─────────────────────────── */

describe('очередь куратора и счётчики обращений', () => {
  beforeEach(() => start('dip'));

  it('к началу показа в очереди три заявки других курьеров, счётчики — пример', () => {
    expect(st().queue.map((q) => [q.id, q.own, q.status])).toEqual(CURATOR_QUEUE.map((q) => [q.id, false, 'pending']));
    expect(st().appealStats).toEqual({
      month: STORE_APPEALS.month, upheld: STORE_APPEALS.upheld, answered: STORE_APPEALS.answered, avgDays: 2, avgText: '2,0',
    });
    // Неотвеченных обращений в примере столько же, сколько заявок в очереди
    expect(STORE_APPEALS.month - STORE_APPEALS.answered).toBe(CURATOR_QUEUE.length);
    expect(ownQueueIndex(ownQueueId(17))).toBe(17);
    expect(ownQueueIndex('q1')).toBeNull();
  });

  it('заявка курьера встаёт первой, счётчик обращений растёт', () => {
    const first = complaints()[0];
    contest(first.index, 'packing');
    expect(st().queue[0]).toMatchObject({
      id: ownQueueId(first.index), own: true, who: 'Ислам', label: 'Жалоба на повреждение', at: 'Чт',
      reason: 'packing', reasonLabel: 'Повреждено при сборке или упаковке в магазине', status: 'pending', waitDays: 0,
    });
    expect(st().appealStats.month).toBe(42);
    // Следующая заявка встаёт перед ней
    const miss = misses()[0];
    contest(miss.index, 'app_failure');
    expect(st().queue.slice(0, 2).map((q) => q.id)).toEqual([ownQueueId(miss.index), ownQueueId(first.index)]);
    expect(st().queue[0].missed).toBe('сбоя приложения в этот день');
    expect(st().appealStats.month).toBe(43);
    // Заявка, которую подтвердила система, в очередь не попадает
    contest(lowRatings()[0].index, 'store_delay');
    expect(st().queue.filter((q) => q.own)).toHaveLength(2);
    expect(st().appealStats.month).toBe(43);
  });

  it('решения меняют счётчики: в пользу курьера и средний срок ответа', () => {
    const target = complaints()[0];
    contest(target.index, 'packing');
    expect(decideQueue(ownQueueId(target.index), true)).toBe(true);
    expect(st().queue[0].status).toBe('approved');
    expect(st().events[target.index]).toMatchObject({ excused: 'packing' });
    // Ответ в день подачи: 76 дней на 39 ответов
    expect(st().appealStats).toMatchObject({ month: 42, upheld: 14, answered: 39, avgText: '1,9' });

    expect(decideQueue('q1', true)).toBe(true);
    expect(st().appealStats).toMatchObject({ month: 42, upheld: 15, answered: 40 });
    expect(decideQueue('q1', false, 'поздно')).toBe(false);    // решение уже принято

    expect(decideQueue('q2', false)).toBe(false);              // отказ без причины
    expect(decideQueue('q2', false, '  ')).toBe(false);
    expect(decideQueue('q2', false, DECLINE_TEMPLATES[1])).toBe(true);
    expect(st().queue.find((q) => q.id === 'q2')).toMatchObject({ status: 'declined', reply: DECLINE_TEMPLATES[1] });
    expect(st().appealStats).toMatchObject({ upheld: 15, answered: 41 });
    expect(decideQueue('q9', true)).toBe(false);               // такой заявки нет
  });

  it('средний срок ответа учитывает, сколько дней ждала заявка', () => {
    // Заявка-пример ждала два дня: 78 дней на 39 ответов
    decideQueue('q2', true);
    expect(st().appealStats).toMatchObject({ answered: 39, avgDays: 2, avgText: '2,0' });
    // Заявке курьера отвечают в день подачи: 78 дней на 40 ответов
    const target = complaints()[0];
    contest(target.index, 'packing');
    approveAppeal(target.index);
    expect(st().appealStats).toMatchObject({ answered: 40, avgDays: 2, avgText: '2,0' });
    decideQueue('q1', false, DECLINE_TEMPLATES[0]);
    decideQueue('q3', true);
    // 81 день на 42 ответа
    expect(st().appealStats).toMatchObject({ month: 42, upheld: 16, answered: 42, avgDays: 1.9, avgText: '1,9' });
  });

  it('отказ по заявке курьера через очередь требует причину и не трогает событие', () => {
    const target = complaints()[0];
    contest(target.index, 'packing');
    const id = ownQueueId(target.index);
    expect(decideQueue(id, false)).toBe(false);
    expect(decideQueue(id, false, DECLINE_TEMPLATES[0])).toBe(true);
    expect(st().queue[0]).toMatchObject({ status: 'declined', reply: DECLINE_TEMPLATES[0] });
    expect(st().appealStats).toMatchObject({ upheld: 13, answered: 39 });
    expect(isExcused(st().events[target.index])).toBe(false);
  });
});

/* ─────────────────────────── ИНЦИДЕНТ, ЛИГА, УРОКИ ─────────────────────────── */

describe('отметка «Я в порядке»', () => {
  it('относится к конкретному инциденту: о следующем приложение спросит снова', () => {
    start('dip');
    expect(st().incidents.map((i) => [i.at, i.acked])).toEqual([['Ср', false]]);
    expect(ackIncident()).toBe(true);
    expect(st().incidents[0].acked).toBe(true);
    expect(ackIncident()).toBe(false);            // отмечать больше нечего

    pushEvent({ type: 'incident' });
    expect(st().incidents.map((i) => [i.at, i.acked])).toEqual([['Ср', true], ['Чт', false]]);
    expect(ackIncident(st().incidents[1].index)).toBe(true);
    expect(ackIncident(st().incidents[1].index)).toBe(false);
    expect(ackIncident(0)).toBe(false);           // событие 0 не инцидент
    expect(st().incidents.every((i) => i.acked)).toBe(true);

    // Отмена последнего действия возвращает вопрос, сброс сценария снимает все отметки
    undo();
    expect(st().incidents[1].acked).toBe(false);
    resetScenario();
    expect(st().incidents.map((i) => i.acked)).toEqual([false]);
  });

  it('без номера отмечается последний неотмеченный инцидент, потом предыдущий', () => {
    start('dip');
    pushEvent({ type: 'incident' });
    expect(st().incidents.map((i) => i.at)).toEqual(['Ср', 'Чт']);
    expect(ackIncident()).toBe(true);
    expect(st().incidents.map((i) => i.acked)).toEqual([false, true]);
    expect(ackIncident()).toBe(true);
    expect(st().incidents.map((i) => i.acked)).toEqual([true, true]);
    expect(ackIncident()).toBe(false);
  });

  it('в ровной неделе инцидентов нет, пока его не подали', () => {
    start('steady');
    expect(st().incidents).toEqual([]);
    expect(ackIncident()).toBe(false);
  });
});

describe('лига по желанию', () => {
  beforeEach(() => start('steady'));

  it('по умолчанию выключена и включается только самим курьером', () => {
    expect(st().leagueOptIn).toBe(false);
    expect(snap().league).toBeNull();
    expect(toggleLeague()).toBe(true);
    expect(st().leagueOptIn).toBe(true);
    expect(snap().league?.third).toBe('top');
  });

  it('выйти можно в любой момент, и это ничего не меняет в остальном', () => {
    const before = snap();
    toggleLeague();
    toggleLeague();
    expect(snap()).toEqual(before);
  });

  it('события текущей недели треть не меняют: в счёт идут законченные недели', () => {
    toggleLeague();
    const before = snap().league;
    pushEvent({ type: 'complaint', kind: 'damage' });
    nextDay('noted');
    expect(snap().league).toEqual(before);
  });

  it('смена сценария — другой курьер: его согласие не переносится', () => {
    toggleLeague();
    setScenario('dip');
    expect(st().leagueOptIn).toBe(false);
    expect(snap().league).toBeNull();
  });

  it('новичку лига не считается, даже если он её включил', () => {
    setScenario('rookie');
    toggleLeague();
    expect(snap().league).toBeNull();
  });

  it('у курьера партнёра и у штатного лиги нет', () => {
    toggleLeague();
    setCategory('partner');
    expect(snap().league).toBeNull();
    expect(toggleLeague()).toBe(false);
    setCategory('staff');
    expect(snap().league).toBeNull();
    // Согласие самозанятого не потерялось
    setCategory('self');
    expect(snap().league?.third).toBe('top');
  });
});

describe('уроки новичка', () => {
  beforeEach(() => start('rookie'));

  it('отмеченные пункты списка — это уроки из журнала', () => {
    const passed = st().events.flatMap((e) => (e.type === 'training' ? [ROOKIE_LESSONS.indexOf(e.topic)] : []));
    expect(passed).toEqual([0, 1, 2, 3]);
    expect(st().checklist).toEqual(passed);
  });

  it('пройденный урок ложится в журнал на сегодня и отмечает свой пункт, второй раз не проходится', () => {
    expect(passLesson(4)).toBe(true);
    expect(lastEvent()).toEqual({ type: 'training', at: 'Чт', topic: ROOKIE_LESSONS[4] });
    expect(st().checklist).toEqual([0, 1, 2, 3, 4]);
    expect(snap().feed.find((f) => f.text === 'Урок пройден')).toMatchObject({ at: 'Чт', detail: ROOKIE_LESSONS[4] });
    // Уроки первых смен в знак «Школа курьера» не идут
    expect(snap().feed.some((f) => f.kind === 'badge' && f.text === 'Знак «Школа курьера»')).toBe(false);
    expect([...snap().badges, ...snap().earlyBadges].some((b) => b.id === 'school')).toBe(false);
    expect(passLesson(4)).toBe(false);
    expect(passLesson(0)).toBe(false);
    expect(passLesson(99)).toBe(false);
    undo();
    expect(st().checklist).toEqual([0, 1, 2, 3]);
  });
});

/* ─────────────────────────── ОТМЕНА И СБРОС ─────────────────────────── */

describe('отменить последнее', () => {
  beforeEach(() => start('dip'));

  it('события сценария отменить нельзя', () => {
    const scenario = scenarioById('dip');
    expect(st().canUndo).toBe(false);
    expect(st().undoLabel).toBeNull();
    for (let i = 0; i < 5; i++) expect(undo()).toBe(false);
    expect(st().events).toBe(scenario.events);
    expect(snap().shiftScore).toBe(72);
  });

  it('отменяет действия показа по одному, в обратном порядке, включая заявки и решения', () => {
    const scenario = scenarioById('dip');
    const miss = misses()[0];
    const complaint = complaints()[0];

    pushEvent({ type: 'rating', stars: 5 });
    expect(st().undoLabel).toBe('оценка 5');
    contest(miss.index, 'company');                // подтвердила система
    expect(st().undoLabel).toBe('заявка «не по моей вине»');
    contest(complaint.index, 'packing');           // ушла куратору
    approveAppeal(complaint.index);
    expect(st().undoLabel).toBe('решение куратора');
    nextDay('clean');
    expect(st().undoLabel).toBe('рабочий день');
    expect(today()).toBe('Пт');

    expect(undo()).toBe(true);                     // день
    expect(today()).toBe('Чт');
    expect(exit('Пт').status).toBe('planned');
    expect(st().events).toHaveLength(scenario.events.length + 1);

    expect(undo()).toBe(true);                     // решение куратора
    expect(st().appeals[1]).toEqual({ index: complaint.index, reason: 'packing', status: 'pending', by: 'curator' });
    expect(isExcused(st().events[complaint.index])).toBe(false);

    expect(undo()).toBe(true);                     // заявка куратору
    expect(st().appeals).toHaveLength(1);

    expect(undo()).toBe(true);                     // заявка, подтверждённая системой
    expect(st().appeals).toEqual([]);
    expect(isExcused(st().events[miss.index])).toBe(false);
    expect(snap().access.state).toBe('paused');

    expect(undo()).toBe(true);                     // оценка
    expect(st().events).toEqual(scenario.events);
    expect(st().canUndo).toBe(false);
    expect(undo()).toBe(false);
    expect(snap().shiftScore).toBe(72);
  });

  it('отменяет выбор выхода, действия с выходом, напоминание и лигу', () => {
    start('steady');
    pickSlot('Пн');
    undo();
    expect(st().mySlots).toEqual([]);

    handExit('Пт');
    colleagueTook();
    expect(st().undoLabel).toBe('коллега взял выход');
    undo();
    expect(exit('Пт').status).toBe('handing');
    expect(st().events).toBe(scenarioById('steady').events);
    expect(st().undoLabel).toBe('передача выхода');
    undo();
    expect(exit('Пт').status).toBe('planned');

    remind('hours');
    expect(today()).toBe('Пт');
    undo();
    expect(today()).toBe('Чт');
    expect(st().reminder).toBeNull();

    toggleLeague();
    undo();
    expect(st().leagueOptIn).toBe(false);
    expect(st().canUndo).toBe(false);
  });

  it('повторный выбор уже выбранного сценария ничего не сбрасывает', () => {
    start('steady');
    pushEvent({ type: 'rating', stars: 5 });
    pickSlot('Пн');
    setScreen('slots');
    const before = st();
    expect(setScenario('steady')).toBe(false);
    expect(st()).toBe(before);
    expect(st().mySlots).toEqual(['Пн']);
    expect(st().canUndo).toBe(true);
    expect(setScenario('zzz')).toBe(false);
    expect(st()).toBe(before);
  });

  it('сброс — отдельное действие: журнал, заявки, выходы и день возвращаются к началу сценария', () => {
    start('steady');
    pushEvent({ type: 'complaint', kind: 'damage' });
    contest(st().events.length - 1, 'other', 'пояснение');
    pickSlot('Пн');
    cancelExit('Пт');
    nextDay('off');
    toggleLeague();
    setRole('curator');
    setCategory('partner');
    resetScenario();
    expect(st().events).toBe(scenarioById('steady').events);
    expect(today()).toBe('Чт');
    expect(st().appeals).toEqual([]);
    expect(st().mySlots).toEqual([]);
    expect(st().leagueOptIn).toBe(false);
    expect(st().exits.every((e) => e.status === 'planned')).toBe(true);
    expect(st().canUndo).toBe(false);
    // Зритель остаётся тем же: сброс касается сценария
    expect(st().role).toBe('curator');
    expect(st().category).toBe('partner');
  });
});

/* ─────────────────────────── ЗРИТЕЛЬ ─────────────────────────── */

describe('роль, категория курьера, панель и маршрут показа', () => {
  beforeEach(() => start('steady'));

  it('по умолчанию: курьер, самозанятый, открыта вкладка «Что посмотреть», маршрут не начат', () => {
    expect(st()).toMatchObject({ role: 'courier', category: 'self', panel: 'tour', tourStep: null, screen: 'week' });
  });

  it('переключаются и не принимают чужих значений', () => {
    setRole('curator');
    setCategory('staff');
    setPanel('events');
    setTourStep(2);
    setScreen('slots');
    expect(st()).toMatchObject({ role: 'curator', category: 'staff', panel: 'events', tourStep: 2, screen: 'slots' });

    setRole('boss' as never);
    setCategory('robot' as never);
    setPanel('all' as never);
    setScreen('league' as never);
    setTourStep(TOUR_STEPS);
    setTourStep(-1);
    setTourStep(1.5);
    expect(st()).toMatchObject({ role: 'curator', category: 'staff', panel: 'events', tourStep: 2, screen: 'slots' });

    setTourStep(TOUR_STEPS - 1);
    expect(st().tourStep).toBe(4);
    setTourStep(null);
    expect(st().tourStep).toBeNull();
    setRole('manager');
    expect(st().role).toBe('manager');
  });

  it('смена сценария и действия показа зрителя не трогают', () => {
    setRole('curator');
    setCategory('partner');
    setPanel('events');
    setTourStep(3);
    setScenario('dip');
    pushEvent({ type: 'rating', stars: 5 });
    undo();
    expect(st()).toMatchObject({ role: 'curator', category: 'partner', panel: 'events', tourStep: 3, scenarioId: 'dip' });
  });

  it('смена роли закрывает шторку курьера', () => {
    openSheet('rules');
    setRole('curator');
    expect(st().sheet).toBeNull();
  });
});

/* ─────────────────────────── ХРАНИЛИЩЕ ─────────────────────────── */

describe('восстановление из хранилища', () => {
  beforeEach(() => start('dip'));

  /** Сохранённая строка с заменёнными полями. */
  const saved = (patch: Record<string, unknown>): string => JSON.stringify({ ...JSON.parse(saveString()), ...patch });

  /** Показ начался заново: сценарий по умолчанию, без единого действия. */
  const expectFresh = (): void => {
    expect(st()).toMatchObject({ scenarioId: 'steady', screen: 'week', role: 'courier', category: 'self', panel: 'tour', tourStep: null });
    expect(st().events).toBe(scenarioById('steady').events);
    expect(st().canUndo).toBe(false);
    expect(st().appeals).toEqual([]);
    expect(st().mySlots).toEqual([]);
  };

  it('в хранилище лежат сценарий, действия и навигация, а не журнал событий', () => {
    pushEvent({ type: 'rating', stars: 5 });
    contest(misses()[0].index, 'company');
    const data = JSON.parse(saveString());
    expect(data.v).toBe(3);
    expect(Object.keys(data).sort()).toEqual(['actions', 'category', 'panel', 'role', 'scenarioId', 'screen', 'seen', 'tourStep', 'v']);
    expect(data.actions).toEqual([
      { t: 'event', event: { type: 'rating', at: 'Чт', stars: 5 } },
      { t: 'contest', index: misses.length === 0 ? data.actions[1].index : data.actions[1].index, reason: 'company' },
    ]);
  });

  it('состояние восстанавливается целиком: день, выходы этой и следующей недели, заявки, зритель', () => {
    const miss = misses()[0];
    const complaint = complaints()[0];
    contest(miss.index, 'company');
    contest(complaint.index, 'other', 'Заказ повредили до меня');
    declineAppeal(complaint.index, DECLINE_TEMPLATES[0]);
    decideQueue('q1', true);
    pushEvent({ type: 'kudos', from: 'Марина К.', text: 'Спасибо за помощь с тарой' });
    pushEvent({ type: 'incident' });
    ackIncident();
    pickSlot('Пн');
    handExit('Пт');
    colleagueTook();
    nextDay('off');
    cancelExit('Вс');
    toggleLeague();
    setScreen('slots');
    setRole('curator');
    setCategory('partner');
    setPanel('events');
    setTourStep(3);

    const before = st();
    const raw = saveString();
    loadString(null);
    expectFresh();

    expect(loadString(raw)).toBe(true);
    const after = st();
    for (const key of ['scenarioId', 'screen', 'role', 'category', 'panel', 'tourStep', 'day', 'events', 'exits', 'appeals',
      'queue', 'appealStats', 'mySlots', 'slots', 'incidents', 'leagueOptIn', 'snapshot', 'canUndo', 'undoLabel'] as const) {
      expect(after[key], key).toEqual(before[key]);
    }
    expect(after.day).toBe('Пт');
    expect(after.appeals.map((a) => a.status)).toEqual(['approved', 'declined']);
    // Журнал действий тоже на месте: отмена работает и после перезагрузки
    expect(undo()).toBe(true);
    expect(st().leagueOptIn).toBe(false);
    // Шторка и вопрос не сохраняются
    expect(after.sheet).toBeNull();
    expect(after.ask).toBeNull();
  });

  it('пустое, старое и нечитаемое сохранение начинает показ заново', () => {
    pushEvent({ type: 'rating', stars: 5 });
    for (const raw of [null, '', 'не json', '[]', '42', 'null', '{}', saved({ v: 2 }), saved({ v: '3' })]) {
      setScenario('dip');
      expect(loadString(raw), String(raw)).toBe(false);
      expectFresh();
    }
    // Состояние прошлой версии: журнал событий целиком, без действий
    expect(loadString(JSON.stringify({ scenarioId: 'dip', events: scenarioById('dip').events, screen: 'shift', seenFeed: 0 }))).toBe(false);
    expectFresh();
  });

  it('неизвестные сценарий, экран, роль, категория, вкладка и шаг маршрута не принимаются', () => {
    const bad: Record<string, unknown>[] = [
      { scenarioId: 'zzz' }, { scenarioId: 7 },
      { screen: 'league' }, { screen: 'shift' }, { screen: '<img src=x onerror=alert(1)>' }, { screen: null },
      { role: 'boss' }, { category: 'robot' }, { panel: 'all' },
      { tourStep: TOUR_STEPS }, { tourStep: -1 }, { tourStep: '2' }, { tourStep: 1.5 },
      { seen: null }, { seen: { events: -1, decisions: 0 } }, { seen: { events: 1 } },
      { actions: null }, { actions: 'x' },
    ];
    for (const patch of bad) {
      setScenario('dip');
      expect(loadString(saved(patch)), JSON.stringify(patch)).toBe(false);
      expectFresh();
    }
  });

  it('битое действие сбрасывает всё сохранение: событие, заявка, выход, решение', () => {
    const miss = misses()[0];
    const good = { t: 'event', event: { type: 'rating', at: 'Чт', stars: 5 } };
    const bad: unknown[] = [
      null, 7, 'x', {}, { t: 'zzz' },
      { t: 'event' },
      { t: 'event', event: { type: 'zzz', at: 'Чт' } },
      { t: 'event', event: { type: 'rating', at: '<img src=x onerror=alert(1)>', stars: 5 } },
      { t: 'event', event: { type: 'rating', at: 'Пн', stars: 5 } },              // не сегодняшний день
      { t: 'event', event: { type: 'rating', at: 'Чт', stars: 9 } },
      { t: 'event', event: { type: 'rating', at: 'Чт', stars: 5, compliment: 'speed' } },
      { t: 'event', event: { type: 'shift_closed', at: 'Чт', clean: true } },     // смену записывает только итог дня
      { t: 'event', event: { type: 'slot_missed', at: 'Чт', warnedAhead: false } },
      { t: 'event', event: { type: 'kudos', at: 'Чт', from: 'Имя', text: 'я'.repeat(201) } },
      { t: 'event', event: { type: 'training', at: 'Чт', topic: '' } },
      { t: 'day', outcome: 'zzz' }, { t: 'day', outcome: 'off' },                 // на пятницу выход запланирован
      [{ t: 'day', outcome: 'missed' }, good],                                    // оценка в день без смены
      { t: 'remind', kind: 'week' },
      { t: 'taken' },                                                             // никто ничего не передавал
      { t: 'exit', at: 'Пн', op: 'confirm' }, { t: 'exit', at: 'Пт', op: 'zzz' }, { t: 'exit', at: 7, op: 'cancel' },
      { t: 'contest', index: miss.index, reason: 'zzz' },
      { t: 'contest', index: miss.index, reason: 'customer' },                    // причина не подходит к выходу
      { t: 'contest', index: miss.index, reason: 'other' },                       // без пояснения
      { t: 'contest', index: miss.index, reason: 'other', note: '  с пробелами  ' },
      { t: 'contest', index: miss.index, reason: 'other', note: 7 },
      { t: 'contest', index: 0, reason: 'weather' },                              // событие нельзя оспорить
      { t: 'contest', index: -1, reason: 'weather' }, { t: 'contest', index: '3', reason: 'weather' },
      { t: 'decide', index: miss.index, ok: true },                               // заявки нет
      { t: 'decide', index: miss.index, ok: 'yes' },
      { t: 'queue', id: 'q9', ok: true }, { t: 'queue', id: 'q1', ok: false }, { t: 'queue', id: 'q1', ok: true, reply: 'лишнее' },
      { t: 'ack', index: 0 }, { t: 'ack', index: 99999 },
      { t: 'slot', day: 'Вт' },                                                   // общий выход ещё не открыт
      { t: 'slot', day: 'Чт' }, { t: 'slot', day: 'Сб' }, { t: 'slot', day: 5 },
    ];
    for (const action of bad) {
      setScenario('dip');
      const actions = Array.isArray(action) ? action.map((x) => (x === good ? { t: 'event', event: { ...good.event, at: 'Пт' } } : x)) : [good, action];
      expect(loadString(saved({ actions })), JSON.stringify(action)).toBe(false);
      expectFresh();
    }
    // Те же данные без битого действия восстанавливаются
    expect(loadString(saved({ scenarioId: 'dip', actions: [good] }))).toBe(true);
    expect(st().events).toHaveLength(scenarioById('dip').events.length + 1);
  });

  it('решение без заявки и отказ без причины не восстанавливаются, а с заявкой и причиной — да', () => {
    const complaint = complaints()[0];
    const file = { t: 'contest', index: complaint.index, reason: 'packing' };
    expect(loadString(saved({ actions: [file, { t: 'decide', index: complaint.index, ok: false }] }))).toBe(false);
    setScenario('dip');
    expect(loadString(saved({ actions: [file, { t: 'decide', index: complaint.index, ok: false, reply: '  ' }] }))).toBe(false);
    setScenario('dip');
    expect(loadString(saved({ actions: [file, { t: 'decide', index: complaint.index, ok: true, reply: 'лишнее' }] }))).toBe(false);
    setScenario('dip');
    expect(loadString(saved({ actions: [file, { t: 'decide', index: complaint.index, ok: false, reply: 'Причина отказа.' }] }))).toBe(true);
    expect(st().appeals[0]).toMatchObject({ status: 'declined', reply: 'Причина отказа.' });
  });

  it('лишние поля события из хранилища в журнал не попадают', () => {
    const dirty = { t: 'event', event: { type: 'rating', at: 'Чт', stars: 5, excused: 'weather', hours: 99, html: '<b>x</b>' } };
    expect(loadString(saved({ actions: [dirty] }))).toBe(true);
    expect(lastEvent()).toEqual({ type: 'rating', at: 'Чт', stars: 5 });
  });

  it('слишком длинный журнал действий не принимается', () => {
    const many = Array.from({ length: 401 }, () => ({ t: 'league' }));
    expect(loadString(saved({ actions: many }))).toBe(false);
    expectFresh();
    expect(loadString(saved({ scenarioId: 'dip', actions: many.slice(0, 400) }))).toBe(true);
    // Больше действий показ не запоминает
    expect(toggleLeague()).toBe(false);
    expect(can({ t: 'league' })).toBe(false);
  });
});

/* ─────────────────────────── НЕПРОСМОТРЕННЫЕ ЗАПИСИ ─────────────────────────── */

describe('непросмотренные записи ленты', () => {
  beforeEach(() => start('steady'));

  /** Открыть ленту и закрыть её: всё считается просмотренным. */
  const readAll = (): void => { setScreen('feed'); setScreen('week'); };

  it('к началу показа не просмотрено только то, что пришло после последней доставки дня', () => {
    for (const sc of SCENARIOS) {
      start(sc.id);
      const fresh = snap().feed.filter((f) => f.upTo >= sc.unreadFrom);
      expect(sc.events[sc.unreadFrom - 1].type, sc.label).toBe('delivery');
      expect(sc.events.slice(sc.unreadFrom).some((e) => e.type === 'delivery'), sc.label).toBe(false);
      expect(st().unreadFeed, sc.label).toBe(fresh.length);
      expect(fresh.length, sc.label).toBeGreaterThanOrEqual(3);
      expect(fresh.length, sc.label).toBeLessThan(snap().feed.length / 2);
      expect(st().freshFrom, sc.label).toBeNull();
    }
  });

  it('у каждой записи ленты есть номер события, от которого она зависит, и он не убывает от старых к новым', () => {
    const marks = [...snap().feed].reverse().map((f) => f.upTo);
    expect(marks.every((n) => Number.isInteger(n))).toBe(true);
    expect([...marks].sort((a, b) => a - b)).toEqual(marks);
    expect(marks[marks.length - 1]).toBe(st().events.length - 1);
  });

  it('открытая лента: счётчик на вкладке гаснет, а новые записи остаются подсвеченными, пока она открыта', () => {
    const unread = st().unreadFeed;
    expect(unread).toBe(6);
    setScreen('feed');
    expect(st().unreadFeed).toBe(0);
    expect(st().freshFeed).toBe(unread);
    const lit = snap().feed.filter((f) => isNewRow(f));
    expect(lit).toHaveLength(unread);
    // Подсвечены самые свежие записи: они стоят в ленте первыми
    expect(snap().feed.slice(0, unread).every((f) => isNewRow(f))).toBe(true);
    expect(snap().feed.slice(unread).some((f) => isNewRow(f))).toBe(false);

    setScreen('week');
    expect(st().freshFeed).toBe(0);
    expect(st().freshFrom).toBeNull();
    expect(snap().feed.some((f) => isNewRow(f))).toBe(false);
    setScreen('feed');
    expect(st().freshFeed).toBe(0);              // второй раз новых записей нет
  });

  it('счётчик считает записи, а не длину ленты: свёрнутая строка считается один раз', () => {
    readAll();
    expect(st().unreadFeed).toBe(0);
    pushEvent({ type: 'rating', stars: 4 });
    expect(st().unreadFeed).toBe(1);
    pushEvent({ type: 'rating', stars: 4 });      // сворачивается с предыдущей в «× 2»
    expect(snap().feed[0]).toMatchObject({ text: 'Оценка 4', count: 2 });
    expect(st().unreadFeed).toBe(1);
    pushEvent({ type: 'helped' });
    expect(st().unreadFeed).toBe(2);
    setScreen('feed');
    expect(st().freshFeed).toBe(2);
    expect(snap().feed.filter((f) => isNewRow(f)).map((f) => f.text)).toEqual(['Помощь коллеге', 'Оценка 4']);
  });

  it('первое же событие после просмотра подсвечено, а просмотренные строки нет', () => {
    readAll();
    pushEvent({ type: 'helped' });
    setScreen('feed');
    expect(st().freshFeed).toBe(1);
    // Строка стоит ровно на границе: от неё зависит только это событие
    expect(snap().feed[0]).toMatchObject({ text: 'Помощь коллеге', upTo: st().freshFrom });
    expect(isNewRow(snap().feed[0])).toBe(true);
    expect(snap().feed.slice(1).some((f) => isNewRow(f))).toBe(false);
  });

  it('просмотренная строка, в которую свернулось новое событие, снова считается новой', () => {
    readAll();
    pushEvent({ type: 'rating', stars: 4 });
    readAll();
    expect(st().unreadFeed).toBe(0);
    pushEvent({ type: 'rating', stars: 4 });
    expect(snap().feed[0]).toMatchObject({ text: 'Оценка 4', count: 2 });
    expect(st().unreadFeed).toBe(1);
  });

  it('заявка и её подтверждение длину ленты меняют, а счётчик нет', () => {
    start('dip');
    readAll();
    const size = snap().feed.length;
    contest(misses()[0].index, 'company');
    expect(snap().feed.length).not.toBe(size);    // веха о паузе ушла из ленты
    expect(st().unreadFeed).toBe(0);
    pushEvent({ type: 'client_thanks' });
    expect(st().unreadFeed).toBe(1);
  });

  it('событие, поданное при открытой ленте, сразу просмотрено и подсвечено', () => {
    setScreen('feed');
    const lit = st().freshFeed;
    pushEvent({ type: 'client_thanks' });
    expect(st().unreadFeed).toBe(0);
    expect(st().freshFeed).toBe(lit + 1);
    expect(isNewRow(snap().feed[0])).toBe(true);
    setScreen('week');
    expect(st().unreadFeed).toBe(0);
  });

  it('отмена последнего действия уменьшает счётчик и не уводит его ниже нуля', () => {
    readAll();
    pushEvent({ type: 'rating', stars: 5 });
    pushEvent({ type: 'helped' });
    expect(st().unreadFeed).toBe(2);
    undo();
    expect(st().unreadFeed).toBe(1);
    undo();
    expect(st().unreadFeed).toBe(0);
    pushEvent({ type: 'helped' });
    readAll();
    undo();
    expect(st().unreadFeed).toBe(0);
    pushEvent({ type: 'helped' });
    expect(st().unreadFeed).toBe(1);
  });

  it('пока на странице куратор, лента курьера не на виду: события копятся как новые', () => {
    setScreen('feed');
    setRole('curator');
    pushEvent({ type: 'helped' });
    expect(st().unreadFeed).toBe(1);
    expect(st().freshFrom).toBeNull();
    setRole('courier');                           // телефон снова на экране, лента открыта
    expect(st().unreadFeed).toBe(0);
    expect(st().freshFeed).toBe(1);
  });

  it('решение куратора — новость для курьера, пока он не открыл ленту или заявки', () => {
    start('dip');
    readAll();
    const target = complaints()[0];
    contest(target.index, 'packing');
    expect(st().unreadFeed).toBe(0);              // сама заявка новостью не считается
    setRole('curator');
    declineAppeal(target.index, DECLINE_TEMPLATES[0]);
    setRole('courier');
    expect(st().unreadFeed).toBe(1);
    expect(isNewDecision(st().appeals[0])).toBe(false);   // ни лента, ни заявки не открыты

    openSheet('appeal');
    expect(st().unreadFeed).toBe(0);
    expect(isNewDecision(st().appeals[0])).toBe(true);    // в открытой шторке решение подсвечено
    closeSheet();
    expect(isNewDecision(st().appeals[0])).toBe(false);
    openSheet('appeal');
    expect(isNewDecision(st().appeals[0])).toBe(false);

    // Отмена решения убирает и новость о нём
    closeSheet();
    const miss = misses()[0];
    contest(miss.index, 'app_failure');
    approveAppeal(miss.index);
    expect(st().unreadFeed).toBe(1);
    undo();
    expect(st().unreadFeed).toBe(0);
  });

  it('у каждого решения куратора свой номер: после просмотра первого новым считается только второе', () => {
    start('dip');
    const complaint = complaints()[0];
    const rating = lowRatings()[0];
    contest(complaint.index, 'packing');
    contest(rating.index, 'customer');
    approveAppeal(complaint.index);
    readAll();                                     // первое решение просмотрено
    declineAppeal(rating.index, DECLINE_TEMPLATES[1]);
    expect(st().appeals.map((a) => a.decided)).toEqual([1, 2]);
    expect(st().unreadFeed).toBe(1);
    setScreen('feed');
    expect(st().appeals.map((a) => isNewDecision(a))).toEqual([false, true]);
  });

  it('счётчик просмотренного переживает перезагрузку', () => {
    readAll();
    pushEvent({ type: 'helped' });
    const raw = saveString();
    loadString(null);
    loadString(raw);
    expect(st().unreadFeed).toBe(1);
    // Сохранённый счётчик больше журнала не уводит счёт ниже нуля
    const data = JSON.parse(raw);
    loadString(JSON.stringify({ ...data, seen: { events: 9999, decisions: 9999 } }));
    expect(st().unreadFeed).toBe(0);
    pushEvent({ type: 'helped' });
    expect(st().unreadFeed).toBe(1);
  });
});

/* ─────────────────────────── СИМУЛЯТОР ─────────────────────────── */

describe('симулятор: состав кнопок', () => {
  beforeEach(() => start('steady'));

  const button = (id: string) => simGroups().flatMap((g) => g.buttons).find((b) => b.id === id)!;

  it('три группы: события сегодняшнего дня, следующий день, напоминания и передача', () => {
    const groups = simGroups();
    expect(groups.map((g) => g.id)).toEqual(['today', 'day', 'exits']);
    expect(groups.map((g) => g.label)).toEqual(['Сегодня, четверг', 'Следующий день: пятница', 'Напоминания и передача']);
    expect(groups[0].note).toBe('Вечер: смена закрыта. Событие ляжет на сегодня.');
    expect(groups[1].note).toBe('Запланирован выход 09:00–16:00.');
    expect(groups[2].note).toBe('Ближайший выход в пятницу, 09:00–16:00.');
    expect(groups[0].buttons.map((b) => b.label)).toEqual([
      'Оценка 5', 'Оценка 5 с комплиментом', 'Оценка 4', 'Оценка 3', 'Оценка 1',
      'Жалоба на повреждение', 'Другая жалоба', 'Жалоба на опоздание', 'Доставка',
      'Помощь коллеге', 'Смена с новичком', 'Спасибо от коллеги', 'Спасибо от клиента', 'Урок пройден', 'Падение или ДТП',
    ]);
    expect(groups[1].buttons.map((b) => b.id)).toEqual(['day-clean', 'day-noted', 'day-tare', 'day-long', 'day-missed', 'day-off']);
    expect(groups[2].buttons.map((b) => b.label)).toEqual(['Напоминание за сутки', 'Напоминание за 2 часа', 'Коллега взял выход']);
  });

  it('числа в подписях берутся из правил, других чисел в подписях нет', () => {
    const add = (stars: number): number => RULES.points.find((p) => p.on === 'rating' && p.match?.stars === stars)!.add;
    expect(button('r5').hint).toBe(`+${add(5)}`);
    expect(button('r5c').hint).toBe(`+${add(5)}`);
    expect(button('r4').hint).toBe(`+${add(4)}`);
    expect(button('r3').hint).toBe('0');
    expect(button('r1').hint).toBe('0');
    expect(button('day-long').label).toBe(`Смена ${RULES.load.stopAfterHours} часов`);
    expect(button('remind-hours').label).toBe(`Напоминание за ${REMINDERS.hours} часа`);
    const known = new Set(['day-long', 'remind-hours', 'r5', 'r5c', 'r4', 'r3', 'r1']);
    for (const b of simGroups().flatMap((g) => g.buttons)) {
      if (known.has(b.id)) continue;
      expect(`${b.label} ${b.hint}`, b.id).not.toMatch(/\d/);
    }
    // Спасибо, помощь и урок баллов не дают, и подпись этого не обещает
    for (const id of ['helped', 'mentored', 'kudos', 'client', 'lesson']) expect(button(id).hint).toBe('без баллов');
  });

  it('кнопки включены только там, где действие возможно', () => {
    expect(simGroups()[0].buttons.every((b) => b.enabled)).toBe(true);
    expect(simGroups()[1].buttons.map((b) => b.enabled)).toEqual([true, true, true, true, true, false]);
    expect(simGroups()[2].buttons.map((b) => b.enabled)).toEqual([true, true, false]);
    expect(pressSim('day-off')).toBe(false);
    expect(pressSim('taken')).toBe(false);
    expect(pressSim('zzz')).toBe(false);
    expect(simNote()).toBeNull();

    handExit('Пт');
    expect(button('taken').enabled).toBe(true);
    pressSim('taken');
    expect(simGroups()[1].buttons.map((b) => b.enabled)).toEqual([false, false, false, false, false, true]);
    expect(simGroups()[1].note).toBe('Выхода на этот день нет.');
    expect(simGroups()[2].note).toBe('Ближайший выход в субботу, 10:00–17:00.');
  });

  it('после воскресенья кнопки нового дня выключены и написано, что неделя закончилась', () => {
    pressSim('day-clean');
    pressSim('day-clean');
    pressSim('day-off');
    const [todayGroup, dayGroup, exits] = simGroups();
    expect(todayGroup.label).toBe('Сегодня, воскресенье');
    expect(dayGroup.label).toBe('Следующий день');
    expect(dayGroup.note).toBe('Неделя закончилась. Чтобы начать заново, нажмите «Сбросить сценарий».');
    expect(dayGroup.buttons.every((b) => !b.enabled)).toBe(true);
    expect(exits.buttons.every((b) => !b.enabled)).toBe(true);
    expect(exits.note).toBe('Выходов на этой неделе больше нет.');
    expect(todayGroup.buttons.some((b) => b.enabled)).toBe(true);
  });

  it('утром дня выхода группа дня говорит об итоге сегодняшнего дня', () => {
    pressSim('remind-hours');
    const [todayGroup, dayGroup] = simGroups();
    expect(todayGroup).toMatchObject({ label: 'Сегодня, пятница', note: 'Утро: выход ещё впереди. Событие ляжет на сегодня.' });
    pressSim('day-missed');
    // День без смены: кнопки оценок, жалоб, доставки, смены с новичком и инцидента выключены
    const free = simGroups()[0];
    expect(free.note).toBe('Сегодня без смены: оценки, жалобы и доставки отнести не к чему.');
    expect(free.buttons.filter((b) => !b.enabled).map((b) => b.id)).toEqual(
      ['r5', 'r5c', 'r4', 'r3', 'r1', 'c-damage', 'c-other', 'c-late', 'delivery', 'mentored', 'incident'],
    );
    expect(pressSim('r5')).toBe(false);
    expect(pressSim('client')).toBe(true);
    expect(dayGroup).toMatchObject({ label: 'Итог дня: пятница', note: 'Запланирован выход 09:00–16:00.' });
  });

  it('у новичка нет смены с новичком, а урок — следующий пункт его списка', () => {
    start('rookie');
    expect(simGroups()[0].buttons.map((b) => b.id)).not.toContain('mentored');
    pressSim('lesson');
    expect(lastEvent()).toEqual({ type: 'training', at: 'Чт', topic: ROOKIE_LESSONS[4] });
    expect(st().checklist).toEqual([0, 1, 2, 3, 4]);
    for (let i = 5; i < ROOKIE_LESSONS.length; i++) expect(pressSim('lesson')).toBe(true);
    expect(st().checklist).toHaveLength(ROOKIE_LESSONS.length);
    // Все уроки пройдены: кнопка выключена
    expect(simGroups()[0].buttons.find((b) => b.id === 'lesson')?.enabled).toBe(false);
    expect(pressSim('lesson')).toBe(false);
  });

  it('спасибо от клиента баллов не даёт и остаётся в «Тёплых словах», в знак за спасибо коллег не идёт', () => {
    const before = snap();
    pressSim('client');
    expect(lastEvent()).toEqual({ type: 'client_thanks', at: 'Чт' });
    expect(snap().weekPoints).toBe(before.weekPoints);
    expect(snap().shiftScore).toBe(before.shiftScore);
    expect(snap().praise.find((p) => p.id === 'client_thanks')).toEqual({ id: 'client_thanks', label: 'Спасибо от клиентов', count: 1 });
    expect(snap().badges.find((b) => b.id === 'thanks')?.done).toBe(before.badges.find((b) => b.id === 'thanks')?.done);
    expect(snap().counters.kudos).toBe(before.counters.kudos);
    expect(snap().feed[0]).toMatchObject({ kind: 'kudos', text: 'Клиент сказал спасибо', delta: 0 });
    // Сумма по ленте по-прежнему равна сумме баллов
    expect(snap().feed.reduce((sum, f) => sum + f.delta, 0)).toBe(snap().weekPoints);
  });

  it('спасибо от коллеги: имя и слова идут по кругу, слова без рода', () => {
    pressSim('kudos');
    pressSim('kudos');
    const [a, b] = st().events.slice(-2) as Extract<CourierEvent, { type: 'kudos' }>[];
    expect(a.from).not.toBe(b.from);
    expect(a.text).not.toBe(b.text);
    for (let i = 0; i < 8; i++) pressSim('kudos');
    const texts = st().events.flatMap((e) => (e.type === 'kudos' ? [e.text] : []));
    // Глаголов прошедшего времени, обращённых к курьеру, в словах нет
    expect(texts.some((t) => /(подменил|выручил|довёз|забрал|помог)(а)?(\s|,|$)/.test(t.replace('Спасибо, что забрал мой заказ', '')))).toBe(false);
  });
});

describe('симулятор: что изменилось', () => {
  beforeEach(() => start('steady'));

  const press = (id: string): string => {
    expect(pressSim(id), id).toBe(true);
    return simNote()!.text;
  };

  it('после нажатия остаётся строка из сравнения состояния до и после', () => {
    expect(simNote()).toBeNull();
    expect(press('r5')).toBe('Балл смены 96 → 97 · Новая строка в «Событиях»');
    expect(simNote()?.label).toBe('Оценка 5');
    expect(press('c-damage')).toBe('Балл смены 97 → 91 · Новая строка в «Событиях»');
    expect(press('incident')).toBe('Балл смены 91 → 97 · Новая строка в «Событиях»');
  });

  it('если балл не изменился, строка называет причину', () => {
    expect(press('r1')).toBe('Балл смены не изменился: 96 · Не учтено: худшая оценка недели · Новая строка в «Событиях»');
    expect(press('r3')).toBe('Балл смены не изменился: 96 · Без баллов · Новая строка в «Событиях»');
    expect(press('c-late')).toBe('Балл смены не изменился: 96 · Не учитывается: время в пути зависит от сборки и маршрута · Новая строка в «Событиях»');
    expect(press('delivery')).toBe('Балл смены не изменился: 96 · Число доставок в балл не входит');
    expect(press('client')).toBe('Балл смены не изменился: 96 · Без баллов. Остаётся в «Тёплых словах» · Новая строка в «Событиях»');
    expect(press('helped')).toBe('Балл смены не изменился: 96 · Идёт в знак «Выручаю коллег» · Знак «Выручаю коллег»: 6 из 10 · Новая строка в «Событиях»');
    expect(press('lesson')).toBe('Балл смены не изменился: 96 · Урок баллов не даёт · Знак «Школа курьера»: 4 из 5 · Новая строка в «Событиях»');
  });

  it('оценка сверх потолка за смену балл не меняет, и строка говорит почему', () => {
    // За четверг уже 21 балл оценок: первая пятёрка даёт 6, вторая 3, третья ничего
    expect(press('r5')).toBe('Балл смены 96 → 97 · Новая строка в «Событиях»');
    expect(press('r5')).toBe('Балл смены 97 → 98 · Новая строка в «Событиях»');
    expect(snap().shifts[3].ratings).toBe(RULES.score.ratingCap);
    expect(press('r5')).toBe(`Балл смены не изменился: 98 · За оценки не больше +${RULES.score.ratingCap} за смену · Новая строка в «Событиях»`);
  });

  it('пропуск: надёжность, запасной пропуск и состояние выхода', () => {
    expect(press('day-missed')).toBe(
      'Сегодня пятница, вечер · Надёжность 100% → 94% · Запасной пропуск: использован, вернётся через 4 недели'
      + ' · Выход в пятницу: пропущен · Новая строка в «Событиях»',
    );
    expect(press('day-missed')).toBe(
      'Сегодня суббота, вечер · Надёжность 94% → 90% · Выход в субботу: пропущен · Новая строка в «Событиях»',
    );
  });

  it('в просевшей неделе пропуск ничего нового о паузе не сообщает, а отработанный выход двигает надёжность', () => {
    start('dip');
    expect(press('day-clean')).toContain('Надёжность 88% → 89%');
    start('dip');
    expect(press('day-missed')).toContain('Надёжность 88% → 84%');
  });

  it('рабочий день: день, выход, карточка отдыха на шестой день подряд', () => {
    expect(press('day-clean')).toBe(
      'Сегодня пятница, вечер · 6 рабочих дней подряд: карточка отдыха · Выход в пятницу: отработан · Новых строк в «Событиях»: 5',
    );
    takeRest();
    expect(simNote()).toBeNull();                 // мир изменился не кнопкой симулятора: строка устарела
    expect(press('day-off')).toBe('Сегодня суббота, вечер');
  });

  it('длинная смена и замечание магазина', () => {
    expect(press('day-long')).toContain('10 часов за день: совет закончить');
    start('steady');
    expect(press('day-noted')).toContain('Балл смены 96 → 91');
    start('steady');
    expect(press('day-tare')).toContain('Балл смены 96 → 92');
  });

  it('напоминания и передача', () => {
    expect(press('remind-day')).toBe('На экране курьера напоминание');
    expect(press('remind-hours')).toBe('Сегодня пятница, до выхода 2 часа · На экране курьера напоминание');
    handExit('Пт');
    expect(press('taken')).toBe('Сегодня пятница, вечер · Выход в пятницу: взял коллега, пропуска нет · Новая строка в «Событиях»');
  });

  it('знак и пауза раннего планирования попадают в строку', () => {
    // У Ислама девять «спасибо» из десяти: следующее даёт знак
    expect(press('kudos')).toBe('Балл смены не изменился: 96 · Спасибо баллов не даёт · Знак «Спасибо от коллег» получен · Новых строк в «Событиях»: 2');

    // Просевшая неделя: два отработанных выхода возвращают раннее планирование
    start('dip');
    press('day-clean');
    press('day-off');
    expect(press('day-clean')).toBe(
      'Сегодня воскресенье, вечер · Балл смены 77 → 80 · Надёжность 89% → 90% · Раннее планирование открыто'
      + ' · Выход в воскресенье: отработан · Новых строк в «Событиях»: 5',
    );

    // Общее сравнение годится и для действий курьера: причина «Болею» ставит паузу планирования
    start('dip');
    const before = st();
    contest(misses()[0].index, 'health');
    expect(changes(before, st())).toEqual([
      'Надёжность 88% → 94%', 'Раннее планирование открыто', 'Планирование новых выходов приостановлено, откроется в пятницу',
    ]);
    const filed = st();
    contest(complaints()[0].index, 'packing');
    expect(changes(filed, st())).toEqual(['Заявок курьера у куратора: 1']);
  });

  it('describePress даёт ту же строку, что осталась после нажатия', () => {
    const before = st();
    const text = press('c-damage');
    expect(describePress('c-damage', before, st())).toBe(text);
    // Для незнакомой кнопки остаётся общее сравнение
    expect(describePress('zzz', before, st())).toBe(text);
    expect(describePress('r5', before, before)).toBe('На экране ничего не изменилось');
  });

  it('после нажатия симулятор называет экран и карточку, где видно изменение', () => {
    press('r5');
    expect(simNote()?.place).toEqual({ screen: 'week', card: 'score' });
    press('kudos');
    expect(simNote()?.place).toEqual({ screen: 'progress', card: 'praise' });
    press('c-late');
    expect(simNote()?.place).toEqual({ screen: 'feed', card: `feed-${st().day}` });
    press('day-missed');
    expect(simNote()?.place).toEqual({ screen: 'slots', card: 'reliability' });
  });

  it('«Отменить последнее» в симуляторе называет, что отменено, и что вернулось', () => {
    expect(undoSim()).toBe(false);
    press('c-damage');
    expect(undoSim()).toBe(true);
    expect(simNote()).toEqual({ label: 'Отменено', text: 'Жалоба на повреждение. Балл смены 89 → 96', place: null });
    press('day-missed');
    undoSim();
    expect(simNote()?.text).toBe(
      'Пропущенный выход. Сегодня четверг, вечер · Надёжность 94% → 100% · Запасной пропуск: доступен · Выход в пятницу: запланирован',
    );
    expect(st().events).toBe(scenarioById('steady').events);
  });

  it('каждая включённая кнопка в каждом сценарии что-то меняет, сообщает об этом и отменяется без следа', () => {
    for (const sc of SCENARIOS) {
      start(sc.id);
      const ids = simGroups().flatMap((g) => g.buttons).filter((b) => b.enabled).map((b) => b.id);
      expect(ids.length, sc.label).toBeGreaterThanOrEqual(15);
      for (const id of ids) {
        const before = st();
        expect(pressSim(id), `${sc.label} ${id}`).toBe(true);
        const text = simNote()?.text ?? '';
        expect(text.length, `${sc.label} ${id}`).toBeGreaterThan(10);
        expect(text, `${sc.label} ${id}`).not.toBe('На экране ничего не изменилось');
        expect(text, `${sc.label} ${id}`).not.toMatch(/undefined|null|NaN/);
        expect(st().rev, `${sc.label} ${id}`).toBeGreaterThan(before.rev);
        expect(undo(), `${sc.label} ${id}`).toBe(true);
        expect(st().events, `${sc.label} ${id}`).toEqual(before.events);
        expect(st().day, `${sc.label} ${id}`).toBe(before.day);
        expect(st().snapshot, `${sc.label} ${id}`).toEqual(before.snapshot);
        expect(st().exits, `${sc.label} ${id}`).toEqual(before.exits);
      }
    }
  });
});
