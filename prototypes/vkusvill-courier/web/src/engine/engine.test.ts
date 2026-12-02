import { describe, expect, it } from 'vitest';
import { evaluate, forgivenRating } from './engine';
import { RULES } from './rules';
import type { CourierEvent, EvaluateContext } from './types';
import { SCENARIOS, scenarioById } from '../state/scenarios';

// По умолчанию — опытный курьер: 100 зачётных смен, история слотов чистая
const CTX: EvaluateContext = { shiftsBefore: 100 };
const ctx = (over: Partial<EvaluateContext> = {}): EvaluateContext => ({ ...CTX, ...over });
const run = (events: CourierEvent[], over: Partial<EvaluateContext> = {}) =>
  evaluate(events, RULES, ctx(over));
const scenario = (id: string) => {
  const sc = scenarioById(id);
  return evaluate(sc.events, RULES, sc.ctx);
};

const many = (n: number, make: (i: number) => CourierEvent): CourierEvent[] =>
  Array.from({ length: n }, (_, i) => make(i));
const delivery = (at = 'Пн'): CourierEvent => ({ type: 'delivery', at, clean: true });
const shiftOf = (at: string, hours?: number): CourierEvent => ({ type: 'shift_closed', at, clean: true, hours });

describe('баллы', () => {
  it('складываются по таблице правил', () => {
    const s = run([
      { type: 'shift_closed', at: 'Пн', clean: true },  // +12
      { type: 'rating', at: 'Пн', stars: 5 },           // +2
      { type: 'tare_returned', at: 'Пн', all: true },   // +4
      { type: 'helped', at: 'Пн' },                     // +6
    ]);
    expect(s.weekPoints).toBe(24);
    expect(s.buckets).toEqual({ shifts: 12, ratings: 2, tare: 4, help: 6 });
  });

  it('итог всегда равен сумме строк разбора', () => {
    for (const sc of SCENARIOS) {
      const s = evaluate(sc.events, RULES, sc.ctx);
      const sum = Object.values(s.buckets).reduce((a, b) => a + b, 0);
      expect(sum, `сценарий «${sc.label}»`).toBe(s.weekPoints);
    }
  });

  it('строка не уходит в минус', () => {
    const s = run([
      { type: 'rating', at: 'Пн', stars: 1 },
      { type: 'rating', at: 'Пн', stars: 1 },
      { type: 'complaint', at: 'Пн', kind: 'damage' },
    ]);
    expect(s.buckets.ratings).toBe(0);
    expect(s.weekPoints).toBe(0);
  });

  it('за выход на слот не платят и за неявку не штрафуют', () => {
    // Плата за явку превращает норму в сделку — в экспериментах она увеличивала прогулы
    const base = run([{ type: 'shift_closed', at: 'Пн', clean: true }]).weekPoints;
    const attended = run([{ type: 'shift_closed', at: 'Пн', clean: true }, { type: 'slot_attended', at: 'Пн' }]);
    const noShow = run([{ type: 'shift_closed', at: 'Пн', clean: true }, { type: 'slot_missed', at: 'Вт', warnedAhead: false }]);
    expect(attended.weekPoints).toBe(base);
    expect(noShow.weekPoints).toBe(base);
  });

  it('жалоба на опоздание не стоит ничего: время в баллы не входит и через жалобу', () => {
    const base = run([{ type: 'rating', at: 'Пн', stars: 5 }]).weekPoints;
    const late = run([{ type: 'rating', at: 'Пн', stars: 5 }, { type: 'complaint', at: 'Пн', kind: 'late' }]);
    expect(late.weekPoints).toBe(base);
    expect(late.fixes).toHaveLength(0);
  });

  it('ни одно правило не называет скорость, время в пути или количество заказов', () => {
    const text = JSON.stringify([RULES.points, RULES.badges, RULES.rookieBadges, RULES.compliments, RULES.goal]);
    expect(/быстр|скорост|в пути|за час/i.test(text.replace(/время в пути зависит/g, ''))).toBe(false);
  });

  it('инцидент не отнимает баллов — иначе о падениях перестанут сообщать', () => {
    const before = run([{ type: 'shift_closed', at: 'Пн', clean: true }]);
    const after = run([
      { type: 'shift_closed', at: 'Пн', clean: true },
      { type: 'incident', at: 'Пн' },
    ]);
    expect(after.weekPoints).toBe(before.weekPoints);
  });
});

