import { adjacent } from './days';
import { summarize } from './summary';
import type {
  AccessState, BadgeRule, BadgeState, BucketId, CounterId, CourierEvent,
  EvaluateContext, FeedEntry, LeagueState, LevelState, LoadState, Match, Nudge,
  PointRule, Praise, RulesConfig, Snapshot, Third,
} from './types';

/* ─────────────────────────── ХЕЛПЕРЫ ─────────────────────────── */

/** Совпадает ли событие с образцом. Пустой образец совпадает со всем. */
export function matches(event: CourierEvent, on: string, match?: Match): boolean {
  if (event.type !== on) return false;
  if (!match) return true;
  const bag = event as unknown as Record<string, unknown>;
  return Object.keys(match).every((k) => bag[k] === match[k]);
}

/** Строка таблицы баллов, по которой считается событие. */
export function pointRuleFor(event: CourierEvent, rules: RulesConfig): PointRule | undefined {
  return rules.points.find((r) => matches(event, r.on, r.match));
}

/**
 * Помечено «не по моей вине». Такое событие остаётся в журнале — его видно
 * и в ленте, и в шторке обжалования, — но нигде не считается.
 */
export function isExcused(event: CourierEvent): boolean {
  return (event as { excused?: string }).excused !== undefined;
}

/**
 * Худшая оценка недели в счёт не идёт: оценки шумны, и одна злая единица
 * не должна определять неделю. Возвращает позицию такой оценки в журнале
 * или −1, если отбрасывать нечего.
 */
export function forgivenRating(events: CourierEvent[], rules: RulesConfig): number {
  let worst = rules.ratings.dropWorstBelow;
  let index = -1;
  events.forEach((e, i) => {
    if (e.type === 'rating' && !isExcused(e) && e.stars < worst) {
      worst = e.stars;
      index = i;
    }
  });
  return index;
}

function clampPct(done: number, need: number): number {
  if (need <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round((done / need) * 100)));
}

/* ─────────────────────────── СЧЁТЧИКИ ─────────────────────────── */

function countAll(
  events: CourierEvent[], forgiven: number, rules: RulesConfig, ctx: EvaluateContext,
): Record<CounterId, number> {
  const c: Record<CounterId, number> = {
    missedSlots: 0, lateCancels: 0, attendedSlots: 0, damageComplaints: 0, incidents: 0,
    lowRatings: 0, deliveries: 0, cleanDeliveries: 0, shifts: 0, cleanShifts: 0, qualifyingShifts: 0,
    hours: 0, excused: 0, kudos: 0,
  };
  events.forEach((e, i) => {
    if (isExcused(e)) { c.excused++; return; }
    if (i === forgiven) return;
    switch (e.type) {
      case 'slot_missed':
        if (!e.warnedAhead) c.missedSlots++;
        else if (e.late) c.lateCancels++;
        break;
      case 'slot_attended': c.attendedSlots++; break;
      case 'complaint': if (e.kind === 'damage') c.damageComplaints++; break;
      case 'incident': c.incidents++; break;
      case 'rating': if (e.stars < 4) c.lowRatings++; break;
      case 'delivery': c.deliveries++; break;
      case 'shift_closed': c.shifts++; if (e.clean) c.cleanShifts++; c.hours += e.hours ?? rules.load.shiftHours; break;
      case 'kudos': c.kudos++; break;
    }
  });
  // Доставка «без жалоб» — та, на которую нет учтённой жалобы. Снятая жалоба
  // возвращает доставку в чистые сама, без правки второго поля.
  c.cleanDeliveries = Math.max(0, c.deliveries - c.damageComplaints);
  // qualifyingShifts — весь накопленный путь, cleanShifts — только текущий журнал
  c.qualifyingShifts = c.cleanShifts + ctx.shiftsBefore;
  return c;
}

/* ─────────────────────────── БАЛЛЫ ─────────────────────────── */

function scorePoints(events: CourierEvent[], forgiven: number, rules: RulesConfig) {
  const buckets: Record<BucketId, number> = { ratings: 0, shifts: 0, tare: 0, help: 0 };

  events.forEach((e, i) => {
    if (isExcused(e) || i === forgiven) return;
    const rule = pointRuleFor(e, rules);
    if (rule) buckets[rule.bucket] += rule.add;
  });

  // Строка баллов не может уйти в минус: отрицательная «оценка клиентов»
  // читается как долг перед компанией, а это не то, чем является плохая неделя.
  // Общий балл считается уже по обрезанным строкам, иначе разбор «из чего
  // баллы» не сойдётся с итогом, и первый же курьер это заметит.
  (Object.keys(buckets) as BucketId[]).forEach((k) => { buckets[k] = Math.max(0, buckets[k]); });
  const total = (Object.keys(buckets) as BucketId[]).reduce((s, k) => s + buckets[k], 0);

  return { total, buckets };
}

