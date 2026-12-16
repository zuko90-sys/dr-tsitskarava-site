/**
 * Неразрывные пробелы. Число не отрывается от слова после него («30 смен»,
 * «за 4 недели»), короткий предлог или частица — от следующего слова
 * («в 12:00», «не влияет»), тире — от слова перед ним, а промежуток
 * («09:00–15:00») не рвётся на тире.
 */

const NBSP = ' ';

/** Число и слово после него. Предлог после числа («Оценка 5 с комплиментом») держится за своё слово, а не за число. */
const AFTER_NUMBER = /(\d) +(?=«|[а-яё]{3})/gi;
/** Слово из одной-двух букв, перед которым нет буквы, цифры или дефиса: «в», «не», «по», но не «то» в «какой-то». */
const SHORT_WORD = /(?<![а-яёa-z0-9-])([а-яё]{1,2}) +(?=\S)/gi;
/** Тире в середине фразы. */
const BEFORE_DASH = / +(?=[—–] )/g;
/** Тире между числами: «09:00–15:00», «1–2». Соединитель слов запрещает перенос по обе стороны тире. */
const RANGE = /(\d)–(?=\d)/g;
const JOINER = '\u2060';

export function nb(text: string): string {
  return text
    .replace(AFTER_NUMBER, `$1${NBSP}`)
    .replace(SHORT_WORD, `$1${NBSP}`)
    .replace(BEFORE_DASH, NBSP)
    .replace(RANGE, `$1${JOINER}–${JOINER}`);
}

/**
 * Расставить неразрывные пробелы во всём видимом тексте внутри root.
 * Работает по готовой разметке, поэтому охватывает и текст из правил, и текст шаблонов.
 * Поля ввода не трогает: там текст человека.
 */
export function typeset(root: HTMLElement): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('textarea')) continue;
    const text = node.nodeValue ?? '';
    const next = nb(text);
    if (next !== text) node.nodeValue = next;
  }
}
