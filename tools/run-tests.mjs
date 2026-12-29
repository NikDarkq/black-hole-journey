// node tools/run-tests.mjs [путь к chrome] — набор проверок index.html?test=1 в Chrome без окна и без видеокарты.
// На Windows Chrome с --disable-gpu рисует программным WARP; на других системах рендер другой, и последние знаки могут
// не совпасть с допусками набора. Какой рендер работал, скрипт печатает первой строкой. Код выхода 0 — сошлись все.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TOTAL = 204;   // сколько проверок обязано быть: меньше — набор выполнился не весь
const chrome = process.argv[2] || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const app = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.html')).href;
const tmp = mkdtempSync(join(tmpdir(), 'bhj-'));
const dump = (url) => execFileSync(chrome, ['--headless=new', '--disable-gpu', `--user-data-dir=${join(tmp, 'profile')}`,
  '--virtual-time-budget=45000', '--dump-dom', url], { encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'ignore'] });
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();

try {
  const probe = join(tmp, 'renderer.html');
  writeFileSync(probe, `<p id="r"></p><script>const g = document.createElement('canvas').getContext('webgl2');
document.getElementById('r').textContent = g ? g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL) : 'нет WebGL2';</script>`);
  console.log('Рендер:', text((dump(pathToFileURL(probe).href).match(/<p id="r">([\s\S]*?)<\/p>/) || [])[1] || 'не определён'));

  // Читается только панель проверок: в тексте самой страницы есть комментарии с похожими словами.
  const dom = dump(app + '?test=1'), from = dom.indexOf('<div id="test-panel"');
  const panel = from < 0 ? '' : dom.slice(from, dom.indexOf('<script', from));
  const title = text((panel.match(/<h1>([\s\S]*?)<\/h1>/) || [])[1] || '');
  const rows = [...panel.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)]).filter((td) => td.length === 4);
  const failed = rows.filter((td) => !/class="pass"/.test(td[3][1]));
  for (const td of failed) console.log(`НЕ СОШЛОСЬ: ${text(td[0][2])}\n  ожидалось: ${text(td[1][2])}\n  вышло: ${text(td[2][2])}`);
  console.log(title || 'Панели проверок нет: страница не загрузилась');
  if (rows.length !== TOTAL) console.log(`Проверок ${rows.length} вместо ${TOTAL}`);
  process.exitCode = rows.length === TOTAL && failed.length === 0 ? 0 : 1;
} catch (e) {   // текст ошибки Node содержит полные пути — печатается только код
  console.log('Прогон сорвался:', e.code ?? e.status ?? e.name); process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