describe('оценки клиентов', () => {
  const fives = many(3, () => ({ type: 'rating', at: 'Пн', stars: 5 }) as CourierEvent);

  it('худшая оценка недели в счёт не идёт', () => {
    const s = run([...fives, { type: 'rating', at: 'Пн', stars: 1 }]);
    expect(s.weekPoints).toBe(6);       // три пятёрки, единица отброшена
    expect(s.rating).toBe(5);
    expect(s.counters.lowRatings).toBe(0);
  });

  it('отбрасывается одна оценка, самая низкая', () => {
    const events: CourierEvent[] = [
      ...fives,
      { type: 'rating', at: 'Пн', stars: 2 },
      { type: 'rating', at: 'Пн', stars: 1 },
    ];
    expect(forgivenRating(events, RULES)).toBe(4);
    expect(run(events).weekPoints).toBe(6 - 1);  // двойка считается, единица нет
  });

  it('четвёрки и пятёрки не отбрасываются', () => {
    const events: CourierEvent[] = [...fives, { type: 'rating', at: 'Пн', stars: 4 }];
    expect(forgivenRating(events, RULES)).toBe(-1);
    expect(run(events).weekPoints).toBe(7);
  });

  it('в ленте отброшенная оценка видна — с зачёркнутой ценой', () => {
    const s = run([...fives, { type: 'rating', at: 'Пн', stars: 1 }]);
    const row = s.feed.find((f) => f.kind === 'excused')!;
    expect(row.text).toBe('Оценка 1');
    expect(row.detail).toContain('худшая оценка недели');
    expect(row.delta).toBe(-3);
  });
});

describe('уровни', () => {
  it('идут по зачётным сменам и учитывают накопленное до журнала', () => {
    const s = run([{ type: 'shift_closed', at: 'Пн', clean: true }], { shiftsBefore: 67 });
    expect(s.level.current.name).toBe('Знаток района');
    expect(s.level.done).toBe(68);
    expect(s.level.need).toBe(90);
  });

  it('смена с замечаниями не добавляет шага', () => {
    const s = run([{ type: 'shift_closed', at: 'Пн', clean: false }], { shiftsBefore: 20 });
    expect(s.level.done).toBe(20);
  });

  it('прогресс не откатывается ни от жалоб, ни от инцидентов, ни от пропусков', () => {
    const base = [{ type: 'shift_closed', at: 'Пн', clean: true }] as CourierEvent[];
    const damaged: CourierEvent[] = [
      ...base,
      { type: 'complaint', at: 'Вт', kind: 'damage' },
      { type: 'incident', at: 'Ср' },
      { type: 'slot_missed', at: 'Чт', warnedAhead: false },
    ];
    expect(run(damaged, { shiftsBefore: 67 }).level.done)
      .toBe(run(base, { shiftsBefore: 67 }).level.done);
  });

  it('новичок с нуля стоит на первом уровне, а не проваливается ниже', () => {
    const s = run([], { shiftsBefore: 0 });
    expect(s.level.current.name).toBe('Новичок');
    expect(s.level.done).toBe(0);
    expect(s.level.pct).toBe(0);
  });
});

describe('новичок', () => {
  it('считается сменами, а не днями: первые 30 зачётных', () => {
    expect(run([], { shiftsBefore: 0 }).isRookie).toBe(true);
    expect(run([], { shiftsBefore: 29 }).isRookie).toBe(true);
    expect(run([], { shiftsBefore: 30 }).isRookie).toBe(false);
  });

  it('у новичка свой набор знаков, и лига ему не считается даже по желанию', () => {
    const s = run([delivery()], { shiftsBefore: 3, leagueOptIn: true });
    expect(s.badges.map((b) => b.id)).toContain('first_delivery');
    expect(s.league).toBeNull();
  });

  it('тридцатая смена заканчивает режим новичка', () => {
    const s = run([{ type: 'shift_closed', at: 'Пн', clean: true }], { shiftsBefore: 29 });
    expect(s.isRookie).toBe(false);
    expect(s.badges.map((b) => b.id)).toContain('care');
  });
});

