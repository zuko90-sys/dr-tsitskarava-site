import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * Хранилище читает localStorage один раз, при загрузке модуля. Поэтому здесь
 * localStorage подставляется явно, а модуль хранилища загружается заново
 * в каждом тесте: так проверяется то, что происходит при открытии страницы.
 */

const KEY = 'vv-courier-prototype-v3';
const OLD_KEYS = ['vv-courier-prototype-v1', 'vv-courier-prototype-v2'];

interface FakeStorage {
  data: Map<string, string>;
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

function fakeStorage(initial: Record<string, string> = {}): FakeStorage {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

/** Открыть страницу с этим содержимым localStorage: модуль хранилища загружается с нуля. */
async function open(storage: unknown): Promise<typeof import('./store')> {
  vi.resetModules();
  vi.stubGlobal('localStorage', storage);
  return import('./store');
}

const savedIn = (storage: FakeStorage): Record<string, unknown> => JSON.parse(storage.data.get(KEY) ?? 'null');

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('./scenarios');
  vi.resetModules();
});

describe('localStorage при открытии страницы', () => {
  it('первый запуск: показ начинается с «Ровной недели», и это сразу записано под ключом третьей версии', async () => {
    const storage = fakeStorage();
    const store = await open(storage);
    expect(store.getState()).toMatchObject({ scenarioId: 'steady', screen: 'week', role: 'courier', category: 'self', canUndo: false });
    expect([...storage.data.keys()]).toEqual([KEY]);
    expect(savedIn(storage)).toMatchObject({ v: 3, scenarioId: 'steady', actions: [], screen: 'week', role: 'courier', category: 'self' });
  });

  it('каждое действие записывается сразу, а перезагрузка страницы возвращает то же состояние', async () => {
    const storage = fakeStorage();
    const first = await open(storage);
    first.setScenario('dip');
    first.pushEvent({ type: 'rating', stars: 5 });
    first.nextDay('missed');
    first.setCategory('partner');
    first.setScreen('slots');
    expect(savedIn(storage)).toMatchObject({
      scenarioId: 'dip', screen: 'slots', category: 'partner',
      actions: [{ t: 'event', event: { type: 'rating', at: 'Чт', stars: 5 } }, { t: 'day', outcome: 'missed' }],
    });
    const before = first.getState();

    const second = await open(storage);
    const after = second.getState();
    expect(after).not.toBe(before);
    expect(after).toMatchObject({ scenarioId: 'dip', screen: 'slots', category: 'partner', day: 'Пт', canUndo: true, undoLabel: 'пропущенный выход' });
    expect(after.events).toEqual(before.events);
    expect(after.snapshot.shiftScore).toBe(before.snapshot.shiftScore);
    expect(after.snapshot.access.pct).toBe(before.snapshot.access.pct);
    expect(after.exits).toEqual(before.exits);
  });

  it('шторка, вопрос об отмене и раскрытое событие после перезагрузки закрыты', async () => {
    const storage = fakeStorage();
    const first = await open(storage);
    first.openSheet('appeal');
    first.askCancelExit('Пт');
    expect(first.getState()).toMatchObject({ sheet: 'appeal', ask: { kind: 'cancel', at: 'Пт' } });
    const second = await open(storage);
    expect(second.getState()).toMatchObject({ sheet: null, ask: null, picked: null });
  });

  it('ключи прежних версий удаляются при запуске', async () => {
    const storage = fakeStorage({ [OLD_KEYS[0]]: '{"events":[]}', [OLD_KEYS[1]]: '{"v":2}', other: 'чужой ключ' });
    await open(storage);
    expect([...storage.data.keys()].sort()).toEqual(['other', KEY].sort());
  });

  it('битые данные: показ начинается заново, а в хранилище ложится исправное состояние', async () => {
    const broken = [
      '{не JSON',
      'null',
      JSON.stringify({ v: 2, scenarioId: 'steady' }),
      JSON.stringify({ v: 3, scenarioId: 'нет такого', actions: [], screen: 'week', role: 'courier', category: 'self', panel: 'tour', tourStep: null, seen: { events: 0, decisions: 0 } }),
      JSON.stringify({ v: 3, scenarioId: 'dip', actions: [{ t: 'contest', index: 99999, reason: 'weather' }], screen: 'week', role: 'courier', category: 'self', panel: 'tour', tourStep: null, seen: { events: 0, decisions: 0 } }),
      JSON.stringify({ v: 3, scenarioId: 'dip', actions: [], screen: 'shift', role: 'courier', category: 'self', panel: 'tour', tourStep: null, seen: { events: 0, decisions: 0 } }),
    ];
    for (const raw of broken) {
      const storage = fakeStorage({ [KEY]: raw });
      const store = await open(storage);
      expect(store.getState(), raw).toMatchObject({ scenarioId: 'steady', screen: 'week', canUndo: false });
      expect(storage.data.get(KEY), raw).not.toBe(raw);
      expect(savedIn(storage), raw).toMatchObject({ v: 3, scenarioId: 'steady', actions: [] });
      // Исправное состояние читается при следующем открытии
      expect(store.loadString(storage.data.get(KEY) ?? null), raw).toBe(true);
    }
  });

  it('хранилище недоступно или переполнено: показ работает без сохранения', async () => {
    const fail = (): never => { throw new Error('хранилище выключено'); };
    const store = await open({ getItem: fail, setItem: fail, removeItem: fail });
    expect(store.getState().scenarioId).toBe('steady');
    expect(store.pushEvent({ type: 'rating', stars: 5 })).toBe(true);
    expect(store.setScenario('rookie')).toBe(true);
    expect(store.getState().scenarioId).toBe('rookie');

    // Читать можно, писать нельзя (переполнение): сохранённое состояние восстанавливается, новые действия работают
    const full = fakeStorage();
    const first = await open(full);
    first.setScenario('dip');
    const readOnly = { ...full, setItem: fail };
    const second = await open(readOnly);
    expect(second.getState().scenarioId).toBe('dip');
    expect(second.nextDay('clean')).toBe(true);
    expect(second.getState().day).toBe('Пт');
  });
});

