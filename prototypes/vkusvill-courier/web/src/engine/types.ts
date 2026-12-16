/**
 * Типы движка мотивации.
 *
 * Движок — чистая функция от журнала событий. Состояние курьера нигде
 * не хранится и не меняется на месте: оно каждый раз пересчитывается
 * из событий. Поэтому правила можно менять и сразу видеть результат,
 * а на вопрос «почему у меня такой балл» отвечает сам журнал.
 */

/* ─────────────────────────── СОБЫТИЯ ─────────────────────────── */

/**
 * Причина «не по моей вине». Событие с такой пометкой остаётся в журнале
 * и видно в ленте, но не учитывается: ни в балле смены, ни в счётчиках,
 * ни в знаках, ни в надёжности выходов. Кто подтверждает причину,
 * записано в таблице excuses в правилах.
 */
export type ExcuseId =
  | 'packing' | 'customer' | 'company' | 'health' | 'store_delay'
  | 'app_failure' | 'incident' | 'weather' | 'store_error' | 'other';

/** За что клиент похвалил. Скорости в списке нет и не будет. */
export type ComplimentId = 'polite' | 'careful' | 'helpful' | 'tare';

/** Всё, что система уже умеет записывать по ходу смены. */
export type CourierEvent =
  /** Смена закрыта. clean: false означает замечание магазина при закрытии. */
  | { type: 'shift_closed'; at: string; clean: boolean; hours?: number; excused?: ExcuseId }
  | { type: 'delivery'; at: string }
  | { type: 'rating'; at: string; stars: 1 | 2 | 3 | 4 | 5; compliment?: ComplimentId; excused?: ExcuseId }
  | { type: 'tare_returned'; at: string; all: boolean; excused?: ExcuseId }
  /** Курьер вышел на запланированный выход. */
  | { type: 'slot_attended'; at: string }
  /**
   * Выход запланирован, но курьер не вышел.
   * warnedAhead без late: отмена вовремя, бесплатно, в надёжности не учитывается.
   * warnedAhead и late: отмена позже срока, половина пропуска.
   * без warnedAhead: пропущенный выход.
   */
  | { type: 'slot_missed'; at: string; warnedAhead: boolean; late?: boolean; excused?: ExcuseId }
  /** Выход передан коллеге, и коллега его забрал. В запланированные не входит. */
  | { type: 'slot_handed'; at: string }
  | { type: 'complaint'; at: string; kind: 'damage' | 'late' | 'other'; excused?: ExcuseId }
  | { type: 'incident'; at: string }
  | { type: 'mentored'; at: string }
  | { type: 'helped'; at: string }
  /** «Спасибо» от коллеги или сотрудника магазина, с именем и словами. */
  | { type: 'kudos'; at: string; from: string; text: string }
  /** Клиент нажал «Спасибо курьеру». К оценке не привязано, баллов не даёт. */
  | { type: 'client_thanks'; at: string }
  /** Сдан тест по правилам движения: допуск к заказам. */
  | { type: 'pdd_test'; at: string }
  /** Пройден короткий урок. */
  /** Урок пройден. course: короткий урок «Школы курьера»; без него это урок первых смен. */
  | { type: 'training'; at: string; topic: string; course?: boolean };

export type EventType = CourierEvent['type'];

/** Частичное совпадение по полям события. Пусто — совпадает всё. */
export type Match = Record<string, string | number | boolean>;

/** Образец события: тип и, если нужно, значения полей. */
export interface Pattern {
  on: EventType;
  match?: Match;
}

/* ─────────────────────────── ПРАВИЛА ─────────────────────────── */

/** Из чего складывается балл смены. */
export type BucketId = 'shifts' | 'ratings' | 'tare';

/** Строка таблицы «событие → баллы и подпись в ленте». */
export interface PointRule extends Pattern {
  /** Сколько баллов даёт событие. Отрицательных значений не бывает. */
  add: number;
  /** Часть балла смены. Нет — событие в балл не входит. */
  bucket?: BucketId;
  label: string;
  /** Пояснение в ленте: почему событие баллов не даёт или куда оно идёт. */
  note?: string;
  /** Значок в ленте, если он не совпадает со значком части балла. */
  icon?: string;
}