/* ─────────────────────────── УРОВЕНЬ ─────────────────────────── */

function levelOf(qualifyingShifts: number, rules: RulesConfig): LevelState {
  const levels = rules.levels;
  // Текущий уровень — последний, порог которого уже пройден.
  // Пока не пройден ни один, курьер находится на первом.
  let idx = 0;
  for (let i = 0; i < levels.length; i++) {
    if (qualifyingShifts >= levels[i].shifts) idx = Math.min(i + 1, levels.length - 1);
  }
  const current = levels[idx];
  const next = idx + 1 < levels.length ? levels[idx + 1] : null;
  const need = current.shifts;
  return { current, next, done: qualifyingShifts, need, pct: clampPct(qualifyingShifts, need) };
}

/* ─────────────────────────── ЗНАКИ ─────────────────────────── */

/**
 * Знаки не обнуляются. Накопительный знак просто растёт. Знак с окном
 * считает удачные события среди последних size: жалоба занимает в окне
 * одно место и со временем выходит из него сама. Полученный знак остаётся.
 */
function badgeState(rule: BadgeRule, events: CourierEvent[], before = 0): BadgeState {
  let earned = before >= rule.need;
  const base = { id: rule.id, name: rule.name, icon: rule.icon, how: rule.how, need: rule.need };

  if (!rule.window) {
    let done = before;
    for (const e of events) {
      if (isExcused(e)) continue;
      if (matches(e, rule.counts.on, rule.counts.match)) done++;
    }
    return { ...base, done: Math.min(done, rule.need), earned: earned || done >= rule.need, misses: 0 };
  }

  const { size, misses } = rule.window;
  // Накопленное до журнала считается удачным: неудачи старше окна не хранятся
  const win: boolean[] = new Array<boolean>(Math.min(before, size)).fill(true);
  let hits = win.length;

  for (const e of events) {
    // Неучтённая жалоба и в окно не попадает: раз не по вине курьера — значит, не по вине
    if (isExcused(e)) continue;
    const hit = matches(e, rule.counts.on, rule.counts.match);
    if (!hit && !misses.some((m) => matches(e, m.on, m.match))) continue;
    win.push(hit);
    if (hit) hits++;
    if (win.length > size && win.shift()) hits--;
    if (hits >= rule.need) earned = true;
  }

  return { ...base, done: Math.min(hits, rule.need), earned, misses: win.length - hits };
}

/* ─────────────────────────── РАННЕЕ ОКНО ─────────────────────────── */

/**
 * Считается одно: вышел ли курьер на слоты, которые сам забронировал.
 * Отказ вовремя в счёт не идёт вовсе, отказ позже срока — половина пропуска.
 * Порог фиксированный: чужие результаты на него не влияют, и хорошим
 * слотам не нужно, чтобы кто-то другой оказался хуже.
 */
function access(counters: Record<CounterId, number>, rules: RulesConfig, ctx: EvaluateContext): AccessState {
  const r = rules.reliability;
  const before = ctx.slotsBefore ?? { booked: 0, kept: 0 };
  const booked = before.booked + counters.attendedSlots + counters.lateCancels + counters.missedSlots;
  const kept = before.kept + counters.attendedSlots + counters.lateCancels * (1 - r.lateCancelWeight);
  const pct = booked > 0 ? Math.round((kept / booked) * 100) : null;
  // Целочисленное сравнение: дробные пороги на плавающей точке ошибаются на границе
  const below = booked > 0 && kept * 100 < r.thresholdPct * booked;
  const toRecover = below
    ? Math.ceil((r.thresholdPct * booked - kept * 100) / (100 - r.thresholdPct))
    : 0;
  const base = { pct, booked, kept, thresholdPct: r.thresholdPct, toRecover };

  if (counters.qualifyingShifts < rules.rookieShifts) {
    return {
      ...base, toRecover: 0, state: 'open', reason: 'newcomer',
      title: 'Раннее планирование открыто',
      sub: `Первые ${rules.rookieShifts} смен ты планируешь выходы раньше остальных, как самые надёжные курьеры.`,
    };
  }

  if (!below) {
    return {
      ...base, state: 'open', reason: 'reliable',
      title: 'Раннее планирование открыто',
      sub: 'Часть выходов на следующую неделю ты можешь запланировать на сутки раньше, с четверга 12:00.',
    };
  }

  return {
    ...base, state: 'paused', reason: 'below',
    title: 'Раннее планирование на паузе',
    sub: `Надёжность ${pct}% при пороге ${r.thresholdPct}%. Выходы на следующую неделю ты сможешь запланировать в пятницу с 12:00, вместе со всеми. Заказы и оплата не меняются.`,
  };
}