describe('выходы следующей недели до четверга', () => {
  /** Те же сценарии, но сегодня вечер среды: четверга в журнале ещё нет, выход на четверг запланирован. */
  async function openOnWednesday(): Promise<typeof import('./store')> {
    vi.resetModules();
    vi.doMock('./scenarios', async () => {
      const real = await vi.importActual<typeof import('./scenarios')>('./scenarios');
      const scenarios = real.SCENARIOS.map((s) => ({
        ...s,
        today: 'Ср',
        events: s.events.filter((e) => e.at !== 'Чт'),
        planned: [{ at: 'Чт', time: '09:00–15:00' }, ...s.planned],
        unreadFrom: 0,
      }));
      return {
        ...real,
        SCENARIOS: scenarios,
        scenarioById: (id: string) => scenarios.find((s) => s.id === id) ?? scenarios[1],
      };
    });
    vi.stubGlobal('localStorage', fakeStorage());
    return import('./store');
  }

  it('в среду закрыты все выходы: раннему названо «четверг 12:00», остальным «пятница 12:00»', async () => {
    const store = await openOnWednesday();
    const { RULES } = await import('../engine/rules');
    const early = RULES.reliability.earlyOpens;
    const general = RULES.reliability.generalOpens;

    expect(store.today()).toBe('Ср');
    expect(store.getState().snapshot.access.state).toBe('open');
    expect(store.getState().slots.map((x) => [x.day, x.state, x.opens])).toEqual([
      ['Пн', 'later', early],
      ['Вт', 'later', general],
      ['Ср', 'later', early],
      ['Чт', 'taken', null],
      ['Пт', 'later', general],
    ]);
    expect(store.pickSlot('Пн')).toBe(false);

    // Вечер четверга: ранние выходы открылись, остальные ждут пятницы
    expect(store.nextDay('clean')).toBe(true);
    expect(store.today()).toBe('Чт');
    expect(store.getState().slots.map((x) => [x.day, x.state, x.opens])).toEqual([
      ['Пн', 'free', null],
      ['Вт', 'later', general],
      ['Ср', 'free', null],
      ['Чт', 'taken', null],
      ['Пт', 'later', general],
    ]);
    expect(store.pickSlot('Пн')).toBe(true);
  });

  it('на паузе раннего планирования всем выходам названа пятница', async () => {
    const store = await openOnWednesday();
    const { RULES } = await import('../engine/rules');
    store.setScenario('dip');
    expect(store.getState().snapshot.access.state).toBe('paused');
    const waiting = store.getState().slots.filter((x) => x.state === 'later');
    expect(waiting).toHaveLength(4);
    expect(waiting.every((x) => x.opens === RULES.reliability.generalOpens)).toBe(true);
  });
});
