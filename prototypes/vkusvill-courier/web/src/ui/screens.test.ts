// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DAY_NAMES } from '../engine/days';
import { RULES } from '../engine/rules';
import { count, plural } from '../engine/text';
import type { LevelState } from '../engine/types';
import { DECLINE_TEMPLATES, disputable } from '../state/appeals';
import { SCENARIOS, STORE, scenarioById } from '../state/scenarios';
import {
  CATEGORIES, ROLES, SCREENS,
  approveAppeal, askCancelExit, askHandExit, contest, declineAppeal, getState, loadString, nextDay, openSheet, pickDispute, pickSlot,
  pushEvent, setCategory, setPanel, setRole, setScenario, setScreen, setTourStep, toggleLeague, toggleSlot,
  type Category, type ScreenId,
} from '../state/store';
import { start } from './app';
import * as C from './components';
import { TOUR } from './tour';

/*
 * Экраны целиком, как их собирает страница: приложение запущено в happy-dom,
 * состояние меняется через хранилище или нажатиями, проверяется готовая разметка.
 */

let root: HTMLElement;

beforeAll(() => {
  root = document.createElement('div');
  root.id = 'root';
  document.body.appendChild(root);
  start(root);
});

beforeEach(() => {
  // Смена сценария сбрасывает и мелкое состояние экрана: раскрытую сводку, «Всю неделю», открытый знак
  setScenario('rookie');
  loadString(null);
});

/* ─────────────────────────── ЧТЕНИЕ РАЗМЕТКИ ─────────────────────────── */

/** Текст без неразрывных пробелов и соединителей: их расставляет typeset. */
const plain = (text: string | null | undefined): string => (text ?? '').replace(/ /g, ' ').replace(/⁠/g, '');

/**
 * Весь видимый текст элемента. Куски из разных элементов разделены знаком «¦»:
 * число из одной ячейки не склеивается со словом из соседней.
 */
function textOf(el: Element | null): string {
  if (!el) return '';
  const parts: string[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = plain(node.nodeValue).trim();
    if (text) parts.push(text);
  }
  return parts.join(' ¦ ');
}

const $ = (query: string): HTMLElement | null => root.querySelector<HTMLElement>(query);
const $$ = (query: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(query)];
const phoneText = (): string => textOf($('.app'));
const cardText = (id: string): string => textOf($(`[data-card="${id}"]`));

function click(query: string): void {
  const el = $(query);
  if (!el) throw new Error(`Нет элемента ${query}`);
  el.click();
}

/** Разметка компонента вне страницы: для проверки чисел, которых нет в сценариях. */
function fragment(html: string): HTMLElement {
  const box = document.createElement('div');
  box.innerHTML = html;
  return box;
}

/* ─────────────────────────── ОБЩИЕ ПРОВЕРКИ ТЕКСТА ─────────────────────────── */

/** Слова, которых в интерфейсе быть не должно (раздел 0 задания). */
const FORBIDDEN = /(?<![а-яё])слот|управляющ|(?<![а-яё])брон[ьияю]|бронир|штраф|вычет|зач[её]тн|(?<![а-яё])точк/i;
/** Единственное разрешённое «точкой» — про отметку в ленте, а не про магазин. */
const DOT_MARK = /отмечены точкой/gi;

const BROKEN = /undefined|NaN|\[object|Infinity|\bnull\b/;

/** Слова, которые стоят после числа: форма для 1, для 2–4 и для 5 и больше. */
const NOUNS: { one: string[]; few: string; many: string }[] = [
  { one: ['смена', 'смену'], few: 'смены', many: 'смен' },
  { one: ['выход'], few: 'выхода', many: 'выходов' },
  { one: ['день'], few: 'дня', many: 'дней' },
  { one: ['час'], few: 'часа', many: 'часов' },
  { one: ['неделя', 'неделю'], few: 'недели', many: 'недель' },
  { one: ['событие'], few: 'события', many: 'событий' },
  { one: ['пункт'], few: 'пункта', many: 'пунктов' },
  { one: ['курьер'], few: 'курьера', many: 'курьеров' },
  { one: ['заказ'], few: 'заказа', many: 'заказов' },
  { one: ['доставка', 'доставку'], few: 'доставки', many: 'доставок' },
  { one: ['пропуск'], few: 'пропуска', many: 'пропусков' },
  { one: ['урок'], few: 'урока', many: 'уроков' },
  { one: ['шаг'], few: 'шага', many: 'шагов' },
  { one: ['минута', 'минуту'], few: 'минуты', many: 'минут' },
  { one: ['балл'], few: 'балла', many: 'баллов' },
];

/** Прилагательное между числом и словом: «6 рабочих дней», «1 закрытая смена». */
const ADJECTIVE = '[а-яё]+(?:ых|их|ые|ие|ая|яя|ую|юю|ое|ее|ый|ий|ой|ого|его)';
/** После этих слов число стоит в родительном падеже: «из 30 смен», «после 6 рабочих дней», «у 1 события». */
const GENITIVE_BEFORE = /(?:^|[^а-яё])(?:из|от|до|после|без|с|у|около|больше|меньше|позже|первых|последних)\s*\+?$/i;

/**
 * Строки вида «N слово» с неверной формой слова. Число с дробью («7,5 часа»)
 * и число в родительном падеже («из 21 смены») разбираются отдельно.
 */
function wrongForms(text: string): string[] {
  const out: string[] = [];
  for (const noun of NOUNS) {
    const forms = [...noun.one, noun.few, noun.many].sort((a, b) => b.length - a.length).join('|');
    const re = new RegExp(`(?<![\\d.,:–\\-№])(\\d+)(,\\d+)? ((?:${ADJECTIVE} ){0,2})(${forms})(?![а-яё])`, 'gi');
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const n = Number(m[1]);
      const word = m[4].toLowerCase();
      const endsWithOne = n % 10 === 1 && n % 100 !== 11;
      let allowed: string[];
      if (m[2]) allowed = [noun.few];
      else if (GENITIVE_BEFORE.test(text.slice(0, m.index))) allowed = [endsWithOne ? noun.few : noun.many];
      else allowed = [plural(n, noun.one.join('|'), noun.few, noun.many)].flatMap((x) => x.split('|'));
      if (!allowed.includes(word)) out.push(`«${m[0]}» (ожидалось: ${allowed.join(' или ')})`);
    }
  }
  return out;
}

/** Проверить всё, что сейчас на странице. Возвращает замечания; пустой список — всё в порядке. */
function audit(where: string): string[] {
  const out: string[] = [];
  const note = (what: string): void => { out.push(`${where}: ${what}`); };
  const page = textOf(root);
  const phone = phoneText();

  if (page.length < 200) note('страница пустая');
  const broken = BROKEN.exec(page) ?? BROKEN.exec(root.innerHTML.replace(/<svg[\s\S]*?<\/svg>/g, ''));
  if (broken) note(`в разметке «${broken[0]}»`);

  // В телефоне курьера запрещённых слов нет вовсе, кроме отметки-точки в ленте
  const inPhone = FORBIDDEN.exec(phone.replace(DOT_MARK, ''));
  if (inPhone) note(`в телефоне запрещённое слово «${phone.slice(Math.max(0, inPhone.index - 30), inPhone.index + 30)}»`);
  const around = FORBIDDEN.exec(page.replace(DOT_MARK, ''));
  if (around) note(`на странице запрещённое слово «${page.slice(Math.max(0, around.index - 30), around.index + 30)}»`);

  for (const wrong of wrongForms(page)) note(`неверная форма слова при числе ${wrong}`);

  // Значок с неизвестным именем рисуется пустым
  if ($$('svg').some((svg) => svg.innerHTML.trim() === '')) note('пустой значок');
  if (!page.includes('Концепт · не официальный продукт ВкусВилл · данные вымышлены')) note('нет пометки концепта');
  return out;
}

