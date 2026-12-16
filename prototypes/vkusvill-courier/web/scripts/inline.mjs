// Складывает сборку Vite в отдельные файлы прототипа:
//   ../app-engine.html          — один самодостаточный файл, открывается двойным
//                                 кликом, пересылается вложением, кладётся на хостинг;
//   ../app-engine.artifact.html — то же без обёртки html/head/body и фавиконки:
//                                 Claude Artifacts добавляет скелет и иконку сами.
// Обе копии закрыты от индексации и ничего не загружают из сети: это проверяется здесь же.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(web, 'dist');
const out = join(dirname(web), 'app-engine.html');
const outArtifact = join(dirname(web), 'app-engine.artifact.html');

if (!existsSync(join(dist, 'index.html'))) {
  throw new Error('dist/index.html не найден — сначала npm run build');
}

let html = readFileSync(join(dist, 'index.html'), 'utf8');
const css = readFileSync(join(dist, 'app.css'), 'utf8');
const js = readFileSync(join(dist, 'app.js'), 'utf8');

// Подстановка только функцией: в строке-замене «$&», «$'» и подобные
// последовательности имеют для String.replace особый смысл, и собранный JS
// на них уже наступал — тег скрипта возвращался на место вместо кода.
html = html
  .replace(/<link rel="stylesheet"[^>]*href="\.\/app\.css"[^>]*>/, () => `<style>\n${css}\n</style>`)
  // data-cfasync="false" выключает Cloudflare Rocket Loader для этого скрипта:
  // иначе оптимизатор может переписать тег, и страница останется без логики.
  .replace(/<script type="module"[^>]*src="\.\/app\.js"[^>]*><\/script>/, () => `<script type="module" data-cfasync="false">\n${js}\n</script>`);

for (const leftover of [/href="\.\/app\.css"/, /src="\.\/app\.js"/]) {
  if (leftover.test(html)) throw new Error(`не удалось встроить ресурс: ${leftover}`);
}

// Страница работает из одного файла без сети: внешних адресов в ней быть не должно.
// Адрес пространства имён SVG ничего не загружает, это часть разметки значков.
const SVG_NS = 'http://www.w3.org/2000/svg';
const external = [...new Set(html.match(/(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'`<>)\\]*/gi) ?? [])]
  .filter((url) => !url.startsWith(SVG_NS));
if (external.length > 0) throw new Error(`в странице остались внешние адреса: ${external.join(', ')}`);
if (!/<meta name="robots" content="noindex, nofollow">/.test(html)) throw new Error('пропала мета noindex');

writeFileSync(out, html, 'utf8');
console.log(`app-engine.html собран, ${Math.round(html.length / 1024)} КБ, внешних адресов нет`);

// ── Артефактная версия: без каркаса документа ──
let art = html;
for (const re of [
  /^\s*<!doctype html>\n/i,
  /^\s*<html lang="ru">\n/im,
  /^\s*<head>\n/im,
  /^\s*<\/head>\n/im,
  /^\s*<body>\n/im,
  /^\s*<\/body>\n/im,
  /^\s*<\/html>\n?/im,
  /^\s*<meta charset[^>]*>\n/im,
  /^\s*<meta name="viewport"[^>]*>\n/im,
  /^\s*<link rel="icon"[^>]*>\n/im, // иконку артефакту задаёт параметр favicon
  // PWA-обвязка — для копии на сайте; артефакт живёт в iframe и не устанавливается
  /^\s*<meta name="(?:theme-color|mobile-web-app-capable|apple-mobile-web-app-[a-z-]+)"[^>]*>\n/gim,
  /^\s*<link rel="apple-touch-icon"[^>]*>\n/im,
]) {
  art = art.replace(re, '');
}
art = art.trimStart();

if (!art.startsWith('<title>')) throw new Error('артефакт: <title> должен остаться первой строкой');
if (/<!doctype|<html|<head>|<body>/i.test(art)) throw new Error('артефакт: обёртка снята не полностью');
if (/apple-touch-icon|theme-color/.test(art)) throw new Error('артефакт: PWA-теги не вырезаны');
// Мета noindex остаётся и в артефактной копии: она тоже лежит в каталоге сайта
if (!/<meta name="robots" content="noindex, nofollow">/.test(art)) throw new Error('артефакт: пропала мета noindex');

writeFileSync(outArtifact, art, 'utf8');
console.log(`app-engine.artifact.html собран, ${Math.round(art.length / 1024)} КБ`);