/* ─────────────────────────── ЛИГА ─────────────────────────── */

/**
 * Лига считается только тому, кто сам её включил, и только после первых
 * смен. Наружу выходит треть, а не место: точное место среди двух десятков
 * человек за короткий срок — наполовину случайность.
 */
function league(weekPoints: number, isRookie: boolean, rules: RulesConfig, ctx: EvaluateContext): LeagueState | null {
  if (!ctx.leagueOptIn || isRookie) return null;

  const prior = (ctx.weeksBefore ?? []).slice(-(rules.league.windowWeeks - 1));
  const score = Math.round((prior.reduce((s, x) => s + x, 0) + weekPoints) / (prior.length + 1));
  // При равенстве курьер встаёт ниже соседа: округлять в свою пользу система не должна
  const rank = rules.league.cohort.filter((p) => p >= score).length + 1;

  const size = rules.league.cohort.length + 1;
  const top = Math.ceil(size / 3);
  const mid = Math.ceil((size - top) / 2);
  const third: Third = rank <= top ? 'top' : rank <= top + mid ? 'mid' : 'low';

  return { name: rules.league.name, size, score, third, thirds: [top, mid, size - top - mid] };
}

/* ─────────────────────────── НАГРУЗКА ─────────────────────────── */

/**
 * Рабочие дни подряд к концу журнала. Рабочий день — тот, в котором была
 * смена, доставка или выход на слот; день с одним «слот освобождён заранее»
 * серию прерывает. Пропуск в календаре тоже прерывает: «Пн, Ср, Пт» — это
 * не три дня подряд.
 */
function load(events: CourierEvent[], counters: Record<CounterId, number>, rules: RulesConfig, ctx: EvaluateContext): LoadState {
  const days: string[] = [];
  const worked = new Set<string>();
  for (const e of events) {
    if (!days.includes(e.at)) days.push(e.at);
    if (e.type === 'shift_closed' || e.type === 'delivery' || e.type === 'slot_attended') worked.add(e.at);
  }

  let streak = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (!worked.has(days[i])) break;
    if (i < days.length - 1 && !adjacent(days[i], days[i + 1])) break;
    streak++;
  }
  // Серия тянется через весь журнал — значит, продолжает ту, что была до него
  if (streak > 0 && streak === days.length) streak += ctx.workedInRowBefore ?? 0;

  return {
    hours: counters.hours,
    maxHours: rules.load.maxWeekHours,
    daysInRow: streak,
    restAfterDays: rules.load.restAfterDays,
    rest: streak >= rules.load.restAfterDays,
  };
}

/* ─────────────────────────── ТЁПЛЫЕ СЛОВА ─────────────────────────── */

function praise(events: CourierEvent[], rules: RulesConfig): Praise[] {
  const counts = new Map<string, number>();
  const inc = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const e of events) {
    if (e.type === 'rating' && e.compliment && !isExcused(e)) inc(e.compliment);
    if (e.type === 'kudos') inc('kudos');
  }
  return [
    ...rules.compliments.map((c) => ({ id: c.id, label: c.label, count: counts.get(c.id) ?? 0 })),
    { id: 'kudos', label: 'Спасибо от коллег', count: counts.get('kudos') ?? 0 },
  ]
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count);
}

/* ─────────────────────────── ГЛАВНОЕ ─────────────────────────── */

/** Всё состояние курьера, кроме ленты. Лента строится поверх, отдельным проходом. */
export type Core = Omit<Snapshot, 'feed' | 'nudges' | 'summary'>;

