import type { Core } from './engine';
import { cap, count, fmtHours, fmtRating, low, plural } from './text';
import type { FeedEntry, Nudge, RulesConfig } from './types';

/**
 * Неделя словами. Несколько коротких предложений из того же снимка, что
 * и экраны: числа здесь не могут разойтись с кольцом и лентой.
 *
 * Это шаблон, а не языковая модель. Начало сводки (summaryLead) экран
 * показывает сразу, остальное открывается по «подробнее».
 */
export function summarize(
  core: Core, feed: FeedEntry[], nudges: Nudge[], rules: RulesConfig,
): { summary: string; summaryLead: string } {
  const c = core.counters;
  const lead: string[] = [];
  const more: string[] = [];

  if (c.shifts === 0 && c.deliveries === 0) {
    lead.push('Смен на этой неделе ещё не было.');
  } else if (c.shifts === 0) {
    lead.push('Первая смена недели ещё идёт.');
  } else {
    const closed = `${plural(c.shifts, 'Закрыта', 'Закрыто', 'Закрыто')} ${count(c.shifts, 'смена', 'смены', 'смен')}`;
    lead.push(core.rating === null ? `${closed}.` : `${closed}, средняя оценка ${fmtRating(core.rating)}.`);
    lead.push(`Балл смены ${core.shiftScore} из ${rules.score.max}.`);
  }

  const issues: string[] = [];
  if (c.missedSlots > 0) issues.push(count(c.missedSlots, 'пропущенный выход', 'пропущенных выхода', 'пропущенных выходов'));
  if (c.lateCancels > 0) issues.push(count(c.lateCancels, 'поздняя отмена', 'поздние отмены', 'поздних отмен'));
  if (c.damageComplaints > 0) issues.push(`${count(c.damageComplaints, 'жалоба', 'жалобы', 'жалоб')} на повреждение`);
  if (c.otherComplaints > 0) issues.push(count(c.otherComplaints, 'другая жалоба', 'другие жалобы', 'других жалоб'));
  if (c.lowRatings > 0) issues.push(count(c.lowRatings, 'низкая оценка', 'низкие оценки', 'низких оценок'));
  if (issues.length > 0) more.push(`За неделю: ${issues.join(', ')}.`);

  // Раннее планирование зависит только от надёжности выходов, поэтому причина названа рядом
  const a = core.access;
  if (a.reason === 'newcomer') {
    more.push(`Первые ${count(core.rookieShifts, 'смена', 'смены', 'смен')} тебя ни с кем не сравнивают. Раннее планирование открыто.`);
  } else if (a.reason === 'reliable') {
    more.push(a.pct === null ? 'Раннее планирование открыто.' : `Раннее планирование открыто: надёжность выходов ${a.pct}%.`);
  } else if (a.reason === 'spare') {
    more.push(`Раннее планирование открыто: действует запасной пропуск. Надёжность выходов ${a.pct}%, нужно ${a.thresholdPct}%.`);
  } else {
    const n = a.toRecover;
    more.push(`Раннее планирование на паузе: надёжность выходов ${a.pct}%, нужно ${a.thresholdPct}%. `
      + `${plural(n, 'Нужен', 'Нужно', 'Нужно')} ещё ${count(n, 'выход', 'выхода', 'выходов')} без пропуска.`);
  }
  if (a.warning) more.push(a.warning);
  if (a.hold) more.push(a.hold.text);

  if (c.excused > 0) {
    more.push(`${cap(count(c.excused, 'событие не учтено', 'события не учтены', 'событий не учтено'))}: причина принята.`);
  }
  if (c.incidents > 0) {
    more.push('Инцидент на балл и знаки не повлиял.');
    if (c.autoExcused > 0) {
      more.push(`${cap(count(c.autoExcused, 'событие', 'события', 'событий'))} за этот день `
        + `${plural(c.autoExcused, 'не учтено', 'не учтены', 'не учтено')} без заявки.`);
    }
  }

  // Вехи идут по порядку, а лента хранит их новыми сверху
  const chrono = [...feed].reverse();
  const badges = chrono.flatMap((f) => {
    const name = f.kind === 'badge' ? /^Знак («[^»]+»)$/.exec(f.text) : null;
    return name ? [name[1]] : [];
  });
  if (badges.length > 0) more.push(`${plural(badges.length, 'Новый знак', 'Новые знаки', 'Новые знаки')}: ${badges.join(', ')}.`);
  for (const f of chrono) if (f.kind === 'level') more.push(`${f.text}.`);

  // Про паузу уже сказано выше, поэтому здесь только уровень и знак
  const next = nudges.find((n) => n.kind !== 'access');
  if (next?.kind === 'level') {
    more.push(`${next.text} ${plural(next.left, 'осталась', 'осталось', 'осталось')} ${count(next.left, 'смена', 'смены', 'смен')}.`);
  } else if (next) {
    more.push(`Скоро ${low(next.text)}: ${next.detail}.`);
  }

  if (core.load.restReason === 'days') {
    more.push(`${cap(count(core.load.daysInRow, 'рабочий день', 'рабочих дня', 'рабочих дней'))} подряд. Пора отдохнуть. Выход, запланированный на завтра, можно отменить без последствий.`);
  } else if (core.load.restReason === 'hours') {
    more.push(`${cap(fmtHours(core.load.hours))} за неделю. Пора отдохнуть.`);
  }

  return { summary: [...lead, ...more].join(' '), summaryLead: lead.join(' ') };
}
