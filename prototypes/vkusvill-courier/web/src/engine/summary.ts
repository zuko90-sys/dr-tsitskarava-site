import type { Core } from './engine';
import { cap, count, fmtRating, low } from './text';
import type { FeedEntry, Nudge, RulesConfig } from './types';

/**
 * Неделя словами. Три-пять предложений, собранных из того же снимка, что
 * и экраны: цифры здесь не могут разойтись с кольцом и лентой.
 *
 * Никакого ИИ: шаблон. Если когда-нибудь текст будет переформулировать
 * языковая модель, на вход ей пойдёт ровно этот абзац, а не сырые данные —
 * чтобы она не смогла сказать ничего, чего нет в журнале.
 */
export function summarize(core: Core, feed: FeedEntry[], nudges: Nudge[], rules: RulesConfig): string {
  const c = core.counters;
  const parts: string[] = [];

  if (c.shifts === 0 && c.deliveries === 0) {
    parts.push('Смен на этой неделе ещё не было.');
  } else {
    const rating = core.rating === null ? 'оценок пока нет' : `средняя оценка ${fmtRating(core.rating)}`;
    parts.push(`${cap(count(c.shifts, 'смена', 'смены', 'смен'))}, ${count(c.deliveries, 'доставка', 'доставки', 'доставок')}, ${rating}.`);
  }

  const issues: string[] = [];
  if (c.missedSlots > 0) issues.push(count(c.missedSlots, 'пропущенный выход', 'пропущенных выхода', 'пропущенных выходов'));
  if (c.damageComplaints > 0) issues.push(`${count(c.damageComplaints, 'жалоба', 'жалобы', 'жалоб')} на упаковку`);
  if (c.lowRatings >= 2) issues.push(`${count(c.lowRatings, 'оценка', 'оценки', 'оценок')} ниже четырёх`);

  const windowPhrase = core.access.reason === 'newcomer'
    ? `первые ${rules.rookieShifts} смен тебя ни с кем не сравнивают`
    : core.access.state === 'open'
      ? 'раннее планирование выходов открыто'
      : 'раннее планирование выходов на паузе';

  parts.push(issues.length > 0
    ? `${cap(issues.join(', '))}. Балл недели ${core.weekPoints}, ${windowPhrase}.`
    : `Балл недели ${core.weekPoints}, ${windowPhrase}.`);

  // Сравнение только с собой: чужих цифр в сводке нет
  if (core.self.average !== null && !core.isRookie) {
    parts.push(`Твоё среднее за прошлые недели — ${core.self.average}.`);
  }

  if (c.excused > 0) {
    parts.push(`${cap(count(c.excused, 'событие не учтено', 'события не учтены', 'событий не учтены'))}: подтверждено, что не по твоей вине.`);
  }
  if (c.incidents > 0) parts.push('Инцидент баллов не отнял и знаков не обнулил.');

  // Вехи — в хронологическом порядке, лента хранит их новыми сверху
  const wins = [...feed].reverse().flatMap((f) => {
    if (f.kind === 'badge') return [low(f.text)];
    if (f.kind === 'level') return [low(f.text)];
    if (f.kind === 'goal') return ['цель недели'];
    return [];
  });
  if (wins.length > 0) parts.push(`Закрыто за неделю: ${wins.join(', ')}.`);

  // Ближе всего — порог с наибольшей долей пройденного
  const next = [...nudges].sort((a, b) => b.pct - a.pct)[0];
  if (next) {
    const what = next.text === core.goal.title ? 'цель недели' : low(next.text);
    parts.push(`Ближе всего: ${what}, ${low(next.detail)}.`);
  }

  if (core.load.rest) {
    parts.push(`${cap(count(core.load.daysInRow, 'день', 'дня', 'дней'))} подряд. Пора отдохнуть: завтрашний выход сегодня можно отменить бесплатно.`);
  }

  return parts.join(' ');
}