/* ─────────────────────────── ПРОВЕРКА САМИХ ПРОВЕРОК ─────────────────────────── */

describe('проверка текста', () => {
  it('находит неверную форму слова при числе и не трогает верную', () => {
    expect(wrongForms('Закрыто 4 смены из 30. До следующего 26 смен. 1 смена, 21 смена, 22 смены, 11 смен, 5 смен.')).toEqual([]);
    expect(wrongForms('За 1 закрытую смену, 2 закрытые смены, 5 закрытых смен, 6 рабочих дней подряд, после 6 рабочих дней.')).toEqual([]);
    expect(wrongForms('122 из 180 смен, 705 из 720 заказов, 756 из 771 заказа, у 1 события, у 3 событий, не позже 14 дней.')).toEqual([]);
    expect(wrongForms('7,5 часа за день, 8 часов в смене, до выхода 2 часа, за 4 недели, через 1 неделю, 09:00–15:00 смен.')).toEqual([]);
    expect(wrongForms('Оценка 5 с комплиментом. До 30-й смены. Не больше +30 за смену. Заказ № 4117 смен.')).toEqual([]);

    expect(wrongForms('3 пунктов')).toHaveLength(1);
    expect(wrongForms('до следующего 1 смен')).toHaveLength(1);
    expect(wrongForms('21 новых событий')).toHaveLength(1);
    expect(wrongForms('2 рабочих дней подряд')).toHaveLength(1);
    expect(wrongForms('из 21 смен')).toHaveLength(1);
    expect(wrongForms('7,5 часов')).toHaveLength(1);
  });

  it('находит запрещённые слова и не путает их с похожими', () => {
    for (const bad of ['Выбери слот', 'управляющий магазина', 'Бронь снята', 'забронировать выход', 'штраф', 'вычет из баллов', 'зачётная смена', 'спасибо с точки', 'на точке']) {
      expect(FORBIDDEN.test(bad), bad).toBe(true);
    }
    for (const ok of ['карточка', 'Отсрочка', 'баллы только прибавляются', 'выход запланирован']) {
      expect(FORBIDDEN.test(ok), ok).toBe(false);
    }
  });
});

/* ─────────────────────────── КАЖДЫЙ ЭКРАН ─────────────────────────── */

const LEGACY = ['Рейтинг', 'Мои доходы', 'Чаевые', 'Инструкции | База знаний', 'Новости', 'Архив заказов', 'Возможные выходы', 'Даты выходов'];

/** Что обязано быть на экране курьера в этом состоянии. */
function mustHave(screen: ScreenId, scenarioId: string, category: Category): string[] {
  const s = getState().snapshot;
  const rookie = scenarioId === 'rookie';
  const self = category === 'self';
  const common = ['Выходы', 'Доступные', 'Сборка', 'Профиль', 'концепт · данные вымышлены', 'Чт, вечер'];
  switch (screen) {
    case 'week': return [...common, 'Мой прогресс', 'Неделя', 'Прогресс', 'Команда', 'События',
      'Балл смены', `из ${RULES.score.max}`, 'Из чего сложился', 'Нагрузка и отдых', 'Не по моей вине', 'Неделя словами',
      `Правила · версия ${RULES.version}`, 'На выходы, заказы и оплату балл не влияет',
      ...(rookie ? [`Первые ${RULES.levels[1].from} смен`, 'Что нужно освоить'] : ['Сравнение с собой']),
      ...(scenarioId === 'dip' ? ['На что обратить внимание', 'Инцидент', 'Я в порядке'] : [])];
    case 'progress': return [...common, 'Уровень', s.level.current.name, 'Что даёт уровень', 'Как устроен раздел',
      rookie ? 'Знаки первых смен' : 'Знаки', 'Тёплые слова за неделю',
      category === 'partner' ? 'Награды уровня определяет твоя компания.' : RULES.levelPerksNote,
      ...(rookie ? [] : ['Получено в первые смены']),
      ...(self ? ['Лига, по желанию'] : [])];
    case 'team': return [...common, 'Цель магазина на неделю', `${RULES.team.targetPct}% заказов без замечаний`, STORE.name,
      'Пример; решает компания', rookie ? 'Твой наставник' : 'Наставничество'];
    case 'feed': return [...common, 'За неделю', count(s.feed.filter((f) => self || f.kind !== 'access').length, 'событие', 'события', 'событий'), 'Четверг'];
    case 'slots': return [...common, 'Ближайший выход', 'Надёжность выходов', 'Как считается',
      ...(self ? [s.access.title, 'Следующая неделя', 'раннее планирование', 'для всех']
        : category === 'partner' ? ['Выходы тебе назначает твоя компания', 'Справочно'] : ['График по трудовому договору', 'Справочно'])];
    case 'profile': return [...common, 'Мой прогресс', 'Уровень', 'Балл смены', 'Надёжность', 'Уже есть в приложении', ...LEGACY,
      { self: 'Самозанятый курьер', partner: 'Курьер от партнёра', staff: 'Штатный курьер' }[category], getState().profile.name];
    default: return [...common, 'Этот экран концепт не меняет', 'Как в действующем приложении'];
  }
}

/** Чего на экране курьера в этом состоянии быть не должно. */
function mustLack(screen: ScreenId, scenarioId: string, category: Category): string[] {
  const rookie = scenarioId === 'rookie';
  if (category !== 'self') {
    const noPlanning = ['Раннее планирование открыто', 'Раннее планирование на паузе', 'Запасной пропуск'];
    if (screen === 'slots') return [...noPlanning, 'Следующая неделя', 'Запланировать', 'Отменить', 'Передать коллеге', 'нужно 90%'];
    if (screen === 'progress') return ['Лига'];
    if (screen === 'week' || screen === 'feed') return noPlanning;
  }
  if (screen === 'week' && rookie) return ['Сравнение с собой', 'На что обратить внимание'];
  if (screen === 'week' && scenarioId === 'steady') return ['На что обратить внимание', 'Инцидент'];
  if (screen === 'progress' && rookie) return ['Включить лигу', 'Получено в первые смены'];
  return [];
}

