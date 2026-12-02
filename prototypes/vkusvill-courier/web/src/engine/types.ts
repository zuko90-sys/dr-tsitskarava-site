/**
 * Типы движка мотивации.
 *
 * Главный принцип: движок — чистая функция от журнала событий.
 * Состояние курьера нигде не хранится и не мутируется, оно каждый раз
 * пересчитывается из событий. Это значит, что правила можно менять
 * задним числом и сразу видеть, что получилось бы, а спор «почему у меня
 * такой балл» всегда разрешается предъявлением журнала.
 */

/* ─────────────────────────── СОБЫТИЯ ─────────────────────────── */

/**
 * Причина «не по моей вине». Событие с такой пометкой остаётся в журнале —
 * его видно, — но не считается: ни в балл, ни в счётчики, ни в окно знаков,
 * ни в надёжность слотов. Кто ставит пометку, решает таблица excuses
 * в правилах: часть причин подтверждает сама система, остальные проверяет
 * управляющий точкой.
 */
export type ExcuseId =
  | 'store_delay' | 'weather' | 'app_failure' | 'incident' | 'company'
  | 'customer' | 'health' | 'other';

/** За что клиент похвалил. «Быстро» здесь нет намеренно: скорость не поощряется нигде. */
export type ComplimentId = 'polite' | 'careful' | 'helpful' | 'tare';

/** Всё, что система уже умеет фиксировать по ходу смены. */
export type CourierEvent =
  | { type: 'shift_closed'; at: string; clean: boolean; hours?: number }
  | { type: 'delivery'; at: string; clean: boolean }
  | { type: 'rating'; at: string; stars: 1 | 2 | 3 | 4 | 5; compliment?: ComplimentId; excused?: ExcuseId }
  | { type: 'tare_returned'; at: string; all: boolean }
  | { type: 'slot_attended'; at: string }
  /**
   * Слот забронирован, но курьер не вышел.
   * warnedAhead без late — отказ вовремя: бесплатно, как будто брони не было.
   * warnedAhead и late — отказ позже срока: половина пропуска.
   * без warnedAhead — неявка.
   */
  | { type: 'slot_missed'; at: string; warnedAhead: boolean; late?: boolean; excused?: ExcuseId }
  | { type: 'complaint'; at: string; kind: 'damage' | 'late' | 'other'; excused?: ExcuseId }
  | { type: 'incident'; at: string }
  | { type: 'mentored'; at: string }
  | { type: 'helped'; at: string }
  /** «Спасибо» от коллеги или сотрудника точки — с именем и словами. */
  | { type: 'kudos'; at: string; from: string; text: string }
  /** Сдан тест по правилам движения — допуск к заказам. */
  | { type: 'pdd_test'; at: string }
  /** Пройден короткий урок. */
  | { type: 'training'; at: string; topic: string };

export type EventType = CourierEvent['type'];

/** Частичное совпадение по полям события. Пусто — совпадает всё. */
export type Match = Record<string, string | number | boolean>;

/* ─────────────────────────── ПРАВИЛА ─────────────────────────── */

/** Строки, из которых складывается недельный балл. */
export type BucketId = 'ratings' | 'shifts' | 'tare' | 'help';

export interface PointRule {
  on: EventType;
  match?: Match;
  /** Может быть отрицательным — но только за то, что курьер контролирует. */
  add: number;
  bucket: BucketId;
  label: string;
  /** Пояснение в ленте: почему событие ничего не стоит или куда оно идёт. */
  note?: string;
  /** Иконка в ленте, если она не та же, что у строки баллов. */
  icon?: string;
}

export interface LevelRule {
  id: string;
  name: string;
  /** Сколько зачётных смен нужно накопить, чтобы дойти до уровня. */
  shifts: number;
}

/**
 * Знак. Обнуляющихся знаков в системе нет.
 * Без окна счёт накопительный: событие прибавляет шаг навсегда.
 * С окном считаются удачные события среди последних size: одна жалоба
 * не стирает прогресс, а со временем сама выходит из окна.
 */
export interface BadgeRule {
  id: string;
  name: string;
  icon: string;
  how: string;
  need: number;
  counts: { on: EventType; match?: Match };
  window?: {
    size: number;
    /** События, которые занимают место в окне, но шага не дают. */
    misses: { on: EventType; match?: Match }[];
  };
}

export interface GoalRule {
  id: string;
  title: string;
  target: number;
  counts: { on: EventType; match?: Match };
  reward: string;
}

