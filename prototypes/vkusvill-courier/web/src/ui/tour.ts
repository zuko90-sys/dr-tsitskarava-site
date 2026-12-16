import { RULES } from '../engine/rules';
import { count } from '../engine/text';
import { disputable } from '../state/appeals';
import { scenarioById } from '../state/scenarios';
import {
  batch, closeSheet, contest, dismissAsk, getState, openSheet, pickDispute, setCategory, setPanel, setRole,
  setScenario, setScreen, setTourStep,
  type AppState, type Category, type Role, type ScreenId, type SheetId,
} from '../state/store';

/**
 * Маршрут показа: пять шагов на три минуты. Здесь только данные шагов и переходы
 * по ним, без разметки и без DOM. Шаг сам включает сценарий, экран и шторку,
 * а слой показа после этого находит карточку и подсвечивает её.
 *
 * Чтобы добавить шаг: допишите запись в TOUR и увеличьте TOUR_STEPS в store.ts.
 * Тест tour.test.ts проверит, что сценарий существует и карточки есть на экране.
 */

/** Место, которое шаг показывает в телефоне или в другой роли. */
export interface Spot {
  /** Подпись кнопки «Показать». */
  label: string;
  /** Экран телефона. */
  screen: ScreenId;
  /** Карточка на экране или в шторке: значение атрибута data-card. */
  card?: string;
  /** Класс элемента, если у него нет data-card. */
  cls?: string;
  /** Шторка, которую нужно открыть. */
  sheet?: SheetId;
  /** Категория курьера, если место показано не для самозанятого. */
  category?: Category;
  /** Место в другой роли: вместо телефона открывается её страница. */
  role?: Role;
}

/** Утверждение шага о том, чего в разделе нет, и довод из отчёта. */
export interface Absent {
  what: string;
  why: string;
}

export interface Step {
  title: string;
  /** Цель компании, на которую работает шаг. */
  goal: string;
  scenario: string;
  /** Что видно на экране, одной-двумя фразами. */
  see: string;
  /** Что можно попробовать самому. */
  try?: string;
  /** У шага есть кнопка «Подать заявку за курьера и открыть куратора». */
  quickClaim?: boolean;
  /** Пробовать нужно во вкладке «События»: рядом встаёт ссылка на неё. */
  tryInEvents?: boolean;
  /** Для шага «чего здесь нет»: по пункту на каждое «нет». */
  absent?: Absent[];
  /** «Почему так»: факт из отчёта одной строкой. Новых чисел здесь быть не должно. */
  why: string;
  /** Продолжение довода: видно у открытого шага. Тоже только из отчёта. */
  more: string;
  /** Первое место открывает сама кнопка шага, остальные стоят рядом кнопками «Показать». */
  spots: Spot[];
}

const R = RULES.reliability;
const FIRST = RULES.levels[1]?.from ?? 0;
const SPAN = R.freeCancelHours === 24 ? 'сутки' : count(R.freeCancelHours, 'час', 'часа', 'часов');