describe('знаки', () => {
  const care = (events: CourierEvent[], before = 0) =>
    run(events, { badgesBefore: { care: before } }).badges.find((b) => b.id === 'care')!;

  it('жалоба не обнуляет знак: она занимает одно место в окне', () => {
    const s = care([
      ...many(40, () => delivery()),
      { type: 'complaint', at: 'Вт', kind: 'damage' },
      ...many(7, () => delivery('Ср')),
    ]);
    expect(s.done).toBe(47);
    expect(s.misses).toBe(1);
    expect(s.earned).toBe(false);
  });

  it('знак с окном получают при замечаниях: 100 чистых из последних 110', () => {
    const s = care([
      ...many(50, () => delivery()),
      ...many(5, () => ({ type: 'complaint', at: 'Вт', kind: 'damage' }) as CourierEvent),
      ...many(50, () => delivery('Ср')),
    ]);
    expect(s.earned).toBe(true);
    expect(s.misses).toBe(5);
  });

  it('старое замечание выходит из окна само', () => {
    const s = care([
      { type: 'complaint', at: 'Пн', kind: 'damage' },
      ...many(110, () => delivery('Вт')),
    ]);
    expect(s.misses).toBe(0);
    expect(s.done).toBe(100);
  });

  it('полученный знак остаётся навсегда, даже если потом окно испортилось', () => {
    const s = care(many(20, () => ({ type: 'complaint', at: 'Пн', kind: 'damage' }) as CourierEvent), 100);
    expect(s.earned).toBe(true);
    expect(s.done).toBe(90);
  });

  it('учитывает прогресс, накопленный до начала журнала', () => {
    const events = many(64, () => delivery());
    expect(care(events).earned).toBe(false);
    expect(care(events, 36).earned).toBe(true);
  });

  it('накопительный знак просто растёт', () => {
    const s = run(many(3, () => ({ type: 'mentored', at: 'Пн' }) as CourierEvent));
    expect(s.badges.find((b) => b.id === 'mentor')!.earned).toBe(true);
  });

  it('ни один знак не зависит от инцидента', () => {
    const quiet = run(many(5, () => delivery()), { badgesBefore: { care: 50, tare: 10 } });
    const crashed = run([{ type: 'incident', at: 'Пн' }, ...many(5, () => delivery())], { badgesBefore: { care: 50, tare: 10 } });
    expect(crashed.badges).toEqual(quiet.badges);
    expect(RULES.badges.some((b) => /инцидент|происшеств|ДТП/i.test(b.name + b.how.replace(/не за то, что ничего не случилось/, '')))).toBe(false);
  });

  it('вместо знака «без происшествий» — тест по ПДД и уроки', () => {
    const s = run([
      { type: 'pdd_test', at: 'Пн' },
      { type: 'training', at: 'Пн', topic: 'Упаковка хрупкого' },
    ]);
    expect(s.badges.find((b) => b.id === 'pdd')!.earned).toBe(true);
    expect(s.badges.find((b) => b.id === 'school')!.done).toBe(1);
    expect(s.weekPoints).toBe(0);
    expect(s.feed.find((f) => f.text === 'Урок пройден')!.detail).toBe('Упаковка хрупкого');
  });
});