function evaluateCore(events: CourierEvent[], rules: RulesConfig, ctx: EvaluateContext): Core {
  const forgiven = forgivenRating(events, rules);
  const counters = countAll(events, forgiven, rules, ctx);
  const { total, buckets } = scorePoints(events, forgiven, rules);
  const level = levelOf(counters.qualifyingShifts, rules);
  // Новичок — по сменам, а не по дням: кто выходит раз в неделю, за две недели
  // не успевает ничему научиться, и сравнивать его рано.
  const isRookie = counters.qualifyingShifts < rules.rookieShifts;

  const badgeRules = isRookie ? rules.rookieBadges : rules.badges;
  const badges = badgeRules.map((r) => badgeState(r, events, ctx.badgesBefore?.[r.id] ?? 0));

  const goalDone = events.filter((e) => matches(e, rules.goal.counts.on, rules.goal.counts.match)).length;

  // Неучтённые оценки в среднее не входят — иначе «не по твоей вине» было бы словами
  const stars = events.filter((e, i): e is Extract<CourierEvent, { type: 'rating' }> =>
    e.type === 'rating' && !isExcused(e) && i !== forgiven);
  const rating = stars.length
    ? Math.round((stars.reduce((s, e) => s + e.stars, 0) / stars.length) * 100) / 100
    : null;

  const fixes = rules.fixes
    .filter((f) => counters[f.when.counter] >= f.when.gte)
    .map((f) => ({
      title: f.title.replace('{n}', String(counters[f.when.counter])),
      text: f.text,
    }));

  const weeks = ctx.weeksBefore ?? [];

  return {
    isRookie,
    weekPoints: total,
    buckets,
    counters,
    level,
    badges,
    goal: {
      title: rules.goal.title,
      done: Math.min(goalDone, rules.goal.target),
      target: rules.goal.target,
      pct: clampPct(goalDone, rules.goal.target),
      reward: rules.goal.reward,
    },
    self: {
      average: weeks.length > 0 ? Math.round(weeks.reduce((s, x) => s + x, 0) / weeks.length) : null,
    },
    league: league(total, isRookie, rules, ctx),
    access: access(counters, rules, ctx),
    load: load(events, counters, rules, ctx),
    praise: praise(events, rules),
    fixes,
    rating,
  };
}

/* ─────────────────────────── ЛЕНТА ─────────────────────────── */

const BUCKET_ICON: Record<BucketId, string> = {
  ratings: 'star', shifts: 'clock', tare: 'bag', help: 'hand',
};

/** Название знака без разметки переноса. */
const plainName = (s: string): string => s.replace(/<br>/g, ' ');

const lowFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * Строит ленту, сравнивая состояние до и после каждого события.
 *
 * Вехи не выписываются руками: «знак получен» здесь — это буквально то же
 * условие, по которому знак показан полученным на экране «Прогресс».
 * Разойтись они не могут.
 *
 * Цена — пересчёт на каждом префиксе журнала, O(n²). При недельном журнале
 * это сотня-другая событий и доли миллисекунды. Если журнал станет длиннее
 * месяца, здесь понадобится инкрементальный проход.
 */
function buildFeed(events: CourierEvent[], rules: RulesConfig, ctx: EvaluateContext): FeedEntry[] {
  const out: FeedEntry[] = [];
  const forgiven = forgivenRating(events, rules);
  let prev = evaluateCore([], rules, ctx);

  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const next = evaluateCore(events.slice(0, i + 1), rules, ctx);

    const rule = pointRuleFor(e, rules);
    if (rule && (isExcused(e) || i === forgiven)) {
      // Событие на месте, но не в счёт — и видно, почему.
      // delta здесь — то, что стоило бы событие: лента показывает его зачёркнутым
      const excuse = rules.excuses.find((x) => x.id === (e as { excused?: string }).excused);
      out.push({
        at: e.at, kind: 'excused', text: rule.label,
        detail: isExcused(e)
          ? `Не учтено — ${lowFirst(excuse?.label ?? 'не по твоей вине')}`
          : 'Не учтено — худшая оценка недели',
        delta: rule.add, count: 1, icon: 'shield',
      });
    } else if (e.type === 'kudos') {
      out.push({
        at: e.at, kind: 'kudos', text: `Спасибо от ${e.from}`, detail: `«${e.text}»`,
        delta: 0, count: 1, icon: 'heart',
      });
    } else if (rule) {
      out.push({
        at: e.at, kind: 'points', text: rule.label,
        detail: e.type === 'training' ? e.topic : rule.note,
        delta: rule.add, count: 1, icon: rule.icon ?? BUCKET_ICON[rule.bucket],
      });
      if (e.type === 'rating' && e.compliment) {
        const c = rules.compliments.find((x) => x.id === e.compliment);
        out.push({
          at: e.at, kind: 'kudos', text: `Комплимент: ${lowFirst(c?.label ?? e.compliment)}`,
          detail: `От клиента, к оценке ${e.stars}`, delta: 0, count: 1, icon: 'heart',
        });
      }
    }

    for (const badge of next.badges) {
      const was = prev.badges.find((b) => b.id === badge.id);
      if (was && !was.earned && badge.earned) {
        out.push({
          at: e.at, kind: 'badge', text: `Знак «${plainName(badge.name)}»`,
          detail: 'Получен. Знак остаётся у тебя', delta: 0, count: 1, icon: badge.icon,
        });
      }
    }

    if (prev.level.current.id !== next.level.current.id) {
      out.push({
        at: e.at, kind: 'level', text: `Уровень «${next.level.current.name}»`,
        detail: `${next.level.done} зачётных смен`, delta: 0, count: 1, icon: 'trophy',
      });
    }

    if (prev.goal.done < next.goal.target && next.goal.done >= next.goal.target) {
      out.push({
        at: e.at, kind: 'goal', text: 'Цель недели закрыта',
        detail: next.goal.title, delta: 0, count: 1, icon: 'check',
      });
    }

    if (prev.access.state !== next.access.state) {
      out.push({
        at: e.at, kind: 'access', text: next.access.title,
        detail: next.access.sub, delta: 0, count: 1,
        icon: next.access.state === 'open' ? 'lock' : 'locked',
      });
    }

    // Единственная веха, которая просит работать меньше
    if (!prev.load.rest && next.load.rest) {
      out.push({
        at: e.at, kind: 'rest', text: `${next.load.daysInRow} дней подряд`,
        detail: 'Пора отдохнуть. Завтрашний выход сегодня можно отменить бесплатно.',
        delta: 0, count: 1, icon: 'moon',
      });
    }

    prev = next;
  }

  return collapse(out).reverse();
}