export interface LevelRule {
  id: string;
  name: string;
  /** С какой по счёту закрытой смены начинается уровень. У первого уровня 0. */
  from: number;
  /** Что даёт уровень. На выходы, заказы и оплату не влияет. */
  perk?: string;
}

/**
 * Знак. Знаки не обнуляются, полученный остаётся навсегда.
 * Без окна счёт накопительный. С окном считаются удачные события среди
 * последних size: замечание занимает одно место и со временем выходит из окна.
 */
export interface BadgeRule {
  id: string;
  name: string;
  icon: string;
  /** Описание. Числа подставляются из правила: {need}, {size}, {tier1}, {need:смена|смены|смен}. */
  how: string;
  need: number;
  counts: Pattern;
  window?: {
    size: number;
    /** События, которые занимают в окне своё место, но шага не дают. */
    misses?: Pattern[];
    /** События, которые отменяют последний шаг в окне: жалоба относится к уже сделанной доставке. */
    spoils?: Pattern[];
  };
  /**
   * Следующие ступени после получения знака: общее число шагов за всё время.
   * Счёт ступеней не обнуляется, взятая ступень остаётся.
   */
  tiers?: number[];
}

/** Счётчики недели. На них опираются подсказки «Что подтянуть» и сводка. */
export type CounterId =
  | 'missedSlots'
  | 'lateCancels'
  | 'attendedSlots'
  | 'damageComplaints'
  | 'otherComplaints'
  | 'incidents'
  | 'lowRatings'
  | 'deliveries'
  | 'cleanDeliveries'
  | 'shifts'
  | 'cleanShifts'
  | 'totalShifts'
  | 'hours'
  | 'excused'
  | 'autoExcused'
  | 'kudos';

export interface FixRule {
  id: string;
  when: { counter: CounterId; gte: number };
  /** {n} подставляется значением счётчика. */
  title: string;
  text: string;
}

/**
 * Надёжность выходов и раннее планирование.
 *
 * Считается одно: вышел ли курьер на выход, который сам запланировал.
 * Балл смены, оценки, жалобы и тара сюда не входят. Порог один для всех
 * и не зависит от результатов других курьеров.
 */
export interface ReliabilityRule {
  /** За сколько недель считается доля. Старые пропуски выходят из счёта сами. */
  windowWeeks: number;
  /** Порог: доля отработанных выходов от запланированных, в процентах. */
  thresholdPct: number;
  /** За сколько часов до выхода отмена бесплатная и в надёжности не учитывается. */
  freeCancelHours: number;
  /** Какую долю пропуска составляет отмена позже срока. */
  lateCancelWeight: number;
  /** Запасной пропуск: столько пропусков за окно раннее планирование не останавливают. */
  spareMisses: number;
  /** Какая доля выходов открывается раньше. Остальные открываются всем одновременно. */
  earlySharePct: number;
  /** Когда открываются ранние выходы на следующую неделю. */
  earlyOpens: { day: string; time: string };
  /** Когда открываются общие выходы. */
  generalOpens: { day: string; time: string };
  /** На сколько дней приостановлено планирование новых выходов после причины «Болею». */
  sickHoldDays: number;
  /** С какой смены новичок видит предупреждение о надёжности. */
  rookieWarnFrom: number;
}

/**
 * Лига по желанию. По умолчанию её нет. Включённая лига показывает
 * только треть: без мест и без имён.
 */
export interface LeagueRule {
  name: string;
  /** За сколько законченных недель усредняется балл смены. */
  windowWeeks: number;
  /** Средний балл смены соседей за то же окно, по шкале 0–100. */
  cohort: number[];
}

/**
 * Что курьер оспаривает: жалобу на повреждение, другое событие заказа, пропуск выхода
 * или запись магазина (замечание при закрытии смены, тара сдана не вся).
 */
export type DisputeKind = 'damage' | 'order' | 'slot' | 'store';