describe('каждый экран каждой роли, сценария и категории', () => {
  it('курьер: 3 сценария × 3 категории × 8 экранов — нужные тексты на месте, лишних нет, замечаний к тексту нет', () => {
    const problems: string[] = [];
    let seen = 0;
    for (const sc of SCENARIOS) {
      for (const category of CATEGORIES) {
        for (const screen of SCREENS) {
          loadString(null);
          setScenario(sc.id);
          setCategory(category);
          setScreen(screen);
          const where = `${sc.label} · ${C.CATEGORY_NAME[category]} · ${screen}`;
          const text = phoneText();
          for (const need of mustHave(screen, sc.id, category)) {
            if (!text.includes(need)) problems.push(`${where}: нет текста «${need}»`);
          }
          for (const extra of mustLack(screen, sc.id, category)) {
            if (text.includes(extra)) problems.push(`${where}: лишний текст «${extra}»`);
          }
          // Заголовок экрана есть, у карточек тоже
          if (!$('.app h2')) problems.push(`${where}: нет заголовка экрана`);
          if ($$('#panel h3').length === 0) problems.push(`${where}: нет заголовков карточек`);
          problems.push(...audit(where));
          seen++;
        }
      }
    }
    expect(seen).toBe(72);
    expect(problems).toEqual([]);
  });

  it('шторки «Правила», «Как считается надёжность» и «Не по моей вине» в каждом сценарии и категории', () => {
    const problems: string[] = [];
    const rulesFor: Record<Category, string> = { self: 'самозанятых курьеров', partner: 'курьеров от партнёра', staff: 'штатных курьеров' };
    for (const sc of SCENARIOS) {
      for (const category of CATEGORIES) {
        loadString(null);
        setScenario(sc.id);
        setCategory(category);
        const where = `${sc.label} · ${C.CATEGORY_NAME[category]}`;
        const self = category === 'self';

        openSheet('rules');
        let sheet = textOf($('.sheet'));
        const rules = [
          `Правила · версия ${RULES.version}`, `Правила для: ¦ ${rulesFor[category]}`, 'Балл смены', 'Уровни', 'Знаки',
          'Надёжность выходов и отмены', 'Отдых', 'Не по моей вине', 'Цель магазина', 'Чего в правилах нет',
          RULES.changesLabel, `объявлено за ${RULES.noticeDays} дней до начала`,
          category === 'partner' ? 'Награды уровня определяет твоя компания.' : RULES.levelPerksNote,
          'После 6 рабочих дней подряд следующий выход можно отменить без последствий в любой момент.',
          'Скорости доставки, времени в пути, числа заказов за смену и за неделю.',
          'Отрицательных баллов и удержаний из оплаты нет. Учтённая жалоба или замечание уменьшают балл смены: 25 вместо 50.',
          'Замечание оставляет куратор при закрытии смены и пишет причину.', 'Что мы записываем',
          'Сроки, подарки и пороги в этих правилах показаны как пример.', 'Процент округляется вниз.',
          ...(self ? ['Раннее планирование', 'Запасной пропуск за 4 недели', 'Лига, по желанию'] : ['Раннего планирования нет', 'Для этой категории лиги нет.']),
          ...(category === 'partner' ? ['Решения о сменах и оплате принимает твоя компания.'] : []),
        ];
        for (const need of rules) if (!sheet.includes(need)) problems.push(`${where} · правила: нет текста «${need}»`);
        if ($('.sheet [aria-label="Закрыть"]') === null) problems.push(`${where} · правила: нет кнопки «Закрыть»`);
        problems.push(...audit(`${where} · правила`));

        openSheet('reliability');
        sheet = textOf($('.sheet'));
        for (const need of ['Как считается надёжность', 'Что входит в расчёт', 'Когда пропуск не считается', self ? 'Нужна надёжность не ниже' : 'Надёжность показана справочно']) {
          if (!sheet.includes(need)) problems.push(`${where} · надёжность: нет текста «${need}»`);
        }
        problems.push(...audit(`${where} · надёжность`));

        openSheet('appeal');
        sheet = textOf($('.sheet'));
        const rows = disputable(getState().events, scenarioById(sc.id).ctx);
        const appeal = ['Не по моей вине', 'Ответ обычно за 3 рабочих дня, не позже 14 дней.',
          ...(rows.length === 0 ? ['На этой неделе нет жалоб, оценок 1–2, замечаний магазина и пропусков.'] : []),
          ...(category === 'partner' ? ['Решения о сменах и оплате принимает твоя компания.'] : [])];
        for (const need of appeal) if (!sheet.includes(need)) problems.push(`${where} · заявки: нет текста «${need}»`);
        if ($$('.sheet .dispute').length !== rows.length) problems.push(`${where} · заявки: строк ${$$('.sheet .dispute').length}, спорных событий ${rows.length}`);
        problems.push(...audit(`${where} · заявки`));
        // У каждого события, которое ещё можно оспорить, раскрывается свой список причин
        for (const row of rows.filter((r) => r.excused === undefined)) {
          pickDispute(row.index);
          const reasons = $$('.dispute--open [data-reason]').map((b) => b.dataset.reason);
          if (reasons.join() !== RULES.disputes[row.kind].join()) problems.push(`${where} · заявки: у события ${row.index} причины ${reasons.join()}`);
          if (!$(`textarea[data-note="${row.index}"]`)) problems.push(`${where} · заявки: у причины «Другое» нет поля пояснения`);
          problems.push(...audit(`${where} · заявки, событие ${row.index}`));
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('вопросы перед отменой, передачей и отказом от выхода', () => {
    const problems: string[] = [];
    for (const sc of SCENARIOS) {
      loadString(null);
      setScenario(sc.id);
      setScreen('slots');
      const exit = getState().nextExit;
      expect(exit, sc.label).not.toBeNull();
      askCancelExit(exit!.at);
      let sheet = textOf($('.sheet'));
      for (const need of ['Отменить выход?', 'Отменить без последствий можно было', 'Отмена сейчас снизит надёжность как половина пропуска.', 'Передать выход коллеге можно без потерь.', 'Оставить как есть']) {
        if (!sheet.includes(need)) problems.push(`${sc.label} · отмена: нет текста «${need}»`);
      }
      problems.push(...audit(`${sc.label} · вопрос об отмене`));
      askHandExit(exit!.at);
      sheet = textOf($('.sheet'));
      for (const need of ['Передать выход коллеге?', 'Пока выход не взяли, он остаётся за тобой.']) {
        if (!sheet.includes(need)) problems.push(`${sc.label} · передача: нет текста «${need}»`);
      }
      problems.push(...audit(`${sc.label} · вопрос о передаче`));
      if (pickSlot('Пн')) {
        toggleSlot('Пн');
        sheet = textOf($('.sheet'));
        for (const need of ['Отказаться от выхода?', 'В понедельник на следующей неделе, 09:00–15:00', 'В надёжности выходов это не учитывается.']) {
          if (!sheet.includes(need)) problems.push(`${sc.label} · отказ: нет текста «${need}»`);
        }
        problems.push(...audit(`${sc.label} · вопрос об отказе`));
      } else if (sc.id !== 'dip') {
        problems.push(`${sc.label}: выход на понедельник не запланировать`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('куратор и руководитель в каждом сценарии и категории', () => {
    const problems: string[] = [];
    for (const sc of SCENARIOS) {
      for (const category of CATEGORIES) {
        loadString(null);
        setScenario(sc.id);
        setCategory(category);

        setRole('curator');
        const where = `${sc.label} · ${C.CATEGORY_NAME[category]}`;
        let page = textOf($('main'));
        for (const need of ['Заявки магазина', 'пример', 'обращений за месяц', 'решено в пользу курьера', 'средний срок ответа, дней',
          'Ждут ответа: 3', 'Не по вине курьера', 'Отказать', 'Подать заявку за курьера (демо)', '3 рабочих дня, предел 14 дней']) {
          if (!page.includes(need)) problems.push(`${where} · куратор: нет текста «${need}»`);
        }
        if ($('.app')) problems.push(`${where} · куратор: на странице остался телефон`);
        problems.push(...audit(`${where} · куратор`));

        setRole('manager');
        page = textOf($('main'));
        for (const need of ['Что получит компания и как это измерить', 'Удержание новичков', 'Надёжность выходов', 'Что нужно решить', 'до 25 декабря 2026 года', 'оценка автора', 'по первоисточникам ещё не сверены', 'Качество', 'Производительность',
          'Напрямую не поощряется: плата за заказ уже даёт этот стимул', '4 группы дарксторов', '8 недель до', 'не меньше 16 недель после',
          'Предварительно, подтверждают юристы.', 'Отчёт → прототип', 'из отчёта', 'пример']) {
          if (!page.includes(need)) problems.push(`${where} · руководитель: нет текста «${need}»`);
        }
        problems.push(...audit(`${where} · руководитель`));
      }
    }
    expect(ROLES).toEqual(['courier', 'curator', 'manager']);
    expect(problems).toEqual([]);
  });

  it('панель показа: пять шагов маршрута и вкладка «События» в каждом сценарии', () => {
    const problems: string[] = [];
    for (const sc of SCENARIOS) {
      loadString(null);
      setScenario(sc.id);
      TOUR.forEach((step, i) => {
        setTourStep(i);
        const panel = textOf($('.panel'));
        for (const need of ['Что посмотреть', `шаг ${i + 1} из ${TOUR.length}`, step.title, step.see, 'Почему так.', step.why, 'из отчёта', 'Показать:']) {
          if (!panel.includes(need)) problems.push(`${sc.label} · шаг ${i + 1}: нет текста «${need}»`);
        }
        problems.push(...audit(`${sc.label} · шаг ${i + 1}`));
      });
      setPanel('events');
      const panel = textOf($('.panel'));
      const s = getState().snapshot;
      for (const need of ['Что изменилось', 'Сегодня, четверг', 'Следующий день: пятница', 'Напоминания и передача', 'Отменить последнее', 'Сбросить сценарий',
        `Балл смены ¦ ${s.shiftScore}`, `Надёжность выходов ¦ ${s.access.pct}%`]) {
        if (!panel.includes(need)) problems.push(`${sc.label} · события: нет текста «${need}»`);
      }
      problems.push(...audit(`${sc.label} · события`));
    }
    expect(problems).toEqual([]);
  });
});

/* ─────────────────────────── ЧИСЛА НА РАЗНЫХ ЭКРАНАХ ─────────────────────────── */

/** Балл смены и надёжность, как они написаны на каждом экране. */
function numbersOnScreens(): { score: string[]; reliability: string[] } {
  const score: string[] = [];
  const reliability: string[] = [];
  setRole('courier');
  setScreen('week');
  score.push(plain($('.ring__big')?.textContent));
  score.push($('.ring')?.getAttribute('aria-valuenow') ?? '');
  const trace = plain($('.trace b')?.textContent);
  if (trace) score.push(trace);
  setScreen('profile');
  const cells = $$('.entry__cell').map((c) => textOf(c));
  score.push((/Балл смены ¦ (\d+) из/.exec(cells.join(' ¦ ')) ?? [])[1] ?? '');
  reliability.push((/Надёжность ¦ (\d+)%/.exec(cells.join(' ¦ ')) ?? [])[1] ?? '');
  setScreen('slots');
  reliability.push((/Надёжность ¦ (\d+)%/.exec(cardText('reliability')) ?? [])[1] ?? '');
  openSheet('reliability');
  reliability.push((/: (\d+)%\./.exec(textOf($('.sheet__lead'))) ?? [])[1] ?? '');
  setPanel('events');
  const stats = textOf($('.evs__stats'));
  score.push((/Балл смены ¦ (\d+)/.exec(stats) ?? [])[1] ?? '');
  reliability.push((/Надёжность выходов ¦ (\d+)%/.exec(stats) ?? [])[1] ?? '');
  return { score, reliability };
}

describe('одно число на всех экранах', () => {
  it('балл смены на «Неделе», в «Профиле» и в панели событий, надёжность на «Выходах», в «Профиле», в шторке и в панели', () => {
    const expected: Record<string, [number, number]> = { rookie: [85, 100], steady: [96, 100], dip: [72, 88] };
    for (const sc of SCENARIOS) {
      setScenario(sc.id);
      const s = getState().snapshot;
      expect([s.shiftScore, s.access.pct], sc.label).toEqual(expected[sc.id]);
      const seen = numbersOnScreens();
      expect(new Set(seen.score), sc.label).toEqual(new Set([String(s.shiftScore)]));
      expect(new Set(seen.reliability), sc.label).toEqual(new Set([String(s.access.pct)]));
    }
  });

  it('после событий и нового дня числа на экранах те же, что в строке «что изменилось»', () => {
    setScenario('steady');
    setPanel('events');
    click('[data-ev="c-damage"]');
    let note = textOf($('.evs__text'));
    expect(note).toContain('Жалоба на повреждение.');
    const moved = /Балл смены (\d+) → (\d+)/.exec(note);
    expect(moved?.[1]).toBe('96');
    expect(Number(moved?.[2])).toBe(getState().snapshot.shiftScore);
    expect(new Set(numbersOnScreens().score)).toEqual(new Set([moved?.[2]]));

    click('[data-ev="day-missed"]');
    note = textOf($('.evs__text'));
    const fell = /Надёжность (\d+)% → (\d+)%/.exec(note);
    expect(fell?.[1]).toBe('100');
    expect(Number(fell?.[2])).toBe(getState().snapshot.access.pct);
    expect(note).toContain('Запасной пропуск: использован, вернётся через 4 недели');
    expect(new Set(numbersOnScreens().reliability)).toEqual(new Set([fell?.[2]]));
    expect(textOf($('.status'))).toContain('Пт, вечер');
  });

  it('разбор под кольцом сходится: сумма частей равна сумме баллов смен, а среднее — баллу смены', () => {
    for (const sc of SCENARIOS) {
      setScenario(sc.id);
      setScreen('week');
      const s = getState().snapshot;
      const parts = [...cardText('score').matchAll(/(\d+) из (\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
      // Три части балла; у кольца «из 100» стоит отдельно от числа
      expect(parts.slice(-3).map((p) => p[0]), sc.label).toEqual([s.buckets.shifts, s.buckets.ratings, s.buckets.tare]);
      expect(parts.slice(-3).map((p) => p[1]), sc.label).toEqual([50, 30, 20].map((x) => x * s.shifts.length));
      const chips = $$('[data-card="score"] .daychip b').map((b) => Number(b.textContent));
      expect(chips, sc.label).toEqual(s.shifts.map((x) => x.total));
      expect(chips.reduce((a, b) => a + b, 0), sc.label).toBe(s.weekPoints);
      expect(Math.round(s.weekPoints / chips.length), sc.label).toBe(s.shiftScore);
    }
  });

  it('цель магазина: заказы первых смен в неё не входят, текст и полоса строятся из одного числа', () => {
    setScenario('rookie');
    setScreen('team');
    expect(cardText('store-goal')).toContain(`${STORE.others.clean} из ${STORE.others.all} заказов`);
    expect(cardText('store-goal')).toContain('97,9%, нужно 98%');
    expect(cardText('store-goal')).toContain('Считаются заказы курьеров после первых 30 смен.');

    setScenario('steady');
    const c = getState().snapshot.counters;
    expect(cardText('store-goal')).toContain(`${STORE.others.clean + c.cleanDeliveries} из ${STORE.others.all + c.deliveries} заказа`);
    expect(cardText('store-goal')).toContain('98,0%: цель выполнена');
    expect($('[data-card="store-goal"] [role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('100');

    setScenario('dip');
    expect(cardText('store-goal')).toContain('нужно 98%');
    expect(cardText('store-goal')).not.toContain('цель выполнена');
    expect(Number($('[data-card="store-goal"] [role="progressbar"]')?.getAttribute('aria-valuenow'))).toBeLessThan(100);
  });
});

/* ─────────────────────────── КАТЕГОРИИ КУРЬЕРА ─────────────────────────── */

describe('категории курьера', () => {
  it('курьеру партнёра и штатному про раннее планирование не говорят ни сводка, ни лента', () => {
    for (const category of ['partner', 'staff'] as const) {
      setScenario('rookie');
      loadString(null);
      setScenario('dip');
      setCategory(category);
      setScreen('week');
      if ($('[data-ui="summary"]')?.getAttribute('aria-expanded') === 'false') click('[data-ui="summary"]');
      const summary = cardText('summary');
      expect(summary, category).not.toMatch(/планировани/i);
      expect(summary, category).toContain('Надёжность выходов 88%, справочно.');
      expect(cardText('fixes'), category).not.toContain('Пропущенных выходов');
      setScreen('feed');
      if (document.querySelector('[data-ui="feed"]')) click('[data-ui="feed"]');
      expect(phoneText(), category).not.toMatch(/Раннее планирование/);
      expect(phoneText(), category).toContain('Пропущенный выход');
    }
    setCategory('self');
    expect(phoneText()).toContain('Раннее планирование на паузе');
  });

  it('на «Выходах» у них только подтверждение, надёжность справочно, лиги нет', () => {
    setScenario('steady');
    for (const category of ['partner', 'staff'] as const) {
      setCategory(category);
      setScreen('slots');
      expect($$('[data-card="next-exit"] button').map((b) => plain(b.textContent)), category).toEqual(['Подтверждаю']);
      expect(cardText('next-exit'), category).toContain(category === 'partner' ? 'Отмену или замену согласуй со своей компанией.' : 'Перенос согласуй с куратором.');
      expect(cardText('reliability'), category).toContain('Надёжность ¦ 100%');
      expect(cardText('reliability'), category).not.toContain('нужно');
      expect($('[data-card="next-week"]'), category).toBeNull();
      setScreen('progress');
      expect($('[data-card="league"]'), category).toBeNull();
    }
    setCategory('self');
    expect($('[data-card="league"]')).not.toBeNull();
    setScreen('slots');
    expect($$('[data-card="next-exit"] button').map((b) => plain(b.textContent))).toEqual(['Подтверждаю', 'Передать коллеге', 'Отменить']);
    expect(cardText('reliability')).toContain('100%, нужно 90%');
  });

  it('лига выключена, пока её не включили; включённая показывает треть без мест и имён', () => {
    setScenario('steady');
    setScreen('progress');
    expect(cardText('league')).toContain('Лига выключена');
    click('[data-league]');
    expect(getState().leagueOptIn).toBe(true);
    const league = cardText('league');
    expect(league).toContain('Средний балл смены за 4 недели: 95');
    expect(league).toContain('Верхняя треть ¦ ты здесь');
    expect(league).toContain('Мест и имён в лиге нет.');
    expect(league).not.toMatch(/\d+[- ]е место|место \d/);
    expect(league).toContain('Выйти из лиги');
    expect(audit('лига включена')).toEqual([]);
    toggleLeague();
    expect(cardText('league')).toContain('Лига выключена');
  });
});

/* ─────────────────────────── НАЖАТИЯ ─────────────────────────── */

describe('нажатия в телефоне и вокруг него', () => {
  it('при открытии показан «Профиль → Мой прогресс → Неделя», кнопка «назад» ведёт в профиль', () => {
    expect(getState().screen).toBe('week');
    expect($('.tab[aria-current="page"]')?.textContent).toContain('Профиль');
    expect($('.seg[aria-selected="true"]')?.textContent).toContain('Неделя');
    expect(plain($('.appbar__title')?.textContent)).toBe('Мой прогресс');
    click('.appbar__back');
    expect(getState().screen).toBe('profile');
    click('[data-card="progress-entry"]');
    expect(getState().screen).toBe('week');
    for (const tab of ['slots', 'available', 'picking', 'profile'] as const) {
      click(`.tab[data-screen="${tab}"]`);
      expect(getState().screen).toBe(tab);
    }
  });

  it('заявку подтверждает система, если причина совпала с её данными за этот день', () => {
    setScenario('dip');
    click('[data-sheet-open="appeal"]');
    const miss = disputable(getState().events, scenarioById('dip').ctx).find((d) => d.kind === 'slot')!;
    click(`[data-pick="${miss.index}"]`);
    click(`[data-reason="company"][data-index="${miss.index}"]`);
    const row = cardText(`dispute-${miss.index}`);
    expect(row).toContain('Подтверждено');
    expect(row).toContain('Выход отменила или перенесла компания. Подтверждено: выход во вторник перенесла компания. Событие не учитывается.');
    expect(getState().snapshot.access).toMatchObject({ pct: 94, state: 'open' });
    expect(plain(document.querySelector('.toast')?.textContent)).toBe('Подтверждено. Событие больше не учитывается.');
  });

  it('без совпадения заявка уходит куратору; согласие и отказ куратора сразу видны курьеру', () => {
    setScenario('dip');
    const rows = disputable(getState().events, scenarioById('dip').ctx).filter((d) => d.excused === undefined);
    const complaint = rows.find((d) => d.kind === 'damage')!;
    const miss = rows.find((d) => d.kind === 'slot')!;

    click('[data-sheet-open="appeal"]');
    click(`[data-pick="${complaint.index}"]`);
    click(`[data-reason="weather"][data-index="${complaint.index}"]`);
    expect(cardText(`dispute-${complaint.index}`)).toContain('На рассмотрении');
    expect(cardText(`dispute-${complaint.index}`)).toContain('Погода. Система не нашла штормового предупреждения на этот день. Заявка передана куратору.');
    click(`[data-pick="${miss.index}"]`);
    click(`[data-reason="app_failure"][data-index="${miss.index}"]`);
    expect(getState().appeals.map((a) => a.status)).toEqual(['pending', 'pending']);
    const before = getState().snapshot.shiftScore;

    click('[data-role="curator"]');
    expect(textOf($('main'))).toContain('Ждут ответа: 5');
    expect(textOf($$('.claim')[0])).toContain('курьер из показа');
    expect(textOf($$('.tile')[0])).toBe('43 ¦ обращений за месяц');
    // Последняя заявка стоит первой: это пропуск. С ним куратор соглашается.
    click(`[data-approve="own:${miss.index}"]`);
    expect(textOf($$('.tile')[1])).toBe('14 ¦ решено в пользу курьера');
    // По жалобе отказ: без причины не отправляется, с готовой причиной уходит
    click(`[data-decline-open="own:${complaint.index}"]`);
    click(`[data-decline-send="own:${complaint.index}"]`);
    expect(textOf($('.claim__error'))).toBe('Отказ бывает только с письменной причиной.');
    expect(getState().appeals.find((a) => a.index === complaint.index)?.status).toBe('pending');
    click('[data-template="0"]');
    click(`[data-decline-send="own:${complaint.index}"]`);
    expect(getState().appeals.find((a) => a.index === complaint.index)).toMatchObject({ status: 'declined', reply: DECLINE_TEMPLATES[0] });
    expect(audit('куратор после решений')).toEqual([]);

    click(`[data-show-card="dispute-${complaint.index}"]`);
    expect(getState()).toMatchObject({ role: 'courier', sheet: 'appeal' });
    expect(cardText(`dispute-${complaint.index}`)).toContain(`Отказано: ${DECLINE_TEMPLATES[0]}`);
    expect(cardText(`dispute-${complaint.index}`)).toContain('Можно не согласиться: напиши на Горячую линию.');
    expect(cardText(`dispute-${miss.index}`)).toContain('Куратор подтвердил: не по твоей вине. Событие не учитывается.');
    // Отказ ничего не изменил, согласие вернуло надёжность
    expect(getState().snapshot.shiftScore).toBe(before);
    expect(getState().snapshot.access.pct).toBe(94);
    click('[data-sheet-close]');
    setScreen('feed');
    expect(phoneText()).toContain(`Отказано: ${DECLINE_TEMPLATES[0]} Можно не согласиться: напиши на Горячую линию.`);
    expect(audit('события после решений куратора')).toEqual([]);
  });

  it('поздняя отмена выхода даёт сообщение, отмена вовремя тоже', () => {
    const message = (): string => plain(document.querySelector('.toast')?.textContent);
    setScenario('steady');
    setScreen('slots');
    click('[data-exit-cancel="Пт"]');
    click('[data-ask-yes]');
    expect(getState().exits[0].status).toBe('late');
    expect(message()).toBe('Выход отменён позже срока. В надёжности это половина пропуска.');
    click('[data-exit-cancel="Сб"]');
    click('[data-ask-yes]');
    expect(message()).toBe('Выход отменён. В надёжности он не учитывается.');
  });

  it('«Болею» у курьера партнёра и штатного: о паузе планирования не говорится', () => {
    const message = (): string => plain(document.querySelector('.toast')?.textContent);
    for (const category of ['partner', 'staff'] as const) {
      setScenario('rookie');
      loadString(null);
      setScenario('dip');
      setCategory(category);
      const miss = disputable(getState().events, scenarioById('dip').ctx).find((d) => d.kind === 'slot')!;
      openSheet('appeal');
      pickDispute(miss.index);
      const reason = $(`[data-reason="health"][data-index="${miss.index}"]`)!;
      expect(textOf(reason)).toBe('Болею ¦ Справка не нужна');
      reason.click();
      expect(message()).toBe('Принято, справка не нужна.');
      expect(cardText(`dispute-${miss.index}`)).toContain('Болею: справка не нужна.');
      expect(cardText(`dispute-${miss.index}`)).not.toMatch(/не планируются/);
    }
  });

  it('запись магазина оспаривается в шторке, заявка уходит куратору, после согласия запись исправлена', () => {
    setScenario('dip');
    const tare = disputable(getState().events, scenarioById('dip').ctx).find((d) => d.kind === 'store')!;
    setScreen('feed');
    click(`[data-dispute="${tare.index}"]`);
    expect(cardText(`dispute-${tare.index}`)).toContain('Тара возвращена не вся');
    expect($$(`[data-index="${tare.index}"][data-reason]`).map((x) => x.dataset.reason)).toEqual(['store_error', 'other']);
    click(`[data-reason="store_error"][data-index="${tare.index}"]`);
    expect(cardText(`dispute-${tare.index}`)).toContain('На рассмотрении');
    const before = getState().snapshot.weekPoints;
    approveAppeal(tare.index);
    expect(getState().snapshot.weekPoints).toBe(before + 20);
    click('[data-sheet-close]');
    setScreen('feed');
    expect(phoneText()).toContain('Запись о таре исправлена по заявке.');
    expect(audit('после спора о таре')).toEqual([]);
  });

  it('строка без баллов в «Событиях» подписана словами, шторка прокручивается с клавиатуры', () => {
    setScenario('dip');
    setScreen('feed');
    expect($$('.feed__d--zero').length).toBeGreaterThan(0);
    for (const el of $$('.feed__d--zero')) expect(plain(el.textContent)).toBe('без баллов');
    openSheet('rules');
    expect($('.sheet__body')!.getAttribute('tabindex')).toBe('0');
  });

  it('шаг 3: кнопка подаёт заявку за курьера и открывает очередь куратора', () => {
    setPanel('tour');
    click('[data-step="2"]');
    click('[data-demo-quick]');
    expect(getState()).toMatchObject({ role: 'curator', scenarioId: 'dip' });
    expect(getState().appeals).toHaveLength(1);
    expect(getState().appeals[0]).toMatchObject({ reason: 'packing', status: 'pending', by: 'curator' });
    expect(getState().queue[0]).toMatchObject({ own: true, status: 'pending' });
  });

  it('после предела действий кнопка телефона отвечает сообщением', () => {
    const message = (): string => plain(document.querySelector('.toast')?.textContent);
    setScenario('steady');
    for (let i = 0; i < 400; i++) toggleLeague();
    setScreen('slots');
    const status = getState().exits[0].status;
    click('[data-exit-confirm="Пт"]');
    expect(getState().exits[0].status).toBe(status);
    expect(message()).toBe('Слишком много действий. Сбрось сценарий.');
  });

  it('причина «Болею» принимается сразу и ставит планирование на паузу: выход не выбрать', () => {
    setScenario('dip');
    const miss = disputable(getState().events, scenarioById('dip').ctx).find((d) => d.kind === 'slot')!;
    contest(miss.index, 'health');
    setScreen('slots');
    const card = cardText('planning');
    expect(card).toContain('Планирование новых выходов приостановлено');
    expect(card).toContain('После причины «Болею» новые выходы не планируются 3 дня со дня пропуска: это время на восстановление. Снова откроется в пятницу.');
    expect($$('[data-card="next-week"] button')).toHaveLength(0);
    expect($$('[data-card="next-week"] .slot__pill').map((x) => plain(x.textContent))).toEqual(['Пауза', 'Пауза', 'Пауза', 'Выход взят', 'Пауза']);
    openSheet('appeal');
    expect(cardText(`dispute-${miss.index}`)).toContain('Болею: справка не нужна; 3 дня со дня пропуска новые выходы не планируются.');
    expect(audit('пауза после болезни')).toEqual([]);
    // В пятницу пауза кончается
    nextDay('clean');
    expect(cardText('planning')).not.toContain('приостановлено');
  });

  it('выход этой недели: подтверждение, передача, отмена с вопросом; неделя идёт до воскресенья и заканчивается', () => {
    setScenario('steady');
    setScreen('slots');
    expect(cardText('next-exit')).toContain('Завтра, в пятницу, ¦ 09:00–16:00');
    expect(cardText('next-exit')).toContain('Отменить без последствий можно было в четверг до 09:00. Отмена сейчас снизит надёжность как половина пропуска.');
    click('[data-exit-confirm="Пт"]');
    expect(cardText('next-exit')).toContain('Подтверждён');
    click('[data-exit-hand="Пт"]');
    expect(textOf($('.sheet'))).toContain('Передать выход коллеге?');
    click('[data-ask-yes]');
    expect(cardText('next-exit')).toContain('Передаётся коллеге');
    click('[data-exit-cancel="Пт"]');
    expect(textOf($('.sheet'))).toContain('Отменить выход?');
    click('[data-ask-no]');
    expect(getState().exits[0].status).toBe('handing');
    click('[data-exit-cancel="Пт"]');
    click('[data-ask-yes]');
    expect(getState().exits[0].status).toBe('late');
    expect(cardText('next-exit')).toContain('Пт, 09:00–16:00 ¦ отменён позже срока');
    expect(cardText('next-exit')).toContain('В субботу');

    setPanel('events');
    const days: string[] = [];
    for (let i = 0; i < 7 && $('[data-ev="day-off"]:not([disabled]), [data-ev="day-clean"]:not([disabled])'); i++) {
      click($('[data-ev="day-clean"]:not([disabled])') ? '[data-ev="day-clean"]' : '[data-ev="day-off"]');
      days.push(getState().day);
      expect(textOf($('.status'))).toContain(`${getState().day}, вечер`);
      expect(audit(`день ${getState().day}`)).toEqual([]);
    }
    expect(days).toEqual(['Пт', 'Сб', 'Вс']);
    expect(textOf($('.panel'))).toContain('Неделя закончилась. Чтобы начать заново, нажмите «Сбросить сценарий».');
    expect($$('[data-ev^="day-"]').every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    click('[data-sim="reset"]');
    expect(getState()).toMatchObject({ day: 'Чт', canUndo: false });
  });

  it('сообщение о прошлом действии убирается, когда открывается шторка или страница другой роли', () => {
    const message = (): string => plain(document.querySelector('.toast')?.textContent);
    setScenario('steady');
    setScreen('slots');
    click('[data-exit-confirm="Пт"]');
    expect(message()).toBe('Выход подтверждён.');
    click('[data-exit-hand="Пт"]');
    expect(message()).toBe('');
    click('[data-ask-yes]');
    expect(message()).toBe('Выход передаётся. Пока его не взяли, он остаётся за тобой.');
    click('[data-role="curator"]');
    expect(message()).toBe('');
  });

  it('первые смены: дорожка с шестью отметками, урок из списка ложится в «События»', () => {
    setScenario('rookie');
    const card = cardText('first-shifts');
    expect(card).toContain('Первые 30 смен');
    expect(card).toContain('Закрыто 4 смены из 30');
    expect($$('.track__m').map((m) => m.textContent?.trim())).toEqual(['1', '3', '5', '10', '20', '30']);
    expect($$('.track__m.is-done')).toHaveLength(2);
    expect(plain($('.appbar__sub')?.textContent)).toBe('Первые 30 смен · закрыто 4');
    click('[data-mark="5"]');
    expect(textOf($('#track-box'))).toContain('30-я смена.');
    expect(textOf($('#track-box'))).toContain('Пример; решает компания.');
    expect($$('.check__i.done')).toHaveLength(4);
    click('[data-check="4"]');
    expect($$('.check__i.done')).toHaveLength(5);
    expect(getState().events[getState().events.length - 1]).toMatchObject({ type: 'training', at: 'Чт' });
    setScreen('feed');
    expect(phoneText()).toContain('Урок пройден');
    expect(audit('урок новичка')).toEqual([]);
  });
});

/* ─────────────────────────── ЭКРАНИРОВАНИЕ ─────────────────────────── */

describe('текст из поля ввода и из сценария попадает на экран буквами', () => {
  const TAG = '<img src=x onerror="window.hacked=1"> & "кавычки"';
  const noTags = (scope: string): void => {
    expect(root.querySelectorAll(`${scope} img, ${scope} script, ${scope} i.evil, ${scope} b.evil`).length, scope).toBe(0);
  };

  it('esc экранирует все четыре знака', () => {
    expect(C.esc('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
    expect(fragment(`<p title="${C.esc('" onclick="x')}">${C.esc(TAG)}</p>`).querySelector('p')?.getAttribute('onclick')).toBeNull();
  });

  it('пояснение курьера и причина отказа: в шторке, в «Событиях» и у куратора', () => {
    setScenario('dip');
    const complaint = disputable(getState().events, scenarioById('dip').ctx).find((d) => d.kind === 'damage' && d.excused === undefined)!;
    expect(contest(complaint.index, 'other', TAG)).toBe(true);
    openSheet('appeal');
    noTags('.sheet');
    expect(cardText(`dispute-${complaint.index}`)).toContain(`Твоё пояснение: «${TAG}»`);
    setScreen('feed');
    click('[data-sheet-close]');
    noTags('.app');
    expect(phoneText()).toContain(`Твоё пояснение: «${TAG}»`);
    setRole('curator');
    noTags('main');
    expect(textOf($('main'))).toContain(`«${TAG}»`);

    const reply = '<script>window.hacked=2</script><b class="evil">нет</b>';
    expect(declineAppeal(complaint.index, reply)).toBe(true);
    noTags('main');
    expect(textOf($('main'))).toContain(`Отказано: ${reply}`);
    setRole('courier');
    noTags('.app');
    expect(phoneText()).toContain(`Отказано: ${reply}`);
    openSheet('appeal');
    noTags('.sheet');
    expect(cardText(`dispute-${complaint.index}`)).toContain(`Отказано: ${reply}`);
    expect((window as unknown as { hacked?: number }).hacked).toBeUndefined();
  });

  it('имя и слова «спасибо»: в «Событиях» и в тёплых словах', () => {
    setScenario('steady');
    pushEvent({ type: 'kudos', from: '<b class="evil">Зло</b>', text: '<i class="evil">курсив</i> & <img src=x>' });
    setScreen('feed');
    noTags('.app');
    expect(phoneText()).toContain('<b class="evil">Зло</b> говорит спасибо');
    expect(phoneText()).toContain('«<i class="evil">курсив</i> & <img src=x>»');
    setScreen('progress');
    noTags('.app');
    expect(cardText('praise')).toContain('<b class="evil">Зло</b>:');
    expect(cardText('praise')).toContain('<i class="evil">курсив</i>');
  });
});

/* ─────────────────────────── ЧИСЛА, КОТОРЫХ НЕТ В СЦЕНАРИЯХ ─────────────────────────── */

describe('склонения и крайние состояния в компонентах', () => {
  const N = [1, 2, 5, 11, 21, 22];

  it('уровень: «до следующего N смен» склоняется, на последнем уровне полосы нет', () => {
    const [first, second] = RULES.levels;
    const last = RULES.levels[RULES.levels.length - 1];
    for (const left of N) {
      const state: LevelState = { current: first, next: second, done: second.from - left, need: second.from, left, pct: 50 };
      const box = fragment(C.level(state));
      expect(textOf(box)).toContain(`до следующего ${left} ${plural(left, 'смена', 'смены', 'смен')}`);
      expect(wrongForms(textOf(box)), String(left)).toEqual([]);
      expect(box.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe(`До уровня «${second.name}»`);
    }
    const top = fragment(C.level({ current: last, next: null, done: 361, need: null, left: null, pct: 100 }));
    expect(top.querySelector('[role="progressbar"]')).toBeNull();
    expect(textOf(top)).toContain('361 закрытая смена. Это последний уровень.');
    expect(textOf(top)).not.toContain('до следующего');
  });

  it('«На что обратить внимание», новые события, спорные события, «Вся неделя»: формы для 1, 2, 5, 11, 21, 22', () => {
    for (const n of N) {
      const items = Array.from({ length: n }, (_, i) => ({ title: `Пункт ${i + 1}`, text: 'Текст.' }));
      expect(textOf(fragment(C.fixes(items, []))), String(n)).toContain(`${n} ${plural(n, 'пункт', 'пункта', 'пунктов')}`);

      const entry = textOf(fragment(C.progressEntry({ screen: 'week', level: 'Новичок', score: 80, max: 100, closed: n, reliability: 95, unread: n })));
      expect(entry, String(n)).toContain(`${n} ${plural(n, 'новое событие', 'новых события', 'новых событий')}`);
      expect(entry, String(n)).toContain('80 из 100');
      expect(wrongForms(entry), String(n)).toEqual([]);

      const appeal = textOf(fragment(C.appealEntry(n, 0)));
      expect(appeal, String(n)).toContain(`у ${n} ${n % 10 === 1 && n % 100 !== 11 ? 'события' : 'событий'}`);
      expect(wrongForms(appeal), String(n)).toEqual([]);
    }
    expect(textOf(fragment(C.progressEntry({ screen: 'week', level: 'Новичок', score: 0, max: 100, closed: 1, reliability: null, unread: 0 })))).toContain('Новых событий нет');
  });

  it('без закрытых смен вместо балла стоит прочерк: в кольце и в профиле', () => {
    const ring = fragment(C.score({ value: 0, max: 100, warn: false, shifts: [], parts: [] }));
    expect(plain(ring.querySelector('.ring__big')?.textContent)).toBe('—');
    expect(textOf(ring)).toContain('Закрытых смен на этой неделе пока нет. Балл появится после первой.');
    const entry = fragment(C.progressEntry({ screen: 'week', level: 'Новичок', score: 0, max: 100, closed: 0, reliability: null, unread: 0 }));
    expect([...entry.querySelectorAll('.entry__v')].map((v) => plain(v.textContent))).toEqual(['Новичок', '—', '—']);
    expect(C.selfCompare(0, null, 0)).toBe('');
    expect(textOf(fragment(C.selfCompare(0, 90, 0)))).toContain('Твоё среднее: 90');
  });

  it('полученный знак отмечен словом и галочкой, неполученный — счётом; пояснение открывается нажатием', () => {
    setScenario('steady');
    setScreen('progress');
    const badges = getState().snapshot.badges;
    for (const badge of badges) {
      const el = $(`[data-badge="main:${badge.id}"]`);
      const state = plain(el?.querySelector('.badge__s')?.textContent);
      if (badge.earned) {
        expect(state, badge.name).toMatch(/^(получен|ступень \d из \d)$/);
        expect(el?.querySelector('.badge__ok'), badge.name).not.toBeNull();
      } else {
        expect(state, badge.name).toBe(`${badge.done} из ${badge.need}`);
        expect(el?.classList.contains('locked'), badge.name).toBe(true);
      }
    }
    expect(badges.some((b) => b.earned)).toBe(true);
    expect(badges.some((b) => !b.earned)).toBe(true);
    click('[data-badge="main:care"]');
    const how = textOf($('#how-main'));
    expect(how).toContain('Бережная доставка.');
    expect(how).toContain('100 доставок без повреждений из последних 110.');
    expect(how).toContain('Получен.');
    expect(audit('пояснение знака')).toEqual([]);
    expect(textOf($('[data-card="badges-early"]'))).toContain('Получено в первые смены');
  });

  it('нагрузка: рабочие дни подряд и часы склоняются, карточка отдыха предлагает отмену', () => {
    const base = { hours: 30, maxHours: 60, restAfterDays: 6, longDay: null };
    for (const n of [6, 11, 21, 22]) {
      const text = textOf(fragment(C.load({ ...base, daysInRow: n, rest: true, restReason: 'days' }, null)));
      expect(text, String(n)).toContain(`${n} ${plural(n, 'рабочий день', 'рабочих дня', 'рабочих дней')} подряд. Пора отдохнуть.`);
      expect(wrongForms(text), String(n)).toEqual([]);
    }
    const hours = textOf(fragment(C.load({ ...base, hours: 61, daysInRow: 3, rest: true, restReason: 'hours', longDay: { at: 'Пт', hours: 10.5 } }, null)));
    expect(hours).toContain('61 час за неделю. Пора отдохнуть.');
    expect(hours).toContain('10,5 часа за день. На сегодня лучше закончить.');
    expect(wrongForms(hours)).toEqual([]);
    const calm = textOf(fragment(C.load({ ...base, daysInRow: 2, rest: false, restReason: null }, null)));
    expect(calm).toContain('После 6 рабочих дней подряд или 60 часов за неделю приложение предложит отдохнуть.');

    setScenario('steady');
    nextDay('clean');
    expect(cardText('load')).toContain('6 рабочих дней подряд. Пора отдохнуть.');
    expect(cardText('load')).toContain('Завтрашний выход можно отменить без последствий в любой момент.');
    click('[data-rest]');
    expect(getState().exits.find((e) => e.at === 'Сб')?.status).toBe('cancelled');
    expect(getState().snapshot.access.pct).toBe(100);
  });

  it('названия дней и экранов на странице те же, что в данных', () => {
    setScenario('dip');
    setScreen('feed');
    click('[data-ui="feed"]');
    const days = $$('#panel .card[data-card^="feed-"]:not([data-card="feed-head"]) h3').map((h) => plain(h.textContent));
    expect(days).toEqual(['Четверг', 'Среда', 'Вторник', 'Понедельник']);
    expect(days.every((d) => Object.values(DAY_NAMES).includes(d))).toBe(true);
  });
});