describe('раннее окно бронирования', () => {
  const attended = (n: number) => many(n, (i) => ({ type: 'slot_attended', at: String(i) }) as CourierEvent);
  const noShow = (at = 'Вт'): CourierEvent => ({ type: 'slot_missed', at, warnedAhead: false });

  it('открыто, когда курьер выходит на свои слоты', () => {
    const s = run(attended(5), { slotsBefore: { booked: 15, kept: 15 } });
    expect(s.access.state).toBe('open');
    expect(s.access.pct).toBe(100);
  });

  it('порог фиксированный: ровно 90% — ещё открыто, ниже — пауза', () => {
    expect(run([], { slotsBefore: { booked: 20, kept: 18 } }).access.state).toBe('open');
    const paused = run([], { slotsBefore: { booked: 20, kept: 17 } }).access;
    expect(paused.state).toBe('paused');
    expect(paused.pct).toBe(85);
  });

  it('не зависит ни от баллов, ни от оценок, ни от жалоб', () => {
    const bad = run([
      ...attended(5),
      ...many(6, () => ({ type: 'rating', at: 'Пн', stars: 1 }) as CourierEvent),
      ...many(4, () => ({ type: 'complaint', at: 'Пн', kind: 'damage' }) as CourierEvent),
    ], { slotsBefore: { booked: 15, kept: 15 } });
    expect(bad.weekPoints).toBe(0);
    expect(bad.access.state).toBe('open');
  });

  it('отказ за сутки бесплатен: в счёт не идёт вовсе', () => {
    const s = run([...attended(4), { type: 'slot_missed', at: 'Пт', warnedAhead: true }], { slotsBefore: { booked: 15, kept: 15 } });
    expect(s.access.booked).toBe(19);
    expect(s.access.pct).toBe(100);
  });

  it('поздний отказ — половина пропуска, неявка — целый', () => {
    const before = { slotsBefore: { booked: 9, kept: 9 } };
    const late = run([{ type: 'slot_missed', at: 'Пт', warnedAhead: true, late: true }], before).access;
    const miss = run([noShow()], before).access;
    expect(late.booked).toBe(10);
    expect(late.kept).toBe(9.5);
    expect(late.pct).toBe(95);
    expect(miss.kept).toBe(9);
    expect(miss.pct).toBe(90);
  });

  it('новичок бронирует в раннем окне без условий', () => {
    const s = run([noShow(), noShow('Ср')], { shiftsBefore: 5, slotsBefore: { booked: 4, kept: 2 } });
    expect(s.access.state).toBe('open');
    expect(s.access.reason).toBe('newcomer');
  });

  it('пауза называет путь назад: сколько выходов без пропуска нужно', () => {
    const s = run([], { slotsBefore: { booked: 20, kept: 17 } });
    expect(s.access.toRecover).toBe(10);                    // (17+10)/(20+10) = 90%
    expect(s.access.sub).toContain('оплата не меняются');
    expect(s.nudges[0].text).toBe('Раннее планирование выходов');
    expect(s.nudges[0].detail).toContain('ещё 10 выходов');
  });

  it('нет броней — нет и паузы', () => {
    const s = run([]);
    expect(s.access.state).toBe('open');
    expect(s.access.pct).toBeNull();
  });

  it('смена состояния окна попадает в ленту', () => {
    const s = run([noShow(), noShow('Ср'), noShow('Чт')], { slotsBefore: { booked: 15, kept: 15 } });
    const row = s.feed.find((f) => f.kind === 'access')!;
    expect(row.text).toBe('Раннее планирование на паузе');
    expect(row.at).toBe('Ср');   // 15/17 — первая неявка ещё в пороге, вторая уже нет
  });
});

describe('что подтянуть', () => {
  it('появляется только при реальных поводах', () => {
    expect(run([{ type: 'shift_closed', at: 'Пн', clean: true }]).fixes).toHaveLength(0);
  });

  it('подставляет настоящее число в заголовок', () => {
    const s = run([
      { type: 'slot_missed', at: 'Вт', warnedAhead: false },
      { type: 'slot_missed', at: 'Чт', warnedAhead: false },
    ]);
    expect(s.fixes[0].title).toBe('Пропущенных выходов: 2');
  });

  it('инцидент сюда не попадает: падение — не то, что подтягивают', () => {
    expect(run([{ type: 'incident', at: 'Пн' }]).fixes).toHaveLength(0);
  });
});

describe('сравнение только с собой', () => {
  it('своё среднее считается по прошлым неделям', () => {
    expect(run([], { weeksBefore: [150, 158, 151] }).self.average).toBe(153);
    expect(run([]).self.average).toBeNull();
  });
});

describe('лига', () => {
  const weeks = { weeksBefore: [150, 158, 151] };

  it('без согласия курьера не считается вовсе', () => {
    expect(run([], weeks).league).toBeNull();
    expect(scenario('steady').league).toBeNull();
  });

  it('включённая показывает треть, а не место, и в ней нет имён', () => {
    const sc = scenarioById('steady');
    const l = evaluate(sc.events, RULES, { ...sc.ctx, leagueOptIn: true }).league!;
    expect(l.third).toBe('top');
    expect(l.size).toBe(24);
    expect(l.thirds).toEqual([8, 8, 8]);
    expect(Object.keys(l)).not.toContain('rows');
    expect(JSON.stringify(RULES.league)).not.toMatch(/[А-Я][а-я]+ [А-Я]\./);
  });

  it('счёт идёт за четыре недели: одна плохая не обрушивает', () => {
    const sc = scenarioById('dip');
    const l = evaluate(sc.events, RULES, { ...sc.ctx, leagueOptIn: true }).league!;
    expect(l.score).toBe(131);          // (150 + 158 + 151 + 63) / 4
    expect(l.third).toBe('mid');
  });

  it('не влияет на раннее окно и в ленту не попадает', () => {
    const sc = scenarioById('steady');
    const off = evaluate(sc.events, RULES, sc.ctx);
    const on = evaluate(sc.events, RULES, { ...sc.ctx, leagueOptIn: true });
    expect(on.access).toEqual(off.access);
    expect(on.feed).toEqual(off.feed);
    expect(on.weekPoints).toBe(off.weekPoints);
  });
});