/** Счётчики, на которые опираются подсказки «что подтянуть». */
export type CounterId =
  | 'missedSlots'
  | 'lateCancels'
  | 'attendedSlots'
  | 'damageComplaints'
  | 'incidents'
  | 'lowRatings'
  | 'deliveries'
  | 'cleanDeliveries'
  | 'shifts'
  | 'cleanShifts'
  | 'qualifyingShifts'
  | 'hours'
  | 'excused'
  | 'kudos';

export interface FixRule {
  id: string;
  when: { counter: CounterId; gte: number };
  title: string;
  /** {n} подставляется значением счётчика. */
  text: string;
}

/**
 * Раннее окно бронирования слотов.
 *
 * Считается одно: вышел ли курьер на слот, который сам забронировал.
 * Баллы недели, оценки клиентов, жалобы и тара сюда не входят — иначе
 * человека наказывают дважды: и за качество, и расписанием. Порог один
 * для всех и не зависит от того, как работают другие.
 */
export interface ReliabilityRule {
  /** За сколько недель считается доля. Старые пропуски выходят из окна сами. */
  windowWeeks: number;
  /** Порог в процентах отработанных слотов от забронированных. */
  thresholdPct: number;
  /** За сколько часов до слота отказ бесплатен и в счёт не идёт. */
  freeCancelHours: number;
  /** Какую долю неявки составляет отказ позже срока. */
  lateCancelWeight: number;
  /** Какая доля слотов открывается раньше; остальные — всем одновременно. */
  earlySharePct: number;
  /** На сколько часов раньше открывается раннее окно. */
  headStartHours: number;
}

/**
 * Лига — эксперимент по желанию. Сравнение с другими в исследованиях
 * помогало сильным и вредило отстающим, поэтому по умолчанию её нет,
 * а включённая лига показывает только треть: без мест и без имён.
 */
export interface LeagueRule {
  name: string;
  /** За сколько недель усредняется балл: одна плохая неделя не решает. */
  windowWeeks: number;
  /** Средний недельный балл соседей за окно: тот же район, транспорт, стаж. */
  cohort: number[];
}

export interface ExcuseRule {
  id: ExcuseId;
  label: string;
  /** true — подтверждает система, применяется сразу. false — проверяет управляющий. */
  auto: boolean;
  /** Чем подтверждается. Показывается курьеру, чтобы решение не было «чёрным ящиком». */
  proof: string;
  /** К чему причина применима: к слотам, к заказам или, если не задано, ко всему. */
  scope?: 'slot' | 'order';
}

/**
 * Нагрузка. Это единственные правила про время в системе — и они работают
 * в обратную сторону: не «больше», а «хватит».
 */
export interface LoadRule {
  /** Часов в неделю, после которых счётчик становится красным. */
  maxWeekHours: number;
  /** Сколько дней подряд можно работать до того, как приложение предложит выходной. */
  restAfterDays: number;
  /** Длина смены, если событие её не указало. */
  shiftHours: number;
}

export interface RuleChange {
  version: string;
  date: string;
  text: string;
}

export interface RulesConfig {
  version: string;
  /** С какого числа действует текущая версия. */
  since: string;
  /** Когда о ней объявили. Изменения сообщаются заранее, а не задним числом. */
  announced: string;
  /** За сколько дней до вступления в силу сообщается об изменении. */
  noticeDays: number;
  /** Что менялось — новое сверху. Обязательная часть правил, а не примечание к релизу. */
  changes: RuleChange[];
  /** Сколько первых зачётных смен новичка ни с кем не сравнивают. */
  rookieShifts: number;
  points: PointRule[];
  ratings: {
    /** Худшая оценка недели ниже этого значения в счёт не идёт. 0 — правило выключено. */
    dropWorstBelow: number;
  };
  levels: LevelRule[];
  badges: BadgeRule[];
  rookieBadges: BadgeRule[];
  goal: GoalRule;
  fixes: FixRule[];
  reliability: ReliabilityRule;
  league: LeagueRule;
  excuses: ExcuseRule[];
  /** Сроки ответа на обращение «не по моей вине», в рабочих и календарных днях. */
  appeals: { targetDays: number; maxDays: number };
  compliments: { id: ComplimentId; label: string }[];
  load: LoadRule;
}

/* ─────────────────────────── РЕЗУЛЬТАТ ─────────────────────────── */

export interface BadgeState {
  id: string;
  name: string;
  icon: string;
  how: string;
  done: number;
  need: number;
  /** Полученный знак остаётся навсегда. */
  earned: boolean;
  /** Сколько событий с замечанием сейчас в окне. У накопительных знаков — 0. */
  misses: number;
}

