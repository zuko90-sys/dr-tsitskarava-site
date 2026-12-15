/**
 * Дни недели. Журнал охватывает одну неделю, события помечены короткими
 * подписями «Пн»…«Вс». Движок пользуется порядком дней, чтобы считать
 * рабочие дни подряд и срок паузы планирования.
 */
export const DAY_ORDER = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export const DAY_NAMES: Record<string, string> = {
  'Пн': 'Понедельник', 'Вт': 'Вторник', 'Ср': 'Среда',
  'Чт': 'Четверг', 'Пт': 'Пятница', 'Сб': 'Суббота', 'Вс': 'Воскресенье',
};

/** «Когда?»: в четверг, во вторник. */
const DAY_ON: Record<string, string> = {
  'Пн': 'в понедельник', 'Вт': 'во вторник', 'Ср': 'в среду',
  'Чт': 'в четверг', 'Пт': 'в пятницу', 'Сб': 'в субботу', 'Вс': 'в воскресенье',
};

/** «С какого дня?»: с пятницы, со среды. */
const DAY_FROM: Record<string, string> = {
  'Пн': 'с понедельника', 'Вт': 'со вторника', 'Ср': 'со среды',
  'Чт': 'с четверга', 'Пт': 'с пятницы', 'Сб': 'с субботы', 'Вс': 'с воскресенья',
};

/** «До какого дня?»: до пятницы. */
const DAY_UNTIL: Record<string, string> = {
  'Пн': 'до понедельника', 'Вт': 'до вторника', 'Ср': 'до среды',
  'Чт': 'до четверга', 'Пт': 'до пятницы', 'Сб': 'до субботы', 'Вс': 'до воскресенья',
};

/** Номер дня в неделе, от 0 до 6. Для чужой подписи возвращает −1. */
export const dayIndex = (at: string): number => DAY_ORDER.indexOf(at);

export const isDay = (at: unknown): at is string => typeof at === 'string' && dayIndex(at) !== -1;

/** День через n дней после заданного, по кругу недели. */
export function dayAfter(at: string, n: number): string {
  const i = dayIndex(at);
  if (i === -1) return at;
  const size = DAY_ORDER.length;
  return DAY_ORDER[(((i + n) % size) + size) % size];
}

export const nextDay = (at: string): string => dayAfter(at, 1);

export const onDay = (at: string): string => DAY_ON[at] ?? at;
export const fromDay = (at: string): string => DAY_FROM[at] ?? at;
export const untilDay = (at: string): string => DAY_UNTIL[at] ?? at;