describe('чистота и воспроизводимость', () => {
  it('одинаковый вход всегда даёт одинаковый выход', () => {
    const sc = scenarioById('dip');
    expect(evaluate(sc.events, RULES, sc.ctx)).toEqual(evaluate(sc.events, RULES, sc.ctx));
  });

  it('журнал событий не мутируется', () => {
    const sc = scenarioById('steady');
    const copy = JSON.parse(JSON.stringify(sc.events));
    evaluate(sc.events, RULES, sc.ctx);
    expect(JSON.parse(JSON.stringify(sc.events))).toEqual(copy);
  });

  it('порядок событий не влияет на баллы', () => {
    const a: CourierEvent[] = [
      { type: 'rating', at: 'Пн', stars: 5 },
      { type: 'complaint', at: 'Вт', kind: 'other' },
      { type: 'helped', at: 'Вт' },
    ];
    expect(run(a).weekPoints).toBe(run([...a].reverse()).weekPoints);
  });
});

describe('сценарии сходятся на заявленных цифрах', () => {
  it('ровная неделя — пять смен из пяти, окно открыто', () => {
    const s = scenario('steady');
    expect(s.weekPoints).toBe(157);
    expect(s.buckets).toEqual({ shifts: 60, ratings: 65, tare: 20, help: 12 });
    expect(s.counters.qualifyingShifts).toBe(68);
    expect(s.level.current.name).toBe('Знаток района');
    expect(s.access.state).toBe('open');
    expect(s.access.pct).toBe(100);
    expect(s.rating).toBe(4.97);
    expect(s.goal.done).toBe(s.goal.target);
    expect(s.badges.filter((b) => b.earned).map((b) => b.id)).toEqual(['care', 'tare', 'local', 'pdd']);
    expect(s.badges.find((b) => b.id === 'school')!.done).toBe(3);
  });

  it('просевшая неделя — пауза раннего окна вместо штрафа, знаки на месте', () => {
    const s = scenario('dip');
    expect(s.weekPoints).toBe(63);
    expect(s.counters.missedSlots).toBe(2);
    expect(s.counters.damageComplaints).toBe(3);
    expect(s.counters.incidents).toBe(1);
    expect(s.counters.cleanDeliveries).toBe(48);
    expect(s.access.state).toBe('paused');
    expect(s.access.pct).toBe(85);           // 17 из 20 за четыре недели
    expect(s.fixes).toHaveLength(3);
    expect(s.level.current.name).toBe('Знаток района');
    // Ничего не обнулилось: счёт продолжился, замечания стоят в окне
    const care = s.badges.find((b) => b.id === 'care')!;
    expect(care.done).toBe(84);              // 36 накоплено + 48 чистых за неделю
    expect(care.misses).toBe(3);
    const tare = s.badges.find((b) => b.id === 'tare')!;
    expect(tare.done).toBe(12);
    expect(tare.misses).toBe(1);
    expect(s.badges.find((b) => b.id === 'local')!.done).toBe(187);
  });

  it('первые смены — режим новичка: без сравнения, с ранним окном', () => {
    const s = scenario('rookie');
    expect(s.isRookie).toBe(true);
    expect(s.weekPoints).toBe(84);
    expect(s.level.current.name).toBe('Новичок');
    expect(s.level.done).toBe(4);
    expect(s.access.reason).toBe('newcomer');
    expect(s.league).toBeNull();
    expect(s.badges.filter((b) => b.earned).map((b) => b.id)).toEqual(['pdd', 'first_delivery', 'first_shift', 'ten']);
    expect(s.goal.target).toBe(5);
  });
});