/** Тридцать две подряд «Оценка 5» — это одна строка, а не тридцать две. */
function collapse(entries: FeedEntry[]): FeedEntry[] {
  const out: FeedEntry[] = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (last && last.kind === 'points' && e.kind === 'points' && last.at === e.at
      && last.text === e.text && last.detail === e.detail) {
      last.count += 1;
      last.delta += e.delta;
      continue;
    }
    out.push({ ...e });
  }
  return out;
}

/* ─────────────────────────── БЛИЖАЙШИЕ ПОРОГИ ─────────────────────────── */

function buildNudges(core: Core): Nudge[] {
  const out: Nudge[] = [];

  // Пауза раннего окна — первая: у неё есть понятный путь назад
  if (core.access.state === 'paused' && core.access.pct !== null) {
    const n = core.access.toRecover;
    out.push({
      text: 'Раннее планирование выходов',
      detail: `Надёжность ${core.access.pct}% из ${core.access.thresholdPct}%, нужно ещё ${n} ${n === 1 ? 'выход' : n < 5 ? 'выхода' : 'выходов'} без пропуска`,
      icon: 'lock',
      pct: Math.min(99, Math.round((core.access.pct / core.access.thresholdPct) * 100)),
    });
  }

  if (core.goal.done < core.goal.target) {
    const left = core.goal.target - core.goal.done;
    out.push({
      text: core.goal.title,
      detail: `${left === 1 ? 'Осталась' : 'Осталось'} ${left} ${left === 1 ? 'смена' : left < 5 ? 'смены' : 'смен'} из ${core.goal.target}`,
      icon: 'bag', pct: core.goal.pct,
    });
  }

  const left = core.level.need - core.level.done;
  if (left > 0) {
    out.push({
      text: `Уровень «${core.level.current.name}»`,
      detail: `${left === 1 ? 'Осталась' : 'Осталось'} ${left} ${left === 1 ? 'зачётная смена' : left < 5 ? 'зачётные смены' : 'зачётных смен'}`,
      icon: 'trophy', pct: core.level.pct,
    });
  }

  // Ближайший неполученный знак — тот, до которого меньше всего осталось
  const closest = core.badges
    .filter((b) => !b.earned && b.done > 0)
    .sort((a, b) => (b.done / b.need) - (a.done / a.need))[0];
  if (closest) {
    const rest = closest.need - closest.done;
    out.push({
      text: `Знак «${plainName(closest.name)}»`,
      detail: `${rest === 1 ? 'Остался' : 'Осталось'} ${rest} из ${closest.need}`,
      icon: closest.icon, pct: Math.round((closest.done / closest.need) * 100),
    });
  }

  return out.slice(0, 3);
}

/**
 * Пересчитывает состояние курьера из журнала событий.
 * Чистая функция: одинаковый вход всегда даёт одинаковый выход.
 */
export function evaluate(events: CourierEvent[], rules: RulesConfig, ctx: EvaluateContext): Snapshot {
  const core = evaluateCore(events, rules, ctx);
  const feed = buildFeed(events, rules, ctx);
  const nudges = buildNudges(core);
  return { ...core, feed, nudges, summary: summarize(core, feed, nudges, rules) };
}