export const TOUR: Step[] = [
  {
    title: `Новичок: первые ${count(FIRST, 'смена', 'смены', 'смен')}`,
    goal: 'удержание',
    scenario: 'rookie',
    see: `У новичка дорожка с отметками до ${FIRST}-й смены, уроки и наставник. `
      + 'Его ни с кем не сравнивают, раннее планирование открыто без условий.',
    why: 'Символическая награда подняла долю оставшихся новичков на 20%.',
    more: 'Это опыт на добровольцах Википедии. Сравнение с другими вредит слабым и новичкам.',
    spots: [
      { label: `Первые ${count(FIRST, 'смена', 'смены', 'смен')}`, screen: 'week', card: 'first-shifts' },
      { label: 'Уроки', screen: 'week', card: 'lessons' },
      { label: 'Знаки первых смен', screen: 'progress', card: 'badges-main' },
      { label: 'Наставник', screen: 'team', card: 'mentor' },
    ],
  },
  {
    title: 'Выходы: надёжность и раннее планирование',
    goal: 'надёжность',
    scenario: 'steady',
    see: `Раннее планирование зависит только от надёжности собственных выходов: нужно ${R.thresholdPct}%, `
      + `${count(R.spareMisses, 'пропуск', 'пропуска', 'пропусков')} за ${count(R.windowWeeks, 'неделю', 'недели', 'недель')} паузу не включает. `
      + `Отмена не позже чем за ${SPAN} до выхода на надёжность не влияет. `
      + 'Чем это отличается от отменённых схем: считается только выполнение собственных обещаний, порог одинаков для всех, '
      + `причину пропуска можно назвать. ${100 - R.earlySharePct}% выходов открываются всем одновременно, незанятые ранние тоже остаются доступны. `
      + 'Для самозанятых механика требует заключения юристов.',
    try: 'Во вкладке «События» нажмите «Выход пропущен»: надёжность снизится, а раннее планирование останется открытым. Запасной пропуск будет использован.',
    tryInEvents: true,
    why: 'Бонус за явку в 232 магазинах увеличил прогулы примерно на 50%.',
    more: 'Это денежный бонус стажёрам немецкой розничной сети. Поэтому за явку раздел не платит и убирает причины пропусков.',
    spots: [
      { label: 'Раннее планирование', screen: 'slots', card: 'planning' },
      { label: 'Ближайший выход', screen: 'slots', card: 'next-exit' },
      { label: 'Надёжность', screen: 'slots', card: 'reliability' },
      { label: 'Курьер от партнёра', screen: 'slots', card: 'planning', category: 'partner' },
    ],
  },
  {
    title: 'Просевшая неделя: «Не по моей вине» и ответ куратора',
    goal: 'справедливость',
    scenario: 'dip',
    see: 'У курьера за неделю пропуск выхода, жалобы и низкие оценки. По каждому событию он может назвать причину. '
      + 'Система сверяет её со своими данными, остальное решает куратор.',
    try: 'Откройте «Не по моей вине» и выберите причину «Повреждено при сборке или упаковке в магазине». '
      + 'Заявка уйдёт куратору: ответьте на неё в роли «Куратор». Кнопка ниже делает это за вас.',
    quickClaim: true,
    why: 'У омбудсмена Rappi около 30% обращений решены в пользу курьера.',
    more: 'Всего 16 500 обращений за 2026 год. У схем, которые отменяли суды и регуляторы, причины отклонений '
      + 'не различались, а решение никто не объяснял и не пересматривал.',
    spots: [
      { label: 'На что обратить внимание', screen: 'week', card: 'fixes' },
      { label: 'Не по моей вине', screen: 'week', sheet: 'appeal', cls: 'dispute--open' },
      { label: 'Роль «Куратор»', screen: 'week', role: 'curator' },
    ],
  },
  {
    title: 'Качество: балл смены, знаки и цель магазина',
    goal: 'качество',
    scenario: 'steady',
    see: `Балл смены складывается из закрытой смены, оценок клиентов и тары: до ${RULES.score.max} за смену. `
      + 'Он сравнивается только со своим средним. Знаки остаются навсегда, цель у магазина общая.',
    try: 'Во вкладке «События» нажмите «Жалоба на повреждение»: балл смены снизится, потому что смена четверга считается с замечанием. Жалобу можно оспорить.',
    tryInEvents: true,
    why: 'Рейтинг команд снизил выработку в среднем на 14%.',
    more: 'Сравнение с личным средним в эксперименте на 1 069 водителях помогало, сильнее всего слабым.',
    spots: [
      { label: 'Балл смены', screen: 'week', card: 'score' },
      { label: 'Сравнение с собой', screen: 'week', card: 'self' },
      { label: 'Знаки', screen: 'progress', card: 'badges-main' },
      { label: 'Цель магазина', screen: 'team', card: 'store-goal' },
    ],
  },
  {
    title: 'Чего здесь нет и почему',
    goal: 'принципы',
    scenario: 'steady',
    see: 'Три вещи, которых в разделе нет: ни в баллах, ни в правилах. Знаки опыта считают доставки за всё время, без срока.',
    absent: [
      {
        what: 'Скорости, времени в пути, числа заказов за смену и за неделю.',
        why: 'Опросы курьеров связывают давление времени с превышением скорости и проездом на красный. '
          + 'Москва и Петербург уже ограничили скорость курьеров.',
      },
      {
        what: 'Отрицательных баллов и удержаний из оплаты.',
        why: 'Жалоба снижает только балл смены, и её можно оспорить. '
          + 'Оценки клиентов шумны и смещены. У Rohlik привязка оплаты к звёздам вызвала протест и откат.',
      },
      {
        what: 'Таблиц с именами: лига по желанию, без мест и имён.',
        why: 'Показ имени и результата другим требует отдельного согласия. '
          + 'Рейтинг команд снизил выработку в среднем на 14%.',
      },
    ],
    why: 'Очередь к сменам по рейтингу отменяли в Италии, Корее и Сиэтле.',
    more: 'Отменяли после решений суда и требований регуляторов. Курьерам уже платят за каждый заказ, стимул к объёму есть.',
    spots: [
      { label: 'Чего в правилах нет', screen: 'week', sheet: 'rules', card: 'rules-none' },
      { label: 'Лига без мест и имён', screen: 'progress', card: 'league' },
    ],
  },
];