describe('лента', () => {
  it('складывает повторы в одну строку, а не показывает тридцать две', () => {
    const s = run(many(32, () => ({ type: 'rating', at: 'Пн', stars: 5 }) as CourierEvent));
    const fives = s.feed.filter((f) => f.text === 'Оценка 5');
    expect(fives).toHaveLength(1);
    expect(fives[0].count).toBe(32);
    expect(fives[0].delta).toBe(64);
  });

  it('не сворачивает события разных дней', () => {
    const s = run([
      { type: 'rating', at: 'Пн', stars: 5 },
      { type: 'rating', at: 'Вт', stars: 5 },
    ]);
    expect(s.feed.filter((f) => f.text === 'Оценка 5')).toHaveLength(2);
  });

  it('новое сверху', () => {
    const s = run([
      { type: 'shift_closed', at: 'Пн', clean: true },
      { type: 'helped', at: 'Вт' },
    ]);
    expect(s.feed[0].text).toBe('Помог коллеге');
  });

  it('выход на слот в ленту не пишется, неявка — пишется с пояснением', () => {
    // История слотов длинная и чистая: одна неявка раннее окно не трогает
    const s = run(
      [{ type: 'slot_attended', at: 'Пн' }, { type: 'slot_missed', at: 'Вт', warnedAhead: false }],
      { slotsBefore: { booked: 30, kept: 30 } },
    );
    expect(s.feed).toHaveLength(1);
    expect(s.feed[0].text).toBe('Пропущенный выход');
    expect(s.feed[0].detail).toContain('Баллы не снимаются');
    expect(s.feed[0].delta).toBe(0);
  });

  it('отмечает получение знака', () => {
    const s = run(many(3, () => ({ type: 'mentored', at: 'Пн' }) as CourierEvent));
    const win = s.feed.find((f) => f.kind === 'badge');
    expect(win?.text).toContain('Наставник');
    expect(win?.detail).toContain('остаётся');
  });

  it('обнулений знаков в ленте не бывает', () => {
    for (const sc of SCENARIOS) {
      const s = evaluate(sc.events, RULES, sc.ctx);
      // Единственное, что лента может сказать о знаке, — что он получен
      const aboutBadges = s.feed.filter((f) => f.text.startsWith('Знак «'));
      expect(aboutBadges.every((f) => f.kind === 'badge'), sc.label).toBe(true);
      expect(s.feed.some((f) => /пош[её]л заново|счётчик/i.test(`${f.text} ${f.detail ?? ''}`)), sc.label).toBe(false);
    }
  });

  it('отмечает подъём уровня', () => {
    // Девятая смена + десятая: порог «Новичка» пройден, дальше «Свой человек»
    const s = run([{ type: 'shift_closed', at: 'Пн', clean: true }], { shiftsBefore: 9 });
    const up = s.feed.find((f) => f.kind === 'level');
    expect(up?.text).toContain('Свой человек');
    expect(up?.detail).toBe('10 зачётных смен');
  });

  it('не может разойтись с экранами: веха «знак получен» есть ровно тогда, когда знак получен', () => {
    for (const sc of SCENARIOS) {
      const s = evaluate(sc.events, RULES, sc.ctx);
      const inFeed = new Set(s.feed.filter((f) => f.kind === 'badge')
        .map((f) => f.text.replace(/^Знак «|»$/g, '')));
      for (const name of inFeed) {
        const badge = s.badges.find((b) => b.name.replace(/<br>/g, ' ') === name);
        expect(badge?.earned, `${sc.label}: ${name}`).toBe(true);
      }
    }
  });
});

describe('ближайшие пороги', () => {
  it('их не больше трёх и они про недостигнутое', () => {
    for (const sc of SCENARIOS) {
      const s = evaluate(sc.events, RULES, sc.ctx);
      expect(s.nudges.length, sc.label).toBeLessThanOrEqual(3);
      s.nudges.forEach((n) => expect(n.pct).toBeLessThan(100));
    }
  });

  it('закрытая цель недели в подсказки не попадает', () => {
    const s = scenario('steady');
    expect(s.goal.done).toBe(s.goal.target);
    expect(s.nudges.some((n) => n.text === s.goal.title)).toBe(false);
  });

  it('цель недели не обещает ни слотов, ни денег', () => {
    expect(RULES.goal.reward).toContain('не зависят');
  });
});

