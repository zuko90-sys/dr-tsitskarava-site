/** Русское склонение при числительном: 1 балл, 2 балла, 5 баллов. */
export function plural(n: number, one: string, few: string, many: string): string {
  const whole = Math.abs(Math.trunc(n));
  const m10 = whole % 10;
  const m100 = whole % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

/** «5 смен», «1 смена», «3 смены»: число вместе со словом. */
export const count = (n: number, one: string, few: string, many: string): string =>
  `${n} ${plural(n, one, few, many)}`;

export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const low = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/** Оценка по-русски: 4,97, а не 4.97. */
export const fmtRating = (r: number): string => r.toFixed(2).replace('.', ',');

/** Число с половинкой по-русски: 9,5. */
export const fmtHalf = (n: number): string => String(n).replace('.', ',');

/** Часы словами: «8 часов», «7,5 часа». */
export const fmtHours = (h: number): string =>
  (Number.isInteger(h) ? count(h, 'час', 'часа', 'часов') : `${fmtHalf(h)} часа`);

/**
 * Подставляет числа из правил в текст правила.
 * «{need}» заменяется числом, «{need:смена|смены|смен}» заменяется числом
 * со словом в нужной форме. Так число в тексте не расходится с числом в таблице.
 */
export function fill(template: string, values: Record<string, number>): string {
  return template.replace(/\{(\w+)(?::([^|{}]+)\|([^|{}]+)\|([^|{}]+))?\}/g, (whole, key: string, one?: string, few?: string, many?: string) => {
    const n = values[key];
    if (n === undefined) return whole;
    return one !== undefined && few !== undefined && many !== undefined ? count(n, one, few, many) : String(n);
  });
}

/**
 * Доля в процентах, округлённая вниз до нужного знака.
 * Вниз, чтобы показанное число не дотягивало до порога раньше самой доли:
 * 26 из 29 это 89%, а не 90%.
 */
export function floorPct(part: number, whole: number, digits = 0): number {
  if (whole <= 0) return 0;
  const scale = 10 ** digits;
  return Math.floor((part * 100 * scale) / whole) / scale;
}