export interface LevelState {
  current: LevelRule;
  next: LevelRule | null;
  done: number;
  need: number;
  pct: number;
}

export interface AccessState {
  state: 'open' | 'paused';
  reason: 'newcomer' | 'reliable' | 'below';
  title: string;
  sub: string;
  /** Доля отработанных слотов от забронированных за окно, в процентах. null — броней не было. */
  pct: number | null;
  booked: number;
  /** Отработанные слоты; поздний отказ даёт дробную часть. */
  kept: number;
  thresholdPct: number;
  /** Сколько выходов без пропуска нужно, чтобы вернуться к порогу. */
  toRecover: number;
}

export type Third = 'top' | 'mid' | 'low';

export interface LeagueState {
  name: string;
  size: number;
  /** Средний недельный балл курьера за окно лиги. */
  score: number;
  third: Third;
  /** Сколько человек в каждой трети, сверху вниз. */
  thirds: [number, number, number];
}

export interface LoadState {
  hours: number;
  maxHours: number;
  /** Рабочих дней подряд к концу журнала, с учётом накопленного до него. */
  daysInRow: number;
  restAfterDays: number;
  /** Пора выходной. Единственная подсказка в системе, которая просит работать меньше. */
  rest: boolean;
}

/** Тёплые слова за неделю: комплименты клиентов и спасибо с точки. */
export interface Praise {
  id: string;
  label: string;
  count: number;
}

/**
 * Лента: что произошло и во что это превратилось.
 *
 * Вехи (знак, уровень, раннее окно) вычисляются сравнением состояния
 * до и после каждого события, а не выписываются руками. Поэтому лента не
 * может разойтись с тем, что показано на экранах: и то и другое считает
 * один движок. Лиги в ленте нет: она по желанию и о себе не напоминает.
 */
export type FeedKind =
  | 'points'        // обычное начисление, повторы сворачиваются
  | 'excused'       // событие есть, но не учтено
  | 'kudos'         // спасибо от коллеги или комплимент клиента
  | 'badge'         // знак получен
  | 'level'         // поднялся уровень
  | 'goal'          // закрыта цель недели
  | 'access'        // изменилось раннее окно бронирования
  | 'rest';         // слишком много дней подряд — пора выходной

export interface FeedEntry {
  at: string;
  kind: FeedKind;
  text: string;
  detail?: string;
  delta: number;
  /** Сколько одинаковых начислений свёрнуто в эту строку. */
  count: number;
  icon: string;
}

/** Ближайший достижимый порог — чтобы курьер знал, ради чего следующая смена. */
export interface Nudge {
  text: string;
  detail: string;
  icon: string;
  pct: number;
}

export interface Snapshot {
  isRookie: boolean;
  weekPoints: number;
  buckets: Record<BucketId, number>;
  counters: Record<CounterId, number>;
  level: LevelState;
  badges: BadgeState[];
  goal: { title: string; done: number; target: number; pct: number; reward: string };
  /** Собственное среднее за прошлые недели. Сравнение только с собой. */
  self: { average: number | null };
  /** null — курьер в лиге не участвует или ещё новичок. */
  league: LeagueState | null;
  access: AccessState;
  load: LoadState;
  praise: Praise[];
  fixes: { title: string; text: string }[];
  feed: FeedEntry[];
  nudges: Nudge[];
  /** Средняя оценка за неделю без неучтённых, null — если оценок ещё не было. */
  rating: number | null;
  /** Неделя словами: три-четыре предложения, собранные из тех же цифр. */
  summary: string;
}

export interface EvaluateContext {
  /** Зачётные смены, накопленные до начала журнала. */
  shiftsBefore: number;
  /**
   * Прогресс знаков, накопленный до начала журнала: id знака → счётчик.
   * Журнал здесь охватывает неделю, а знаки набираются месяцами.
   * Для знаков с окном это число удачных событий, уже стоящих в окне.
   */
  badgesBefore?: Record<string, number>;
  /** Слоты за прошлые недели окна надёжности: забронировано и отработано. */
  slotsBefore?: { booked: number; kept: number };
  /** Баллы прошлых недель, от старых к новым. Нужны для своего среднего и для лиги. */
  weeksBefore?: number[];
  /** Рабочих дней подряд к началу журнала: журнал недельный, а усталость — нет. */
  workedInRowBefore?: number;
  /** Курьер сам включил лигу. Без этого движок её не считает. */
  leagueOptIn?: boolean;
}