describe('не по моей вине', () => {
  // Три пятёрки, чтобы строка оценок не упёрлась в ноль и минус был виден
  const base: CourierEvent[] = [
    { type: 'shift_closed', at: 'Пн', clean: true },
    { type: 'rating', at: 'Пн', stars: 5 },
    { type: 'rating', at: 'Пн', stars: 5 },
    { type: 'rating', at: 'Пн', stars: 5 },
  ];
  const complaint = (excused?: 'weather' | 'incident'): CourierEvent =>
    ({ type: 'complaint', at: 'Пн', kind: 'damage', excused });

  it('неучтённая жалоба не входит ни в балл, ни в счётчики', () => {
    const counted = run([...base, complaint()]);
    const excused = run([...base, complaint('weather')]);
    expect(counted.weekPoints).toBe(12 + 6 - 5);
    expect(excused.weekPoints).toBe(12 + 6);
    expect(counted.counters.damageComplaints).toBe(1);
    expect(excused.counters.damageComplaints).toBe(0);
    expect(excused.counters.excused).toBe(1);
    expect(excused.fixes).toHaveLength(0);
  });

  it('неучтённая жалоба не занимает место в окне знака', () => {
    const events: CourierEvent[] = [...many(5, () => delivery()), complaint('incident')];
    const care = run(events, { badgesBefore: { care: 40 } }).badges.find((b) => b.id === 'care')!;
    expect(care.done).toBe(45);
    expect(care.misses).toBe(0);
  });

  it('неучтённая неявка не идёт в надёжность — и окно остаётся открытым', () => {
    const before = { slotsBefore: { booked: 15, kept: 15 } };
    const miss = (excused?: 'company'): CourierEvent => ({ type: 'slot_missed', at: 'Вт', warnedAhead: false, excused });
    expect(run([miss(), miss(), miss()], before).access.state).toBe('paused');
    const s = run([miss('company'), miss('company'), miss('company')], before);
    expect(s.access.state).toBe('open');
    expect(s.access.booked).toBe(15);
    expect(s.counters.missedSlots).toBe(0);
  });

  it('неучтённая оценка уступает место следующей худшей', () => {
    const events: CourierEvent[] = [
      ...base,
      { type: 'rating', at: 'Пн', stars: 1, excused: 'store_delay' },
      { type: 'rating', at: 'Пн', stars: 2 },
    ];
    expect(forgivenRating(events, RULES)).toBe(5);
    expect(run(events).weekPoints).toBe(12 + 6);
  });

  it('в ленте событие остаётся — с причиной и зачёркнутой ценой', () => {
    const s = run([...base, complaint('weather')]);
    const row = s.feed.find((f) => f.kind === 'excused')!;
    expect(row.text).toBe('Жалоба на повреждение');
    expect(row.detail).toContain('Не учтено');
    expect(row.detail).toContain('погода');
    expect(row.delta).toBe(-5);
  });

  it('у каждой причины есть подпись и способ подтверждения; болезнь — без справки', () => {
    for (const x of RULES.excuses) {
      expect(x.label.length).toBeGreaterThan(3);
      expect(x.proof.length).toBeGreaterThan(3);
    }
    expect(RULES.excuses.some((x) => !x.auto)).toBe(true);
    const health = RULES.excuses.find((x) => x.id === 'health')!;
    expect(health.auto).toBe(true);
    expect(health.proof).toContain('без справки');
  });
});

describe('спасибо и комплименты', () => {
  it('спасибо не стоит баллов, но идёт в знак и в ленту с именем', () => {
    const s = run([{ type: 'kudos', at: 'Вт', from: 'Марина К.', text: 'Выручил с тарой' }]);
    expect(s.weekPoints).toBe(0);
    expect(s.counters.kudos).toBe(1);
    expect(s.badges.find((b) => b.id === 'thanks')!.done).toBe(1);
    const row = s.feed.find((f) => f.kind === 'kudos')!;
    expect(row.text).toBe('Спасибо от Марина К.');
    expect(row.detail).toBe('«Выручил с тарой»');
  });

  it('комплимент — отдельная строка ленты рядом с оценкой, и он считается в тёплых словах', () => {
    const s = run([
      { type: 'rating', at: 'Пн', stars: 5, compliment: 'careful' },
      { type: 'rating', at: 'Пн', stars: 5 },
    ]);
    expect(s.weekPoints).toBe(4);
    expect(s.feed.filter((f) => f.kind === 'kudos')).toHaveLength(1);
    expect(s.praise).toEqual([{ id: 'careful', label: 'Аккуратно с продуктами', count: 1 }]);
  });

  it('среди комплиментов нет «быстро»', () => {
    expect(RULES.compliments.some((c) => /быстр/i.test(c.label))).toBe(false);
  });
});

