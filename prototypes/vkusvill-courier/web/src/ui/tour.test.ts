import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../state/scenarios';
import {
  SCREENS, TOUR_STEPS, decideQueue, getState, loadString, setCategory, setRole, setScenario, setScreen, undo,
} from '../state/store';
import { CURATOR_UNDO } from './curator';
import { freshUi, renderScreen, renderSheet } from './screens';
import { pressSim, simGroups, simNote } from './simulator';
import { TOUR, openAppealDemo, openSpot } from './tour';

/** Разметка телефона: экран и открытая шторка. */
const phone = (): string => renderScreen(getState(), freshUi()) + renderSheet(getState());

describe('маршрут показа', () => {
  it('шагов столько, сколько помнит хранилище', () => {
    expect(TOUR).toHaveLength(TOUR_STEPS);
  });

  it('у каждого шага есть сценарий, довод из отчёта и хотя бы одно место', () => {
    for (const step of TOUR) {
      expect(SCENARIOS.some((s) => s.id === step.scenario)).toBe(true);
      expect(step.why.length).toBeGreaterThan(20);
      expect(step.more.length).toBeGreaterThan(20);
      expect(step.spots.length).toBeGreaterThan(0);
      for (const spot of step.spots) expect(SCREENS).toContain(spot.screen);
    }
  });

  it('каждое место открывает свой сценарий и экран, а его карточка есть в разметке', () => {
    TOUR.forEach((step, i) => step.spots.forEach((spot, j) => {
      loadString(null);
      const target = openSpot(i, j);
      const s = getState();
      expect(s.tourStep).toBe(i);
      expect(s.panel).toBe('tour');
      expect(s.scenarioId).toBe(step.scenario);
      if (spot.role && spot.role !== 'courier') {
        expect(target).toBeNull();
        expect(s.role).toBe(spot.role);
        return;
      }
      expect(s.role).toBe('courier');
      expect(s.screen).toBe(spot.screen);
      expect(s.category).toBe(spot.category ?? 'self');
      expect(s.sheet).toBe(spot.sheet ?? null);
      expect(target).toEqual({ card: spot.card, cls: spot.cls, inSheet: spot.sheet !== undefined });
      const html = phone();
      if (spot.card) expect(html, `${step.title}: ${spot.label}`).toContain(`data-card="${spot.card}"`);
      if (spot.cls) expect(html, `${step.title}: ${spot.label}`).toMatch(new RegExp(`class="[^"]*\\b${spot.cls}\\b`));
    }));
  });

  it('шаг возвращает роль курьера и категорию «Самозанятый», кто бы ни смотрел до этого', () => {
    loadString(null);
    setRole('manager');
    setCategory('staff');
    openSpot(1);
    expect(getState().role).toBe('courier');
    expect(getState().category).toBe('self');
    expect(phone()).toContain('data-card="planning"');
  });

  it('повторное нажатие шага не сбрасывает сделанное в его сценарии', () => {
    loadString(null);
    openSpot(2, 1);
    const rev = getState().rev;
    const picked = getState().picked;
    expect(picked).not.toBeNull();
    openSpot(2, 1);
    expect(getState().rev).toBe(rev);
    expect(getState().picked).toBe(picked);
  });

  it('«Подать заявку за курьера» открывает шторку на событии, которое можно оспорить у куратора', () => {
    loadString(null);
    setRole('curator');
    const target = openAppealDemo();
    const s = getState();
    expect(target?.inSheet).toBe(true);
    expect(s.role).toBe('courier');
    expect(s.scenarioId).toBe('dip');
    expect(s.sheet).toBe('appeal');
    expect(s.picked).not.toBeNull();
    // Раскрыто событие с причиной, которую проверяет куратор
    expect(phone()).toContain('Повреждено при сборке или упаковке в магазине');
  });
});

describe('роль «Куратор»', () => {
  it('кнопка отмены на странице куратора узнаёт своё решение по подписи хранилища', () => {
    loadString(null);
    const first = getState().queue.find((q) => q.status === 'pending');
    expect(first).toBeDefined();
    expect(decideQueue(first!.id, true)).toBe(true);
    expect(getState().undoLabel).toBe(CURATOR_UNDO);
  });
});

describe('вкладка «События»', () => {
  it('«Показать в телефоне» у каждой кнопки ведёт на экран, где есть названная карточка', () => {
    for (const scenario of SCENARIOS) {
      loadString(null);
      setScenario(scenario.id);
      const buttons = simGroups().flatMap((g) => g.buttons).filter((b) => b.enabled);
      expect(buttons.length).toBeGreaterThan(10);
      for (const button of buttons) {
        expect(pressSim(button.id), button.id).toBe(true);
        const place = simNote()?.place;
        expect(place, button.id).toBeTruthy();
        setScreen(place!.screen);
        expect(phone(), `${scenario.id}: ${button.label}`).toContain(`data-card="${place!.card}"`);
        expect(undo()).toBe(true);
      }
    }
  });
});