export interface ExcuseRule {
  id: ExcuseId;
  label: string;
  /**
   * Кто подтверждает причину.
   * system: система, и только при совпадении со своими данными за этот день;
   * curator: куратор магазина;
   * none: подтверждение не нужно, причина принимается сразу.
   */
  check: 'system' | 'curator' | 'none';
  /** Чем подтверждается. Курьер видит это до выбора причины. */
  proof: string;
  /** Чего система не нашла, в родительном падеже: «Система не нашла <…>». */
  notFound?: string;
}

/** Нагрузка. Единственные правила про время, и все они ограничивают работу. */
export interface LoadRule {
  /** Часов в неделю, с которых приложение предлагает отдых. */
  maxWeekHours: number;
  /** Рабочих дней подряд, после которых приложение предлагает день отдыха. */
  restAfterDays: number;
  /** Длина смены, если событие её не указало. */
  shiftHours: number;
  /** Длина смены, с которой в ленте появляется подсказка о перерыве. */
  breakAfterHours: number;
  /** Длина рабочего дня, с которой приложение советует закончить. */
  stopAfterHours: number;
  /** После restAfterDays рабочих дней подряд отмена следующего выхода бесплатна в любой момент. */
  freeCancelAfterRest: boolean;
}

export interface RuleChange {
  version: string;
  text: string;
}

export interface RulesConfig {
  version: string;
  /** За сколько дней до начала действия сообщается об изменении правил. */
  noticeDays: number;
  /** Подпись к истории изменений: в концепте это пример, а не настоящая история. */
  changesLabel: string;
  /** Что менялось, новое сверху. */
  changes: RuleChange[];
  points: PointRule[];
  score: {
    /** Шкала балла смены: столько даёт безупречная смена. */
    max: number;
    /** Потолок оценок клиентов за одну смену. */
    ratingCap: number;
  };
  ratings: {
    /** Худшая оценка недели ниже этого значения не учитывается. 0 — правило выключено. */
    dropWorstBelow: number;
    /** Оценки не выше этой можно оспорить, и они попадают в «Что подтянуть». */
    disputableUpTo: number;
    /** Оценка ниже этого значения за день инцидента не учитывается без заявки. */
    lowBelow: number;
  };
  /** Уровни по возрастанию порога. Первый уровень — режим новичка. */
  levels: LevelRule[];
  /** Пометка к наградам за уровень. */
  levelPerksNote: string;
  badges: BadgeRule[];
  /** Знаки первых смен. Знак с тем же id, что в основном наборе, — тот же знак. */
  rookieBadges: BadgeRule[];
  fixes: FixRule[];
  reliability: ReliabilityRule;
  league: LeagueRule;
  /** Цель магазина: доля заказов без замечаний, в процентах. */
  team: { targetPct: number };
  excuses: ExcuseRule[];
  /** Какие причины предлагаются для какого спора, в порядке показа. */
  disputes: Record<DisputeKind, ExcuseId[]>;
  /** Сроки ответа куратора: цель в рабочих днях и предел в календарных. */
  appeals: { targetDays: number; maxDays: number };
  compliments: { id: ComplimentId; label: string }[];
  load: LoadRule;
}

/* ─────────────────────────── РЕЗУЛЬТАТ ─────────────────────────── */

export interface BadgeState {
  id: string;
  name: string;
  icon: string;
  /** Описание с подставленными числами. */
  how: string;
  done: number;
  need: number;
  /** Полученный знак остаётся навсегда. */
  earned: boolean;
  /** Сколько событий с замечанием сейчас в окне. У накопительных знаков 0. */
  misses: number;
  /** Ступени знака, если они есть в правиле. */
  tier?: {
    /** Взятая ступень: 0 — знак не получен, 1 — получен, 2 и дальше — следующие ступени. */
    reached: number;
    /** Сколько ступеней всего. */
    of: number;
    /** Шагов за всё время. */
    total: number;
    /** Порог следующей ступени. null — взята последняя. */
    next: number | null;
  };
}

export interface LevelState {
  current: LevelRule;
  next: LevelRule | null;
  /** Закрытых смен за всё время. */
  done: number;
  /** Порог следующего уровня. null на последнем уровне. */
  need: number | null;
  /** Сколько смен до следующего уровня. null на последнем уровне. */
  left: number | null;
  pct: number;
}

