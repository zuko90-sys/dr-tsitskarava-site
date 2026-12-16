import './ui/styles.css';
import { start } from './ui/app';

/**
 * Манифест для установки на экран «Домой». Собирается на лету, потому что
 * страница — один файл без соседей: start_url должен быть абсолютным, а он
 * разный у копии на сайте, в артефакте и на диске.
 */
function installManifest(): void {
  try {
    // В iframe (артефакт, превью) установка невозможна — и не нужна
    if (window.top !== window) return;
    // Значок нейтральный: кольцо прогресса на тёмно-сером, без знаков и цветов компании
    const ring = 'data:image/svg+xml,' + encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' fill='#2B3640'/>"
      + "<circle cx='32' cy='32' r='16' fill='none' stroke='#5A6873' stroke-width='6'/>"
      + "<path d='M32 16a16 16 0 1 1-16 16' fill='none' stroke='#fff' stroke-width='6' stroke-linecap='round'/></svg>",
    );
    const manifest = {
      name: 'Мотивация курьеров — концепт',
      short_name: 'Концепт',
      lang: 'ru',
      start_url: location.href,
      scope: location.href.replace(/[^/]*$/, ''),
      display: 'standalone',
      background_color: '#E7EEE6',
      theme_color: '#E7EEE6',
      icons: [{ src: ring, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    };
    const blob = new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' });
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = URL.createObjectURL(blob);
    document.head.appendChild(link);
  } catch {
    // Без манифеста страница работает так же — просто без кнопки «Установить»
  }
}

installManifest();

const root = document.getElementById('root');
if (root) start(root);