describe('нагрузка', () => {
  it('часы складываются, а смена без указания часов берёт длину из правил', () => {
    const s = run([shiftOf('Пн', 9), shiftOf('Вт')]);
    expect(s.load.hours).toBe(9 + RULES.load.shiftHours);
    expect(s.load.maxHours).toBe(60);
  });

  it('дни подряд считаются по календарю: Пн, Ср, Пт — это не серия', () => {
    expect(run([shiftOf('Пн'), shiftOf('Вт'), shiftOf('Ср')]).load.daysInRow).toBe(3);
    expect(run([shiftOf('Пн'), shiftOf('Ср'), shiftOf('Пт')]).load.daysInRow).toBe(1);
  });

  it('день с одним «слот освобождён заранее» серию обрывает', () => {
    const s = run([shiftOf('Пн'), shiftOf('Вт'), { type: 'slot_missed', at: 'Ср', warnedAhead: true }]);
    expect(s.load.daysInRow).toBe(0);
  });

  it('серия через весь журнал продолжает накопленную до него', () => {
    const s = run([shiftOf('Чт'), shiftOf('Пт')], { workedInRowBefore: 4 });
    expect(s.load.daysInRow).toBe(6);
    expect(s.load.rest).toBe(true);
  });

  it('подсказка про выходной — веха ленты, и она появляется ровно один раз', () => {
    const s = run(['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d) => shiftOf(d)));
    const rest = s.feed.filter((f) => f.kind === 'rest');
    expect(rest).toHaveLength(1);
    expect(rest[0].at).toBe('Сб');
  });

  it('в сценариях подсказки нет: у всех была суббота', () => {
    for (const sc of SCENARIOS) {
      expect(evaluate(sc.events, RULES, sc.ctx).load.rest, sc.label).toBe(false);
    }
  });
});

describe('неделя словами', () => {
  it('называет смены, доставки, оценку и своё среднее', () => {
    const s = scenario('steady');
    expect(s.summary).toContain('5 смен, 64 доставки, средняя оценка 4,97');
    expect(s.summary).toContain('раннее планирование выходов открыто');
    expect(s.summary).toContain('Твоё среднее за прошлые недели — 153');
  });

  it('в просевшей неделе перечисляет, что не так, и говорит про инцидент', () => {
    const s = scenario('dip');
    expect(s.summary).toContain('2 пропущенных выхода');
    expect(s.summary).toContain('3 жалобы на упаковку');
    expect(s.summary).toContain('раннее планирование выходов на паузе');
    expect(s.summary).toContain('Инцидент баллов не отнял и знаков не обнулил');
  });

  it('новичку напоминает, что его ни с кем не сравнивают', () => {
    expect(scenario('rookie').summary).toContain('ни с кем не сравнивают');
  });

  it('чужих цифр в сводке нет даже при включённой лиге', () => {
    const sc = scenarioById('steady');
    const s = evaluate(sc.events, RULES, { ...sc.ctx, leagueOptIn: true });
    expect(s.league).not.toBeNull();
    expect(/лиг|трет/i.test(s.summary)).toBe(false);
    expect(s.summary).toBe(scenario('steady').summary);
  });

  it('упоминает неучтённые события', () => {
    const s = run([{ type: 'shift_closed', at: 'Пн', clean: true }, { type: 'complaint', at: 'Пн', kind: 'damage', excused: 'weather' }]);
    expect(s.summary).toContain('1 событие не учтено');
  });

  it('пустой журнал — честно пустой', () => {
    expect(run([]).summary).toContain('ещё не было');
  });
});

describe('правила как обязательство', () => {
  it('у текущей версии есть дата, дата объявления и запись в истории изменений', () => {
    expect(RULES.since.length).toBeGreaterThan(0);
    expect(RULES.announced.length).toBeGreaterThan(0);
    expect(RULES.noticeDays).toBeGreaterThanOrEqual(15);
    expect(RULES.changes[0].version).toBe(RULES.version);
    for (const c of RULES.changes) expect(c.date.length).toBeGreaterThan(0);
  });

  it('на обращение отвечают в срок, который назван в правилах', () => {
    expect(RULES.appeals.targetDays).toBeLessThanOrEqual(3);
    expect(RULES.appeals.maxDays).toBeLessThanOrEqual(15);
  });
});