/** Шаг, на котором курьер подаёт заявку куратору, и место со шторкой заявок. */
const APPEAL_STEP = TOUR.findIndex((s) => s.spots.some((x) => x.sheet === 'appeal'));

/** Что подсветить после перехода. null: переход открыл другую роль. */
export interface Target {
  card?: string;
  cls?: string;
  /** Искать в открытой шторке, а не на экране. */
  inSheet: boolean;
}

/**
 * Событие, с которого удобно показать заявку куратору: ещё не оспорено и не снято.
 * Жалоба на повреждение первой: её причину «повреждено в магазине» проверяет куратор.
 */
function demoDispute(state: AppState): number | null {
  const filed = new Set(state.appeals.map((a) => a.index));
  const open = disputable(state.events, scenarioById(state.scenarioId).ctx)
    .filter((r) => r.excused === undefined && !filed.has(r.index));
  return (open.find((r) => r.kind === 'damage') ?? open[0])?.index ?? null;
}

/**
 * Открыть место шага: сценарий, категорию, экран и шторку. Сценарий меняется,
 * только если сейчас включён другой: сделанное в показе по дороге не сбрасывается.
 * Категория ставится всегда: «Самозанятый», если место не про другую.
 */
export function openSpot(stepIndex: number, spotIndex = 0): Target | null {
  const step = TOUR[stepIndex];
  const spot = step?.spots[spotIndex];
  if (!step || !spot) return null;

  batch(() => {
    setTourStep(stepIndex);
    setPanel('tour');
    setScenario(step.scenario);
    if (spot.role && spot.role !== 'courier') { setRole(spot.role); return; }

    setRole('courier');
    // Маршрут рассказан для самозанятого: у других категорий части карточек нет
    setCategory(spot.category ?? 'self');
    dismissAsk();
    setScreen(spot.screen);
    if (!spot.sheet) { closeSheet(); return; }
    openSheet(spot.sheet);
    if (spot.sheet === 'appeal') {
      const index = demoDispute(getState());
      if (index !== null && getState().picked !== index) pickDispute(index);
    }
  });

  if (spot.role && spot.role !== 'courier') return null;
  return { card: spot.card, cls: spot.cls, inSheet: spot.sheet !== undefined };
}

/**
 * «Подать заявку за курьера и открыть куратора»: заявка с причиной, которую проверяет куратор,
 * подаётся за курьера, и открывается очередь куратора. false: спорных событий не осталось.
 */
export function fileDemoClaim(): boolean {
  const step = TOUR[APPEAL_STEP];
  if (!step) return false;
  let filed = false;
  batch(() => {
    setTourStep(APPEAL_STEP);
    setScenario(step.scenario);
    const state = getState();
    const done = new Set(state.appeals.map((a) => a.index));
    const row = disputable(state.events, scenarioById(state.scenarioId).ctx)
      .find((r) => r.kind === 'damage' && r.excused === undefined && !done.has(r.index));
    if (row) filed = contest(row.index, 'packing');
    // Заявка уже подана раньше: очередь куратора всё равно стоит открыть
    if (filed || state.appeals.some((a) => a.by === 'curator')) { closeSheet(); dismissAsk(); setRole('curator'); filed = true; }
  });
  return filed;
}

/** «Подать заявку за курьера (демо)»: телефон курьера на шаге с заявкой, шторка открыта на спорном событии. */
export function openAppealDemo(): Target | null {
  const spot = TOUR[APPEAL_STEP]?.spots.findIndex((x) => x.sheet === 'appeal') ?? -1;
  return APPEAL_STEP === -1 || spot === -1 ? null : openSpot(APPEAL_STEP, spot);
}