export interface AccessState {
  state: 'open' | 'paused';
  /**
   * newcomer: новичок, условий нет; reliable: надёжность не ниже порога;
   * spare: ниже порога, но действует запасной пропуск; below: пауза.
   */
  reason: 'newcomer' | 'reliable' | 'spare' | 'below';
  title: string;
  sub: string;
  /** Доля отработанных выходов от запланированных, округлена вниз. null — выходов не было. */
  pct: number | null;
  booked: number;
  /** Отработанные выходы. Поздняя отмена даёт половину. */
  kept: number;
  thresholdPct: number;
  /** Сколько выходов без пропуска нужно, чтобы вернуть раннее планирование. */
  toRecover: number;
  /** Запасной пропуск: сколько всего, сколько осталось и строка для экрана. */
  spare: { total: number; left: number; text: string };
  /** Пауза планирования новых выходов после причины «Болею». null — паузы нет. */
  hold: { from: string; days: number; daysLeft: number; resumes: string; text: string } | null;
  /** Предупреждение новичку перед концом первых смен. null — предупреждать не о чем. */
  warning: string | null;
}

export type Third = 'top' | 'mid' | 'low';

export interface LeagueState {
  name: string;
  size: number;
  /** Сколько законченных недель вошло в счёт. 0 — считать пока не по чему. */
  weeks: number;
  /** Средний балл смены за законченные недели. null — недель ещё нет. */
  score: number | null;
  third: Third | null;
  /** Сколько человек в каждой трети, сверху вниз. */
  thirds: [number, number, number];
}

export interface LoadState {
  hours: number;
  maxHours: number;
  /** Рабочих дней подряд, с учётом дней до журнала. */
  daysInRow: number;
  restAfterDays: number;
  /**
   * Пора отдохнуть. Единственная подсказка, которая просит работать меньше.
   * Если завтрашний выход уже отменён или передан, по дням подряд она не показывается.
   */
  rest: boolean;
  /** Почему пора: дни подряд или часы за неделю. Когда сошлись обе причины, главной считаются дни. */
  restReason: 'days' | 'hours' | null;
  /** Смена, закрытая сегодня, если она длилась не меньше stopAfterHours. Назавтра здесь null. */
  longDay: { at: string; hours: number } | null;
}

/** Тёплые слова за неделю: комплименты клиентов и спасибо от коллег. */
export interface Praise {
  id: string;
  label: string;
  count: number;
}

/** Из чего сложился балл одной закрытой смены. */
export interface ShiftScore {
  at: string;
  /** За саму смену: без замечаний или с замечанием. */
  base: number;
  /** За оценки клиентов, с учётом потолка. */
  ratings: number;
  /** За возврат тары. */
  tare: number;
  total: number;
  /** Откуда замечание: магазин при закрытии или учтённая жалоба. null — замечаний нет. */
  remark: 'store' | 'complaint' | null;
  hours: number;
}

/**
 * Лента: что произошло и чем это обернулось.
 *
 * У строки события стоит её фактический вклад в балл недели. Вехи (знак,
 * уровень, раннее планирование, отдых) вычисляются сравнением состояния
 * до и после каждого события, поэтому лента не расходится с экранами.
 * Лиги в ленте нет: она по желанию и о себе не напоминает.
 */
export type FeedKind =
  | 'points'        // событие и его вклад в балл, повторы сворачиваются
  | 'excused'       // событие есть, но не учтено
  | 'kudos'         // спасибо от коллеги или комплимент клиента
  | 'badge'         // знак получен
  | 'level'         // новый уровень
  | 'access'        // изменилось раннее планирование или планирование приостановлено
  | 'rest';         // подсказка про отдых или перерыв

export interface FeedEntry {
  at: string;
  kind: FeedKind;
  text: string;
  detail?: string;
  /** Фактический вклад в балл недели. Сумма по ленте равна weekPoints. */
  delta: number;
  /** Сколько одинаковых строк свёрнуто в эту. */
  count: number;
  icon: string;
  /** Позиция события в журнале. У вех и свёрнутых строк её нет. */
  index?: number;
  /**
   * Позиция последнего события журнала, от которого зависит строка. Есть у всех
   * строк, включая вехи и свёрнутые: по ней отличают новые записи от просмотренных.
   */
  upTo: number;
  /** Событие можно оспорить через «Не по моей вине». */
  disputable?: boolean;
}

/** Ближайший достижимый порог. */
export interface Nudge {
  kind: 'access' | 'level' | 'badge';
  text: string;
  detail: string;
  icon: string;
  /** Сколько пройдено, в процентах. У недостигнутого порога не больше 99. */
  pct: number;
  /** Сколько осталось: выходов, смен или шагов знака. По этому числу подсказки упорядочены. */
  left: number;
}

export interface Snapshot {
  /** Режим новичка: курьер на первом уровне. */
  isRookie: boolean;
  /** Сколько смен длится режим новичка по этим правилам. */
  rookieShifts: number;
  /** Балл смены: среднее за закрытые смены недели, от 0 до 100. */
  shiftScore: number;
  /** Сумма баллов по закрытым сменам недели. */
  weekPoints: number;
  /** Та же сумма по частям: смены, оценки, тара. */
  buckets: Record<BucketId, number>;
  /** Закрытые смены недели по порядку, с разбором балла каждой. */
  shifts: ShiftScore[];
  counters: Record<CounterId, number>;
  level: LevelState;
  /** Знаки для основной сетки. У новичка это знаки первых смен и уже полученные остальные. */
  badges: BadgeState[];
  /** После первых смен: полученные тогда знаки, отдельной группой. */
  earlyBadges: BadgeState[];
  /** Своё среднее: балл смены за прошлые недели. Сравнение только с собой. */
  self: { average: number | null };
  /** null — курьер в лиге не участвует или ещё новичок. */
  league: LeagueState | null;
  access: AccessState;
  load: LoadState;
  praise: Praise[];
  fixes: { id: string; title: string; text: string }[];
  feed: FeedEntry[];
  nudges: Nudge[];
  /** Средняя оценка за неделю без неучтённых. null — оценок ещё не было. */
  rating: number | null;
  /** Неделя словами: несколько предложений из тех же чисел, что на экранах. */
  summary: string;
  /** Начало сводки: одно-два предложения для короткого показа. */
  summaryLead: string;
}

/** Что у знака накоплено к началу журнала. */
export interface BadgeCarry {
  /** Шаги: у знака с окном — удачные события в окне, у накопительного — весь счёт. */
  done: number;
  /** События с замечанием, которые ещё стоят в окне. */
  misses?: number;
  /** Знак уже получен. Он остаётся, что бы ни случилось с окном. */
  earned?: boolean;
  /** Шагов за всё время, для ступеней. */
  total?: number;
  /** Взятая ступень. */
  tier?: number;
}

export interface EvaluateContext {
  /** Закрытые смены, накопленные до начала журнала. */
  shiftsBefore: number;
  /** Знаки к началу журнала: id знака → что накоплено. */
  badgesBefore?: Record<string, BadgeCarry>;
  /** Выходы за прошлые недели окна надёжности: запланировано и отработано. */
  slotsBefore?: { booked: number; kept: number };
  /** Балл смены за прошлые законченные недели, от старых к новым. Для своего среднего и лиги. */
  weeksBefore?: number[];
  /** Рабочих дней подряд к началу недели. */
  workedInRowBefore?: number;
  /** Курьер сам включил лигу. Без этого движок её не считает. */
  leagueOptIn?: boolean;
  /** Сегодняшний день. Если не задан, берётся последний день, за который есть события. */
  today?: string;
  /**
   * Сегодняшний день уже закончился. Если работы в нём не было, серия рабочих
   * дней подряд оборвана. Без этой отметки сегодня ещё можно выйти, и серия держится.
   */
  dayOver?: boolean;
}

/** Цель магазина на неделю: доля заказов без замечаний. */
export interface StoreGoal {
  clean: number;
  all: number;
  targetPct: number;
  /** Доля в процентах, округлена вниз до десятой. */
  pct: number;
  /** Та же доля для экрана: «97,9». */
  pctText: string;
  reached: boolean;
}
