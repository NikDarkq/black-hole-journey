// Генератор офлайн-эталона геометрии диска для проверок §8 «диск: …».
//
//     node tools/disk-reference.mjs
//
// Печатает готовый к вставке блок чисел: долю кадра под диском, диапазон
// радиусов, семь опорных пикселей, время вдоль луча в них, задержку Шапиро,
// периоды обращения — и все замеры, которыми обоснованы допуски.
// Запускать ПОСЛЕ любого изменения камеры, наклона, границ кольца или сетки
// пробы — иначе литералы в index.html останутся от прежней геометрии, а
// проверки покраснеют на верной физике.
//
// ЗАЧЕМ ОН НУЖЕН ОТДЕЛЬНОЙ ПРОГРАММОЙ. У геометрии обхода диска нет
// аналитических якорей вроде «β = ½ на ISCO», а проверить её можно лишь тем,
// что шейдер о себе сообщает через отладочные режимы.
//
// С вехи 2.5 вторая реализация обхода в файле ЕСТЬ: traceRayTime в §3 сканирует
// смену знака, интерполирует внутри шага, отсекает по границам кольца и берёт
// первое попадание — всё как шейдер, — и §8 их сверяет. Довод от этого не исчез,
// а стал точнее: это сверка ДВУХ КОПИЙ ОДНОЙ СХЕМЫ. Разойдись они — поймает;
// ошибись обе одинаково — обе зелёные. Независимого хода внутри файла быть и не
// может: CPU обязан повторять шейдер шаг в шаг, иначе сверять нечего. Этот файл
// и есть «извне»: он ищет пересечения ДРУГИМ способом.
//
//   • углы переходов через плоскость диска берутся аналитическими корнями
//     уравнения a·cos φ + b·sin φ = 0, то есть φ = atan2(b, a) + π/2 + kπ,
//     а не сканированием смены знака, как в шейдере;
//   • шаг РК4 доводится ровно до корня, а не интерполируется внутри шага;
//   • счёт в float64 шагом в REFINE раз мельче шейдерного.
//
// Общими с шейдером остаются уравнение геодезики, начальное условие на камере,
// правило адаптивного шага и — с вехи 2.5 — подынтегральная функция времени
// вдоль луча вместе с квадратурой. Они общие по построению: это перенос §3, и
// его охраняет проверка «шейдер: край тени совпадает с эталоном §3», а для
// времени — внешний якорь, задержка Шапиро, которую этот же файл печатает
// замкнутой формой, вовсе без интегрирования. Независима ровно та часть, ради
// которой эталон и написан.
//
// ВСЕ ВХОДНЫЕ ВЕЛИЧИНЫ ЧИТАЮТСЯ ИЗ index.html, а не дублируются здесь. Второй
// набор литералов разошёлся бы с первым при первой же правке, и эталон начал
// бы уверенно считать не ту геометрию. Если разбор не нашёл константу —
// программа останавливается вслух.
//
// РОВНО ТРИ ИСКЛЮЧЕНИЯ, и все сознательные: коэффициенты планковского локуса
// вместе с матрицей sRGB и коэффициентами Rec. 709, кривая тон-маппинга и — с
// вехи 3.5 — формула Планка вместе с суммой световой отдачи живут здесь
// копиями — как и кинематика диска, и по той же причине. Разбирать формулы из
// чужого исходника нечем, а независима тут не сама формула цвета, а геометрия
// вокруг неё; саму формулу закрепляют внешние эталоны проверок §8 (световую
// отдачу — якоря K(T): приближение Wyman–Sloan–Shirley и Рэлей–Джинс).
// Оговорка полностью — у planckLocusXy и у efficacyExact ниже, и правится это
// место вместе с ними. Числовые ВЕЛИЧИНЫ (границы локуса, экспозиция, белая
// точка, допуски, постоянные СИ) исключением не являются: они читаются из
// index.html, как и всё остальное. Столбцы x̄, ȳ и z̄ читаются не оттуда, а из
// первоисточника CSV; ȳ сверяется с копией в index.html значение в значение.

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(join(ROOT, 'index.html'), 'utf8');

// ---------------------------------------------------------------- разбор §1

const resolved = new Map();

// Правая часть объявления `const ИМЯ = … ;` либо поля `ИМЯ: … ,` внутри PHYS.
function rawValue(name) {
  const asConst = SOURCE.match(new RegExp(`\\bconst ${name.replace('.', '\\.')} = ([^;]+);`));
  if (asConst) return asConst[1];
  const field = name.split('.').pop();
  const asField = SOURCE.match(new RegExp(`^\\s{2}${field}: ([^,]+),`, 'm'));
  if (asField) return asField[1];
  throw new Error(`в index.html не найдена константа ${name}`);
}

// Значение с подстановкой уже разобранных имён. Вычисляется только чистая
// арифметика: всё, что содержит хоть один посторонний символ, отвергается —
// программа читает исходник приложения, и молча исполнять оттуда что попало
// она не должна.
function num(name) {
  if (resolved.has(name)) return resolved.get(name);
  let expr = rawValue(name).trim();
  // Длинные имена подставляются раньше коротких, и только целиком: иначе RS
  // съел бы хвост ISCO_OVER_RS и выражение перестало бы разбираться.
  //
  // ОБРАТНЫЕ СЛЭШИ ЗДЕСЬ УДВОЕНЫ НАМЕРЕННО. Регулярное выражение собирается из
  // строки, а в строковом литерале `\w` — это просто буква w: выражение
  // `(?<![\w.])RS(?![\w])` вырождалось в `(?<![w.])RS(?![w])` и ловило RS
  // ВНУТРИ длинных имён, потому что `_` не буква w. Обещание «только целиком»
  // строкой выше держится ровно на этих слэшах. Стреляло бы это при первом же
  // выражении, ссылающемся на имя, которое ещё не разобрано, — например на
  // CAMERA_ORBIT_RS: от него осталось бы CAMERA_ORBIT_(1). Точка в имени поля
  // PHYS.ISCO_OVER_RS экранируется по той же причине: неэкранированная она
  // совпала бы с любым символом.
  for (const known of [...resolved.keys()].sort((a, b) => b.length - a.length)) {
    const token = known.replace(/[.]/g, '\\.');
    expr = expr.replace(new RegExp(`(?<![\\w.])${token}(?![\\w])`, 'g'), `(${resolved.get(known)})`);
  }
  if (!/^[\d\s.+\-*/()e]+$/i.test(expr)) {
    throw new Error(`значение ${name} = «${expr}» не сводится к арифметике; разбор нужно поправить`);
  }
  const value = Function(`"use strict"; return (${expr});`)();
  if (!Number.isFinite(value)) throw new Error(`значение ${name} нечисловое: ${value}`);
  resolved.set(name, value);
  return value;
}

// Порядок важен: каждое следующее выражение может ссылаться на предыдущие.
const RS = num('RS');
const U_HORIZON = num('U_HORIZON');
const U_ESCAPE = num('U_ESCAPE');
const STEP_BASE = num('SHADER_STEP_BASE');
const ADAPT_REF = num('SHADER_ADAPT_REF');
const U_OVERSHOOT_MAX = num('U_OVERSHOOT_MAX');   // веха 4б: зажим перелёта (SHADER_ADAPT_MIN снята)
const MAX_STEPS = num('SHADER_MAX_STEPS');
const ISCO = num('PHYS.ISCO_OVER_RS');
resolved.set('PHYS.ISCO_OVER_RS', ISCO);
const R_IN = num('DISK_R_IN_OVER_RS');
const R_OUT = num('DISK_R_OUT_OVER_RS');
const R_PEAK = num('DISK_T_PEAK_RADIUS_OVER_RS');
const INC_DEG = num('DISK_INCLINATION_DEG');
num('SHIP_START_RS');                    // CAMERA_ORBIT_RS в §5 присвоен из него
const CAM_R = num('CAMERA_ORBIT_RS');
const W = num('DISK_PROBE_WIDTH');
const H = num('DISK_PROBE_HEIGHT');
const HALF_FOV_DEG = num('DISK_PROBE_HALF_FOV_DEG');
const BAND = num('DISK_BEAMING_BAND_RS');
// Допуск проверки опорных пикселей — читается отсюда же, а не задаётся вторым
// литералом: генератор обязан ручаться, что выбранные им пиксели шейдер сумеет
// повторить в пределах ТОГО ЖЕ допуска, под которым они лягут в §8.
const ANCHOR_TOL = num('DISK_ANCHOR_TOL');

// ---- величины для эталона времени вдоль луча (веха 2.5, задача 1) ----
const SHAPIRO_R_START = num('SHAPIRO_R_START');
const SHAPIRO_R_PERI = num('SHAPIRO_R_PERICENTER');
const SHAPIRO_TOL = num('SHAPIRO_TOL');
const TIME_ANCHOR_TOL = num('TIME_ANCHOR_TOL');
const TIME_LONG_STEP_DU = num('TIME_LONG_STEP_DU');   // порог длинного шага (правило 4б, timeStep4b)
const TIME_CONVERGENCE_TOL = num('TIME_CONVERGENCE_TOL');
const TIME_COMPRESSION = num('TIME_COMPRESSION_FACTOR');

// ---- величины для эталона яркости и цвета (задача 5) ----
// Math.PI подставляется как обычное известное имя: без него не разбирается
// размерный множитель профиля, а второй копией писать π здесь нельзя — эталон
// обязан читать ровно то, чем считает приложение.
resolved.set('Math.PI', Math.PI);
// Цепочка до DISK_T4_PREFACTOR_K4: каждое имя обязано быть разобрано раньше,
// чем на него сошлётся следующее выражение.
num('G'); num('C'); num('M_SUN'); num('SGR_A_MASS_SOLAR'); num('M'); num('GM'); num('R_S');
num('JULIAN_YEAR_SECONDS'); num('DISK_ACCRETION_SOLAR_PER_YEAR'); num('DISK_ACCRETION_KG_PER_S');
const RS_OVER_C = num('PHYS.RS_OVER_C');
const SIGMA = num('STEFAN_BOLTZMANN');
const T4_PREFACTOR = num('DISK_T4_PREFACTOR_K4');
const LUMINANCE_UNIT = num('LUMINANCE_UNIT');
const T_LOCUS_MIN = num('PLANCK_LOCUS_T_MIN');
const T_LOCUS_MAX = num('PLANCK_LOCUS_T_MAX');
const PEAK_LUMINANCE = num('DISK_PEAK_LUMINANCE');
const EXPOSURE = num('EXPOSURE_AT_START');
// Экранный пик, на который садится верхняя грань после экспозиции (строка §8
// «экспозиция: пик кадра…»). Нужен, чтобы вывести экспозицию заново по её
// критерию, а не переписать число 5.37 из комментария.
const SCREEN_PEAK_EXPECTED = num('SCREEN_PEAK_EXPECTED');
const WHITE_POINT = num('TONEMAP_WHITE_POINT');
const COLOR_TOL = num('DISK_COLOR_TOL');

// ---- кривая видности: первоисточник и копия в index.html (веха 3.5) ----
//
// ПЕРВОИСТОЧНИК ЧИТАЕТСЯ ЗДЕСЬ, А НЕ КОПИЯ: копия в index.html сверяется с ним
// значение в значение, а сам файл — с MD5, опубликованным CIE. Набор §8
// генератор не запускает, поэтому эти два гейта — единственное место, где
// копия встречается с первоисточником. Рецепты пробоев — в
// docs/milestone-3.5-measurements.md.
const CIE_CSV_MD5 = '17cca777db64b17170f06f67ce9d3ab7';
const cieBytes = readFileSync(join(ROOT, 'tools', 'data', 'CIE_xyz_1931_2deg.csv'));
const cieMd5 = createHash('md5').update(cieBytes).digest('hex');
if (cieMd5 !== CIE_CSV_MD5) {
  throw new Error(`tools/data/CIE_xyz_1931_2deg.csv: MD5 ${cieMd5}, опубликовано CIE ${CIE_CSV_MD5}.
Эталон НЕ выдан: первоисточник ȳ — не тот файл, что опубликован.`);
}
const YBAR_FIRST_NM = num('CIE_1931_YBAR_FIRST_NM');
const YBAR_STEP_NM = num('CIE_1931_YBAR_STEP_NM');
const cieRows = cieBytes.toString('utf8').trim().split(/\r?\n/).map((l) => l.split(',').map(Number));
const YBAR = cieRows.map((row) => row[2]);
const copyMatch = SOURCE.match(/const CIE_1931_YBAR = \[([^\]]*)\];/);
const ybarCopy = copyMatch ? copyMatch[1].split(',').map((s) => s.trim()).filter((s) => s !== '').map(Number) : [];
// ГЕЙТ, КОТОРЫЙ САМ НЕ УМЕЕТ КРАСНЕТЬ, — не гейт: пустой разбор обеих сторон
// дал бы равенство двух пустых списков (урок гейта B вехи 2.5).
if (YBAR.length === 0 || ybarCopy.length === 0) {
  throw new Error(`столбец ȳ не разобрался: CSV ${YBAR.length} значений, index.html ${ybarCopy.length}.
Эталон НЕ выдан: сверка копии выродилась бы в сравнение пустых списков.`);
}
const gridBroken = cieRows.findIndex((row, i) => row[0] !== YBAR_FIRST_NM + i * YBAR_STEP_NM);
const copyBroken = ybarCopy.length !== YBAR.length ? 0 : ybarCopy.findIndex((v, i) => v !== YBAR[i]);
if (gridBroken >= 0 || copyBroken >= 0 || ybarCopy.length !== YBAR.length) {
  throw new Error(`копия ȳ в index.html разошлась с первоисточником: длины ${ybarCopy.length} и ${YBAR.length}, `
    + `сетка длин волн ломается на строке ${gridBroken}, первое расхождение значения — индекс ${copyBroken}.
Эталон НЕ выдан: приложение считало бы яркость не по стандарту CIE.`);
}
const CMF = [1, 2, 3].map((column) => cieRows.map((row) => row[column]));   // x̄, ȳ, z̄ — цветности (веха 4б, задача 5а)

const PLANCK_H_SI = num('PLANCK_H');
const BOLTZMANN_SI = num('BOLTZMANN_K');
const EFFICACY_MAX = num('LUMINOUS_EFFICACY_MAX');
const C_SI = num('C');

// Световая отдача ТОЧНОЙ СУММОЙ по первоисточнику, а не по узлам index.html.
// Приложение читает узлы, эталон — сумму: расхождение узлов с суммой входит в
// сверку опорных пикселей, а не прячется в общем коде. Формула Планка и сумма —
// копии §3, исключение того же рода, что локус и кривая сжатия (шапка файла).
// Отсечки большого показателя здесь нет — как и в §3: самый большой показатель
// во всём дереве 79.9 (360 нм при 500 K) при переполнении expm1 на 709.8.
function planckLambda(lambdaM, T) {
  const x = PLANCK_H_SI * C_SI / (lambdaM * BOLTZMANN_SI * T);
  return 2 * PLANCK_H_SI * C_SI * C_SI / lambdaM ** 5 / Math.expm1(x);
}
function efficacyExact(T) {
  let sum = 0;
  for (let i = 0; i < YBAR.length; i++) sum += planckLambda((YBAR_FIRST_NM + i * YBAR_STEP_NM) * 1e-9, T) * YBAR[i];
  return EFFICACY_MAX * sum * YBAR_STEP_NM * 1e-9 / (SIGMA * T ** 4 / Math.PI);
}
// Видимая яркость чёрного тела в СИ, кд/м², — та же пара, что luminance в §3.
// Нужна печати там, где раньше стояла четвёртая степень множителя.
const visibleLum = (T) => efficacyExact(T) * SIGMA * T ** 4 / Math.PI;

// ---- яркость выше 1e6 K и цветность выше 25 000 K (веха 4б, задача 5а) ----
//
// XYZ чёрного тела суммой по CSV с шагом 1 нм — эталон обеих величин. T = ∞ — предел
// цветности, закон Рэлея–Джинса B ∝ λ⁻⁴ (масштаб там не нужен: x и y — отношения).
function cieXyz(T) {
  const sum = [0, 0, 0];
  for (let i = 0; i < YBAR.length; i++) {
    const lm = (YBAR_FIRST_NM + i * YBAR_STEP_NM) * 1e-9;
    const b = T === Infinity ? lm ** -4 : planckLambda(lm, T);
    for (let j = 0; j < 3; j++) sum[j] += b * CMF[j][i];
  }
  return sum.map((v) => EFFICACY_MAX * v * YBAR_STEP_NM * 1e-9);
}
function planckChromaticitySum(T) {
  const [X, Y, Z] = cieXyz(T);
  return [X / (X + Y + Z), Y / (X + Y + Z)];
}
// Хвост Рэлея–Джинса с двумя поправками, Y(T) = A·T − B + C/T:
// 1/(eˣ − 1) = 1/x − 1/2 + x/12 − O(x³), x = hc/λkT.
const HC_OVER_K = PLANCK_H_SI * C_SI / BOLTZMANN_SI;
const yMoment = (p) => YBAR.reduce((acc, v, i) => acc + v / ((YBAR_FIRST_NM + i * YBAR_STEP_NM) * 1e-9) ** p, 0) * YBAR_STEP_NM * 1e-9;
const LUMINANCE_RJ = [yMoment(4), HC_OVER_K / 2 * yMoment(5), HC_OVER_K ** 2 / 12 * yMoment(6)].map((v) => EFFICACY_MAX * 2 * C_SI * BOLTZMANN_SI * v);
const rjValue = ([a, b, c], T) => a * T - b + c / T;

// ГЕЙТ ЯРКОСТИ. Литералы index.html — вывод отсюда десятью знаками, и разложение с НИМИ
// держит отн. ошибку не выше LUMINANCE_RJ_GATE против суммы на [LUMINOUS_EFFICACY_T_MAX_K,
// 1e14 K]: 2.13e9 (наибольший множитель на краю тени) × 50 000 K (верх класса O) = 1.07e14.
const LUMINANCE_RJ_GATE = 1e-6;
const T_HOT = num('LUMINOUS_EFFICACY_T_MAX_K');
const T_HOT_TOP = 1e14;
const LUMINANCE_RJ_NAMES = ['BLACKBODY_LUMINANCE_RJ_A', 'BLACKBODY_LUMINANCE_RJ_B', 'BLACKBODY_LUMINANCE_RJ_C'];
const luminanceRjCopy = LUMINANCE_RJ_NAMES.map(num);
const luminanceRjPrinted = LUMINANCE_RJ.map((v) => v.toExponential(9));
const luminanceRjBroken = LUMINANCE_RJ_NAMES.filter((name, i) => luminanceRjCopy[i] !== Number(luminanceRjPrinted[i]));
if (luminanceRjBroken.length) {
  throw new Error(`разложение яркости: ${luminanceRjBroken.map((n) => `${n} = ${num(n)}, вывод ${luminanceRjPrinted[LUMINANCE_RJ_NAMES.indexOf(n)]}`).join('; ')}.
Эталон НЕ выдан: яркость выше ${T_HOT} K считалась бы не тем разложением.`);
}
const HOT_GRID = 400;   // узлов по ln T на [T_HOT, T_HOT_TOP]: ошибка там монотонна, худшее — у нижнего края
const hotGrid = Array.from({ length: HOT_GRID + 1 }, (_, i) => T_HOT * (T_HOT_TOP / T_HOT) ** (i / HOT_GRID));
let luminanceRjWorst = { err: 0, T: NaN };
for (const T of hotGrid) {
  const err = Math.abs(rjValue(luminanceRjCopy, T) / cieXyz(T)[1] - 1);
  if (!(err <= luminanceRjWorst.err)) luminanceRjWorst = { err, T };
}
if (!(luminanceRjWorst.err <= LUMINANCE_RJ_GATE)) {
  throw new Error(`разложение яркости: худшее ${luminanceRjWorst.err.toExponential(3)} отн. при ${luminanceRjWorst.T.toExponential(3)} K, гейт ${LUMINANCE_RJ_GATE}.
Эталон НЕ выдан.`);
}

// ---- звёзды: спектральные классы из Bright Star Catalogue (веха 4а, задача 4) ----
//
// ПЕРВОИСТОЧНИК ЧИТАЕТСЯ ЗДЕСЬ, А КОПИЯ — СЧЁТ STAR_CLASS_CATALOG_COUNTS в
// index.html: приложение каталога не читает (по file:// локальный файл ему
// недоступен). Гейты те же по устройству, что у ȳ выше, и по той же причине
// единственные: набор §8 генератор не запускает. Рецепты пробоев — в отчёте
// задачи 4 вехи 4а.
//   • каталог и ReadMe — с MD5, записанными при скачивании (спека вехи 4а,
//     раздел «Данные»);
//   • положения колонок Vmag и SpType — ИЗ ReadMe, а не из головы: он и есть
//     единственное, чем подтверждается, что 103–107 — видимая величина;
//   • правило разбора класса — на примерах из самого каталога, по одному на
//     каждую форму записи, что в нём встречается;
//   • счёт по классам — число в число с копией в index.html.
const BSC5_FILES = [
  ['BSC5_catalog.dat', 'bdb7b7c1479cfde8bf63e3d05c05cf6c'],
  ['BSC5_ReadMe.txt', '8d665f11fe6ce59e65ce2a74b15b2a38'],
];
const bscBytes = {};
for (const [file, published] of BSC5_FILES) {
  bscBytes[file] = readFileSync(join(ROOT, 'tools', 'data', file));
  const got = createHash('md5').update(bscBytes[file]).digest('hex');
  if (got !== published) {
    throw new Error(`tools/data/${file}: MD5 ${got}, записано при скачивании ${published}.
Эталон НЕ выдан: каталог звёзд — не тот файл, что опубликован VizieR (V/50).`);
  }
}
const bscReadme = bscBytes['BSC5_ReadMe.txt'].toString('latin1');
// Строка раздела «Byte-by-byte Description» вида « 103-107  F5.2   mag     Vmag …»:
// первый и последний байт поля, формат, единица, имя. Нумерация в ReadMe с единицы.
function bscColumns(label) {
  const m = bscReadme.match(new RegExp(`^\\s*(\\d+)-\\s*(\\d+)\\s+\\S+\\s+\\S+\\s+${label}\\s`, 'm'));
  if (!m) throw new Error(`в BSC5_ReadMe.txt нет поля ${label}. Эталон НЕ выдан.`);
  return [Number(m[1]) - 1, Number(m[2])];
}
const BSC_VMAG = bscColumns('Vmag');
const BSC_SPTYPE = bscColumns('SpType');

// ПРАВИЛО РАЗБОРА КЛАССА. SpType записан в системе Моргана–Кинана, но у части
// звёзд — в старой маунт-вилсоновской нотации: строчный префикс класса
// светимости перед буквой класса (g — гигант, d — карлик, sd — субкарлик, sg —
// субгигант, c — сверхгигант), иногда с двоеточием неуверенности («g:G9»).
// Префикс пропускается, класс — первая заглавная буква за ним. OBAFGKM — классы
// таблицы index.html; прочие заглавные (C, N, S, W) — «прочие»; нет заглавной —
// «не разобрано». Порядок внутри альтернации НЕ несущий: ни одна однобуквенная
// альтернатива не начинается с «s», так что sd и sg не с кем путать (замер раунда
// правок 1 задачи 4 вехи 4а: переставленная (?:g|d|c|sd|sg) даёт те же классы на
// всех 13 примерах и на всех 9110 записях каталога; положительный контроль — без
// sd и sg — расходится на 6 записях).
const SPTYPE_RULE = /^\s*(?:sd|sg|g|d|c)?:?([A-Z])/;
const STAR_CLASS_TABLE_TEXT = SOURCE.match(/const STAR_CLASS_TEMPERATURES = \[([\s\S]*?)\];/);
const STAR_CLASS_LETTERS = STAR_CLASS_TABLE_TEXT
  ? [...STAR_CLASS_TABLE_TEXT[1].matchAll(/\['([A-Z])',\s*(\d+),\s*(\d+)\]/g)].map((m) => m[1]) : [];
const STAR_CLASS_TEMPS = STAR_CLASS_TABLE_TEXT
  ? [...STAR_CLASS_TABLE_TEXT[1].matchAll(/\['([A-Z])',\s*(\d+),\s*(\d+)\]/g)].map((m) => [Number(m[2]), Number(m[3])]) : [];
if (STAR_CLASS_LETTERS.length === 0) {
  throw new Error('таблица STAR_CLASS_TEMPERATURES в index.html не разобралась. Эталон НЕ выдан.');
}
function spectralClass(spType) {
  const m = spType.match(SPTYPE_RULE);
  if (!m) return null;
  return STAR_CLASS_LETTERS.includes(m[1]) ? m[1] : 'прочие';
}
// По примеру на каждую форму записи, встреченную в каталоге (номер HR — там же).
const SPTYPE_RULE_EXAMPLES = [
  ['K0IIIbCN-0.5', 'K'],  // HR 3, современная запись
  ['gG9', 'G'],           // HR 2, префикс гиганта
  ['g:G9', 'G'],          // HR 2277, префикс с двоеточием
  ['dF6', 'F'],           // HR 158
  ['d:F2', 'F'],          // HR 3106
  ['sgG6', 'G'],          // HR 312, двубуквенный префикс
  ['cK2', 'K'],           // HR 3123
  ['sdBe+gM3+Q', 'B'],    // HR 5958, двубуквенный префикс перед B
  ['C6II', 'прочие'],     // HR 423, углеродная
  ['WC8+O9I', 'прочие'],  // HR 3207, Вольфа–Райе
  ['S3+/2-', 'прочие'],   // HR 363
  ['N0:', 'прочие'],      // HR 4153
  ['pec', null],          // HR 4210, единственная неразобранная ярче предела
];
const ruleBroken = SPTYPE_RULE_EXAMPLES.filter(([s, want]) => spectralClass(s) !== want);
if (ruleBroken.length) {
  throw new Error(`правило разбора класса разошлось с примерами: ${ruleBroken.map(([s, want]) =>
    `«${s}» → ${spectralClass(s)} вместо ${want}`).join('; ')}. Эталон НЕ выдан.`);
}
const VMAG_LIMIT = num('STAR_CATALOG_VMAG_LIMIT');
const starClassCounts = Object.fromEntries([...STAR_CLASS_LETTERS, 'прочие'].map((c) => [c, 0]));
// Величины V по классам — для копии STAR_CATALOG_VMAG (веха 4а, решение владельца
// 2026-09-28: блеск звезды — из её величины). Прочие — в последний класс, как и
// в счёте накопленных долей §3.
const starClassVmag = Object.fromEntries(STAR_CLASS_LETTERS.map((c) => [c, []]));
const starCatalogTally = { records: 0, noVmag: 0, fainter: 0, unparsed: [] };
for (const line of bscBytes['BSC5_catalog.dat'].toString('latin1').split('\n')) {
  if (line.length === 0) continue;
  starCatalogTally.records++;
  const vText = line.slice(...BSC_VMAG).trim();
  if (vText === '') { starCatalogTally.noVmag++; continue; }
  if (Number(vText) > VMAG_LIMIT) { starCatalogTally.fainter++; continue; }
  const sp = line.slice(...BSC_SPTYPE);
  const cls = spectralClass(sp);
  if (cls === null) { starCatalogTally.unparsed.push(`HR ${line.slice(0, 4).trim()} «${sp.trim()}»`); continue; }
  starClassCounts[cls]++;
  starClassVmag[cls === 'прочие' ? STAR_CLASS_LETTERS.at(-1) : cls].push(Number(vText));
}
const starCountsCopy = numArray('STAR_CLASS_CATALOG_COUNTS');
const starOtherCopy = num('STAR_CLASS_OTHER_COUNT');
const starCountsCatalog = STAR_CLASS_LETTERS.map((c) => starClassCounts[c]);
const starCountsTotal = starCountsCatalog.reduce((a, b) => a + b, 0) + starClassCounts['прочие'];
// Пустой разбор обеих сторон дал бы равенство двух пустых списков — поэтому
// сначала «разобралось ли вообще», потом сверка.
if (starCountsTotal === 0 || starCountsCopy.length !== STAR_CLASS_LETTERS.length
    || starCountsCopy.some((n, i) => n !== starCountsCatalog[i]) || starOtherCopy !== starClassCounts['прочие']) {
  throw new Error(`счёт классов в index.html разошёлся с каталогом: копия [${starCountsCopy.join(', ')}] + прочие `
    + `${starOtherCopy}, каталог [${starCountsCatalog.join(', ')}] + прочие ${starClassCounts['прочие']} `
    + `(классы ${STAR_CLASS_LETTERS.join('')}, звёзд ярче ${VMAG_LIMIT}^m: ${starCountsTotal}).
Эталон НЕ выдан: небо рисовало бы не то распределение, что у видимых глазом звёзд.`);
}
// Копия величин: класс за классом в порядке таблицы, внутри класса по
// возрастанию V — ровно так её читает шейдер (индекс записи каталога даёт и
// класс, и величину, §4 starCatalogIndex). Сверка ЗНАЧЕНИЕ В ЗНАЧЕНИЕ, после
// проверки, что обе стороны не пусты.
const starVmagCatalog = STAR_CLASS_LETTERS.flatMap((c) => starClassVmag[c].slice().sort((a, b) => a - b));
const starVmagCopy = numArray('STAR_CATALOG_VMAG');
const starVmagBroken = starVmagCopy.length !== starVmagCatalog.length ? 0
  : starVmagCopy.findIndex((v, i) => v !== starVmagCatalog[i]);
if (starVmagCatalog.length === 0 || starVmagCopy.length !== starVmagCatalog.length || starVmagBroken >= 0) {
  throw new Error(`копия величин STAR_CATALOG_VMAG разошлась с каталогом: длины ${starVmagCopy.length} и `
    + `${starVmagCatalog.length}, первое расхождение — индекс ${starVmagBroken}`
    + `${starVmagBroken >= 0 ? ` (${starVmagCopy[starVmagBroken]} против ${starVmagCatalog[starVmagBroken]})` : ''}.
Эталон НЕ выдан: блеск звёзд неба не совпал бы с каталожным.`);
}

// ---- величины для эталона турбулентности (веха 2.5, задача 2) ----
const TURB_AMPLITUDE = num('TURBULENCE_AMPLITUDE');
const TURB_OCTAVES = num('TURBULENCE_OCTAVES');
const TURB_BASE_SCALE = num('TURBULENCE_BASE_SCALE_RS');
const TURB_TURNOVERS = num('TURBULENCE_EDDY_TURNOVERS');
const TURB_DECORR = num('TURBULENCE_OCTAVE_DECORRELATION');
const NOISE_BIAS = num('NOISE_LATTICE_BIAS');
// Часы, на которых §8 снимает пробу турбулентности, — НОЛЬ, и это выбор, а не
// умолчание: при нулевых часах цветной кадр пробы уже снят проверкой цвета
// опорных пикселей, и включённой турбулентности хватает одного лишнего кадра
// вместо двух. Вырождения тут нет, в отличие от пробы времени: tEmit = −tRay
// лежит между −52 и −25 r_s/c, снос Ω·tEmit доходит до 3.6 рад, и узор
// повёрнут более чем на пол-оборота. Что униформа часов доходит до шейдера,
// держит своя строка §8 — сигнал 200 %.
const TURB_PROBE_SIM_TIME = 0;
// Сдвиг часов двухчасовой пробы §8. Читается из index.html — разброс по Δt
// генератор печатает целиком, а подробности — только для выбранного.
const SWIRL_DT = num('TURBULENCE_DRIFT_DT');
// Допуски проверок турбулентности — читаются отсюда же, чтобы генератор мог
// ручаться за годность того, что печатает, а не только напечатать.
const TURB_RATIO_TOL = num('TURBULENCE_RATIO_TOL');
const AZIMUTH_TOL = num('DISK_AZIMUTH_TOL');
const TURB_HUE_MIN = num('TURBULENCE_HUE_MIN');
const TURB_DRIFT_TOL = num('TURBULENCE_DRIFT_TOL');

// ---- величины для эталона горячих пятен (веха 2.5, задача 3) ----
//
// Радиусы приходят массивом, поэтому разбирает их отдельная функция: num()
// сводит правую часть объявления к ОДНОМУ числу и на «[3.4, 4.0, 5.2]»
// справедливо отказывается. Ограничение на содержимое то же — чистая
// арифметика поэлементно, ничего постороннего из чужого исходника не
// исполняется.
function numArray(name) {
  const raw = rawValue(name).trim();
  const inner = raw.match(/^\[([^\]]*)\]$/);
  if (!inner) throw new Error(`значение ${name} = «${raw}» не похоже на массив чисел`);
  return inner[1].split(',').map((part) => {
    const item = part.trim();
    if (!/^[\d\s.+\-*/()e]+$/i.test(item)) {
      throw new Error(`элемент «${item}» массива ${name} не сводится к арифметике`);
    }
    const value = Function(`"use strict"; return (${item});`)();
    if (!Number.isFinite(value)) throw new Error(`элемент «${item}» массива ${name} нечисловой`);
    return value;
  });
}

// ФОРМА таблицы литерала — длины строк по порядку. Берётся ИЗ ТЕКСТА, поэтому
// одинаково применима и к тому, что стоит в index.html, и к тому, что печатает
// этот файл. В этом весь смысл: сверять надо две стороны, а не сторону с
// рукописным числом.
//
// Внутренние скобки матчатся именно как внутренние: шаблон не пускает внутрь
// себя ещё одну открывающую скобку, поэтому внешняя пара таблицы в список не
// попадает.
const tableShape = (text) => [...text.matchAll(/\[([^[\]]*)\]/g)]
  .map((m) => m[1].split(',').length);

const HOT_RADII = numArray('HOTSPOT_RADII_OVER_RS');
const HOT_BOOST = num('HOTSPOT_TEMPERATURE_BOOST');
const HOT_SIGMA = num('HOTSPOT_SIGMA_RS');
const HOT_TURNS = num('HOTSPOT_LIFETIME_TURNS');
const HOT_RISE = num('HOTSPOT_RISE_FRACTION');
const HOT_SALT_AZIMUTH = num('HOTSPOT_SALT_AZIMUTH');
const HOT_SALT_BIRTH = num('HOTSPOT_SALT_BIRTH');
// Времена, на которых печатается положение вспышек. Ноль — то состояние, с
// которого стартует приложение; отрицательное — запаздывающее время при часах
// на нуле (tEmit = −tRay лежит между −52 и −25); третье уводит на десятки
// поколений вперёд, чтобы арифметика перерождения проверялась не только рядом
// с нулём.
const HOT_STATE_TIMES = [0, -40, 500];
// Допуски и пороги проверок §8 — читаются отсюда же, чтобы генератор мог
// ручаться за годность того, что печатает, а не только напечатать.
const HOT_PURITY_LIVE_MIN = num('HOTSPOT_PURITY_LIVE_MIN');
const HOT_PURITY_FAR_MAX = num('HOTSPOT_PURITY_FAR_MAX');
const HOT_BEAM_RATIO_TOL = num('HOTSPOT_BEAMING_RATIO_TOL');
const HOT_BEAM_Q_TOL = num('HOTSPOT_BEAMING_Q_TOL');

// ---- величины для эталона свечения (веха 2.5, задача 4) ----
const BLOOM_THRESHOLD = num('BLOOM_THRESHOLD');
const BLOOM_STRENGTH = num('BLOOM_STRENGTH');
const BLOOM_SIGMA_FRAC = numArray('BLOOM_SIGMA_FRAC');
const BLOOM_WEIGHTS = numArray('BLOOM_WEIGHTS');
const BLOOM_RADIUS_SIGMAS = num('BLOOM_RADIUS_SIGMAS');
const BLOOM_MAX_RADIUS = num('BLOOM_MAX_RADIUS_PX');
const BLOOM_PROBE_SIZE = num('BLOOM_PROBE_SIZE');
// Заливка пробы §8 — ТРИ РАЗНЫХ числа по каналам; литерал ореола стоит на
// красном, поэтому индекс 0 берётся везде, где речь про ореол.
const BLOOM_PROBE_FILL = numArray('BLOOM_PROBE_FILL');
const BLOOM_HALO_TOL = num('BLOOM_HALO_TOL');
const BLOOM_HALO_TOL_FLOAT = num('BLOOM_HALO_TOL_FLOAT');
const BLOOM_SUM_TOL = num('BLOOM_SUM_TOL');

// Пиксельная ширина i-й гауссианы и радиус её усечения. Правило то же, что у
// bloomSigmaPx/bloomRadiusPx в §5, но написано здесь ЗАНОВО и считается в
// double: сверять шейдер с ним же самим смысла нет, а долю высоты и число σ
// обе стороны читают из одного места — §1.
const bloomSigmaPx = (i, height) => BLOOM_SIGMA_FRAC[i] * height;
const bloomRadiusPx = (sigma) =>
  Math.min(BLOOM_MAX_RADIUS, Math.max(1, Math.ceil(BLOOM_RADIUS_SIGMAS * sigma)));

// Одномерное ядро гауссианы: отсчёты от −R до R, УСЕЧЁННЫЕ и перенормированные
// на собственную сумму. Перенормировка — не поправка на глазок: без неё
// оборванный хвост уносил бы часть энергии на каждом из двух проходов.
function bloomTaps1D(sigma, radius) {
  const w = [];
  for (let d = -radius; d <= radius; d++) w.push(Math.exp(-0.5 * d * d / (sigma * sigma)));
  const s = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / s);
}

// Двумерное ядро: СУММА разделимых слагаемых Σ w_i·g_i(x)·g_i(y), а не
// произведение общей одномерной суммы на себя. Разница — крест вместо ореола,
// см. bloomKernelCross ниже.
//
// Параметр lever позволяет посчитать то же ядро при уехавших σ: он нужен
// таблице сигналов порч, и производственное значение получается при
// sigmaScale = 1, drop = −1.
function bloomKernel2D(height, dx, dy, { sigmaScale = 1, drop = -1 } = {}) {
  let acc = 0, wsum = 0;
  for (let i = 0; i < BLOOM_SIGMA_FRAC.length; i++) {
    const w = i === drop ? 0 : BLOOM_WEIGHTS[i];
    wsum += w;
    if (w === 0) continue;
    const sigma = bloomSigmaPx(i, height) * sigmaScale;
    const R = bloomRadiusPx(sigma);
    const g = bloomTaps1D(sigma, R);
    const gx = Math.abs(dx) <= R ? g[dx + R] : 0;
    const gy = Math.abs(dy) <= R ? g[dy + R] : 0;
    acc += w * gx * gy;
  }
  return acc / wsum;
}

// Подмена «один общий одномерный профиль, применённый по обеим осям». Именно
// она получилась бы, если свернуть три горизонтальных прохода в один: выходит
// Σ_i Σ_j w_i w_j g_i(x) g_j(y), у которого узкое по одной оси умножено на
// широкое по другой, и вокруг блика встаёт крест.
function bloomKernelCross(height, dx, dy) {
  const wsum = BLOOM_WEIGHTS.reduce((a, b) => a + b, 0);
  const p = (d) => {
    let acc = 0;
    for (let i = 0; i < BLOOM_SIGMA_FRAC.length; i++) {
      const sigma = bloomSigmaPx(i, height);
      const R = bloomRadiusPx(sigma);
      const g = bloomTaps1D(sigma, R);
      acc += BLOOM_WEIGHTS[i] * (Math.abs(d) <= R ? g[d + R] : 0);
    }
    return acc / wsum;
  };
  return p(dx) * p(dy);
}

// Смещения опорных точек ореола. Выбраны не наугад, и каждое отвечает за своё:
// (1,0) и (0,1) — обе оси разом; (2,0), (4,0), (6,0) — спад по одной оси, то
// есть сами σ; (0,2) и (0,4) — то же по второй, чтобы пропавший вертикальный
// проход не прошёл молча; (3,3) — единственная точка вне осей. Что диагональ
// даёт и чего не даёт, печатается ниже вместе с сигналами порч: подмену
// «профиль дважды» осевые точки ловят сильнее неё.
const BLOOM_HALO_OFFSETS = [[1, 0], [0, 1], [2, 0], [0, 2], [4, 0], [0, 4], [6, 0], [3, 3]];
// Надпороговая часть импульса пробы §8.
const bloomProbeH = BLOOM_PROBE_FILL[0] - BLOOM_THRESHOLD;
// Значение пикселя ореола: сила ОСТАЁТСЯ в ответе множителем и не сокращается.
const bloomHaloValue = (dx, dy, opts) =>
  BLOOM_STRENGTH * bloomKernel2D(BLOOM_PROBE_SIZE, dx, dy, opts) * bloomProbeH;
const bloomHalo = BLOOM_HALO_OFFSETS.map(([dx, dy]) => ({
  dx, dy,
  k: bloomKernel2D(BLOOM_PROBE_SIZE, dx, dy),
  value: bloomHaloValue(dx, dy),
}));

// ГЕЙТ ГОДНОСТИ ПРОБЫ ОРЕОЛА, и он двусторонний по смыслу, хотя и об одном
// наборе точек.
//
// СНИЗУ — РАЗРЕШЕНИЕ ФОРМАТА В САМОЙ СЛАБОЙ ТОЧКЕ, и порог здесь не назначен
// числом, а выведен из самого half-float. У нормальных чисел относительный шаг
// формата не хуже 2⁻¹⁰; ниже границы нормальных (2⁻¹⁴ = 6.1035e-5) формат
// переходит на денормализованные, теряет разряды мантиссы, и шаг растёт
// неограниченно. Требуется, чтобы шаг формата был вчетверо мельче допуска
// строки — тот же запас ×4, которым в этом файле зажаты все прочие допуски.
//
// СВЕРХУ — вырождение набора. Если все точки окажутся на одном уровне, строка
// перестанет мерить ФОРМУ ядра и превратится в проверку одного числа. Требуем
// размах не меньше порядка.
const BLOOM_HALF_MIN_NORMAL = 2 ** -14;
const BLOOM_PROBE_MIN_SPREAD = 10;
const halfRelQuantum = (v) => 2 ** (Math.max(-14, Math.floor(Math.log2(v))) - 10) / v;
const bloomHaloMin = Math.min(...bloomHalo.map((p) => p.value));
const bloomHaloMax = Math.max(...bloomHalo.map((p) => p.value));
if (bloomHaloMax / bloomHaloMin < BLOOM_PROBE_MIN_SPREAD) {
  throw new Error(`проба ореола выродилась: размах ${(bloomHaloMax / bloomHaloMin).toFixed(2)} `
    + `при требуемом ${BLOOM_PROBE_MIN_SPREAD}.
Эталон НЕ выдан: строка мерила бы одно число, а не форму ядра.`);
}

// СИГНАЛЫ ПОРЧ ЯДРА — то, чем зажат допуск строки ореола СВЕРХУ. Каждая порча
// названа рычагом, а не пересказом: сигнал считается тем же кодом, что и
// эталон, только с уехавшим параметром.
//
// ПОЛЕ gates, А НЕ ПРЕФИКС ИМЕНИ, решает, чем зажат гейт, — тот же приём, что
// у BEAM_DEFECTS выше и по той же причине: переименуй порчу, и она молча
// выпала бы из гейта.
const BLOOM_DEFECTS = [
  ['сила ×0.95', 'tol', (dx, dy) => 0.95 * bloomHaloValue(dx, dy)],
  ['сила ×1.05', 'tol', (dx, dy) => 1.05 * bloomHaloValue(dx, dy)],
  ['порог ×0.95', 'tol', (dx, dy) =>
    BLOOM_STRENGTH * bloomKernel2D(BLOOM_PROBE_SIZE, dx, dy) * (BLOOM_PROBE_FILL[0] - 0.95 * BLOOM_THRESHOLD)],
  ['порог ×1.05', 'tol', (dx, dy) =>
    BLOOM_STRENGTH * bloomKernel2D(BLOOM_PROBE_SIZE, dx, dy) * (BLOOM_PROBE_FILL[0] - 1.05 * BLOOM_THRESHOLD)],
  ['все σ ×1.05', 'tol', (dx, dy) => bloomHaloValue(dx, dy, { sigmaScale: 1.05 })],
  ['потеряна самая широкая гауссиана', 'tol', (dx, dy) => bloomHaloValue(dx, dy, { drop: 2 })],
  ['потеряна средняя гауссиана', 'tol', (dx, dy) => bloomHaloValue(dx, dy, { drop: 1 })],
  ['крест вместо ореола (профиль дважды)', 'tol', (dx, dy) =>
    BLOOM_STRENGTH * bloomKernelCross(BLOOM_PROBE_SIZE, dx, dy) * bloomProbeH],
].map(([name, gates, fn]) => ({
  name, gates,
  signal: Math.max(...bloomHalo.map((p) => Math.abs(fn(p.dx, p.dy) - p.value) / p.value)),
}));

// СОБСТВЕННАЯ ПОГРЕШНОСТЬ СТРОКИ — округление half-float на ДВУХ записях
// подряд: сначала горизонтальный проход кладёт свой результат в таргет, потом
// вертикальный кладёт свой. Один такой перевод стоит до 2⁻¹¹ относительных.
// Арифметика между ними идёт во float32 и на этом фоне не видна.
const BLOOM_FORMAT_FLOOR = 2 * 2 ** -11;
const BLOOM_TOL_MARGIN = 4;
if (halfRelQuantum(bloomHaloMin) * BLOOM_TOL_MARGIN > BLOOM_HALO_TOL) {
  throw new Error(`проба ореола ушла под разрешение формата: у слабейшей точки `
    + `${bloomHaloMin.toExponential(3)} шаг half-float ${halfRelQuantum(bloomHaloMin).toExponential(3)} `
    + `относительных, а допуск строки ${BLOOM_HALO_TOL.toExponential(2)} при запасе ${BLOOM_TOL_MARGIN}× `
    + `требует не хуже ${(BLOOM_HALO_TOL / BLOOM_TOL_MARGIN).toExponential(2)}`
    + `${bloomHaloMin < BLOOM_HALF_MIN_NORMAL ? ' (значение вообще денормализовано)' : ''}.
`
    + `Эталон НЕ выдан: относительное сравнение шло бы по шуму формата.`);
}
const bloomTolCeiling = Math.min(...BLOOM_DEFECTS.filter((d) => d.gates === 'tol').map((d) => d.signal));
if (BLOOM_FORMAT_FLOOR * BLOOM_TOL_MARGIN > BLOOM_HALO_TOL
    || BLOOM_HALO_TOL * BLOOM_TOL_MARGIN > bloomTolCeiling) {
  throw new Error(`допуск ореола ${BLOOM_HALO_TOL.toExponential(2)} вышел из окна `
    + `${(BLOOM_FORMAT_FLOOR * BLOOM_TOL_MARGIN).toExponential(2)}…`
    + `${(bloomTolCeiling / BLOOM_TOL_MARGIN).toExponential(2)} (запас ${BLOOM_TOL_MARGIN}×; снизу `
    + `округление формата ${BLOOM_FORMAT_FLOOR.toExponential(2)}, сверху слабейшая порча `
    + `${bloomTolCeiling.toExponential(2)}).
Эталон НЕ выдан: строка ореола либо краснела бы от `
    + `округления, либо проспала бы порчу, ради которой заведена.`);
}
// ТОТ ЖЕ ГЕЙТ У НАБОРА FLOAT32 (кадр глубже X_FLOAT, веха 4б, задача 5б): снизу те же две записи, шаг формата 2⁻²⁴ (денормалей в пробе нет);
// сверху — ОДНА половинная запись, 2⁻¹¹: шире неё строка не отличила бы набор float32 от половинного, ради чего и заведена.
const BLOOM_FORMAT_FLOOR_FLOAT = 2 * 2 ** -24;
if (BLOOM_FORMAT_FLOOR_FLOAT * BLOOM_TOL_MARGIN > BLOOM_HALO_TOL_FLOAT
    || BLOOM_HALO_TOL_FLOAT * BLOOM_TOL_MARGIN > 2 ** -11) {
  throw new Error(`допуск ореола у набора float32 ${BLOOM_HALO_TOL_FLOAT.toExponential(2)} вышел из окна `
    + `${(BLOOM_FORMAT_FLOOR_FLOAT * BLOOM_TOL_MARGIN).toExponential(2)}…${(2 ** -11 / BLOOM_TOL_MARGIN).toExponential(2)}.
Эталон НЕ выдан: строка ореола либо краснела бы от округления, либо не отличала бы float32 от half.`);
}

// ДОПУСК ЯКОРЯ СУММЫ — ЗАЖАТ СВЕРХУ, И ТОЛЬКО СВЕРХУ.
//
// Порча, ради которой якорь заведён, — аддитивная схема L + s·размытие: она не
// забирает s·H из ядра, и сумма канала растёт ровно на s·H/L. Строка берёт
// ХУДШИЙ из трёх каналов, значит видит максимум по каналам; гейт же считает и
// минимум, потому что канал со слабейшим сигналом решает, останется ли строка
// зрячей, если однажды заливку поменяют.
//
// СНИЗУ ГЕЙТА НЕТ, и это сказано вслух, а не забыто. Пол якоря — абсолютный шаг
// half-float у центрального пикселя, отнесённый к сумме канала, плюс усечение
// каждого пикселя ореола. Строгая верхняя оценка этой суммы даёт ≈6e-4, то есть
// запас до допуска ×4.2 — ровно на границе BLOOM_TOL_MARGIN, и гейт краснел бы
// от выбора заливки, а не от дефекта. Пол поэтому остаётся ЗАМЕРОМ: строка сама
// печатает его в колонке «факт» на каждом прогоне.
const bloomAdditiveSignals = BLOOM_PROBE_FILL.map((f) => BLOOM_STRENGTH * (f - BLOOM_THRESHOLD) / f);
const bloomSumCeiling = Math.max(...bloomAdditiveSignals);
if (BLOOM_SUM_TOL * BLOOM_TOL_MARGIN > bloomSumCeiling) {
  throw new Error(`допуск якоря суммы ${BLOOM_SUM_TOL.toExponential(2)} подошёл к сигналу `
    + `аддитивной схемы ${bloomSumCeiling.toExponential(2)} ближе, чем на запас `
    + `${BLOOM_TOL_MARGIN}×.
Эталон НЕ выдан: якорь проспал бы порчу, ради которой заведён.`);
}
// Все три канала обязаны стоять выше порога, и вот ЧЕГО канал под порогом
// лишает пробу. У него H = max(L − T, 0) — ноль в каждом пикселе, ореол пуст,
// и проход возвращает L′ = L ПОБИТНО. Значит его доля в якоре сумм выполняется
// АРИФМЕТИКОЙ, а не тем, что проход сделал: она останется зелёной при любой
// порче ядра, силы, σ, нормировки и порядка проходов. Треть свидетельства
// якоря вырождается в тавтологию — та самая девятая форма, только в одном
// канале из трёх. ЗАМЕР: заливка [2.0, 1.9, 0.9] даёт синий 0.89990 → 0.89990,
// расхождение РОВНО ноль, при 5.29e-4 у красного — это напечатанное худшее по
// каналам — и 3.26e-4 у зелёного; второе число НЕ ПЕЧАТАЕТСЯ, а цепочка его
// целиком такая: (1.89941 − 1.89879) / 1.89941 = 0.00062 / 1.89941 = 3.26e-4,
// где 1.89941 и 1.89879 — обе печатаемые суммы зелёного, до и после, а 0.00062
// — их РАЗНОСТЬ, которую не печатает никто (headless Chrome, 106 из 106 —
// молча).
//
// ЧЕГО ЭТОТ ГЕЙТ НЕ ДЕЛАЕТ. Прежняя редакция этого комментария утверждала, что
// обещание раздельных сумм «перестановка каналов оставит след» держится на
// нём. НЕ ДЕРЖИТСЯ, и это ПРОВЕРЕНО ПРОГОНОМ: та же заливка [2.0, 1.9, 0.9]
// вместе с halo.rbg в FRAG_BLOOM_Y даёт 105 из 106, якорь краснеет сигналом
// 1.20e-1 (до 2.00000 1.89941 0.89990, после 1.99894 1.79102 1.00767) — того же
// порядка, что 1.26e-1 пробоя §8 E на честной заливке. Подпороговый канал следа
// не стирает, а усиливает, и механизм тут ОБРАТНЫЙ отдаче: своего ореола у
// синего нет (H пуст) — терять нечего, — а halo.rbg кладёт в синий выход ореол
// ЗЕЛЁНОГО. Синий здесь чистый ПРИОБРЕТАТЕЛЬ: 0.89990 → 1.00767, +0.10777.
// Отдаёт как раз зелёный, и взамен получает пустой ореол синего:
// 1.89941 → 1.79102, −0.10839. Обе разности ВЫВЕДЕНЫ, как и 3.26e-4 выше:
// печатаются суммы, а вычитание тут наше (1.00767 − 0.89990 и
// 1.79102 − 1.89941). Обещание раздельных сумм держится на гейте
// РАЗЛИЧИЯ каналов ниже, и только на нём.
if (BLOOM_PROBE_FILL.some((f) => f <= BLOOM_THRESHOLD)) {
  throw new Error(`заливка пробы ${BLOOM_PROBE_FILL.join(' ')} задевает порог ${BLOOM_THRESHOLD}: `
    + `у канала без надпороговой части ореола не будет вовсе.
Эталон НЕ выдан.`);
}
// И три значения обязаны быть попарно РАЗНЫМИ, иначе перестановка этих каналов
// не оставит следа и в раздельных суммах — та самая серая заливка, из-за
// которой обещание bloomChannelSums было неправдой.
if (new Set(BLOOM_PROBE_FILL).size !== BLOOM_PROBE_FILL.length) {
  throw new Error(`в заливке пробы ${BLOOM_PROBE_FILL.join(' ')} есть одинаковые каналы: `
    + `их перестановку набор §8 не увидит.
Эталон НЕ выдан.`);
}

// Во сколько раз шаг эталона мельче шейдерного. Восьми хватает с запасом:
// сгущение до 24 сдвигает радиусы опорных пикселей на 1e-11 и меньше — на
// девять порядков ниже допуска проверки.
const REFINE = 8;
const REFINE_CHECK = 24;

// ------------------------------------------------------------- векторы, ОДУ

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / len(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Уравнение Бине для нулевой геодезики и РК4 — те же, что в §3 и §4.
const nullDeriv = (s) => [s[1], -s[0] + 1.5 * RS * s[0] * s[0]];
function rk4Step(s, h) {
  const k1 = nullDeriv(s);
  const k2 = nullDeriv([s[0] + 0.5 * h * k1[0], s[1] + 0.5 * h * k1[1]]);
  const k3 = nullDeriv([s[0] + 0.5 * h * k2[0], s[1] + 0.5 * h * k2[1]]);
  const k4 = nullDeriv([s[0] + h * k3[0], s[1] + h * k3[1]]);
  return [s[0] + (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
          s[1] + (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1])];
}
// Правило шага — копия adaptiveStep §3 вехи 4б: доля r/(ADAPT_REF·r_s), не больше единицы, БЕЗ
// нижней полки SHADER_ADAPT_MIN (снята: после квадратуры отрезка под горизонтом шаг считается
// только при u ≤ 1, где r/3 ≥ 0.33) и с зажимом перелёта — у луча наружу шаг укорачивается так,
// чтобы u + w·h не ушло ниже −U_OVERSHOOT_MAX (разбор — у константы в §1 index.html).
const adaptiveStep = (u, w, stepBase) => {
  const h = stepBase * Math.min(1, (1 / u) / (ADAPT_REF * RS));
  return w < 0 && u + w * h < -U_OVERSHOOT_MAX ? (u + U_OVERSHOOT_MAX) / Math.abs(w) : h;
};

// Время вдоль луча — формулы §3, перенесённые сюда так же, как кинематика ниже.
// НЕЗАВИСИМА здесь не сама подынтегральная функция, а всё, что вокруг: на каком
// шаге и до какой точки она проинтегрирована. Саму функцию закрепляет внешний
// якорь — задержка Шапиро, которую этот же файл и печатает, посчитанную
// замкнутой формулой без всякого интегрирования.
const invB2 = (s) => s[1] * s[1] + s[0] * s[0] - RS * s[0] ** 3;
const bImpactFromState = (s) => 1 / Math.sqrt(invB2(s));
const dtRayDphi = (u, b) => 1 / (u * u * b * (1 - RS * u));
const dtRayDphi2 = (u, w, b) => dtRayDphi(u, b) * (RS / (1 - RS * u) - 2 / u) * w;
// Корректированная трапеция, порядок h⁴ — копия rayTimeStep из §3 и §4. Шаг эталона
// мельче шейдерного в REFINE раз, и правила длинного шага (timeStep4b) ему не нужно:
// его берёт только эмуляция схемы, emulateShader.
const rayTimeStep = (uPrev, wPrev, uNext, wNext, h, b) =>
  0.5 * h * (dtRayDphi(uPrev, b) + dtRayDphi(uNext, b))
  + h * h / 12 * (dtRayDphi2(uPrev, wPrev, b) - dtRayDphi2(uNext, wNext, b));
// ПРОСТАЯ трапеция — только для замера, которым обоснован допуск: она и есть
// самая правдоподобная порча квадратуры.
const rayTimeStepTrapezoid = (uPrev, wPrev, uNext, wNext, h, b) =>
  0.5 * h * (dtRayDphi(uPrev, b) + dtRayDphi(uNext, b));

// Скалярная физика диска — формулы §3.
// ------------------------------------------------------------ турбулентность
//
// ТРЕТЬЯ КОПИЯ шума — после §3 и §4. Оговорка в шапке про «независима ровно та
// часть, ради которой эталон написан» держится и здесь: сама формула шума
// общая по построению (иначе сверять было бы нечего), а независимы ДВА
// звена — целочисленная арифметика и трилинейная свёртка, и оба проверяются
// вторым способом прямо в этом файле.
//
// ЗВЕНО ПЕРВОЕ: hashBig считает тот же хеш на BigInt по модулю 2³², то есть без
// Math.imul, без >>> 0 и без всякой опоры на то, как JS изображает uint32
// в double. Расхождение с hashU32 означало бы ошибку именно в этой хитрости.
const M32 = (1n << 32n) - 1n;
function hashBig(x, y, z) {
  const mul = (a, b) => (a * b) & M32;
  let h = (mul(BigInt(x >>> 0), 374761393n) + mul(BigInt(y >>> 0), 668265263n)
         + mul(BigInt(z >>> 0), 2246822519n)) & M32;
  h = mul(h ^ (h >> 13n), 1274126177n);
  return Number((h ^ (h >> 16n)) & M32);
}

// Копия hashU32 из §3.
function hashU32(x, y, z) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
const hashUnit = (x, y, z) => (hashU32(x, y, z) >>> 8) * (1 / 16777216);
const latticeCell = (v) => Math.floor(v) + NOISE_BIAS;

// Копия valueNoise3 из §3: вложенные mix в том же порядке.
function valueNoise3(px, py, pz) {
  const ix = latticeCell(px), iy = latticeCell(py), iz = latticeCell(pz);
  const fx = px - Math.floor(px), fy = py - Math.floor(py), fz = pz - Math.floor(pz);
  const wx = fx * fx * (3 - 2 * fx), wy = fy * fy * (3 - 2 * fy), wz = fz * fz * (3 - 2 * fz);
  const mix = (a, b, t) => a * (1 - t) + b * t;
  const edge = (dy, dz) => mix(hashUnit(ix, iy + dy, iz + dz), hashUnit(ix + 1, iy + dy, iz + dz), wx);
  const face = (dz) => mix(edge(0, dz), edge(1, dz), wy);
  return mix(face(0), face(1), wz);
}

// ЗВЕНО ВТОРОЕ: та же трилинейная свёртка ЯВНОЙ суммой восьми взвешенных
// узлов вместо семи вложенных mix. Форма другая, ответ обязан совпасть —
// расхождение означало бы перепутанный порядок осей или веса.
function valueNoiseExplicit(px, py, pz) {
  const ix = latticeCell(px), iy = latticeCell(py), iz = latticeCell(pz);
  const f = [px - Math.floor(px), py - Math.floor(py), pz - Math.floor(pz)];
  const w = f.map((v) => v * v * (3 - 2 * v));
  let sum = 0;
  for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
    sum += hashUnit(ix + dx, iy + dy, iz + dz)
         * (dx ? w[0] : 1 - w[0]) * (dy ? w[1] : 1 - w[1]) * (dz ? w[2] : 1 - w[2]);
  }
  return sum;
}

// Копия omegaKepler, turbulenceLabelPhi и turbulenceNoise из §3.
//
// Рычаги — правдоподобные порчи, а не удобные, и нужны они ровно затем же,
// зачем рычаги у traceToPericenter: допуск проверки шума обязан быть зажат
// сверху ЗАМЕРЕННЫМ сигналом, а не оценкой на глаз.
//   noise    — вторая форма свёртки (проверка самого эталона);
//   decorr   — октавы перестали декоррелировать (забытое умножение);
//   turnovers, scale — константы §1 уехали вдвое;
//   octaves  — потеряна старшая октава;
//   drift    — +1 вместо −1 в метке: узор поехал против вещества;
//   frozen   — сноса нет вовсе (Ω выброшена из метки и из времени вихря);
//   labelOmegaScale — Ω умножена на множитель ТОЛЬКО В МЕТКЕ. При 1/2π это
//              путаница «радианы против оборотов», самая правдоподобная порча
//              СКОРОСТИ сноса: форму узора она не трогает, литералы шума под
//              неё перегенерируются без следа, и ловится она только тем, что
//              сдвиг за Δt сверяется с ОФЛАЙН-величиной Ω·Δt. Этим рычагом
//              считается сигнал, которым зажат TURBULENCE_DRIFT_TOL;
//   omegaScale — та же Ω, но поделённая И В МЕТКЕ, И ВО ВРЕМЕНИ ВИХРЯ. Форма
//              менее правдоподобная: в формуле времени вихря 2π уже стоит на
//              месте, и делить там второй раз человеку незачем. Держится
//              рычаг ради одного — показать, что у двух форм РАЗНЫЕ наборы
//              красных пикселей, и обещать по одной, называя другую, нельзя.
//              Сравнение печатается ниже; считать его на глаз бесполезно.
const omegaKepler = (r) => Math.sqrt(0.5 * RS / (r * r * r));
const turbulenceLabelPhi = (r, phiDisk, tEmit) => phiDisk - omegaKepler(r) * tEmit;
function turbulenceNoise(r, phiDisk, tEmit, {
  noise = valueNoise3, decorr = TURB_DECORR, turnovers = TURB_TURNOVERS,
  scale = TURB_BASE_SCALE, octaves = TURB_OCTAVES, drift = -1, frozen = false,
  omegaScale = 1, labelOmegaScale = 1,
} = {}) {
  const omega = frozen ? 0 : omegaKepler(r) * omegaScale;
  // labelOmegaScale трогает ТОЛЬКО метку, не задевая времени вихря, — и это
  // важнее, чем кажется. Путаница «радианы против оборотов» приходит в метку:
  // в формуле времени вихря 2π уже стоит на месте, и делить там второй раз
  // человеку незачем. Порча, испорченная В ОБОИХ местах сразу, даёт ДРУГОЙ
  // набор красных пикселей, и обещать по ней — значит обещать не про ту порчу.
  const psi = phiDisk + drift * omega * labelOmegaScale * tEmit;
  const lx = r * Math.cos(psi), ly = r * Math.sin(psi);
  const tau = tEmit * omega / (2 * Math.PI * turnovers);
  let freq = 1 / scale, amp = 1, decor = 1, sum = 0, norm = 0;
  for (let k = 0; k < octaves; k++) {
    sum += amp * (2 * noise(lx * freq, ly * freq, tau * decor) - 1);
    norm += amp;
    freq *= 2; amp *= 0.5; decor *= decorr;
  }
  return sum / norm;
}

// ------------------------------------------------------------ горячие пятна
//
// Третья копия модели §1/§3/§4 — как и у турбулентности, и по той же причине:
// проверять копию можно только другой копией, а сверять её с самой собой нечем.
//
// Рычаги порч (omegaScale, boostScale) — ради замера СИГНАЛОВ, которыми
// обоснованы допуски. В печатаемые литералы они не идут.
const hotspotRandom = (spot, gen, salt) =>
  hashUnit(spot + NOISE_BIAS, gen + NOISE_BIAS, salt + NOISE_BIAS);
const hotspotLifetime = (r) => HOT_TURNS * 2 * Math.PI / omegaKepler(r);
const hotspotSpan = (spot, tEmit) =>
  tEmit / hotspotLifetime(HOT_RADII[spot]) + hotspotRandom(spot, 0, HOT_SALT_BIRTH);
function hotspotEnvelope(phase) {
  const x = phase < HOT_RISE ? phase / HOT_RISE : (1 - phase) / (1 - HOT_RISE);
  return x * x * (3 - 2 * x);
}
function hotspotAzimuth(spot, tEmit, { omegaScale = 1 } = {}) {
  const gen = Math.floor(hotspotSpan(spot, tEmit));
  return 2 * Math.PI * hotspotRandom(spot, gen, HOT_SALT_AZIMUTH)
       + omegaKepler(HOT_RADII[spot]) * omegaScale * tEmit;
}
function hotspotBoost(r, phiDisk, tEmit, opts = {}) {
  let sum = 0;
  for (let k = 0; k < HOT_RADII.length; k++) {
    const rk = HOT_RADII[k];
    const span = hotspotSpan(k, tEmit);
    const env = hotspotEnvelope(span - Math.floor(span));
    const d2 = r * r + rk * rk
             - 2 * r * rk * Math.cos(phiDisk - hotspotAzimuth(k, tEmit, opts));
    sum += env * Math.exp(-d2 / (2 * HOT_SIGMA * HOT_SIGMA));
  }
  return sum;
}

const keplerianBeta = (r) => Math.sqrt(0.5 * RS / (r - RS));
const lorentzGamma = (beta) => 1 / Math.sqrt(1 - beta * beta);
const dopplerFactor = (beta, cosA) => 1 / (lorentzGamma(beta) * (1 - beta * cosA));
// Разрез сдвига вехи 4а — копии двух половин из §3. Излучение до
// бесконечности — прежнее тело totalShiftFactor; множитель наблюдателя здесь
// нужен только ВИСЯЩИЙ: эталон кадра снимается с неподвижной камеры на
// CAMERA_ORBIT_RS, как и проба §8 (uObserverFalling там false).
const emissionShiftToInfinity = (r, cosA) => dopplerFactor(keplerianBeta(r), cosA) * Math.sqrt(1 - RS / r);
const observerShiftStatic = (r) => 1 / Math.sqrt(1 - RS / r);
// Множитель, который видит камера кадра: ×1.014599 на 35 r_s. Один на весь кадр
// — у висящего он не зависит от направления взгляда.
const CAM_OBSERVER_SHIFT = observerShiftStatic(CAM_R);
// Полный множитель в пикселе кадра — то, что шейдер кладёт и в цвет, и в
// отладочный режим множителя g. До вехи 4а здесь стоял totalShiftFactor, и все
// его вызовы перешли сюда: каждый из них считал то, что видит КАМЕРА.
const cameraShift = (r, cosA) => emissionShiftToInfinity(r, cosA) * CAM_OBSERVER_SHIFT;

// Колориметрия и яркость — формулы §3, перенесённые сюда так же, как кинематика
// выше, и с той же оговоркой о независимости. НЕЗАВИСИМА здесь не сама формула
// цвета, а всё, что вокруг неё: какой радиус и какой угол попали в пиксель,
// какая температура из этого вышла и в каком порядке собрался результат. Саму
// формулу цвета закрепляют внешние эталоны — проверки §8 сверяют её с
// табличным источником A CIE, с планковским локусом при 6500 K, с белой точкой
// D65 и с солнечной постоянной. Совпадение двух путей от разной геометрии к
// одинаковому цвету и есть содержание проверки.
//
// Выше PLANCK_LOCUS_T_MAX — интегралы CIE (cieXyz, с задачи 5а вехи 4б): приложение считает
// там многочленом, а здесь — сама сумма, и ошибка многочлена держится гейтом ниже.
function planckLocusXy(T) {
  if (T > T_LOCUS_MAX) return planckChromaticitySum(T);
  const t = Math.max(T_LOCUS_MIN, T);
  const inv = 1e3 / t;
  const x = t <= 4000
    ? -0.2661239 * inv ** 3 - 0.2343589 * inv ** 2 + 0.8776956 * inv + 0.179910
    : -3.0258469 * inv ** 3 + 2.1070379 * inv ** 2 + 0.2226347 * inv + 0.240390;
  let y;
  if (t <= 2222) {
    y = -1.1063814 * x ** 3 - 1.34811020 * x ** 2 + 2.18555832 * x - 0.20219683;
  } else if (t <= 4000) {
    y = -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867;
  } else {
    y = 3.0817580 * x ** 3 - 5.87338670 * x ** 2 + 3.75112997 * x - 0.37001483;
  }
  return [x, y];
}

// ЦВЕТНОСТЬ ВЫШЕ 25 000 K (веха 4б, задача 5а; решение контроллера К-5а-12). Приложение считает её многочленом
// по v = T_LOCUS_MAX/T. Коэффициенты выводятся здесь: интерполяция интегралов CIE в узлах Чебышёва на v ∈ [0, 1].
const kimEdge = planckLocusXy(T_LOCUS_MAX);
const chromaEdge = planckChromaticitySum(T_LOCUS_MAX);
const chromaJump = kimEdge.map((v, j) => Math.abs(v - chromaEdge[j]));
// Литералы порога строк §8 (CHROMA_JUMP_X, _Y) — этот скачок, округлённый вверх до четырёх знаков.
const chromaJumpUp = chromaJump.map((v) => { const p = 10 ** (Math.floor(Math.log10(v)) - 3); return Number((Math.ceil(v / p) * p).toPrecision(4)); });
if (num('CHROMA_JUMP_X') !== chromaJumpUp[0] || num('CHROMA_JUMP_Y') !== chromaJumpUp[1]) {
  throw new Error(`порог цветности §8: CHROMA_JUMP_X, _Y = ${num('CHROMA_JUMP_X')}, ${num('CHROMA_JUMP_Y')}, вывод — ${chromaJumpUp.join(', ')}.
Эталон НЕ выдан: строки §8 держали бы цветность не тем порогом.`);
}
const chromaWorst = (points) => points.reduce((acc, { T, xy }) => {
  const want = planckChromaticitySum(T);
  xy.forEach((v, j) => { const d = Math.abs(v - want[j]); if (!(d <= acc.d[j])) { acc.d[j] = d; acc.T[j] = T; } });
  return acc;
}, { d: [0, 0], T: [NaN, NaN] });
// Ошибка самого приближения Kim et al. на его отрезке — для сравнения, порогом она не служит.
const KIM_GRID = 4000;
const kimWorst = chromaWorst(Array.from({ length: KIM_GRID + 1 }, (_, i) => {
  const T = i === KIM_GRID ? T_LOCUS_MAX : T_LOCUS_MIN * (T_LOCUS_MAX / T_LOCUS_MIN) ** (i / KIM_GRID);
  return { T, xy: planckLocusXy(T) };
}));
function chromaPolynomial(degree) {
  const n = degree + 1;
  const nodes = Array.from({ length: n }, (_, i) => 0.5 + 0.5 * Math.cos(Math.PI * (i + 0.5) / n));
  const values = nodes.map((v) => planckChromaticitySum(T_LOCUS_MAX / v));
  return [0, 1].map((j) => {
    // Σ c_k·v^k = значение в каждом узле — система n × n, исключение Гаусса с выбором главного.
    const a = nodes.map((v, i) => [...Array.from({ length: n }, (_, k) => v ** k), values[i][j]]);
    for (let c = 0; c < n; c++) {
      const p = a.reduce((best, row, r) => (r > c && Math.abs(row[c]) > Math.abs(a[best][c]) ? r : best), c);
      [a[c], a[p]] = [a[p], a[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = a[r][c] / a[c][c];
        for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k];
      }
    }
    return a.map((row, i) => row[n] / row[i]);
  });
}
// Сетка сверки: равномерно по v от стыка до 5e7 K и ln-сетка яркости до T_HOT_TOP — вместе [25 000, 1e14] K.
const CHROMA_GRID = 2000;
const chromaGrid = [...Array.from({ length: CHROMA_GRID }, (_, i) => T_LOCUS_MAX * CHROMA_GRID / (CHROMA_GRID - i)), ...hotGrid];
const chromaPolyWorst = (coefs) => chromaWorst(chromaGrid.map((T) => ({ T, xy: coefs.map((c) => c.reduceRight((acc, k) => acc * (T_LOCUS_MAX / T) + k, 0)) })));
// ГЕЙТ. Литералы index.html — этот вывод двенадцатью знаками после запятой (округление — 5e-13, шум решения
// системы — порядка 1e-14), и многочлен с НИМИ не дальше от суммы, чем шаг float32 у
// самой цветности (0.234…0.2525): 2⁻²⁶. Им же выбрана степень — наименьшая, которая под ним проходит.
const CHROMA_HOT_GATE = 2 ** -26;
const CHROMA_HOT_NAMES = ['CHROMA_HOT_X', 'CHROMA_HOT_Y'];
const chromaHotCopy = CHROMA_HOT_NAMES.map(numArray);
const chromaDegree = chromaHotCopy[0].length - 1;
const chromaHotPrinted = chromaPolynomial(chromaDegree).map((c) => c.map((v) => v.toFixed(12)));
chromaHotCopy.forEach((c, j) => {
  const k = chromaHotPrinted[j].findIndex((v, i) => c[i] !== Number(v));
  if (k >= 0 || c.length !== chromaHotPrinted[j].length) {
    throw new Error(`многочлен цветности: ${CHROMA_HOT_NAMES[j]} — ${c.length} коэффициентов против ${chromaHotPrinted[j].length}, первый не тот — № ${k}: ${c[k]}, вывод ${chromaHotPrinted[j][k]}.
Эталон НЕ выдан: цветность выше ${T_LOCUS_MAX} K считалась бы не тем многочленом.`);
  }
});
const chromaHot = chromaPolyWorst(chromaHotCopy);
if (!chromaHot.d.every((d) => d <= CHROMA_HOT_GATE)) {
  throw new Error(`многочлен цветности степени ${chromaDegree}: худшее ${chromaHot.d.map((d) => d.toExponential(2)).join(' по x и ')} по y при ${chromaHot.T.map((T) => T.toExponential(3)).join(' и ')} K, гейт ${CHROMA_HOT_GATE.toExponential(2)}.
Эталон НЕ выдан.`);
}
// Якоря строк §8 «цветность чёрного тела выше 25 000 K…» и «цвет: границы применимости…»:
// T шестью знаками на ln-сетке [T_LOCUS_MAX, CHROMA_ANCHOR_TOP], 5e4 K и T_HOT_TOP, (x, y) — суммой по CSV
// при напечатанной T.
const CHROMA_ANCHOR_TOP = 1e8;
const CHROMA_ANCHOR_COUNT = 25;
const chromaAnchors = [...Array.from({ length: CHROMA_ANCHOR_COUNT }, (_, i) =>
  Number((T_LOCUS_MAX * (CHROMA_ANCHOR_TOP / T_LOCUS_MAX) ** (i / (CHROMA_ANCHOR_COUNT - 1))).toPrecision(6))), 50000, T_HOT_TOP]
  .sort((a, b) => a - b).map((T) => [T, ...planckChromaticitySum(T)]);

const XYZ_TO_LINEAR_SRGB = [
  [3.2406255, -1.5372080, -0.4986286],
  [-0.9689307, 1.8757561, 0.0415175],
  [0.0557101, -0.2040211, 1.0569959],
];

function blackbodyChromaticity(T) {
  const [cx, cy] = planckLocusXy(T);
  const X = cx / cy, Y = 1, Z = (1 - cx - cy) / cy;
  const rgb = XYZ_TO_LINEAR_SRGB.map((row) => Math.max(0, row[0] * X + row[1] * Y + row[2] * Z));
  const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return lum > 0 ? rgb.map((v) => v / lum) : [0, 0, 0];
}

// Профиль Новикова–Торна, четвёртая степень — как в GLSL_DISK_COLOR.
const diskTemperature4 = (r) => (r < R_IN || r > R_OUT)
  ? 0 : Math.max(0, T4_PREFACTOR / r ** 3 * (1 - Math.sqrt(R_IN / r)));

// Наблюдаемое излучение элемента диска в ЕДИНИЦАХ БУФЕРА — копия diskRadiance
// из §4 вместе с обоими делениями: на π (поток в полусферу → яркость) и на
// LUMINANCE_UNIT (СИ → цена деления буфера). С вехи 3.5 яркость ВИДИМАЯ:
// закон Стефана–Больцмана при наблюдаемой температуре множится на световую
// отдачу при ней же — efficacyExact, точной суммой по первоисточнику, а не по
// узлам index.html.
function diskRadiance(r, cosA, turbFactor = 1) {
  // turbFactor — множитель ТЕМПЕРАТУРЫ (1 + A·n) из diskTemperature4Perturbed
  // в §4. Единица возвращает гладкий диск вехи 2 в точности; всё остальное в
  // теле функции от турбулентности не зависит вовсе, и это ровно то, что
  // проверяет §8 «горячие волокна голубее»: цвет уходит только через
  // температуру, отдельного множителя яркости здесь нет.
  const t4Emit = diskTemperature4(r) * turbFactor ** 4;
  if (t4Emit <= 0) return [0, 0, 0];
  const t4Obs = cameraShift(r, cosA) ** 4 * t4Emit;
  const tObs = t4Obs ** 0.25;
  const lum = efficacyExact(tObs) * SIGMA * t4Obs / Math.PI / LUMINANCE_UNIT;
  return blackbodyChromaticity(tObs).map((v) => v * lum);
}

const relLuminance = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
// Кривая тон-маппинга — копия toneMapReinhardExtended из §3.
const toneMap = (x) => x * (1 + x / (WHITE_POINT * WHITE_POINT)) / (1 + x);
// Значение кривой сжатия в код байта на канвасе: блит кодирует линейную яркость
// в sRGB. Нужно только затем, чтобы говорить о видимости в тех единицах, в
// которых её видит глаз, а не в линейных.
const srgbCode = (v) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));

// --------------------------------------------------------------- геометрия

const NORMAL = [0, Math.sin(INC_DEG * Math.PI / 180), Math.cos(INC_DEG * Math.PI / 180)];
// Начало отсчёта азимута — ось x, спроецированная на плоскость диска. Так же
// считает §5 (DISK_TANGENT), и по той же причине: наклон, ушедший с оси x,
// оставил бы литерал (1,0,0) вне плоскости диска.
const TANGENT = norm(sub([1, 0, 0], mul(NORMAL, dot([1, 0, 0], NORMAL))));
// Вторая ось — n̂ × t̂. Именно этот порядок сомножителей связывает рост азимута
// со скоростью вещества n̂ × r̂, и на нём стоит вся проверка знака закрутки.
const TANGENT2 = cross(NORMAL, TANGENT);
const diskAzimuth = (pos) => Math.atan2(dot(pos, TANGENT2), dot(pos, TANGENT));
const CAM_POS = [0, 0, CAM_R];
const TAN_HALF_FOV = Math.tan(HALF_FOV_DEG * Math.PI / 180);

// Направление луча пикселя — та же формула построения, что в GLSL_MAIN:
// базис камеры диагонален (право (1,0,0), верх (0,1,0), взгляд (0,0,−1)).
function rayFor(px, py) {
  const ndcX = ((px + 0.5) / W) * 2 - 1;
  const ndcY = ((py + 0.5) / H) * 2 - 1;
  return norm([ndcX * TAN_HALF_FOV, ndcY * TAN_HALF_FOV / (W / H), -1]);
}

// Косинус угла между скоростью материи и направлением на наблюдателя.
// Формула diskCosAngle из §4, включая растяжение тетрада. Множитель растяжения
// вынесен параметром stretch: замер чувствительности гоняет ту же функцию с
// подменённым множителем, а не заводит вторую копию геометрии.
function cosAngleAt(dirRad, dirTan, r, drdphi, stretch = (d, shift) => d / shift) {
  const shift = Math.sqrt(1 - RS / r);
  const localDir = norm(add(mul(dirRad, stretch(drdphi, shift)), mul(dirTan, r)));
  return dot(norm(cross(NORMAL, dirRad)), mul(localDir, -1));
}

// Все пересечения луча с плоскостью диска по ходу движения, до горизонта или
// побега. Возвращает список в порядке прохождения: и попавшие в кольцо, и нет.
function crossings(px, py, refine = REFINE, stretch = undefined, quad = rayTimeStep) {
  const stepBase = STEP_BASE / refine;
  const budget = MAX_STEPS * refine * 4;
  const rayDir = rayFor(px, py);
  const r0 = len(CAM_POS);
  const e1 = mul(CAM_POS, 1 / r0);
  const cosFromOut = dot(rayDir, e1);
  const perp = sub(rayDir, mul(e1, cosFromOut));
  const sinTheta = len(perp);
  if (sinTheta < 1e-6) return { list: [], stop: 'радиальный' };
  const e2 = mul(perp, 1 / sinTheta);

  // f(φ) = a·cos φ + b·sin φ = R·cos(φ − φ₀): нули аналитические.
  const a = dot(e1, NORMAL);
  const b = dot(e2, NORMAL);
  const phi0 = Math.atan2(b, a);
  const roots = [];
  for (let k = -2; k < 16; k++) {
    const p = phi0 + Math.PI / 2 + k * Math.PI;
    if (p > 0) roots.push(p);
  }
  roots.sort((x, y) => x - y);

  const u0 = 1 / r0;
  let s = [u0, u0 * Math.sqrt(1 - RS * u0) * (-cosFromOut) / sinTheta];
  // Прицельный параметр берётся из начального состояния и дальше постоянен —
  // как в §3 и §4.
  const bImpact = bImpactFromState(s);
  let phi = 0, ri = 0, tRay = 0;
  const list = [];
  for (let i = 0; i < budget; i++) {
    let h = adaptiveStep(s[0], s[1], stepBase);
    let atRoot = false;
    if (ri < roots.length && phi + h >= roots[ri]) { h = roots[ri] - phi; atRoot = true; }
    if (h <= 0) { ri++; continue; }
    const sPrev = s;
    s = rk4Step(s, h);
    phi += h;
    // Шаг доводится ровно до корня, поэтому времени в точке пересечения не
    // нужна интерполяция внутри шага — в отличие от схемы шейдера.
    tRay += quad(sPrev[0], sPrev[1], s[0], s[1], h, bImpact);
    if (atRoot) {
      const r = 1 / s[0];
      const dirRad = add(mul(e1, Math.cos(phi)), mul(e2, Math.sin(phi)));
      const dirTan = add(mul(e1, -Math.sin(phi)), mul(e2, Math.cos(phi)));
      const drdphi = -s[1] / (s[0] * s[0]);
      const inRing = r >= R_IN && r <= R_OUT;
      const cosA = cosAngleAt(dirRad, dirTan, r, drdphi, stretch);
      // Чувствительность к слабейшему из ловимых дефектов — снятому растяжению
      // тетрада — считается тут же: она зависит только от состояния в точке
      // пересечения, второй трассировки не требует.
      const gNoStretch = cameraShift(r, cosAngleAt(dirRad, dirTan, r, drdphi, (t) => t));
      const g = cameraShift(r, cosA);
      list.push({ k: ri, r, cosA, g, inRing, phi, tRay, bImpact,
                  bHit: bImpactFromState(s), tetrad: Math.abs(gNoStretch - g) / g,
                  // Точка пересечения и её азимут в плоскости диска: их
                  // потребляет эталон турбулентности ниже.
                  pos: mul(dirRad, r), psi: diskAzimuth(mul(dirRad, r)) });
      ri++;
    }
    if (s[0] >= U_HORIZON) return { list, stop: 'горизонт' };
    if (s[0] <= U_ESCAPE) return { list, stop: 'побег' };
  }
  return { list, stop: 'бюджет' };
}

// То, что должен увидеть шейдер: ПЕРВОЕ пересечение, попавшее в кольцо.
function predict(px, py, refine = REFINE, stretch = undefined, quad = rayTimeStep) {
  const { list } = crossings(px, py, refine, stretch, quad);
  const hit = list.find((c) => c.inRing);
  return hit ? { hit: true, ...hit, all: list } : { hit: false, all: list };
}

// Пересечение плоскости диска на шаге — копия planeCrossed из §3 index.html (веха 4б, К-3в-1): шаг, пришедший ровно в f = 0,
// засчитывается, выходящий из нуля — нет.
const planeCrossed = (fPrev, fCur) => fPrev !== 0 && fPrev * fCur <= 0;

// Эмуляция СХЕМЫ шейдера: смена знака f между шагами, линейная интерполяция
// внутри шага, шаг 0.04, время шага — правилом 4б, как rayTimeStepRule в §3 и §4:
// на длинном шаге ГЛ-8 по ln u, на прочих quad (timeStep4b, раздел «Лучи по обе
// стороны горизонта»). Нужна только для замера собственной ошибки шейдера,
// которой обоснованы допуски, и сигналов её порч: quad — простая трапеция,
// longStep = false — правило снято. В литералы её выход не идёт.
const GEN_GL8 = glNodes(8);
function emulateShader(px, py, quad = rayTimeStep, longStep = true) {
  const rayDir = rayFor(px, py);
  const r0 = len(CAM_POS);
  const e1 = mul(CAM_POS, 1 / r0);
  const cosFromOut = dot(rayDir, e1);
  const perp = sub(rayDir, mul(e1, cosFromOut));
  const sinTheta = len(perp);
  const e2 = mul(perp, 1 / sinTheta);
  const a = dot(e1, NORMAL), b = dot(e2, NORMAL);
  const u0 = 1 / r0;
  let s = [u0, u0 * Math.sqrt(1 - RS * u0) * (-cosFromOut) / sinTheta];
  const bImpact = bImpactFromState(s);
  const stepTime = (ua, wa, ub, wb, h) =>
    timeStep4b(ua, wa, ub, wb, h, bImpact, quad, (u, w, bb) => dtRayDphi(u, bb), null, longStep);
  let phi = 0, fPrev = a, hit = null, tRay = 0;
  for (let i = 0; i < MAX_STEPS; i++) {
    const h = adaptiveStep(s[0], s[1], STEP_BASE);
    const sPrev = s, phiPrev = phi;
    s = rk4Step(s, h);
    phi += h;
    const fCur = a * Math.cos(phi) + b * Math.sin(phi);
    if (!hit && planeCrossed(fPrev, fCur)) {
      const t = fPrev / (fPrev - fCur);
      const uC = sPrev[0] + t * (s[0] - sPrev[0]);
      const r = 1 / uC;
      if (r >= R_IN && r <= R_OUT) {
        const phiC = phiPrev + t * h;
        const wC = sPrev[1] + t * (s[1] - sPrev[1]);
        const dirRad = add(mul(e1, Math.cos(phiC)), mul(e2, Math.sin(phiC)));
        const dirTan = add(mul(e1, -Math.sin(phiC)), mul(e2, Math.cos(phiC)));
        const cosA = cosAngleAt(dirRad, dirTan, r, -wC / (uC * uC));
        hit = { hit: true, r, cosA, g: cameraShift(r, cosA),
                tRay: tRay + stepTime(sPrev[0], sPrev[1], uC, wC, t * h),
                bImpact, bHit: bImpactFromState([uC, wC]),
                psi: diskAzimuth(mul(dirRad, r)) };
      }
    }
    // Полный шаг — только если пересечение на нём не нашлось: иначе частичный
    // шаг выше сложился бы с полным. Порядок тот же, что в GLSL_MAIN.
    if (!hit) tRay += stepTime(sPrev[0], sPrev[1], s[0], s[1], h);
    fPrev = fCur;
    if (s[0] >= U_HORIZON || s[0] <= U_ESCAPE) break;
  }
  return hit ?? { hit: false };
}

// ------------------------------------------------- задержка Шапиро (внешний якорь)

// ЗАМКНУТАЯ ФОРМА, а не интеграл: координатное время луча от перицентра r₀ до
// радиуса r в слабом поле. Источник: Shapiro 1964, стандартная форма (см. также
// MTW «Gravitation», §40.4). Длины в r_s, время в r_s/c, поэтому M = GM/c² =
// r_s/2 = ½, и коэффициенты 2M и M при слагаемых поправки дают 1 и ½.
//
// ЗАЧЕМ ОНА ЗДЕСЬ. Это единственное место эталона, где ответ получен БЕЗ
// интегрирования вообще. Первое слагаемое — геометрия плоского пространства,
// остальное и есть задержка.
const shapiroDelayFlat = (r, r0) => Math.sqrt(r * r - r0 * r0);
const shapiroDelayGR = (r, r0) => {
  const s = Math.sqrt(r * r - r0 * r0);
  return Math.log((r + s) / r0) + 0.5 * Math.sqrt((r - r0) / (r + r0));
};

// ТОЧНЫЙ координатный интеграл того же участка — им замеряется, насколько
// слабополевая форма отстаёт от истины, и отсюда берётся допуск проверки §8.
// Ни РК4, ни уравнения Бине здесь нет: интегрируется dt/dr по самой метрике,
//     dt/dr = 1 / ((1 − r_s/r)·√(1 − b²(1 − r_s/r)/r²)),  b = r₀/√(1 − r_s/r₀),
// заменой r = r₀ + x², которая снимает корневую особенность в перицентре
// (в x = 0 предел конечен и берётся явно), составной формулой Симпсона.
function shapiroExact(r, r0, n = 4000000) {
  const b = r0 / Math.sqrt(1 - RS / r0);
  const f = (x) => {
    if (x === 0) {
      // √V ≈ x·√(dV/dr|r₀), dV/dr = b²(2/r³ − 3·r_s/r⁴).
      const dV = b * b * (2 / r0 ** 3 - 3 * RS / r0 ** 4);
      return 2 / ((1 - RS / r0) * Math.sqrt(dV));
    }
    const rr = r0 + x * x;
    const V = 1 - b * b / (rr * rr) * (1 - RS / rr);
    return 2 * x / ((1 - RS / rr) * Math.sqrt(V));
  };
  const xMax = Math.sqrt(r - r0);
  const N = n % 2 ? n + 1 : n, h = xMax / N;
  let sum = 0;
  for (let i = 0; i <= N; i++) sum += (i === 0 || i === N ? 1 : i % 2 ? 4 : 2) * f(i * h);
  return sum * h / 3;
}

// Ход НАШЕЙ схемы до перицентра — копия rayTimeToPericenter из §3. Нужна только
// для замеров, которыми обоснован допуск: сходимости по шагу и сигналов порч.
// В литералы её выход не идёт — литерал берётся из замкнутой формы выше.
//
// Три рычага, и каждый — правдоподобная порча, а не удобная: corrected снимает
// поправочный член квадратуры (остаётся простая трапеция), grOn убирает
// множитель (1 − r_s·u) из подынтегральной функции, usePericenterAsB подменяет
// прицельный параметр радиусом ближайшего подхода.
function traceToPericenter(rStart, rPeri, stepBase,
                           { corrected = true, grOn = true, usePericenterAsB = false } = {}) {
  const uPeri = 1 / rPeri;
  const bTrue = 1 / (uPeri * Math.sqrt(1 - RS * uPeri));
  const bUsed = usePericenterAsB ? rPeri : bTrue;
  const f = grOn ? dtRayDphi : (u, b) => 1 / (u * u * b);
  const f2 = grOn ? dtRayDphi2 : (u, w, b) => f(u, b) * (-2 / u) * w;
  const step = (uP, wP, uN, wN, h, b) =>
    0.5 * h * (f(uP, b) + f(uN, b))
    + (corrected ? h * h / 12 * (f2(uP, wP, b) - f2(uN, wN, b)) : 0);
  const u0 = 1 / rStart;
  let s = [u0, Math.sqrt(1 / (bTrue * bTrue) - u0 * u0 + RS * u0 ** 3)];
  let tRay = 0;
  for (let i = 0; i < 2000000; i++) {
    const h = adaptiveStep(s[0], s[1], stepBase);
    const prev = s;
    s = rk4Step(s, h);
    if (s[1] < 0) {
      const frac = prev[1] / (prev[1] - s[1]);
      const uC = prev[0] + frac * (s[0] - prev[0]);
      tRay += step(prev[0], prev[1], uC, 0, h * frac, bUsed);
      return { tRay, steps: i + 1, bTrue };
    }
    tRay += step(prev[0], prev[1], s[0], s[1], h, bUsed);
  }
  throw new Error('перицентр не достигнут');
}

// ------------------------------------------------------------------ прогон

process.stdout.write(`Геометрия прочитана из index.html:
  камера ${CAM_R} r_s, наклон диска ${INC_DEG}°, кольцо ${R_IN}…${R_OUT} r_s
  сетка пробы ${W}×${H}, половина поля зрения ${HALF_FOV_DEG}°
  шаг шейдера ${STEP_BASE}, бюджет ${MAX_STEPS}; шаг эталона мельче в ${REFINE} раз

`);

// Высота камеры над плоскостью диска и её проекция на эту плоскость — числа
// из комментария к DISK_INCLINATION_DEG, они объясняют долю кадра под диском.
const camHeight = Math.abs(dot(CAM_POS, NORMAL));
const camProjection = Math.sqrt(CAM_R * CAM_R - camHeight * camHeight);

const field = [];
let hits = 0, rMin = Infinity, rMax = 0, gMin = Infinity, gMax = 0;
let lensed = 0, doubleInRing = 0;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const p = predict(x, y);
    field.push(p);
    if (!p.hit) continue;
    hits++;
    rMin = Math.min(rMin, p.r); rMax = Math.max(rMax, p.r);
    gMin = Math.min(gMin, p.g); gMax = Math.max(gMax, p.g);
    if (p.k > 0) lensed++;
    if (p.all.filter((c) => c.inRing).length >= 2) doubleInRing++;
  }
}
const at = (x, y) => field[y * W + x];

// ------------------------------------------------ свечение на настоящем кадре
//
// Кадр собирается здесь целиком, по трём каналам, и над ним прогоняется тот же
// проход свечения, что стоит в §5. Нужно это НЕ ПРОВЕРКЕ, а замерам: строка §8
// стоит на импульсе, у которого потеря за край равна нулю по построению, а
// здесь меряется ровно то, чего импульс показать не может, — сколько света
// уходит из настоящего кадра за его границу и что свечение делает с пиком.
//
// ЗВЁЗД В ЭТОМ КАДРЕ НЕТ, и это надо держать в уме: генератор считает диск, а
// заглушку звёздного неба — нет. Для доли ушедшего за край это безразлично:
// порог 1.0 стоит выше самой яркой звезды кадра пробы — 0.1313 ед. буфера в
// WARP и 0.1163 на GTX 1080 по яркости Y при масштабе неба по первому слою
// (решение владельца D-4а-5, замер задачи 4 вехи 4а; заглушка до вехи 4а давала
// 0.5622). Свечение режет каждый канал, поэтому мерено и по наибольшему каналу
// неба кадра пробы: 0.1452 (WARP) и 0.1286 (GTX 1080), замер раунда правок 1, —
// на этом кадре в надпороговую часть небо не попадает вовсе, и уносить за край
// ему нечего. На других кадрах звёзды выше порога бывают (счёт — у
// BLOOM_THRESHOLD в index.html). А вот сумма ПО КАДРУ здесь про диск, а не про
// всё, что видит шейдер, — поэтому доля ушедшего ниже отнесена к надпороговой
// части, а не к полной сумме кадра.

// Настоящий кадр диска, три канала, ед. буфера.
const bloomFrame = new Float64Array(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const p = at(x, y);
  if (!p.hit) continue;
  const rgb = diskRadiance(p.r, p.cosA);
  for (let c = 0; c < 3; c++) bloomFrame[(y * W + x) * 3 + c] = rgb[c];
}

// Проход свечения над полем w×h×3. Повторяет §5 шаг в шаг, включая граничную
// политику: отсчёт за краем не берётся, а вес его в знаменателе остаётся —
// значит свет за край УХОДИТ.
function bloomApplyField(src, w, h) {
  const above = Float64Array.from(src, (v) => Math.max(v - BLOOM_THRESHOLD, 0));
  const halo = new Float64Array(w * h * 3);
  const wsumTotal = BLOOM_WEIGHTS.reduce((a, b) => a + b, 0);
  for (let i = 0; i < BLOOM_SIGMA_FRAC.length; i++) {
    const sigma = bloomSigmaPx(i, h);
    const radius = bloomRadiusPx(sigma);
    const taps = bloomTaps1D(sigma, radius);
    const tmp = new Float64Array(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let d = -radius; d <= radius; d++) {
        const q = x + d;
        if (q >= 0 && q < w) acc += taps[d + radius] * above[(y * w + q) * 3 + c];
      }
      tmp[(y * w + x) * 3 + c] = acc;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let d = -radius; d <= radius; d++) {
        const q = y + d;
        if (q >= 0 && q < h) acc += taps[d + radius] * tmp[(q * w + x) * 3 + c];
      }
      halo[(y * w + x) * 3 + c] += BLOOM_WEIGHTS[i] * acc / wsumTotal;
    }
  }
  return {
    out: Float64Array.from(src, (v, k) => v - BLOOM_STRENGTH * above[k] + BLOOM_STRENGTH * halo[k]),
    above,
  };
}

const bloomApplied = bloomApplyField(bloomFrame, W, H);
const bloomSum = (a) => a.reduce((s, v) => s + v, 0);
const bloomFrameSumBefore = bloomSum(bloomFrame);
const bloomFrameSumAfter = bloomSum(bloomApplied.out);
const bloomAboveSum = bloomSum(bloomApplied.above);
// Ушедшее за край, отнесённое к надпороговой части: именно её проход и
// перераспределяет, и только из неё что-то может уйти наружу.
const bloomEscaped = (bloomFrameSumBefore - bloomFrameSumAfter) / (BLOOM_STRENGTH * bloomAboveSum);
// То же, отнесённое ко всей сумме кадра диска, — это и есть «на сколько
// потемнел кадр целиком».
const bloomFrameLoss = (bloomFrameSumBefore - bloomFrameSumAfter) / bloomFrameSumBefore;

// НАСКОЛЬКО НАДПОРОГОВЫЙ СВЕТ ДАЛЁК ОТ КРАЯ КАДРА. Уйти наружу может только
// то, что лежит ближе радиуса свёртки к границе, поэтому эта величина и решает,
// теряется ли что-нибудь вообще. Меряется в пикселях и в долях ПОЛУКАДРА —
// доля переносится на кадр другого поля зрения, пиксели нет.
// Считается ПО ОСЯМ РАЗДЕЛЬНО, и это не педантизм: у пробы кадр квадратный, а у
// приложения 16:9 при другом поле зрения, и связывающая ось при переносе
// МЕНЯЕТСЯ. Один общий минимум скрыл бы, по какой оси он получен, и пересчёт на
// живой кадр пришлось бы делать вслепую.
let bloomEdgeMarginX = Infinity, bloomEdgeMarginY = Infinity;
// Доля пикселей кадра, у которых хоть один канал выше порога.
let bloomAbovePixels = 0, bloomHitPixels = 0;
for (let k = 0; k < W * H; k++) {
  const lit = bloomFrame[k * 3] + bloomFrame[k * 3 + 1] + bloomFrame[k * 3 + 2] > 0;
  if (lit) bloomHitPixels++;
  if (bloomApplied.above[k * 3] > 0 || bloomApplied.above[k * 3 + 1] > 0
      || bloomApplied.above[k * 3 + 2] > 0) {
    bloomAbovePixels++;
    const x = k % W, y = Math.floor(k / W);
    bloomEdgeMarginX = Math.min(bloomEdgeMarginX, x, W - 1 - x);
    bloomEdgeMarginY = Math.min(bloomEdgeMarginY, y, H - 1 - y);
  }
}
const bloomEdgeMargin = Math.min(bloomEdgeMarginX, bloomEdgeMarginY);

// ПЕРЕСЧЁТ ЗАПАСА ДО КРАЯ НА ЖИВОЕ ПОЛЕ ЗРЕНИЯ.
//
// ЗДЕСЬ БЫЛА ОШИБКА, И СТОИЛА ОНА ЗАВЫШЕНИЯ. Прежняя редакция делила ГОТОВОЕ
// отношение «запас / радиус свёртки» на увеличение поля зрения. Увеличение
// действует не на зазор у края, а на РАССТОЯНИЕ точки ОТ ЦЕНТРА: точка с
// нормированной координатой n (единица = полуось кадра) при смене поля уезжает
// в n' = n · tan(полполя пробы) / tan(полполя живого), и только ПОТОМ из неё
// получается зазор 1 − n'. Делить сам зазор нельзя ни при каком поле.
//
// Живой аспект 16:9 — ДОПУЩЕНИЕ О МОНИТОРЕ, а не константа приложения: аспект
// там берётся из окна (uAspect = sceneRT.width / sceneRT.height). Поле зрения —
// не допущение, оно читается из §1 тем же num(), что и всё остальное.
const LIVE_HALF_FOV_X_DEG = num('DEFAULT_FOV_X_DEG');
const LIVE_ASPECT = 16 / 9;
const PROBE_TAN_X = Math.tan(HALF_FOV_DEG * Math.PI / 180);
const PROBE_TAN_Y = PROBE_TAN_X / (W / H);
const LIVE_TAN_X = Math.tan(LIVE_HALF_FOV_X_DEG * Math.PI / 180);
const LIVE_TAN_Y = LIVE_TAN_X / LIVE_ASPECT;
// Зазор у края в долях ПОЛУОСИ, на которой он замерен.
const bloomLiveGap = (marginPx, halfAxisPx, tanProbe, tanLive) =>
  1 - (1 - marginPx / halfAxisPx) * (tanProbe / tanLive);
// Он же в долях ВЫСОТЫ живого кадра — в тех единицах, в которых задан радиус
// свёртки (σ — доля высоты). Полуширина живого кадра равна аспект/2 высоты,
// полувысота — 1/2.
const bloomLiveGapX = bloomLiveGap(bloomEdgeMarginX, W / 2, PROBE_TAN_X, LIVE_TAN_X) * LIVE_ASPECT / 2;
const bloomLiveGapY = bloomLiveGap(bloomEdgeMarginY, H / 2, PROBE_TAN_Y, LIVE_TAN_Y) / 2;
// Радиус самой широкой свёртки в тех же долях высоты. Без округления вверх:
// на живом кадре высота другая, и ceil даёт другую поправку — а завышать
// радиус здесь безопаснее, чем занижать.
const bloomLiveRadiusFrac = BLOOM_RADIUS_SIGMAS * BLOOM_SIGMA_FRAC[BLOOM_SIGMA_FRAC.length - 1];
const bloomLiveMarginX = bloomLiveGapX / bloomLiveRadiusFrac;
const bloomLiveMarginY = bloomLiveGapY / bloomLiveRadiusFrac;

// Что свечение делает с пиком кадра и с его окрестностью — в единицах буфера,
// на экране (значение кривой сжатия) и в кодах sRGB.
const bloomLumAt = (a, k) => relLuminance([a[k * 3], a[k * 3 + 1], a[k * 3 + 2]]);
let bloomPeakK = 0;
for (let k = 0; k < W * H; k++) if (bloomLumAt(bloomFrame, k) > bloomLumAt(bloomFrame, bloomPeakK)) bloomPeakK = k;
const bloomPeakBefore = bloomLumAt(bloomFrame, bloomPeakK);
const bloomPeakAfter = bloomLumAt(bloomApplied.out, bloomPeakK);
// Самый большой ПОДЪЁМ кода sRGB по кадру — то, ради чего свечение и заведено:
// где ореол виден лучше всего.
let bloomGainK = 0, bloomGainCodes = 0;
for (let k = 0; k < W * H; k++) {
  const g = srgbCode(toneMap(bloomLumAt(bloomApplied.out, k) * EXPOSURE))
          - srgbCode(toneMap(bloomLumAt(bloomFrame, k) * EXPOSURE));
  if (g > bloomGainCodes) { bloomGainCodes = g; bloomGainK = k; }
}
// Новый максимум кадра ПОСЛЕ свечения — он мог уехать с прежнего пикселя.
let bloomNewPeak = 0;
for (let k = 0; k < W * H; k++) bloomNewPeak = Math.max(bloomNewPeak, bloomLumAt(bloomApplied.out, k));

// СРЕДНИЙ УРОВЕНЬ КАДРА НА ЭКРАНЕ — ровно та величина, о которой говорит
// неравенство Йенсена, и печатается она потому, что §1 index.html на этот
// замер ССЫЛАЕТСЯ. До раунда правок 2 генератор печатал только пик и самый
// выигравший пиксель — ДВЕ ТОЧКИ, — а утверждение рядом с ними было про
// СРЕДНЕЕ ПО КАДРУ. Утверждение сильнее печати есть тот же дефект, что
// утверждение сильнее замера, и лечится он печатью, а не смягчением слов.
//
// Считается по кривой сжатия (значение на экране), а не в единицах буфера: в
// линейных единицах сумма сохраняется по построению, и говорить там не о чем.
// Рядом — среднее по КОДАМ sRGB и счёт пикселей, которым проход прибавил и
// убавил: подъём среднего на тысячные долей ничего не значил бы, если бы
// поярчавших было столько же, сколько потускневших.
let bloomScreenSumBefore = 0, bloomScreenSumAfter = 0;
let bloomCodeSumBefore = 0, bloomCodeSumAfter = 0;
let bloomBrighterPx = 0, bloomDimmerPx = 0;
for (let k = 0; k < W * H; k++) {
  const a = toneMap(bloomLumAt(bloomFrame, k) * EXPOSURE);
  const b = toneMap(bloomLumAt(bloomApplied.out, k) * EXPOSURE);
  bloomScreenSumBefore += a;
  bloomScreenSumAfter += b;
  bloomCodeSumBefore += srgbCode(a);
  bloomCodeSumAfter += srgbCode(b);
  if (b > a) bloomBrighterPx++; else if (b < a) bloomDimmerPx++;
}
const bloomScreenMeanBefore = bloomScreenSumBefore / (W * H);
const bloomScreenMeanAfter = bloomScreenSumAfter / (W * H);
const bloomCodeMeanBefore = bloomCodeSumBefore / (W * H);
const bloomCodeMeanAfter = bloomCodeSumAfter / (W * H);

// Асимметрия бимминга внутри полосы радиусов вокруг пика профиля.
let bandMax = 0, bandMin = Infinity, bandMaxPx = null, bandMinPx = null, bandN = 0;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const p = at(x, y);
  if (!p.hit || Math.abs(p.r - R_PEAK) > BAND) continue;
  bandN++;
  if (p.g > bandMax) { bandMax = p.g; bandMaxPx = [x, y]; }
  if (p.g < bandMin) { bandMin = p.g; bandMinPx = [x, y]; }
}

// Три разных «аналитических потолка» асимметрии, которые легко перепутать.
// Все три — отношение БОЛОМЕТРИЧЕСКИХ яркостей, то есть отношение g в ЧЕТВЁРТОЙ
// степени (I_ν/ν³ — лоренц-инвариант, Rybicki & Lightman §4.9): на них стоит
// строка §8 «асимметрия болометрической яркости сторон на радиусе пика
// профиля», которая меряет множитель g, а не цвет. Видимая яркость (веха 3.5)
// идёт как Y(g·T), и её потолок для зеркальной пары печатается отдельно, у
// самой пары.
const edgeOnRatio = (r) => ((1 + keplerianBeta(r)) / (1 - keplerianBeta(r))) ** 4;
const cosMax = Math.max(...field.filter((p) => p.hit && Math.abs(p.r - R_PEAK) <= BAND)
                                .map((p) => Math.abs(p.cosA)));
const sameRadius = ((1 + keplerianBeta(R_PEAK) * cosMax) / (1 - keplerianBeta(R_PEAK) * cosMax)) ** 4;
// Гравитационная часть по полосе не сокращается: она гуляет вместе с радиусом.
const gravSpread = Math.sqrt(1 - RS / (R_PEAK + BAND)) / Math.sqrt(1 - RS / (R_PEAK - BAND));

// Расхождение тонкого эталона со схемой шейдера — им обоснованы оба допуска.
let disagree = 0, worstR = 0, worstG = 0;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const p = at(x, y), e = emulateShader(x, y);
  if (p.hit !== e.hit) { disagree++; continue; }
  if (!p.hit) continue;
  worstR = Math.max(worstR, Math.abs(e.r - p.r) / p.r);
  worstG = Math.max(worstG, Math.abs(e.g - p.g) / p.g);
}

// ------------------------------------------------ яркость и цвет по кадру

// Максимум яркости ПО КАДРУ — то число, от которого выбрана EXPOSURE_AT_START.
// Ищется перебором пикселей, а не подстановкой известного радиуса: при наклоне
// 80° и камере снаружи кольца луч не подходит к плоскости диска ближе
// некоторого угла, поэтому |cos α| = 1 в кадре недостижим и осесимметричный
// потолок DISK_PEAK_LUMINANCE кадром не выбирается.
let frameMax = 0, frameMaxPx = null, frameMaxHit = null;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const p = at(x, y);
  if (!p.hit) continue;
  const l = relLuminance(diskRadiance(p.r, p.cosA));
  if (l > frameMax) { frameMax = l; frameMaxPx = [x, y]; frameMaxHit = p; }
}

// ЗЕРКАЛЬНАЯ ПАРА — то, чем меряется асимметрия сторон диска.
//
// Кадр геометрически симметричен относительно x → −x: камера сидит на оси +z,
// нормаль диска лежит в плоскости y–z, поэтому пиксели (x, y) и (W−1−x, y)
// смотрят на ОДИН И ТОТ ЖЕ радиус кольца, а cos α у них переворачивается.
// Значит T_emit у пары совпадает до бита, гравитационная часть g тоже, и на
// одном радиусе отношение видимых яркостей определяет один только множитель g —
// через Y(g·T), а не как g⁴ (веха 3.5), — ровно та величина, которую обещает
// строка приёмки.
//
// Максимум по половине кадра против максимума по другой половине этим НЕ
// является: два максимума садятся на разные радиусы, и в отношении остаётся
// не только Доплер, но и перепад температуры с гравитационным смещением.
// Величина настоящая (печатается ниже, «максимум по левой половине кадра против
// максимума по правой»), но описывает она не бимминг, а «в левой половине кадра
// диск ярче, чем в правой».
// Тот же разбор, что у DISK_BEAMING_BAND_RS в §8, только про яркость.
const mirrorOf = (x) => W - 1 - x;
let pairLum = 0, pairPx = null, pairMirror = null;
for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) {
  const p = at(x, y), q = at(mirrorOf(x), y);
  if (!p.hit || !q.hit) continue;
  const l = relLuminance(diskRadiance(p.r, p.cosA));
  if (l > pairLum) { pairLum = l; pairPx = { x, y, ...p }; pairMirror = { x: mirrorOf(x), y, ...q }; }
}
const pairLumRight = relLuminance(diskRadiance(pairMirror.r, pairMirror.cosA));
const pairRatioHdr = pairLum / pairLumRight;
const pairRatioDisplayed = toneMap(pairLum * EXPOSURE) / toneMap(pairLumRight * EXPOSURE);
// Потолок бимминга на радиусе пары: вид точно с ребра, |cos α| = 1.
// Болометрический — ((1 + β)/(1 − β))⁴; видимый — Y(g₊·T)/Y(g₋·T) при тех же
// cos α = ±1 и температуре испускания пары (веха 3.5).
const pairCeiling = edgeOnRatio(pairPx.r);
const pairTEmit = diskTemperature4(pairPx.r) ** 0.25;
const pairCeilingVisible = visibleLum(cameraShift(pairPx.r, 1) * pairTEmit)
                         / visibleLum(cameraShift(pairPx.r, -1) * pairTEmit);

// Доли площади кольца, попадающие на нижние ветви приближения локуса. Числа
// идут в комментарий к planckLocusXy в §4: они объясняют, почему обе нижние
// ветви несущие, а не декоративные. Площадь, а не радиус: кольцо считается по
// 2πr dr, поэтому холодная внешняя часть весит больше, чем кажется по радиусу.
let areaAll = 0, areaBelow4000 = 0, areaBelow2222 = 0;
for (let r = R_IN; r <= R_OUT; r += 1e-4) {
  const w = r;                       // вес 2πr dr с точностью до общего множителя
  const T = diskTemperature4(r) ** 0.25;
  areaAll += w;
  if (T < 4000) areaBelow4000 += w;
  if (T < 2222) areaBelow2222 += w;
}

// ------------------------------------------------- выбор опорных пикселей

// Разброс по четырём соседям: мера обусловленности. Пиксель на резком градиенте
// годится в опорные, только если сам сошёлся, — соседи ему не указ, но знать
// про градиент полезно.
function spread(x, y) {
  const p = at(x, y);
  let sr = 0, sg = 0;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const q = at(x + dx, y + dy);
    if (!q || !q.hit || q.k !== p.k) return { sr: Infinity, sg: Infinity };
    sr = Math.max(sr, Math.abs(q.r - p.r) / p.r);
    sg = Math.max(sg, Math.abs(q.g - p.g) / p.g);
  }
  return { sr, sg };
}

// Каждый класс — предикат плюс правило выбора среди подошедших. Классы, а не
// зашитые координаты: после сдвига камеры прежние координаты потеряли бы свой
// класс молча, а набор обязан покрывать те же шесть путей кода.
// maxSpread — потолок разброса по соседям: он отсекает пиксели, сидящие на
// обрыве, где сотая доля пикселя меняет ответ вдвое. У класса «второе
// пересечение» потолка нет: вся дуга вторичного изображения тонкая, обрыв
// у неё с обеих сторон, и обусловленность там подтверждается не соседями, а
// собственной сходимостью при сгущении шага.
//
// best — правило выбора среди подошедших. По умолчанию берётся САМЫЙ
// ЧУВСТВИТЕЛЬНЫЙ к потере растяжения тетрада: это слабейший из дефектов,
// которые набор обязан ловить, и чем сильнее сигнал, тем больше запас у
// допуска. Правило детерминированное, порядок обхода фиксирован.
const CLASSES = [
  { name: 'ближняя сторона, cos α ≈ 0',
    why: '«пол» перед камерой; луч пересекает плоскость полого',
    ok: (p) => p.k === 0 && Math.abs(p.cosA) < 0.02 && p.r > (R_IN + R_OUT) / 2,
    maxSpread: 0.03 },
  { name: 'вне обеих осей',
    why: 'a и b оба ненулевые: держит член b·sin φ в поиске пересечений',
    ok: (p, x, y) => p.k === 0 && p.cosA > 0.6 && p.cosA < 0.75 && x < W / 2 && y < H / 2,
    maxSpread: 0.03 },
  { name: 'приближающаяся сторона у пика профиля',
    why: 'максимум g по кадру; вместе с зеркалом держит направление вращения',
    ok: (p, x) => p.k === 0 && Math.abs(p.r - R_PEAK) < 0.2 && p.cosA > 0.95 && x < W / 2,
    maxSpread: 0.03,
    best: (a, b) => b.g - a.g },
  { name: 'зеркало предыдущего',
    mirrorOf: 2,
    why: 'x → −x: радиус обязан совпасть, cos α — перевернуться' },
  { name: 'дальняя сторона у внешнего края кольца',
    why: 'дальняя половина кольца, радиус в трёх r_s от внешней границы',
    ok: (p, x, y) => p.k === 0 && p.r > R_OUT - 3 && y > H / 2,
    maxSpread: 0.05 },
  { name: 'второе пересечение плоскости (k ≥ 1)',
    why: 'держит правило «переход ВНЕ кольца пропускаем и ищем дальше»',
    ok: (p) => p.k >= 1,
    maxSpread: Infinity },
  { name: 'два попадания ВНУТРЬ кольца',
    why: 'держит правило «берётся ПЕРВОЕ попадание» — оптическую толщину диска',
    ok: (p) => {
      const inRing = p.all.filter((c) => c.inRing);
      return inRing.length >= 2 && Math.abs(inRing[1].r - inRing[0].r) / inRing[0].r > 0.2;
    },
    maxSpread: 0.03 },
];

const anchors = [];
for (const cls of CLASSES) {
  if (cls.mirrorOf !== undefined) {
    const src = anchors[cls.mirrorOf];
    const x = W - 1 - src.x, y = src.y;
    const p = at(x, y);
    if (!p.hit) throw new Error(`зеркало пикселя (${src.x},${src.y}) не попало в диск`);
    const sp = spread(x, y);
    anchors.push({ ...cls, x, y, ...p, spreadR: sp.sr, spreadG: sp.sg });
    continue;
  }
  // Кандидаты класса до фильтра по обусловленности.
  const raw = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const p = at(x, y);
    if (!p.hit || !cls.ok(p, x, y)) continue;
    const sp = spread(x, y);
    raw.push({ x, y, ...p, spreadR: sp.sr, spreadG: sp.sg });
  }
  if (raw.length === 0) {
    throw new Error(`класс «${cls.name}»: под предикат не подошёл ни один пиксель кадра. `
      + `Геометрия изменилась настолько, что класс из кадра исчез: пересматривать надо `
      + `предикат, а не фильтр обусловленности.`);
  }
  // Потолок разброса ослабляется вдвое, пока класс не наберёт кандидатов.
  // Отодвинутая камера ужимает диск в кадре, и та же деталь ложится на меньшее
  // число пикселей: разброс по соседям растёт, хотя физика не менялась. Жёсткий
  // потолок останавливал бы генератор ровно там, ради чего он и написан, — при
  // переносе камеры. Ослабление печатается вслух, а обусловленность выбранного
  // пикселя видна по его собственной сходимости при сгущении шага и по
  // расхождению со схемой шейдера — обе цифры печатаются рядом.
  let cap = cls.maxSpread, relaxed = 0, found = [];
  while (found.length === 0 && relaxed <= 8) {
    found = raw.filter((c) => c.spreadR <= cap);
    if (found.length === 0) { cap *= 2; relaxed++; }
  }
  // Весь класс на обрыве: у всех кандидатов разброс бесконечен, потому что
  // сосед не попал в диск или попал другим по счёту пересечением. Фильтр
  // обусловленности здесь снимается ЦЕЛИКОМ, и это надо говорить вслух, а не
  // прятать за словами «потолок ослаблен вдвое N раз»: ослабление потолка и
  // снятие фильтра — разные события. Судит такой пиксель гейт годности ниже.
  let unfiltered = false;
  if (found.length === 0) { found = raw; unfiltered = true; }
  const best = cls.best ?? ((a, b) => b.tetrad - a.tetrad);
  found.sort((a, b) => best(a, b) || (a.y - b.y) || (a.x - b.x));
  anchors.push({ ...cls, ...found[0], candidates: found.length,
                 rawCandidates: raw.length, cap, relaxed, unfiltered });
}

// Сходимость и чувствительность каждого опорного пикселя.
for (const a of anchors) {
  const finer = predict(a.x, a.y, REFINE_CHECK);
  a.convR = Math.abs(finer.r - a.r) / a.r;
  a.convG = Math.abs(finer.g - a.g) / a.g;
  const em = emulateShader(a.x, a.y);
  a.emR = em.hit ? Math.abs(em.r - a.r) / a.r : Infinity;
  a.emG = em.hit ? Math.abs(em.g - a.g) / a.g : Infinity;
  // Время вдоль луча: сходимость эталона по шагу, отклонение схемы шейдера,
  // дрейф прицельного параметра и сигналы двух порч, обе в обеих копиях сразу:
  // откат корректированной трапеции к простой и откат правила длинного шага.
  a.convT = Math.abs(finer.tRay - a.tRay) / a.tRay;
  a.emT = em.hit ? Math.abs(em.tRay - a.tRay) / a.tRay : Infinity;
  a.bDrift = em.hit ? Math.abs(em.bHit - em.bImpact) / em.bImpact : Infinity;
  const emTrap = emulateShader(a.x, a.y, rayTimeStepTrapezoid);
  a.trapT = emTrap.hit ? Math.abs(emTrap.tRay - a.tRay) / a.tRay : Infinity;
  const emNoRule = emulateShader(a.x, a.y, rayTimeStep, false);
  a.noRuleT = emNoRule.hit ? Math.abs(emNoRule.tRay - a.tRay) / a.tRay : Infinity;
  // Что даёт снятие охранника «первое попадание»: побеждает ПОСЛЕДНЕЕ.
  const inRing = a.all.filter((c) => c.inRing);
  a.lastR = inRing[inRing.length - 1].r;
  a.lastG = inRing[inRing.length - 1].g;
  // Цвет и наблюдаемая температура в этой же точке. Отклонение СХЕМЫ шейдера
  // по цвету считается отдельно от отклонения по r и g: яркость идёт по
  // температуре круто — болометрическая как четвёртая степень, видимая с
  // показателем от 4.0 у самого яркого пикселя кадра до 9.7 у самого холодного
  // опорного (замер кодом §3), — поэтому ошибка радиуса и множителя входит в
  // цвет усиленной, и обосновывать ею допуск проверки цвета нельзя.
  a.tObs = (cameraShift(a.r, a.cosA) ** 4 * diskTemperature4(a.r)) ** 0.25;
  a.rgb = diskRadiance(a.r, a.cosA);
  a.emRgb = em.hit ? diskRadiance(em.r, em.cosA) : [0, 0, 0];
  a.emColor = Math.max(...a.rgb.map((v, i) => (v > 0 ? Math.abs(a.emRgb[i] - v) / v : 0)));
  // Турбулентность в этой же точке при часах, на которых §8 снимает пробу.
  // convPsi/emPsi — сходимость и отклонение схемы шейдера по АЗИМУТУ, ими
  // обоснован допуск проверки азимута; noiseEm — то же по значению шума, и
  // это число решает, можно ли вообще сверять шум шейдера с литералом.
  a.convPsi = Math.abs(finer.psi - a.psi);
  a.emPsi = em.hit ? Math.abs(em.psi - a.psi) : Infinity;
  a.noise = turbulenceNoise(a.r, a.psi, TURB_PROBE_SIM_TIME - a.tRay);
  a.noiseEm = em.hit
    ? Math.abs(turbulenceNoise(em.r, em.psi, TURB_PROBE_SIM_TIME - em.tRay) - a.noise)
    : Infinity;
  a.noiseConv = Math.abs(
    turbulenceNoise(finer.r, finer.psi, TURB_PROBE_SIM_TIME - finer.tRay) - a.noise);
  // Цвет той же точки при включённой турбулентности и во сколько раз меняется
  // каждый канал. Отношение ВИДИМЫХ ЯРКОСТЕЙ выходит Y((1 + A·n)·T_набл)/Y(T_набл)
  // — цветность нормирована на единичную яркость, поэтому relLuminance несёт ровно
  // Y, — а отношения КАНАЛОВ расходятся: горячее синее. hueShift и есть мера
  // расхождения, отнесённая к самому шуму, чтобы сравнивать пиксели с разным n.
  a.rgbTurb = diskRadiance(a.r, a.cosA, 1 + TURB_AMPLITUDE * a.noise);
  a.lumRatio = relLuminance(a.rgbTurb) / relLuminance(a.rgb);
  a.hueShift = ((a.rgbTurb[2] / a.rgb[2]) / (a.rgbTurb[0] / a.rgb[0]) - 1) / a.noise;
  // Угловая скорость в этой точке — литерал, которым §8 сверяет СКОРОСТЬ
  // сноса. Без него набор слеп к тому, с какой быстротой едет узор: форму
  // литералы шума задают, а темп — нет.
  a.omega = omegaKepler(a.r);
  // ОТНОШЕНИЕ ВИДИМЫХ ЯРКОСТЕЙ при производственной амплитуде — литерал, в
  // котором сама амплитуда ОСТАЛАСЬ: Y((1 + A·n)·T_набл)/Y(T_набл). С вехи 3.5 это
  // не (1 + A·n)⁴ — световая отдача сама зависит от температуры, — но амплитуда
  // в нём по-прежнему стоит. Сверять с ним измеренное отношение, а не делить на
  // амплитуду и сверять чистый шум: во втором случае она сокращается
  // алгебраически и выпадает из утверждения вовсе.
  a.ratio = a.lumRatio;
  // Та же чувствительность к геометрии, но в единицах отношения: допуск строки
  // теперь стоит здесь, а не в единицах шума.
  a.ratioEm = Math.abs(
    relLuminance(diskRadiance(a.r, a.cosA, 1 + TURB_AMPLITUDE * (a.noise + a.noiseEm)))
    / relLuminance(a.rgb) - a.ratio);
}

// ------------------------------------------------------- смаз (задача 5)
//
// Кадр камеры есть СРЕДНЕЕ поля яркости за время открытого затвора, а не его
// мгновенное значение. Здесь считается ровно то же среднее, что в шейдере, но
// по СВОЕЙ геометрии луча (аналитические корни, шаг в восемь раз мельче) и в
// double.
//
// ЗАЧЕМ ВООБЩЕ ЛИТЕРАЛ. Отношение яркостей смазанного кадра к гладкому — это
// единственная величина, в которую входит ВРЕМЯ ВЫБОРОК. Всё остальное про смаз
// (что цикл есть, что делится на N) видно и при выборках, взятых на одном
// времени, — а такой смаз не смаз.
const BLUR_SAMPLES = num('MOTION_BLUR_SAMPLES');
const SHUTTER_FRACTION = num('SHUTTER_FRACTION');
// Оборот вещества на ISCO в единицах r_s/c. Это и есть выдержка проверки
// «полное размытие»: за неё вещество внутреннего края обходит кольцо целиком.
const ISCO_TURN = 2 * Math.PI / omegaKepler(R_IN);

// Смещения выборок внутри выдержки, ПРАВИЛО СРЕДНЕЙ ТОЧКИ: k-я выборка берётся
// в середине k-го из n равных подынтервалов. Копия формулы из
// diskRadianceBlurred (§4 index.html), и разъехаться им нельзя — на этом стоит
// весь литерал ниже.
const blurOffsets = (shutter, n) =>
  Array.from({ length: n }, (_, k) => ((k + 0.5) / n - 0.5) * shutter);
// То же ЛЕВОЙ суммой Римана — формула, которую выписывал план вехи. Нужна не
// для кода, а для сигнала порчи: она измеряет, что стоит на кону в выборе
// правила квадратуры.
const blurOffsetsLeft = (shutter, n) =>
  Array.from({ length: n }, (_, k) => (k / n - 0.5) * shutter);

// Средняя ЯРКОСТЬ точки диска за выдержку, отнесённая к яркости гладкого диска
// в той же точке. Турбулентность включена, вспышки нет — ровно та обстановка, в
// которой сняты все прочие литералы турбулентности.
function blurRatio(hit, shutter, { n = BLUR_SAMPLES, offsets = blurOffsets } = {}) {
  const smooth = relLuminance(diskRadiance(hit.r, hit.cosA));
  const base = TURB_PROBE_SIM_TIME - hit.tRay;
  let sum = 0;
  for (const dt of offsets(shutter, n)) {
    const noise = turbulenceNoise(hit.r, hit.psi, base + dt);
    sum += relLuminance(diskRadiance(hit.r, hit.cosA, 1 + TURB_AMPLITUDE * noise));
  }
  return sum / n / smooth;
}

for (const a of anchors) {
  const em = emulateShader(a.x, a.y);
  // ЛИТЕРАЛ ПРОВЕРКИ: отношение при выдержке в оборот на ISCO.
  a.blurRatio = blurRatio(a, ISCO_TURN);
  // Угловой путь вещества за выдержку: за оборот на ISCO вещество на радиусе r
  // проходит Ω(r)·T = 2π·(R_IN/r)^{3/2}. ЭТО НЕ ПРЕДСКАЗАНИЕ КОНТРАСТА, а
  // всего лишь его ось: по таблице ниже видно, что контраст падает по пути НЕ
  // монотонно — сильнее всех смылась середина кольца, а самый внутренний
  // пиксель, прошедший 82 % оборота, почти не сдвинулся. Причина в том, что
  // выборок BLUR_SAMPLES на весь оборот, и на внутренних радиусах квадратура
  // груба.
  a.blurSweep = a.omega * ISCO_TURN;
  // ЧУВСТВИТЕЛЬНОСТЬ К ГЕОМЕТРИИ, в тех же единицах, что и допуск: то же
  // отношение, посчитанное по точке, которую находит СХЕМА шейдера.
  a.blurEm = em.hit
    ? Math.abs(blurRatio({ r: em.r, cosA: em.cosA, psi: em.psi, tRay: em.tRay }, ISCO_TURN)
               - a.blurRatio)
    : Infinity;
}

// СИГНАЛЫ ПОРЧ. Каждая — правдоподобная ошибка ИМЕННО В СМАЗЕ, а не в чём-то,
// что уже стерегут соседние строки. Число — максимум по опорным пикселям,
// потому что для покраснения строки хватает одного уехавшего. Гейты, которые
// этими числами зажаты, стоят ниже, рядом с прочими гейтами допусков.
//
// ПОЛЕ gates РЕШАЕТ, ЧЕМ ПОРЧА ЗАЖИМАЕТ ДОПУСК — тот же приём, что у
// BLOOM_DEFECTS выше, и здесь он несёт настоящее решение, а не оформление.
// «Выдержка на 5 % не та» СЛАБЕЕ ОСТАЛЬНЫХ, и зажимает она свой гейт со СВОИМ,
// меньшим запасом, названным вслух, а не спрятанным в выборе допуска. Разделили
// гейт на вехе 2.5: тогда от собственного шума строки её отделяло всего 14.7
// раза, и запаса ×4 с обеих сторон не бывало ни при каком допуске — 4·4 = 16
// больше 14.7. Сегодняшнее разделение печатается ниже вместе с тем, достижим ли
// теперь ×4 с обеих сторон; в видимом свете (веха 3.5) оно выросло.
const BLUR_DEFECTS = [
  ['все выборки на одном времени', 'tol', (a) => blurRatio(a, 0)],
  ['выдержка вдвое короче', 'tol', (a) => blurRatio(a, ISCO_TURN / 2)],
  ['выборок вдвое меньше', 'tol', (a) => blurRatio(a, ISCO_TURN, { n: Math.max(1, BLUR_SAMPLES / 2) })],
  ['левая сумма вместо средней точки', 'tol',
    (a) => blurRatio(a, ISCO_TURN, { offsets: blurOffsetsLeft })],
  ['выдержка на 5 % не та', 'shutter', (a) => blurRatio(a, ISCO_TURN * 1.05)],
].map(([name, gates, fn]) => ({
  name, gates,
  signal: Math.max(...anchors.map((a) => Math.abs(fn(a) - a.blurRatio))),
}));

const blurSensitivity = Math.max(...anchors.map((a) => a.blurEm));
const blurWeakestDefect = Math.min(
  ...BLUR_DEFECTS.filter((d) => d.gates === 'tol').map((d) => d.signal));
const blurShutterDefect = Math.min(
  ...BLUR_DEFECTS.filter((d) => d.gates === 'shutter').map((d) => d.signal));
// Запас, с которым строка обязана ловить ПРОЦЕНТНУЮ ошибку выдержки. ×4 с обеих
// сторон требует, чтобы порча стояла выше собственного шума строки не меньше чем
// в 4·4 = 16 раз; стоит в 42.7 — печать ниже считает это сама и говорит вслух.
// Потолок гейта — 5.524e-3, пол соседнего — 2.072e-3, MOTION_BLUR_RATIO_TOL =
// 3.5e-3 между ними с запасом ×1.58 и ×1.69 (печать, раздел «СМАЗ»).
const BLUR_SHUTTER_MARGIN = 4;
const MOTION_BLUR_TOL = num('MOTION_BLUR_RATIO_TOL');

// ПРОИЗВОДСТВЕННАЯ ВЫДЕРЖКА при опорных частотах кадров — в единицах времени
// симуляции. Литерал для строки §8, которая пришпиливает shutterForFrame (§5):
// правило «доля SHUTTER_FRACTION интервала кадра» считается здесь по своей
// цепочке переводов, без единого обращения к коду приложения.
const BLUR_FPS = [30, 60, 144];
const shutterAt = (fps) => SHUTTER_FRACTION * (1 / fps) * TIME_COMPRESSION / RS_OVER_C;

// ---------------------------------------------- запас точности часов во float32
//
// Часы копятся в double, а в шейдер уходят униформой float, то есть округляются
// до float32. Механизма потери два, и они разные.
//
// ПЕРВЫЙ — продвижение за кадр тонет в шаге сетки: fround(t + Δt) === fround(t),
// и движение встаёт. Порог наступает ровно на границе двоичного порядка (внутри
// порядка шаг сетки постоянен), поэтому перебираются степени двойки. Считается
// он в КАДРАХ: и время, и шаг кадра растут с множителем ускорения одинаково,
// отношение сокращается, и в часах ответ от множителя почти не зависит.
//
// ВТОРОЙ — шаг сетки съедает само tRay внутри tEmit = uSimTime − tRay. Порог тут
// задан АБСОЛЮТНОЙ величиной, разбросом запаздывания по кадру, поэтому в часах он
// обратно пропорционален множителю ускорения.
const float32Ulp = (t) => 2 ** (Math.floor(Math.log2(t)) - 23);
// Первая степень двойки, на которой условие выполнено. Условие монотонно по
// двоичному порядку, поэтому первое попадание и есть порог.
function firstPowerOfTwo(cond) {
  for (let e = 0; e < 128; e++) { const t = 2 ** e; if (cond(t)) return t; }
  throw new Error('порог не найден за 128 двоичных порядков');
}
const CLOCK_FPS = [60, 144];
const CLOCK_FACTORS = [50, TIME_COMPRESSION, 5000];
// Доля разброса запаздывания, при которой квантование tEmit считается заметным.
const RETARDATION_QUANT_FRACTION = 0.01;
function clockReserve(factor, fps) {
  const perSecond = factor / RS_OVER_C;          // r_s/c за секунду стены
  const perFrame = perSecond / fps;
  const stall = firstPowerOfTwo((t) => Math.fround(t + perFrame) === Math.fround(t));
  const jitter = firstPowerOfTwo((t) => float32Ulp(t) >= perFrame / 2);
  return { perFrame, stallHours: stall / perSecond / 3600, stallFrames: stall / perFrame,
           jitterHours: jitter / perSecond / 3600, gridAtStall: float32Ulp(stall) };
}

const pct = (v) => (v * 100).toFixed(4) + ' %';
const exp = (v) => v.toExponential(1);

// ГЕЙТ ГОДНОСТИ ОПОРНОГО ПИКСЕЛЯ.
//
// Отбор выше стоит на разбросе по соседям — мере градиента. Годность же
// решает другая величина: emR/emG, расхождение СХЕМЫ шейдера (смена знака,
// интерполяция внутри шага, шаг 0.04) с тонким эталоном в этой самой точке.
// Именно её проверка §8 и сравнит с DISK_ANCHOR_TOL, когда шейдер вернёт свой
// ответ. Эти две величины не коррелируют — замерено на 40 r_s: у пикселей с
// разбросом 0–1 % худшее расхождение 0.0185 %, у пикселей с разбросом
// 12–100 % — 0.0138 %, то есть зависимость даже обратная. Генератор поэтому
// ручался не той цифрой, которую держал в руках: emR/emG он считал и печатал,
// но не проверял, а отбор вёл по разбросу.
//
// ЗАПАС ЧЕТЫРЁХКРАТНЫЙ, и вот на чём основано число. emR — это предсказание
// того, насколько живой шейдер отойдёт от эталона. Предсказание проверено на
// геометрии 20 r_s против ОБОИХ рендереров: эталон обещал худшие 0.0163 %,
// программный рендерер показал 0.0161 %, аппаратный GTX 1080 — 0.0162 %. То
// есть промах предсказания измеряется процентами от него самого (1.2 %), а не
// разами: float32 на GPU добавляет к ошибке схемы пренебрежимо мало, потому
// что ошибку схемы задаёт шаг интегрирования, а не разрядность. Четырёхкратный
// запас перекрывает этот промах примерно в триста раз. Больше брать нельзя:
// запас обязан оставлять генератору место работать. Замерено на всей вилке
// камеры, которую рассматривала задача 4.5: худшее emR по набору равно
// 0.0165 % на 30 r_s, 0.0162 % на 35 и 0.0165 % на 40 — то есть TOL/12, и до
// порога TOL/4 оттуда ещё втрое. Запас ×12 в гейт не зашит намеренно: он
// описывает нынешнюю геометрию, а не требование к ней.
//
// Что гейт ловит: опорный пиксель, чьё эталонное значение шейдер физически не
// сумеет повторить в пределах допуска. Такой пиксель дал бы красную строку на
// ВЕРНОЙ физике, и разбираться пришлось бы с проверкой, а не с кодом.
const ANCHOR_FITNESS_MARGIN = 4;
const unfit = anchors.filter((a) => Math.max(a.emR, a.emG) * ANCHOR_FITNESS_MARGIN > ANCHOR_TOL);
if (unfit.length > 0) {
  throw new Error(`годность опорных пикселей не дотягивает до допуска проверки.\n`
    + `DISK_ANCHOR_TOL = ${pct(ANCHOR_TOL)}, требуется запас ×${ANCHOR_FITNESS_MARGIN}, `
    + `то есть расхождение схемы шейдера не выше ${pct(ANCHOR_TOL / ANCHOR_FITNESS_MARGIN)}.\n`
    + unfit.map((a) => `  «${a.name}» (${a.x}, ${a.y}): r ${pct(a.emR)}, g ${pct(a.emG)}`).join('\n')
    + `\nЭталон НЕ выдан: с такими опорными пикселями проверка §8 покраснела бы на верной `
    + `физике. Разбираться надо с предикатом класса или с самой геометрией, а не с допуском.`);
}

// ТОТ ЖЕ ГЕЙТ ДЛЯ ЦВЕТА, и он не дублирует предыдущий. Яркость идёт по
// наблюдаемой температуре круто (болометрическая — как четвёртая степень,
// видимая — с показателем от 4.0 до 9.7 на опорных пикселях), а температура —
// как g·T_emit(r), поэтому расхождение схемы шейдера по r и g входит в цвет
// усиленным и ещё раз усиленным крутизной профиля у внутреннего края. Пиксель,
// годный под
// DISK_ANCHOR_TOL, может оказаться негодным под DISK_COLOR_TOL, и молчать об
// этом нельзя: проверка цвета покраснела бы на верной физике.
const unfitColor = anchors.filter((a) => a.emColor * ANCHOR_FITNESS_MARGIN > COLOR_TOL);
if (unfitColor.length > 0) {
  throw new Error(`годность опорных пикселей ПО ЦВЕТУ не дотягивает до допуска проверки.\n`
    + `DISK_COLOR_TOL = ${pct(COLOR_TOL)}, требуется запас ×${ANCHOR_FITNESS_MARGIN}, `
    + `то есть расхождение схемы шейдера по цвету не выше ${pct(COLOR_TOL / ANCHOR_FITNESS_MARGIN)}.\n`
    + unfitColor.map((a) => `  «${a.name}» (${a.x}, ${a.y}): ${pct(a.emColor)}`).join('\n')
    + `\nЭталон НЕ выдан.`);
}

// ТОТ ЖЕ ГЕЙТ ДЛЯ ВРЕМЕНИ ВДОЛЬ ЛУЧА. Время набирается по всему пути, а радиус
// берётся в одной точке, и ошибки у них разные: с правилом длинного шага схема
// знает время вчетверо точнее радиуса (0.0040 против 0.0162 %, печать ниже).
// Свой допуск — свой гейт: пиксель, чьё эталонное время шейдер физически не
// повторит, дал бы красную строку на верной физике.
const unfitTime = anchors.filter((a) => a.emT * ANCHOR_FITNESS_MARGIN > TIME_ANCHOR_TOL);
if (unfitTime.length > 0) {
  throw new Error(`годность опорных пикселей ПО ВРЕМЕНИ не дотягивает до допуска проверки.\n`
    + `TIME_ANCHOR_TOL = ${pct(TIME_ANCHOR_TOL)}, требуется запас ×${ANCHOR_FITNESS_MARGIN}, `
    + `то есть расхождение схемы шейдера по времени не выше ${pct(TIME_ANCHOR_TOL / ANCHOR_FITNESS_MARGIN)}.\n`
    + unfitTime.map((a) => `  «${a.name}» (${a.x}, ${a.y}): ${pct(a.emT)}`).join('\n')
    + `\nЭталон НЕ выдан.`);
}
// И СВЕРХУ: слабейшая из двух порч, ради которых допуск времени стоит. У порчи
// считается МАКСИМУМ по набору: строка краснеет от одного уехавшего пикселя.
const TIME_DEFECTS = [
  ['простая трапеция вместо корректированной', (a) => a.trapT],
  ['снято правило длинного шага', (a) => a.noRuleT],
].map(([name, of]) => ({ name, worst: Math.max(...anchors.map(of)), weakest: Math.min(...anchors.map(of)) }));
const timeFloor = Math.max(...anchors.map((a) => a.emT));
const timeCeiling = Math.min(...TIME_DEFECTS.map((d) => d.worst));
if (TIME_ANCHOR_TOL * ANCHOR_FITNESS_MARGIN > timeCeiling) {
  throw new Error(`TIME_ANCHOR_TOL = ${pct(TIME_ANCHOR_TOL)} не оставляет запаса ×${ANCHOR_FITNESS_MARGIN} под слабейшей порчей `
    + `времени вдоль луча:\n`
    + TIME_DEFECTS.map((d) => `  ${d.name}: ${pct(d.worst)}`).join('\n')
    + `\nПотолок отсюда: ${pct(timeCeiling / ANCHOR_FITNESS_MARGIN)}.\nЭталон НЕ выдан: проверка §8 «опорные пиксели…» пропустила бы её.`);
}

// МАКСИМУМ ЯРКОСТИ КАДРА С ТУРБУЛЕНТНОСТЬЮ. Гладкий пик выше считается при
// амплитуде ноль, а на экране приложение показывает другой кадр. Гребень шума
// множит температуру на (1 + A·n), то есть видимую яркость в Y((1 + A·n)·T)/Y(T)
// раз, и пик кадра уходит вверх. Считается тем же перебором по кадру.
let turbMax = 0, turbMaxPx = null, turbMaxHit = null, turbMaxN = 0;
let noiseLo = Infinity, noiseHi = -Infinity;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const q = at(x, y);
  if (!q.hit) continue;
  const n = turbulenceNoise(q.r, q.psi, TURB_PROBE_SIM_TIME - q.tRay);
  noiseLo = Math.min(noiseLo, n); noiseHi = Math.max(noiseHi, n);
  const l = relLuminance(diskRadiance(q.r, q.cosA, 1 + TURB_AMPLITUDE * n));
  if (l > turbMax) { turbMax = l; turbMaxPx = [x, y]; turbMaxHit = q; turbMaxN = n; }
}
// Гипотетические грани с гребнем n = 1 — видимой яркостью при возмущённой
// температуре, а не четвёртой степенью множителя (веха 3.5). Верхняя грань
// берёт наибольшее g·T по кольцу при |cos α| = 1: видимая яркость монотонна по
// температуре, поэтому это то же место, что у DISK_PEAK_LUMINANCE.
const crestAtFramePeak = relLuminance(diskRadiance(frameMaxHit.r, frameMaxHit.cosA, 1 + TURB_AMPLITUDE));
let ringPeakGT = 0;
for (let r = R_IN; r <= R_OUT; r += 1e-4) {
  const t4 = diskTemperature4(r);
  if (t4 > 0) ringPeakGT = Math.max(ringPeakGT, cameraShift(r, 1) * t4 ** 0.25);
}
const crestAtRingPeak = PEAK_LUMINANCE * visibleLum((1 + TURB_AMPLITUDE) * ringPeakGT) / visibleLum(ringPeakGT);

// ВЕРХНЯЯ ГРАНЬ МАКСИМУМА КАДРА И ЭКСПОЗИЦИЯ — обе по своим критериям (веха 4а).
// Грань — скан кольца при |cos α| = 1 с ПОЛНЫМ множителем камеры, тремя
// значащими цифрами, как объявлена DISK_PEAK_LUMINANCE. Экспозиция — та, при
// которой грань после неё ложится туда же, куда ложилась: в прообраз
// SCREEN_PEAK_EXPECTED под кривой Рейнхарда, шестью значащими, как 1.57018.
// Прообраз — корень квадратного уравнения x·(1 + x/w²) = y·(1 + x).
const ceilingLuminance = visibleLum(ringPeakGT) / LUMINANCE_UNIT;
const ceilingDeclared = Number((ceilingLuminance * LUMINANCE_UNIT).toPrecision(3)) / LUMINANCE_UNIT;
const screenPreimage = (() => {
  const y = SCREEN_PEAK_EXPECTED, a = 1 / (WHITE_POINT * WHITE_POINT), b = 1 - y;
  return (-b + Math.sqrt(b * b + 4 * a * y)) / (2 * a);
})();
const exposureDerived = Number((screenPreimage / ceilingDeclared).toPrecision(6));
// ГЕЙТ, а не справка: пара литералов обязана РАВНЯТЬСЯ своей выкладке. В §8 она
// держится слабее — грань строкой скана с допуском 1 %, экспозиция лишь через
// произведение, — и пара вроде (3.64, 1.4753) прошла бы обе строки. Ревью задачи 2
// вехи 4а нашло, что здесь стояла одна печать «РАЗОШЛОСЬ» при exit=0; теперь
// exit=0 значит «литералы совпали с выкладкой», как у соседних гейтов.
if (PEAK_LUMINANCE !== ceilingDeclared || EXPOSURE !== exposureDerived) {
  throw new Error(`DISK_PEAK_LUMINANCE = ${PEAK_LUMINANCE}, EXPOSURE_AT_START = ${EXPOSURE}, `
    + `а выкладка даёт ${ceilingDeclared} и ${exposureDerived} (скан кольца `
    + `${(ceilingLuminance * LUMINANCE_UNIT).toExponential(4)} кд/м², прообраз экранного пика ${screenPreimage.toFixed(7)}).
Эталон НЕ выдан: грань кадра или экспозиция разошлись со своей выкладкой.`);
}

// ============================== ГОРЯЧИЕ ПЯТНА (веха 2.5, задача 3) ==========

// ПЕРИОДЫ на радиусах вспышек. Считаются по T = 2π/Ω(r), переводятся в секунды
// через r_s/c. Наблюдённая вилка GRAVITY — 6–10 r_g, то есть 3–5 r_s: ЕДИНИЦЫ
// РАЗНЫЕ, и печатаются обе, чтобы вилку нельзя было прочесть вдвое шире.
const hotPeriods = HOT_RADII.map((r) => {
  const T = 2 * Math.PI / omegaKepler(r);
  return { r, rg: 2 * r, omega: omegaKepler(r), T,
           sec: T * RS_OVER_C, min: T * RS_OVER_C / 60,
           inBand: 2 * r >= 6 && 2 * r <= 10, inPeriodBand: T * RS_OVER_C / 60 >= 40 && T * RS_OVER_C / 60 <= 60 };
});

// ПОТОЛОК ЯРКОСТИ КАДРА СО ВСПЫШКОЙ — то, чем сверху ограничена амплитуда.
// Ограничена она НЕ физикой, а кривой сжатия: белая точка отображает в единицу
// величину WHITE_POINT после экспозиции, и всё выше уходит в плоское белое.
//
// Максимально достижимая добавка в пикселе радиуса r — это огибающая на пике
// (E = 1) и пятно точно на его азимуте, то есть хорда равна |r − r_k|. Больше
// быть не может ни в какой момент времени, и это верхняя грань, а не замер
// какого-то конкретного кадра.
const maxBoostAt = (r) => Math.max(...HOT_RADII.map(
  (rk) => Math.exp(-((r - rk) ** 2) / (2 * HOT_SIGMA ** 2))));
function frameCeiling(nCrest) {
  let lum = 0, px = null, hit = null, boost = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = at(x, y);
    if (!q.hit) continue;
    const b = maxBoostAt(q.r);
    const l = relLuminance(diskRadiance(q.r, q.cosA, 1 + TURB_AMPLITUDE * nCrest + HOT_BOOST * b));
    if (l > lum) { lum = l; px = [x, y]; hit = q; boost = b; }
  }
  return { lum, px, hit, boost, screen: toneMap(lum * EXPOSURE) };
}
const hotCeilingAlone = frameCeiling(0);
const hotCeilingWithNoise = frameCeiling(noiseHi);
const hotCeilingWorst = frameCeiling(1);
// Значение буфера, выше которого кривая сжатия выходит за единицу и
// восьмибитный канвас срезает пиксель в плоское белое.
const clipAtBuffer = WHITE_POINT / EXPOSURE;

// ПОЛОЖЕНИЕ ВСПЫШЕК на заданных временах — литерал строки §8 «пятно: положение
// и огибающая». Пришпиливает орбиту АБСОЛЮТНО: азимут в радианах на абсолютном
// времени, а не «во столько-то раз больше соседнего».
const hotState = [];
for (const t of HOT_STATE_TIMES) {
  for (let k = 0; k < HOT_RADII.length; k++) {
    const span = hotspotSpan(k, t);
    hotState.push({ t, k, gen: Math.floor(span), phase: span - Math.floor(span),
                    psi: hotspotAzimuth(k, t), env: hotspotEnvelope(span - Math.floor(span)) });
  }
}

// ПРОБА ЧИСТОТЫ — точки, на которых §8 сверяет саму ДОБАВКУ. Положение и
// огибающую пришпиливает набор выше; здесь пришпиливаются гауссиана и сумма по
// пятнам, то есть всё, чего в том наборе нет.
//
// ВХОДЫ ОКРУГЛЯЮТСЯ ДО СЕДЬМОГО ЗНАКА ЗДЕСЬ ЖЕ, до всякого счёта — тем же
// правилом, что у пробы шума: иначе эталон считал бы по полной двоичной
// величине азимута, а в index.html стоял бы напечатанный.
const round7 = (v) => Number(v.toFixed(7));
const hotPurityPoints = [
  // на самой вспышке: центр среднего пятна при часах на нуле
  [HOT_RADII[1], round7(hotspotAzimuth(1, 0)), 0],
  // в σ от центра по азимуту — там, где гауссиана уже заметно спала
  [HOT_RADII[1], round7(hotspotAzimuth(1, 0) + HOT_SIGMA / HOT_RADII[1]), 0],
  // на внутреннем пятне при ОТРИЦАТЕЛЬНОМ времени: так работает запаздывание
  [HOT_RADII[0], round7(hotspotAzimuth(0, -40)), -40],
  // с другой стороны кольца от среднего пятна: вспышки там нет
  [HOT_RADII[1], round7(hotspotAzimuth(1, 137) + Math.PI), 137],
  // на внешнем крае кольца: до ближайшей вспышки почти 15 r_s
  [R_OUT, 0, 0],
];
const hotPurity = hotPurityPoints.map(([r, phi, t]) => ({ r, phi, t, boost: hotspotBoost(r, phi, t) }));

// БИММИНГ НА ВСПЫШКЕ. Меряется на ЗЕРКАЛЬНОЙ ПАРЕ — двух пикселях одного
// радиуса с перевёрнутым cos α (разбор у mirrorOf выше), — и на ОДНОМ И ТОМ ЖЕ
// поколении одного и того же пятна: сначала оно проходит над приближающейся
// точкой, потом над удаляющейся: зеркало кадра переворачивает азимут как
// ψ → π − ψ, поэтому ехать пятну надо π − 2ψ, а не π.
//
// Пятно берётся то, чей радиус ближе к радиусу пары: гауссиана по хорде, и
// пятно с другого радиуса до пары просто не достаёт.
const beamSpot = HOT_RADII.reduce((best, rk, k) =>
  Math.abs(rk - pairPx.r) < Math.abs(HOT_RADII[best] - pairPx.r) ? k : best, 0);

// Момент, в который пятно проходит точно над азимутом psi, внутри поколения gen.
// Возвращается ЧАСЫ КАДРА t = tEmit + tRay: пятно считается на запаздывающем
// времени, а часам симуляции задаётся именно t.
function hotspotPassTime(spot, psi, tRay, gen) {
  const omega = omegaKepler(HOT_RADII[spot]);
  const life = hotspotLifetime(HOT_RADII[spot]);
  const off = hotspotRandom(spot, 0, HOT_SALT_BIRTH);
  const phi0 = 2 * Math.PI * hotspotRandom(spot, gen, HOT_SALT_AZIMUTH);
  const step = 2 * Math.PI / omega;              // один оборот
  const base = (psi - phi0) / omega;
  const tEmit = base + Math.ceil(((gen - off) * life - base) / step) * step;
  const span = hotspotSpan(spot, tEmit);
  return { tEmit, t: tEmit + tRay, gen: Math.floor(span), phase: span - Math.floor(span) };
}

// Поколение выбирается так, чтобы над ПРИБЛИЖАЮЩЕЙСЯ точкой пятно проходило на
// самом пике огибающей: там производная огибающей нулевая, и неточность времени
// вдоль луча входит в ответ вторым порядком, а не первым.
let beamGen = 0, beamGenMiss = Infinity;
for (let g = 0; g < 60; g++) {
  const pass = hotspotPassTime(beamSpot, pairPx.psi, pairPx.tRay, g);
  if (pass.gen !== g) continue;
  const miss = Math.abs(pass.phase - HOT_RISE);
  if (miss < beamGenMiss) { beamGenMiss = miss; beamGen = g; }
}
// Часы обоих кадров округляются до четвёртого знака ЗДЕСЬ ЖЕ: §8 задаёт часы
// напечатанным литералом, и считать эталон надо по нему, а не по полной
// двоичной величине.
const beamNear = hotspotPassTime(beamSpot, pairPx.psi, pairPx.tRay, beamGen);
const beamFar = hotspotPassTime(beamSpot, pairMirror.psi, pairMirror.tRay, beamGen);
const beamTimes = { near: Number(beamNear.t.toFixed(4)), far: Number(beamFar.t.toFixed(4)) };

// Замер в одной точке кадра при заданных часах. Рычаги порч — параметрами.
function beamSample(px, t, { omegaScale = 1, boostScale = 1, noBeaming = false } = {}) {
  const boost = hotspotBoost(px.r, px.psi, t - px.tRay, { omegaScale });
  const f = 1 + HOT_BOOST * boostScale * boost;
  const lum = (mult) => relLuminance(diskRadiance(px.r, px.cosA, mult));
  // Видимая яркость ИСПУСКАНИЯ, мимо множителя g: и степень, и световая отдача
  // берутся при температуре испускания. Нужна только рычагу порчи.
  const emitted = (mult) => {
    const t4 = diskTemperature4(px.r) * mult ** 4;
    return t4 > 0 ? efficacyExact(t4 ** 0.25) * SIGMA * t4 / Math.PI / LUMINANCE_UNIT : 0;
  };
  const smooth = lum(1);
  // ПОРЧА «МИМО БИММИНГА» ТРОГАЕТ ТОЛЬКО ВСПЫШКУ, а не весь диск, и мерить надо
  // ту, которую называешь: гладкий диск остаётся забиммингованным, а добавка
  // вспышки кладётся поверх своей СОБСТВЕННОЙ яркостью. Именно так выглядит
  // наивная реализация «дорисовать вспышку яркостью». Порча, снимающая бимминг
  // со ВСЕГО диска, — другая, её ловят десять строк вехи 2, и в отношении
  // яркостей одного пикселя она не видна вовсе.
  const hot = noBeaming ? smooth + (emitted(f) - emitted(1)) : lum(f);
  return { boost, f, smooth, hot, delta: hot - smooth, q: hot / smooth };
}
const beamOpts = {};
const beamA = beamSample(pairPx, beamTimes.near, beamOpts);
const beamB = beamSample(pairMirror, beamTimes.far, beamOpts);
const beamRatio = beamA.delta / beamB.delta;

// СОБСТВЕННАЯ ПОГРЕШНОСТЬ СТРОКИ — из двух слагаемых, и оба обязаны входить.
//   • схема шейдера ищет пересечение иначе, чем эталон: другие r, cos α, tRay и
//     азимут, а значит и другая добавка;
//   • часы уходят в шейдер униформой float, то есть округляются до float32.
const beamEmulated = (px, t) => {
  const em = emulateShader(px.x, px.y);
  return beamSample({ ...em, x: px.x, y: px.y }, Math.fround(t));
};
const beamAEm = beamEmulated(pairPx, beamTimes.near);
const beamBEm = beamEmulated(pairMirror, beamTimes.far);
const beamRatioFloor = Math.abs(beamAEm.delta / beamBEm.delta - beamRatio) / beamRatio;
const beamQFloor = Math.max(Math.abs(beamAEm.q - beamA.q) / beamA.q,
                            Math.abs(beamBEm.q - beamB.q) / beamB.q);

// СИГНАЛЫ ПОРЧ. Относительные — в тех же единицах, в которых стоят допуски.
const beamDefect = (opts) => {
  const a = beamSample(pairPx, beamTimes.near, opts);
  const b = beamSample(pairMirror, beamTimes.far, opts);
  return { ratio: Math.abs(a.delta / b.delta - beamRatio) / beamRatio,
           q: Math.max(Math.abs(a.q - beamA.q) / beamA.q, Math.abs(b.q - beamB.q) / beamB.q) };
};
//
// ПОЛЕ gates, А НЕ ПРЕФИКС ИМЕНИ, РЕШАЕТ, ЧЕМ ЗАЖАТ КАКОЙ ГЕЙТ. Прежняя редакция
// выбирала порчи через startsWith('вспышка'), и это был отказ НЕ в безопасную
// сторону: переименуй порчу — она молча выпадет из гейта, а гейт останется
// зелёным на любом допуске. Теперь связь явная, а её полнота проверяется ниже и
// печатается рядом с каждым сигналом.
//
//   'ratio' — порча, которую ОБЕЩАЕТ ловить отношение ΔL (бимминг);
//   'q'     — порча, которую ОБЕЩАЕТ ловить множитель L/L_гладкого. Обещание —
//             пятипроцентный уход амплитуды, поэтому гейтуют ровно ×0.95 и ×1.05;
//   'none'  — замер для разбора. Гейт зажимается тем, что строка ОБЕЩАЕТ, а не
//             тем, что сегодня оказалось слабее: включи сюда ×0.9 или ×2 —
//             сегодня min не сдвинулся бы, а появись завтра порча на 1 %, гейт
//             потребовал бы от строки того, чего она никогда не обещала.
const BEAM_DEFECTS = [
  { name: 'вспышка светит мимо бимминга (добавка к яркости)', gates: 'ratio', opts: { noBeaming: true } },
  { name: 'вспышка стоит на месте (Ω выброшена)', gates: 'ratio', opts: { omegaScale: 0 } },
  { name: 'амплитуда ×0.5', gates: 'none', opts: { boostScale: 0.5 } },
  { name: 'амплитуда ×0.9', gates: 'none', opts: { boostScale: 0.9 } },
  { name: 'амплитуда ×0.95', gates: 'q', opts: { boostScale: 0.95 } },
  { name: 'амплитуда ×1.05', gates: 'q', opts: { boostScale: 1.05 } },
  { name: 'амплитуда ×1.1', gates: 'none', opts: { boostScale: 1.1 } },
  { name: 'амплитуда ×2', gates: 'none', opts: { boostScale: 2 } },
].map((d) => ({ ...d, ...beamDefect(d.opts) }));

// ПОЛНОТА СВЯЗИ: поле на месте у каждой порчи, и ни один гейт не остался пустым.
// Опечатка в поле или выпавшая порча — остановка, а не тихий зелёный.
for (const d of BEAM_DEFECTS) {
  if (!['ratio', 'q', 'none'].includes(d.gates)) {
    throw new Error(`у порчи «${d.name}» поле gates = «${d.gates}», а бывает `
      + `только ratio, q или none.
Эталон НЕ выдан.`);
  }
}
for (const which of ['ratio', 'q']) {
  if (!BEAM_DEFECTS.some((d) => d.gates === which)) {
    throw new Error(`гейт «${which}» остался без порч: зажать его сверху нечем, и он `
      + `пропустил бы любой допуск.
Эталон НЕ выдан.`);
  }
}

// ГЕЙТ ПОТОЛКА ЯРКОСТИ. HOTSPOT_TEMPERATURE_BOOST ограничена сверху НЕ физикой,
// а кривой сжатия, и комментарий §1 обещает «обрезки нет даже в худшей строке».
// Обещание стережётся здесь, а не остаётся на слове: подними амплитуду, сдвинь
// экспозицию или белую точку — эталон не выдастся вовсе.
if (hotCeilingWorst.lum >= clipAtBuffer) {
  throw new Error(`HOTSPOT_TEMPERATURE_BOOST = ${HOT_BOOST} выбивает пик кадра добела: `
    + `худший случай даёт ${hotCeilingWorst.lum.toFixed(4)} ед. буфера при обрезке на `
    + `${clipAtBuffer.toFixed(4)}.
Эталон НЕ выдан: канвас срезал бы самое яркое место `
    + `кадра в плоское белое.`);
}

// ГЕЙТ ПРОБЫ ЧИСТОТЫ, и он двусторонний ПО ПАРЕ, а не по каждой величине: живую
// вспышку он ловит снизу, пустую точку сверху — по одной стороне у каждой.
// Проверка §8 стоит не на числах, а на том, что в наборе ЕСТЬ живая вспышка и
// ЕСТЬ точка без вспышки: литералы перегенерируются вместе с кодом, и набор из
// одних нулей был бы зелёным даром.
const purityLive = Math.max(...hotPurity.map((p) => p.boost));
const purityFar = Math.min(...hotPurity.map((p) => p.boost));
if (purityLive < HOT_PURITY_LIVE_MIN || purityFar > HOT_PURITY_FAR_MAX) {
  throw new Error(`проба чистоты вырождена: живая вспышка ${purityLive.toExponential(3)} `
    + `при пороге ${HOT_PURITY_LIVE_MIN}, пустая точка ${purityFar.toExponential(3)} при `
    + `пороге ${HOT_PURITY_FAR_MAX}.
Эталон НЕ выдан: проверка §8 сверяла бы ноль с нулём.`);
}

// ГОТОВЫЕ К ВСТАВКЕ ЛИТЕРАЛЫ СОБИРАЮТСЯ ЗДЕСЬ, И ТОЛЬКО ЗДЕСЬ. Отсюда они
// уходят и в печать ниже, и в гейт следом. Второго места, где решается число
// колонок, нет, и это несущее свойство, а не аккуратность.
//
// Прежняя редакция гейта сверяла литерал §8 с РУКОПИСНОЙ декларацией «колонок
// четыре», стоявшей рядом с гейтом. Круг был разомкнут с печатающей стороны:
// верни пятую колонку в шаблон печати, не трогая декларацию, — и генератор
// спокойно печатал пятиколоночный блок с кодом возврата 0. То есть ровно то
// состояние, из которого выросла находка (печать 5, литерал 4), гейт пропускал
// молча и кричал только на СЛЕДУЮЩЕМ прогоне, уже после вставки. Замерено
// ре-ревью, а не предположено.
const hotLiteral = (name, rows) =>
  `const ${name} = [\n`
  + rows.map((cells) => `  [${cells.join(', ')}],`).join('\n')
  + `\n];`;

// СТРОКИ таблиц — по имени литерала. Имя пишется ОДИН раз, ключом; заголовок
// `const ИМЯ = [` собирается из этого же ключа циклом ниже. Написать имя дважды
// (ключом и аргументом сборщика) значило бы завести ещё одну пару «рукописное
// рядом с выведенным»: разъедься они — и генератор напечатал бы блок с чужим
// заголовком, а гейт, который сверяет только ФОРМЫ, промолчал бы.
const HOT_LITERAL_ROWS = {
  HOTSPOT_STATE_PROBE: hotState.map((s) => [
    String(s.t).padStart(5), String(s.k), s.psi.toFixed(7).padStart(12), s.env.toFixed(7)]),
  HOTSPOT_PURITY_PROBE: hotPurity.map((p) => [
    p.r.toFixed(7).padStart(11), p.phi.toFixed(7).padStart(12),
    String(p.t).padStart(6), p.boost.toFixed(7)]),
  HOTSPOT_BEAMING: [
    [String(pairPx.x).padStart(3), String(pairPx.y), beamTimes.near.toFixed(4), beamA.q.toFixed(7)],
    [String(pairMirror.x).padStart(3), String(pairMirror.y), beamTimes.far.toFixed(4), beamB.q.toFixed(7)],
  ],
};
const HOT_LITERALS = Object.fromEntries(Object.entries(HOT_LITERAL_ROWS)
  .map(([name, rows]) => [name, hotLiteral(name, rows)]));

// ЛИТЕРАЛЫ СВЕЧЕНИЯ (задача 4) собираются тем же сборщиком и тем же правилом
// «имя пишется один раз, ключом»: заголовок const ИМЯ = [ берётся из ключа.
// Отдельный объект, а не строка в HOT_LITERAL_ROWS, ровно по одной причине —
// рецепты пробоев гейта в docs/milestone-2.5-measurements.md называют тот
// объект по имени, и переезд сделал бы записанный рецепт нечитаемым.
const BLOOM_LITERAL_ROWS = {
  BLOOM_HALO_PROBE: bloomHalo.map((p) => [
    String(p.dx).padStart(2), String(p.dy), p.value.toExponential(7)]),
};
const BLOOM_LITERALS = Object.fromEntries(Object.entries(BLOOM_LITERAL_ROWS)
  .map(([name, rows]) => [name, hotLiteral(name, rows)]));

// РЕЦЕПТЫ ПРОБОЕВ ОБОИХ ГЕЙТОВ НИЖЕ — в docs/milestone-2.5-measurements.md,
// раздел «Гейты генератора: рецепты пробоев»: команда, порча текстом для
// копирования, ожидаемый вывод. Набор §8 сюда не достаёт по построению — он
// этот файл не запускает, — поэтому единственная проверка гейтов это пробой
// руками, и рецепт обязан лежать там, где переживёт уборку веток.
//
// ГЕЙТ ФОРМЫ ЛИТЕРАЛОВ, и сверяет он ДВЕ ВЫВЕДЕННЫЕ СТОРОНЫ: форму собранного
// выше текста против формы того, что стоит в index.html. Ни одна сторона не
// объявлена числом рядом — иначе дрейфанувший шаблон печати проходил бы молча,
// как оно и было.
//
// Значения при смене геометрии меняются законно, а число колонок не меняется
// никогда — поэтому ложных срабатываний у гейта нет, а ловит он ровно ту
// ошибку, ради которой заведён: печатаемый блок HOTSPOT_BEAMING одно время нёс
// лишнюю колонку, которую при вставке в §8 подрезали руками. Проверка читает
// ожидание как HOTSPOT_BEAMING[i][3]; вставь кто-нибудь вывод дословно — туда
// попала бы не та величина, и строка покраснела бы НА ВЕРНОЙ ФИЗИКЕ.
for (const [name, block] of Object.entries({ ...HOT_LITERALS, ...BLOOM_LITERALS })) {
  const printed = tableShape(block);
  const inserted = tableShape(rawValue(name));
  // ГЕЙТ, КОТОРЫЙ САМ НЕ УМЕЕТ КРАСНЕТЬ, — не гейт. Разбери tableShape неверно
  // (у неё внутри регулярное выражение со скобками в классе символов, и одна
  // лишняя косая черта делает его безобидно пустым), и обе стороны выйдут
  // пустыми списками, равными друг другу. Сверка стала бы тождеством, а
  // остановка — невозможной. Проверяется поэтому не только совпадение форм, но
  // и то, что формы вообще НАШЛИСЬ.
  if (printed.length === 0 || inserted.length === 0) {
    throw new Error(`форма литерала ${name} не разобралась: печать дала `
      + `${printed.length} строк, index.html — ${inserted.length}.
Эталон НЕ выдан: `
      + `сверка форм выродилась бы в сравнение двух пустых списков.`);
  }
  const shape = (rows) => `${rows.length}×${[...new Set(rows)].join('/') || '—'}`;
  if (printed.length !== inserted.length || printed.some((n, k) => n !== inserted[k])) {
    throw new Error(`литерал ${name}: в index.html форма ${shape(inserted)}, `
      + `а этот файл печатает ${shape(printed)}.
Эталон НЕ выдан: вставленный блок `
      + `разошёлся с печатаемым, и проверка §8 читала бы не ту колонку.`);
  }
}

// ГЕЙТЫ ДОПУСКОВ СТРОКИ БИММИНГА, оба ДВУСТОРОННИЕ и оба по своим порчам:
// отношение ΔL держит бимминг, множитель L/L_гладкого — амплитуду, и мерить
// каждому надо ту порчу, которую он называет.
const HOT_BEAM_MARGIN = 4;
const beamRatioCeiling = Math.min(...BEAM_DEFECTS.filter((d) => d.gates === 'ratio').map((d) => d.ratio));
const beamQCeiling = Math.min(...BEAM_DEFECTS.filter((d) => d.gates === 'q').map((d) => d.q));
if (beamRatioFloor * HOT_BEAM_MARGIN > HOT_BEAM_RATIO_TOL
    || HOT_BEAM_RATIO_TOL * HOT_BEAM_MARGIN > beamRatioCeiling) {
  throw new Error(`HOTSPOT_BEAMING_RATIO_TOL = ${HOT_BEAM_RATIO_TOL} не лежит в окне между `
    + `собственной погрешностью ${beamRatioFloor.toExponential(3)} и слабейшей порчей бимминга `
    + `${beamRatioCeiling.toExponential(3)} с запасом ×${HOT_BEAM_MARGIN} с каждой стороны.
`
    + `Годное окно: ${(beamRatioFloor * HOT_BEAM_MARGIN).toExponential(3)}…`
    + `${(beamRatioCeiling / HOT_BEAM_MARGIN).toExponential(3)}.
Эталон НЕ выдан.`);
}
if (beamQFloor * HOT_BEAM_MARGIN > HOT_BEAM_Q_TOL
    || HOT_BEAM_Q_TOL * HOT_BEAM_MARGIN > beamQCeiling) {
  throw new Error(`HOTSPOT_BEAMING_Q_TOL = ${HOT_BEAM_Q_TOL} не лежит в окне между `
    + `собственной погрешностью ${beamQFloor.toExponential(3)} и сигналом пятипроцентного `
    + `ухода амплитуды ${beamQCeiling.toExponential(3)} с запасом ×${HOT_BEAM_MARGIN} с каждой `
    + `стороны.
Годное окно: ${(beamQFloor * HOT_BEAM_MARGIN).toExponential(3)}…`
    + `${(beamQCeiling / HOT_BEAM_MARGIN).toExponential(3)}.
Эталон НЕ выдан.`);
}

// СИГНАЛЫ ПОРЧ по шуму — ими допуск проверки шума зажат сверху. Считаются на
// тех же опорных пикселях и в той же точке (r, ψ, tEmit), что и сам эталон,
// поэтому сравнимы с чувствительностью к геометрии напрямую.
const NOISE_DEFECTS = [
  ['октавы перестали декоррелировать (decorr = 1)', { decorr: 1 }],
  ['время жизни вихря вдвое длиннее', { turnovers: TURB_TURNOVERS * 2 }],
  ['масштаб крупнейшего вихря вдвое мельче', { scale: TURB_BASE_SCALE / 2 }],
  ['потеряна старшая октава', { octaves: TURB_OCTAVES - 1 }],
  ['знак сноса перевёрнут (φ + Ω·t)', { drift: +1 }],
  ['сноса нет вовсе (Ω выброшена)', { frozen: true }],
];
const noiseDefectSignal = NOISE_DEFECTS.map(([name, lever]) => {
  let worst = 0;
  for (const a of anchors) {
    const bad = turbulenceNoise(a.r, a.psi, TURB_PROBE_SIM_TIME - a.tRay, lever);
    worst = Math.max(worst, Math.abs(bad - a.noise));
  }
  return { name, worst, lever };
});

// Знак закрутки: скорость вещества в точке азимута ψ есть v̂ = n̂ × r̂, а
// прямая до камеры — camPos − P. Их скалярное произведение сводится к
// −|camPos|·sin i·cos ψ ТОЧНО: слагаемое с r сокращается, потому что v̂ ⊥ P.
// Печатается вместе с настоящим cos α (тетрадным, по ходу луча), чтобы было
// видно, что грубый признак и точный сходятся в знаке и с каким запасом.
const straightCos = (a) => dot(norm(cross(NORMAL, norm(a.pos))), norm(sub(CAM_POS, a.pos)));

// Замер СКОРОСТИ СНОСА при том самом Δt, на котором стоит проверка §8.
// Обе величины — МАКСИМУМЫ по набору: строка краснеет от одного уехавшего
// пикселя, значит решает худший, а не типичный. Сигнал считается порчей,
// которая трогает ТОЛЬКО метку: она правдоподобнее, и набор красных пикселей
// у неё свой — разбор у рычага labelOmegaScale выше.
const driftAt = anchors.map((a) => {
  const t0 = TURB_PROBE_SIM_TIME - a.tRay;
  const lever = { labelOmegaScale: 1 / (2 * Math.PI) };
  return {
    sys: Math.abs(turbulenceNoise(a.r, a.psi, t0 + SWIRL_DT)
               - turbulenceNoise(a.r, a.psi - a.omega * SWIRL_DT, t0)),
    sig: Math.abs(turbulenceNoise(a.r, a.psi, t0 + SWIRL_DT, lever)
               - turbulenceNoise(a.r, a.psi - a.omega * SWIRL_DT, t0, lever)),
  };
});
const driftSys = Math.max(...driftAt.map((d) => d.sys));
const driftSignal = Math.max(...driftAt.map((d) => d.sig));
// Нижняя граница складывается из ДВУХ слагаемых, и складывать их обязательно:
// одна сторона сравнения приходит с GPU, поэтому чувствительность шума к
// геометрии входит сюда целиком, поверх собственной погрешности строки.
const driftFloor = driftSys + Math.max(...anchors.map((a) => a.noiseEm));
if (driftFloor * ANCHOR_FITNESS_MARGIN > TURB_DRIFT_TOL
    || TURB_DRIFT_TOL * ANCHOR_FITNESS_MARGIN > driftSignal) {
  throw new Error(`TURBULENCE_DRIFT_TOL = ${TURB_DRIFT_TOL} не лежит в окне между `
    + `собственной погрешностью строки ${driftFloor.toFixed(6)} (время вихря ${driftSys.toFixed(6)} `
    + `плюс чувствительность к геометрии) и сигналом порчи ${driftSignal.toFixed(6)} `
    + `с запасом ×${ANCHOR_FITNESS_MARGIN} с каждой стороны.\n`
    + (driftFloor * ANCHOR_FITNESS_MARGIN <= driftSignal / ANCHOR_FITNESS_MARGIN
        ? `Годное окно: ${(driftFloor * ANCHOR_FITNESS_MARGIN).toFixed(6)}…${(driftSignal / ANCHOR_FITNESS_MARGIN).toFixed(6)}.\n`
        : `Годного окна НЕТ ВОВСЕ: нижняя граница ${(driftFloor * ANCHOR_FITNESS_MARGIN).toFixed(6)} выше `
          + `верхней ${(driftSignal / ANCHOR_FITNESS_MARGIN).toFixed(6)}. Двигать надо не допуск.\n`)
    + `Эталон НЕ выдан: строка §8 либо покраснела бы на верной физике, либо `
    + `перестала бы ловить подмену скорости сноса.`);
}

// ГЕЙТ ГОДНОСТИ ПО АЗИМУТУ И ПО ШУМУ. Тот же приём, что у опорных пикселей: у
// каждого допуска своя измеряемая величина, и генератор отказывается выдать
// эталон, если схема шейдера физически не сумеет повторить его число.
//
// У ШУМА эта величина особенная и стоит отдельного слова. Шум берётся в
// лагранжевой метке, а в метку входит Ω(r)·tEmit — значит неточность РАДИУСА и
// ВРЕМЕНИ вдоль луча превращается в ПОВОРОТ узора. С правилом длинного шага почти
// вся ошибка шума — от радиуса: подмени эталонным один радиус, и её останется не
// больше четверти ни в одном пикселе (замер — work4b-6в\время\gen\dec.txt).
// Гейт следит, чтобы допуск оставался вчетверо выше того, что схема шейдера даёт
// сама по себе.
const unfitAzimuth = anchors.filter((a) => a.emPsi * ANCHOR_FITNESS_MARGIN > AZIMUTH_TOL);
if (unfitAzimuth.length > 0) {
  throw new Error(`годность опорных пикселей ПО АЗИМУТУ не дотягивает до допуска проверки.\n`
    + `DISK_AZIMUTH_TOL = ${AZIMUTH_TOL.toExponential(3)} рад, требуется запас `
    + `×${ANCHOR_FITNESS_MARGIN}.\n`
    + unfitAzimuth.map((a) => `  «${a.name}» (${a.x}, ${a.y}): ${a.emPsi.toExponential(3)} рад`).join('\n')
    + `\nЭталон НЕ выдан.`);
}
// ГЕЙТ ДОПУСКА ОПОРНЫХ ПИКСЕЛЕЙ, и он ДВУСТОРОННИЙ. Строка сравнивает
// ОТНОШЕНИЕ яркостей с литералом, в котором амплитуда осталась, поэтому годность
// у допуска с двух сторон: снизу он обязан перекрывать чувствительность к
// геометрии (иначе покраснеет на верной физике), сверху — остаться ниже
// слабейшего сигнала порчи (иначе перестанет ловить то, ради чего заведён).
const ratioSensitivity = Math.max(...anchors.map((a) => a.ratioEm));
const ratioWeakestDefect = Math.min(...noiseDefectSignal.map((d) => {
  let worst = 0;
  for (const a of anchors) {
    const bad = turbulenceNoise(a.r, a.psi, TURB_PROBE_SIM_TIME - a.tRay, d.lever);
    worst = Math.max(worst, Math.abs(
      relLuminance(diskRadiance(a.r, a.cosA, 1 + TURB_AMPLITUDE * bad)) / relLuminance(a.rgb) - a.ratio));
  }
  return worst;
}));
if (ratioSensitivity * ANCHOR_FITNESS_MARGIN > TURB_RATIO_TOL
    || TURB_RATIO_TOL * ANCHOR_FITNESS_MARGIN > ratioWeakestDefect) {
  throw new Error(`TURBULENCE_RATIO_TOL = ${TURB_RATIO_TOL} не лежит в окне между `
    + `чувствительностью к геометрии ${ratioSensitivity.toExponential(3)} и слабейшим `
    + `сигналом порчи ${ratioWeakestDefect.toFixed(6)} с запасом ×${ANCHOR_FITNESS_MARGIN} `
    + `с каждой стороны.\n`
    + (ratioSensitivity * ANCHOR_FITNESS_MARGIN <= ratioWeakestDefect / ANCHOR_FITNESS_MARGIN
        ? `Годное окно: ${(ratioSensitivity * ANCHOR_FITNESS_MARGIN).toFixed(6)}…${(ratioWeakestDefect / ANCHOR_FITNESS_MARGIN).toFixed(6)}.\n`
        : `Годного окна НЕТ ВОВСЕ: нижняя граница выше верхней. Двигать надо не допуск.\n`)
    + `Эталон НЕ выдан: проверка §8 либо покраснела бы на верной физике, либо `
    + `перестала бы ловить то, ради чего заведена.`);
}

// ГЕЙТ ДОПУСКА СМАЗА, ДВУСТОРОННИЙ — тот же приём и по тем же двум причинам,
// что у TURBULENCE_RATIO_TOL выше: снизу допуск обязан перекрывать то, что схема
// шейдера даёт сама по себе (иначе строка краснеет на верной физике), сверху —
// остаться ниже слабейшего сигнала порчи (иначе перестаёт ловить то, ради чего
// заведена).
if (MOTION_BLUR_TOL * BLUR_SHUTTER_MARGIN > blurShutterDefect) {
  throw new Error(`MOTION_BLUR_RATIO_TOL = ${MOTION_BLUR_TOL} не оставляет запаса `
    + `×${BLUR_SHUTTER_MARGIN} под сигналом ПРОЦЕНТНОЙ ошибки выдержки `
    + `(${blurShutterDefect.toExponential(3)}).\n`
    + `Потолок отсюда: ${(blurShutterDefect / BLUR_SHUTTER_MARGIN).toExponential(3)}.\n`
    + `Эталон НЕ выдан: строка перестала бы ловить выдержку, ушедшую на несколько `
    + `процентов, — а это половина того, ради чего она заведена.`);
}
if (blurSensitivity * ANCHOR_FITNESS_MARGIN > MOTION_BLUR_TOL
    || MOTION_BLUR_TOL * ANCHOR_FITNESS_MARGIN > blurWeakestDefect) {
  throw new Error(`MOTION_BLUR_RATIO_TOL = ${MOTION_BLUR_TOL} не лежит в окне между `
    + `чувствительностью к геометрии ${blurSensitivity.toExponential(3)} и слабейшим `
    + `сигналом порчи ${blurWeakestDefect.toExponential(3)} с запасом `
    + `×${ANCHOR_FITNESS_MARGIN} с каждой стороны.\n`
    + (blurSensitivity * ANCHOR_FITNESS_MARGIN <= blurWeakestDefect / ANCHOR_FITNESS_MARGIN
        ? `Годное окно: ${(blurSensitivity * ANCHOR_FITNESS_MARGIN).toExponential(3)}…`
          + `${(blurWeakestDefect / ANCHOR_FITNESS_MARGIN).toExponential(3)}.\n`
        : `Годного окна НЕТ ВОВСЕ: нижняя граница выше верхней. Двигать надо не допуск.\n`)
    + `Эталон НЕ выдан: проверка §8 либо покраснела бы на верной физике, либо `
    + `перестала бы ловить то, ради чего заведена.`);
}

// ГЕЙТ РАЗБЕГА КАНАЛОВ. Порог проверки «горячие волокна голубее» обязан
// оставаться ниже слабейшего разбега по набору — иначе строка покраснеет на
// верной физике. Запас вдвое, а не вчетверо: величина считается в double по
// обе стороны и от схемы интегрирования почти не зависит.
const HUE_MARGIN = 2;
const weakestHue = Math.min(...anchors.map((a) => a.hueShift));
if (TURB_HUE_MIN * HUE_MARGIN > weakestHue) {
  throw new Error(`TURBULENCE_HUE_MIN = ${TURB_HUE_MIN} не оставляет запаса ×${HUE_MARGIN} `
    + `под слабейшим разбегом каналов по набору (${weakestHue.toFixed(6)}).\n`
    + `Эталон НЕ выдан: проверка §8 покраснела бы на верной физике.`);
}

// ГЕЙТ ЗНАКА ЗАКРУТКИ. Проверка §8 берёт приближающуюся и удаляющуюся стороны
// как опорные пиксели с максимальным и минимальным g, а направление «к камере»
// считает ПРЯМОЙ, которая про искривление луча не знает. На линзированном
// пикселе прямая и настоящий тетрадный cos α расходятся в знаке — и если такой
// пиксель окажется крайним по g, строка покраснеет на верной физике. Гейт
// проверяет ровно эту пару.
const byG = [...anchors].sort((a, b) => a.g - b.g);
const swirlPair = [byG[byG.length - 1], byG[0]];
const swirlBad = swirlPair.filter((a) => Math.sign(straightCos(a)) !== Math.sign(a.cosA));
if (swirlBad.length > 0) {
  throw new Error(`знак закрутки: у крайнего по g опорного пикселя прямая до камеры и `
    + `тетрадный cos α расходятся в знаке.\n`
    + swirlBad.map((a) => `  «${a.name}» (${a.x}, ${a.y}): прямая ${straightCos(a).toFixed(6)}, `
      + `тетрад ${a.cosA.toFixed(6)}`).join('\n')
    + `\nЭталон НЕ выдан: проверка §8 «узор уезжает к камере» покраснела бы на верной физике.`);
}

// ГЕЙТ ДОПУСКА ЯКОРЯ ШАПИРО. Слабополевая форма отличается от точного интеграла
// на величину второго порядка по M/r₀, и наш ход сойдётся с ТОЧНЫМ числом, а не
// с ней. Допуск обязан перекрывать эту систематику с запасом — иначе проверка
// покраснеет на верной физике, и разбираться будут не с кодом, а с ней.
const SHAPIRO_MARGIN = 3;
const shapiroWeak = shapiroDelayFlat(SHAPIRO_R_START, SHAPIRO_R_PERI)
                  + shapiroDelayGR(SHAPIRO_R_START, SHAPIRO_R_PERI);
const shapiroExactValue = shapiroExact(SHAPIRO_R_START, SHAPIRO_R_PERI);
// Ход нашей схемы по тому же лучу: как есть, шагом мельче и с тремя порчами.
const shapiroOurs = traceToPericenter(SHAPIRO_R_START, SHAPIRO_R_PERI, STEP_BASE);
const shapiroFine = traceToPericenter(SHAPIRO_R_START, SHAPIRO_R_PERI, STEP_BASE / REFINE_CHECK);
const shapiroTrap = traceToPericenter(SHAPIRO_R_START, SHAPIRO_R_PERI, STEP_BASE, { corrected: false });
const shapiroNoGr = traceToPericenter(SHAPIRO_R_START, SHAPIRO_R_PERI, STEP_BASE, { grOn: false });
const shapiroBadB = traceToPericenter(SHAPIRO_R_START, SHAPIRO_R_PERI, STEP_BASE, { usePericenterAsB: true });
// Сходимость по шагу — ею обоснован допуск проверки §8 «сгущение шага выдаёт
// порядок квадратуры». Литерала у той проверки нет вовсе: она меряет, насколько
// ответ на шаге h отличается от ответа на h/8, а это скорость сходимости, то есть
// свойство СХЕМЫ, и подделать его перегенерацией литералов нечем.
//
// ЧИСЛА НЕ ВЫВОДЯТСЯ ИЗ СТЕПЕНЕЙ. Разность t(h) − t(h/8) почти равна собственной
// ошибке схемы на шаге h: сгущение в восемь раз роняет ошибку схемы порядка p в
// 8^p раз (4096 у четвёртого, 64 у второго), поэтому вычитается почти ТОЧНЫЙ
// ОТВЕТ, а ошибка грубого шага в разности остаётся почти целиком. Разделение
// между квадратурами — отношение ИХ ОШИБОК на шаге 0.04, то есть 99 по замеру,
// а не 4096 и не 64: решают его ещё и константы схем.
const CONVERGENCE_REFINE = 8;
const convCorrected = Math.abs(shapiroOurs.tRay
  / traceToPericenter(SHAPIRO_R_START, SHAPIRO_R_PERI, STEP_BASE / CONVERGENCE_REFINE).tRay - 1);
const convSimple = Math.abs(shapiroTrap.tRay
  / traceToPericenter(SHAPIRO_R_START, SHAPIRO_R_PERI, STEP_BASE / CONVERGENCE_REFINE,
                      { corrected: false }).tRay - 1);
const shapiroTruncation = Math.abs(shapiroExactValue - shapiroWeak) / shapiroWeak;
if (shapiroTruncation * SHAPIRO_MARGIN > SHAPIRO_TOL) {
  throw new Error(`SHAPIRO_TOL = ${pct(SHAPIRO_TOL)} не перекрывает собственную погрешность `
    + `слабополевой формы ${pct(shapiroTruncation)} с запасом ×${SHAPIRO_MARGIN}.\n`
    + `Эталон НЕ выдан: проверка §8 покраснела бы на верной физике.`);
}

// ГЕЙТ ДОПУСКА СХОДИМОСТИ, и он ДВУСТОРОННИЙ — в отличие от прочих. Проверка
// §8 «сгущение шага выдаёт порядок квадратуры» стоит не на числе, а на
// РАЗДЕЛЕНИИ между двумя схемами, поэтому годность у допуска с двух сторон:
// снизу он обязан перекрывать собственную сходимость корректированной трапеции
// (иначе строка покраснеет на верной физике), сверху обязан остаться
// ниже сходимости простой (иначе перестанет ловить порчу, ради которой
// заведён). Запас с обеих сторон тот же ×4, что у опорных пикселей.
if (convCorrected * ANCHOR_FITNESS_MARGIN > TIME_CONVERGENCE_TOL
    || TIME_CONVERGENCE_TOL * ANCHOR_FITNESS_MARGIN > convSimple) {
  throw new Error(`TIME_CONVERGENCE_TOL = ${TIME_CONVERGENCE_TOL.toExponential(3)} не лежит `
    + `в окне между собственной сходимостью схемы ${convCorrected.toExponential(3)} и `
    + `сходимостью простой трапеции ${convSimple.toExponential(3)} с запасом `
    + `×${ANCHOR_FITNESS_MARGIN} с каждой стороны.\n`
    + `Годное окно: ${(convCorrected * ANCHOR_FITNESS_MARGIN).toExponential(3)}…`
    + `${(convSimple / ANCHOR_FITNESS_MARGIN).toExponential(3)}.\n`
    + `Эталон НЕ выдан: проверка §8 либо покраснела бы на верной физике, либо `
    + `перестала бы ловить подмену квадратуры.`);
}

process.stdout.write(`Камера над плоскостью диска на ${camHeight.toFixed(3)} r_s, её проекция на
плоскость — на ${camProjection.toFixed(3)} r_s от центра (внешний край кольца ${R_OUT}).

═══ ЧИСЛА ДЛЯ §8 ═══

DISK_COVERAGE_EXPECTED = ${(hits / (W * H)).toFixed(6)};        // ${hits} попаданий из ${W * H}

Диапазон радиусов для примечания проверки границ: ${rMin.toFixed(4)}…${rMax.toFixed(4)} r_s
Диапазон множителя g по кадру:                    ${gMin.toFixed(4)}…${gMax.toFixed(4)}

Полоса r = ${R_PEAK.toFixed(4)} ± ${BAND} r_s: ${bandN} пикселей,
  g от ${bandMin.toFixed(4)} (пиксель ${bandMinPx}) до ${bandMax.toFixed(4)} (пиксель ${bandMaxPx}),
  отношение болометрических яркостей (gMax/gMin)⁴ = ${((bandMax / bandMin) ** 4).toFixed(2)}
  потолок при виде точно с ребра на самом пике r = ${R_PEAK.toFixed(4)}:      ${edgeOnRatio(R_PEAK).toFixed(2)}
  потолок при виде точно с ребра на внутреннем крае r = ${(R_PEAK - BAND).toFixed(4)}: ${edgeOnRatio(R_PEAK - BAND).toFixed(2)}
  на ОДНОМ радиусе r = ${R_PEAK.toFixed(4)} при достижимом |cos α| = ${cosMax.toFixed(4)}:   ${sameRadius.toFixed(2)}
  гравитационная часть по полосе гуляет на ${((gravSpread - 1) * 100).toFixed(2)} %, то есть
  ${(((gravSpread) ** 4 - 1) * 100).toFixed(1)} % в болометрической яркости — поэтому замеренное выше значения «на одном радиусе»

═══ ЗАМЕРЫ, КОТОРЫМИ ОБОСНОВАНЫ ДОПУСКИ ═══

Схема шейдера против тонкого эталона на той же сетке:
  расходятся «попал / не попал»: ${disagree} пикселей = ${pct(disagree / (W * H))} кадра
  худшее относительное расхождение по совпавшим: r ${pct(worstR)}, g ${pct(worstG)}
Вклад линзированных изображений (k ≥ 1): ${lensed} пикселей = ${pct(lensed / (W * H))} кадра
Пикселей с двумя и более попаданиями в кольцо: ${doubleInRing} = ${pct(doubleInRing / (W * H))} кадра

═══ ОПОРНЫЕ ПИКСЕЛИ ═══

`);

for (const [i, a] of anchors.entries()) {
  process.stdout.write(
    `${i + 1}. ${a.name}\n` +
    `   (${a.x}, ${a.y})  k=${a.k}  r=${a.r.toFixed(6)}  cos α=${a.cosA.toFixed(6)}  g=${a.g.toFixed(6)}\n` +
    `   ${a.why}\n` +
    `   сходимость при сгущении ×${REFINE_CHECK / REFINE}: r ${exp(a.convR)}, g ${exp(a.convG)}\n` +
    `   схема шейдера отклоняется на: r ${pct(a.emR)}, g ${pct(a.emG)}\n` +
    `   потеря растяжения тетрада сдвинет g на ${pct(a.tetrad)}\n` +
    `   попаданий в кольцо у луча: ${a.all.filter((c) => c.inRing).length}` +
    (a.lastR !== a.r ? `, последнее r=${a.lastR.toFixed(6)} g=${a.lastG.toFixed(6)}\n` : `\n`) +
    `   разброс по соседям: r ${pct(a.spreadR)}, g ${pct(a.spreadG)}` +
    (a.candidates ? `; кандидатов в классе ${a.candidates} из ${a.rawCandidates}` +
                    (a.unfiltered ? `, ФИЛЬТР ОБУСЛОВЛЕННОСТИ СНЯТ ПОЛНОСТЬЮ (у всех кандидатов `
                      + `разброс бесконечен), пиксель судит гейт годности`
                      : a.relaxed ? `, потолок разброса ослаблен вдвое ${a.relaxed} раз, до `
                        + `${(a.cap * 100).toFixed(1)} %` : '') +
                    `\n\n` : `\n\n`));
}

// Выкладка допуска строки «K(T): таблица узлов…»: схема шейдера тратит часть
// бюджета цвета, остаток делится на четыре. Число живёт здесь, а не только в
// печати, потому что ниже оно ГЕЙТ, а не справка.
const efficacyTableTolExpected =
  (COLOR_TOL / ANCHOR_FITNESS_MARGIN - Math.max(...anchors.map((a) => a.emColor))) / 4;

// Литерал в index.html объявлен тремя значащими цифрами, и гейт требует
// РАВЕНСТВА с выкладкой, округлённой до тех же трёх (toExponential(2)).
// Задранный порог делает строку #73 зелёной по определению, и до этого гейта
// его не ловило ничто — ни строка, ни генератор: тот допуск только печатался.
const efficacyTableTolDeclared = num('LUMINOUS_EFFICACY_TABLE_TOL');
const efficacyTableTolRounded = Number(efficacyTableTolExpected.toExponential(2));
if (efficacyTableTolDeclared !== efficacyTableTolRounded) {
  throw new Error(`LUMINOUS_EFFICACY_TABLE_TOL = ${efficacyTableTolDeclared}, `
    + `а выкладка даёт ${efficacyTableTolRounded} (точно ${efficacyTableTolExpected.toExponential(6)}).
Эталон НЕ выдан: допуск таблицы K разошёлся со своей выкладкой.`);
}

process.stdout.write(`Готовый к вставке массив:

const DISK_ANCHOR_PIXELS = [
${anchors.map((a) => `  [${String(a.x).padStart(3)}, ${String(a.y).padStart(3)}, ${a.r.toFixed(6).padStart(9)}, ${a.g.toFixed(6)}],`).join('\n')}
];

═══ ЯРКОСТЬ И ЦВЕТ (задача 5) ═══

Максимум яркости ПО КАДРУ, единицы буфера (1.0 = ${LUMINANCE_UNIT.toExponential(0)} кд/м²):

const DISK_FRAME_PEAK_EXPECTED = ${frameMax.toFixed(4)};

  пиксель ${frameMaxPx}, r = ${frameMaxHit.r.toFixed(4)} r_s, cos α = ${frameMaxHit.cosA.toFixed(6)}
  в СИ это ${(frameMax * LUMINANCE_UNIT).toExponential(4)} кд/м²
  заявленный потолок DISK_PEAK_LUMINANCE = ${PEAK_LUMINANCE.toFixed(4)} ед. буфера
  замер по кадру НИЖЕ потолка на ${((1 - frameMax / PEAK_LUMINANCE) * 100).toFixed(2)} %
  на экране: ${frameMax.toFixed(4)} × экспозиция ${EXPOSURE} = ${(frameMax * EXPOSURE).toFixed(3)} →
  кривая Рейнхарда при белой точке ${WHITE_POINT} даёт ${toneMap(frameMax * EXPOSURE).toFixed(4)}

ВЕРХНЯЯ ГРАНЬ МАКСИМУМА КАДРА И ЭКСПОЗИЦИЯ — выводятся по своим критериям, а не
подбираются. С вехи 4а в них входит множитель висящей камеры ×${CAM_OBSERVER_SHIFT.toFixed(6)}.
  скан кольца при |cos α| = 1, шаг 1e-4 r_s: наибольшее g·T = ${ringPeakGT.toFixed(2)} K
  видимая яркость там ${(ceilingLuminance * LUMINANCE_UNIT).toExponential(4)} кд/м²
  тремя значащими: DISK_PEAK_LUMINANCE = ${(ceilingDeclared * LUMINANCE_UNIT).toExponential(2)} / LUMINANCE_UNIT
  прообраз экранного пика ${SCREEN_PEAK_EXPECTED} под кривой: ${screenPreimage.toFixed(7)}
  экспозиция ${screenPreimage.toFixed(7)} / ${ceilingDeclared} = ${(screenPreimage / ceilingDeclared).toFixed(7)} → ${exposureDerived}
  проверка: ${ceilingDeclared} × ${exposureDerived} = ${(ceilingDeclared * exposureDerived).toFixed(7)} → на экране ${toneMap(ceilingDeclared * exposureDerived).toFixed(8)}
  в index.html: DISK_PEAK_LUMINANCE = ${PEAK_LUMINANCE}, EXPOSURE_AT_START = ${EXPOSURE} — СОВПАЛО с выкладкой (гейт)

Зеркальная пара у максимума яркости — асимметрия сторон на ОДНОМ радиусе:

const DISK_MIRROR_PAIR = [${pairPx.x}, ${pairPx.y}];   // левый пиксель, правый — зеркало

  (${pairPx.x}, ${pairPx.y}) и (${pairMirror.x}, ${pairMirror.y}), r = ${pairPx.r.toFixed(6)} и ${pairMirror.r.toFixed(6)} r_s
  cos α = ${pairPx.cosA.toFixed(6)} и ${pairMirror.cosA.toFixed(6)}; g = ${pairPx.g.toFixed(6)} и ${pairMirror.g.toFixed(6)}
  яркость ${pairLum.toFixed(4)} и ${pairLumRight.toFixed(4)} ед. буфера
  ratioHdr (видимое) = ${pairRatioHdr.toFixed(3)}
  (g_л/g_п)⁴ = ${((pairPx.g / pairMirror.g) ** 4).toFixed(3)} — болометрическое, для записи
  потолок при виде точно с ребра на этом радиусе: видимый ${pairCeilingVisible.toFixed(2)}, болометрический ${pairCeiling.toFixed(2)}
  ratioDisplayed после экспозиции и сжатия = ${pairRatioDisplayed.toFixed(3)}
  (${toneMap(pairLum * EXPOSURE).toFixed(4)} против ${toneMap(pairLumRight * EXPOSURE).toFixed(4)} на экране)

Максимум по левой половине кадра против максимума по правой (ЭТО НЕ БИММИНГ,
разбор — в комментарии у mirrorOf): ${(() => {
  let l = 0, r = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = at(x, y);
    if (!p.hit) continue;
    const v = relLuminance(diskRadiance(p.r, p.cosA));
    if (x < W / 2) l = Math.max(l, v); else r = Math.max(r, v);
  }
  return `${l.toFixed(4)} / ${r.toFixed(4)} = ${(l / r).toFixed(2)}`;
})()}

Доля площади кольца по ветвям приближения локуса Планка:
  холоднее 4000 K: ${(areaBelow4000 / areaAll * 100).toFixed(1)} %
  холоднее 2222 K: ${(areaBelow2222 / areaAll * 100).toFixed(1)} %

Цвет опорных пикселей, линейный sRGB в единицах буфера:

const DISK_COLOR_ANCHORS = [
${anchors.map((a) => `  [${String(a.x).padStart(3)}, ${String(a.y).padStart(3)}, ${a.rgb.map((v) => v.toExponential(5)).join(', ')}],`).join('\n')}
];

${anchors.map((a) => `  (${a.x}, ${a.y}) T_набл = ${a.tObs.toFixed(1)} K — ветвь `
  + `${a.tObs <= 2222 ? 'y ≤ 2222 K' : a.tObs <= 4000 ? 'y 2222…4000 K' : 'y > 4000 K'}`
  + `, x-ветвь ${a.tObs <= 4000 ? '≤ 4000 K' : '> 4000 K'}`).join('\n')}

DISK_COLOR_TOL зажат снизу расхождением схемы шейдера ПО ЦВЕТУ:
  худшее по набору: ${pct(Math.max(...anchors.map((a) => a.emColor)))} (у r и g было ${pct(Math.max(...anchors.map((a) => Math.max(a.emR, a.emG))))})
  по пикселям: ${anchors.map((a) => `(${a.x},${a.y}) ${pct(a.emColor)}`).join(', ')}
  шестью знаками: худшее ${(Math.max(...anchors.map((a) => a.emColor)) * 100).toFixed(6)} %, остаток до DISK_COLOR_TOL / ${ANCHOR_FITNESS_MARGIN} — ${((COLOR_TOL / ANCHOR_FITNESS_MARGIN - Math.max(...anchors.map((a) => a.emColor))) * 100).toFixed(6)} %;
  его четверть — выкладка допуска строки «K(T): таблица узлов…»: ${efficacyTableTolExpected.toExponential(3)} (в index.html LUMINOUS_EFFICACY_TABLE_TOL = ${efficacyTableTolDeclared}, СВЕРЕНО ГЕЙТОМ)

DISK_ANCHOR_TOL: снизу зажат гейтом, сверху — довод, гейта нет:
  СНИЗУ, ГЕЙТ (эталон не выдастся) — худшее отклонение схемы шейдера среди опорных:  ${pct(Math.max(...anchors.map((a) => Math.max(a.emR, a.emG))))}
  СВЕРХУ, ТОЛЬКО ДОВОД — сигнал потери растяжения тетрада. Проверка краснеет,
  если уехал ХОТЬ ОДИН пиксель, поэтому значение имеет МАКСИМУМ по набору:  ${pct(Math.max(...anchors.map((a) => a.tetrad)))}
  (для полноты: слабейший пиксель набора даёт ${pct(Math.min(...anchors.map((a) => a.tetrad)))})

═══ ВРЕМЯ ВДОЛЬ ЛУЧА (веха 2.5, задача 1) ═══

ЗАДЕРЖКА ШАПИРО — внешний якорь подынтегральной функции dtRay/dφ.
Луч стартует с ${SHAPIRO_R_START} r_s, перицентр ${SHAPIRO_R_PERI} r_s (снаружи кольца ${R_OUT} r_s,
диска не задевает). Замкнутая форма, без всякого интегрирования:

  плоская часть  √(r² − r₀²)                              = ${shapiroDelayFlat(SHAPIRO_R_START, SHAPIRO_R_PERI).toFixed(7)}
  поправка ОТО   ln[(r+√(r²−r₀²))/r₀] + ½·√((r−r₀)/(r+r₀)) = ${shapiroDelayGR(SHAPIRO_R_START, SHAPIRO_R_PERI).toFixed(7)}
  ───────────────────────────────────────────────────────────────────
  const SHAPIRO_EXPECTED_RS_OVER_C = ${shapiroWeak.toFixed(7)};

  прицельный параметр этого луча b = r₀/√(1−r_s/r₀) = ${shapiroOurs.bTrue.toFixed(6)} r_s
  (радиус перицентра ${SHAPIRO_R_PERI} r_s — это НЕ он, расходятся в первом порядке)

Чем обоснован допуск SHAPIRO_TOL = ${pct(SHAPIRO_TOL)}:

  точный координатный интеграл dt/dr (Симпсон, 4·10⁶ узлов):  ${shapiroExactValue.toFixed(7)}
  слабополевая форма ниже точного на:                         ${pct(shapiroTruncation)}
  запас допуска над этой систематикой:                        ×${(SHAPIRO_TOL / shapiroTruncation).toFixed(2)}
  наша схема на шейдерном шаге ${STEP_BASE}:                        ${shapiroOurs.tRay.toFixed(7)} (${shapiroOurs.steps} шагов)
  она же шагом мельче в ${REFINE_CHECK} раз:                            ${shapiroFine.tRay.toFixed(7)}
  сходимость по шагу:                                         ${pct(Math.abs(shapiroOurs.tRay / shapiroFine.tRay - 1))}

СХОДИМОСТЬ КВАДРАТУРЫ ПО ШАГУ — ею обоснован допуск проверки §8 «время вдоль
луча: сгущение шага выдаёт порядок квадратуры». Литерала у неё нет: меряется
скорость сходимости, то есть свойство схемы.

  корректированная трапеция, |t(h) − t(h/${CONVERGENCE_REFINE})| / t:  ${convCorrected.toExponential(3)}
  простая трапеция, она же:                       ${convSimple.toExponential(3)}
  разделение:                                     в ${(convSimple / convCorrected).toFixed(0)} раз

СИГНАЛЫ ПОРЧ на этом же луче — чем допуск зажат сверху:

  простая трапеция вместо корректированной: ${pct(Math.abs(shapiroTrap.tRay / shapiroWeak - 1))} (ниже допуска: якорь её не ловит, ловят опорные пиксели)
  пропал множитель (1 − r_s·u):             ${pct(Math.abs(shapiroNoGr.tRay / shapiroWeak - 1))}
  b подменён радиусом перицентра:           ${pct(Math.abs(shapiroBadB.tRay / shapiroWeak - 1))}

ВРЕМЯ В ОПОРНЫХ ПИКСЕЛЯХ, r_s/c. Готовый к вставке массив:

const TIME_ANCHOR_RS_OVER_C = [
${anchors.map((a) => `  [${String(a.x).padStart(3)}, ${String(a.y).padStart(3)}, ${a.tRay.toFixed(6).padStart(10)}],`).join('\n')}
];

${anchors.map((a) => `  (${a.x}, ${a.y}) tRay ${a.tRay.toFixed(6)}: сходимость ×${REFINE_CHECK / REFINE} ${exp(a.convT)}, `
  + `схема шейдера ${pct(a.emT)}, простая трапеция ${pct(a.trapT)}, без правила длинного шага ${pct(a.noRuleT)}, `
  + `дрейф b ${exp(a.bDrift)}`).join('\n')}

TIME_ANCHOR_TOL = ${pct(TIME_ANCHOR_TOL)}, зажат ДВУМЯ гейтами с запасом ×${ANCHOR_FITNESS_MARGIN} (иначе эталон не выдастся):
  СНИЗУ — худшее отклонение схемы шейдера по времени:  ${pct(timeFloor)}
  СВЕРХУ — слабейшая из двух порч, обе в обеих копиях сразу. Проверка краснеет,
  если уехал ХОТЬ ОДИН пиксель, поэтому у порчи решает МАКСИМУМ по набору (в
  скобках, для полноты, — слабейший пиксель):
${TIME_DEFECTS.map((d) => `    ${d.name.padEnd(42)} ${pct(d.worst)} (${pct(d.weakest)})`).join('\n')}
  допуск выше ошибки схемы в ${(TIME_ANCHOR_TOL / timeFloor).toFixed(1)} раза и ниже слабейшей порчи в ${(timeCeiling / TIME_ANCHOR_TOL).toFixed(1)}; геометрическая середина
  между ними — ${pct(Math.sqrt(timeFloor * timeCeiling))}, годное окно гейтов — ${pct(timeFloor * ANCHOR_FITNESS_MARGIN)}…${pct(timeCeiling / ANCHOR_FITNESS_MARGIN)}

ДРЕЙФ ПРИЦЕЛЬНОГО ПАРАМЕТРА схемы шейдера от старта до пересечения:
  худший по набору: ${pct(Math.max(...anchors.map((a) => a.bDrift)))}, слабейший: ${pct(Math.min(...anchors.map((a) => a.bDrift)))}

═══ ЧАСЫ СИМУЛЯЦИИ ═══

Единица времени r_s/c = ${RS_OVER_C.toFixed(4)} с. Ускорение ×${TIME_COMPRESSION}.
Период кеплеровской круговой орбиты в координатном времени: T = 2π·√(2·r³) в r_s/c
(Ω = √(GM/r³) для метрики Шварцшильда — та же форма, что у Ньютона).

${[R_IN, R_OUT].map((r) => {
  const t = 2 * Math.PI * Math.sqrt(2 * r ** 3), sec = t * RS_OVER_C;
  return `  r = ${String(r).padStart(4)} r_s: T = ${t.toFixed(4)} r_s/c = ${sec.toFixed(1)} с = `
       + `${(sec / 60).toFixed(2)} мин = ${(sec / 3600).toFixed(3)} ч; на экране ${(sec / TIME_COMPRESSION).toFixed(2)} с`;
}).join('\n')}
  отношение периодов край/ISCO: ${(Math.sqrt((R_OUT / R_IN) ** 3)).toFixed(3)}
  Ω на ISCO: ${Math.sqrt(0.5 * RS / R_IN ** 3).toFixed(8)} рад/(r_s/c)

ЗАПАС ТОЧНОСТИ ЧАСОВ ВО float32, механизм первый — продвижение за кадр тонет
в шаге сетки. Множитель ×${TIME_COMPRESSION}:

${CLOCK_FPS.map((fps) => {
  const r = clockReserve(TIME_COMPRESSION, fps);
  return `  ${String(fps).padStart(3)} к/с: шаг кадра ${r.perFrame.toFixed(6)} r_s/c, поворот на ISCO `
       + `${(Math.sqrt(0.5 * RS / R_IN ** 3) * r.perFrame * 180 / Math.PI).toFixed(3)}°;`
       + `\n           дрожание с ${r.jitterHours.toFixed(1)} ч, останов с ${r.stallHours.toFixed(1)} ч `
       + `(${(r.stallFrames / 1e6).toFixed(1)} млн кадров, шаг сетки там ${r.gridAtStall} r_s/c)`;
}).join(`
`)}

  от множителя ускорения этот порог почти не зависит — при 144 к/с:
${CLOCK_FACTORS.map((k) => `    ×${String(k).padStart(4)}: ${clockReserve(k, 144).stallHours.toFixed(1)} ч `
  + `(${(clockReserve(k, 144).stallFrames / 1e6).toFixed(1)} млн кадров)`).join(`
`)}

Механизм второй — шаг сетки съедает само tRay внутри tEmit = uSimTime − tRay.
Разброс запаздывания по опорным пикселям ${(Math.max(...anchors.map((a) => a.tRay)) - Math.min(...anchors.map((a) => a.tRay))).toFixed(3)} r_s/c, заметным
считается квантование в ${(RETARDATION_QUANT_FRACTION * 100).toFixed(0)} % от него. В ЧАСАХ порог обратно пропорционален
множителю ускорения — сам он задан абсолютной величиной:

${(() => {
  const spread = Math.max(...anchors.map((a) => a.tRay)) - Math.min(...anchors.map((a) => a.tRay));
  const t = firstPowerOfTwo((x) => float32Ulp(x) >= RETARDATION_QUANT_FRACTION * spread);
  return CLOCK_FACTORS.map((k) => `    ×${String(k).padStart(4)}: ${(t / (k / RS_OVER_C) / 3600).toFixed(1)} ч`
    + ` (порог t = ${t.toExponential(3)} r_s/c, шаг сетки там ${float32Ulp(t)})`).join(`
`);
})()}
`);

// ============================================== ТУРБУЛЕНТНОСТЬ (задача 2)

// Пять точек, в которых §8 сверяет JS-копию шума с этим эталоном. Выбраны не
// наугад — каждая держит своё звено:
//   1. ISCO, азимут 0, время 0: сноса нет, третья координата ноль, две доли
//      решётки из трёх ровно нулевые. Держит сам индекс узла: сдвиг ячейки на
//      единицу видно именно здесь;
//   2. радиус пика профиля, время отрицательное — тот случай, в котором
//      работает проба §8 (tEmit = −tRay при часах на нуле);
//   3. внешний край кольца, время положительное: там Ω в 17 раз меньше, и
//      снос за то же время во столько же раз короче;
//   4. ближняя сторона, азимут ровно π;
//   5. большой азимут и большое время: снос за десятки оборотов и третья
//      координата далеко от нуля — держит сложение больших чисел в метке.
//
// ВХОДЫ ОКРУГЛЯЮТСЯ ДО СЕДЬМОГО ЗНАКА ЗДЕСЬ ЖЕ, до всякого счёта. Иначе
// эталон считался бы по полной двоичной величине R_PEAK, а §8 подставляла бы
// напечатанный литерал 4.0833333 — и расхождение в 3e-8 по радиусу вылезало
// бы в шуме как 2e-7, вдвое выше допуска проверки. Округлять надо ВХОД, а не
// увеличивать допуск: точки пробы всё равно произвольные.
// round7 объявлен выше, у пробы чистоты горячих пятен: правило округления
// входов там же и то же.
const NOISE_PROBE = [
  [R_IN, 0, 0],
  [R_PEAK, 1, -40],
  [R_OUT, -2.5, 137],
  [(R_IN + R_OUT) / 2 + 1.7224080, Math.PI, -25],
  [6.5, 100, 500],
].map((row) => row.map(round7));

// Хеш вторым способом: BigInt против Math.imul. Расхождение означало бы ошибку
// в изображении uint32 через double, а не в самой формуле.
let hashMismatch = 0;
for (let i = 0; i < 4096; i++) {
  const x = (i * 2654435761) >>> 0, y = (i * 40503 + 7) >>> 0, z = (i ^ 0x5bf03635) >>> 0;
  if (hashU32(x, y, z) !== hashBig(x, y, z)) hashMismatch++;
}
if (hashMismatch > 0) {
  throw new Error(`хеш через Math.imul разошёлся с хешем через BigInt в ${hashMismatch} `
    + `случаях из 4096. Эталон НЕ выдан: воспроизводимость шума держится именно на этом.`);
}

// Свёртка вторым способом: явная сумма восьми взвешенных узлов против семи
// вложенных mix.
let convMismatch = 0;
for (const [r, phi, t] of NOISE_PROBE) {
  const a = turbulenceNoise(r, phi, t);
  const b = turbulenceNoise(r, phi, t, { noise: valueNoiseExplicit });
  convMismatch = Math.max(convMismatch, Math.abs(a - b));
}

// Запас сдвига решётки. Быстрее всего третья координата растёт на СТАРШЕЙ
// октаве у ВНУТРЕННЕГО края: там Ω наибольшая, а множитель декорреляции — тоже.
const tauPerSimUnit = omegaKepler(R_IN) / (2 * Math.PI * TURB_TURNOVERS)
                    * TURB_DECORR ** (TURB_OCTAVES - 1);
const simPerWallSecond = TIME_COMPRESSION / RS_OVER_C;
const biasHours = NOISE_BIAS / (tauPerSimUnit * simPerWallSecond) / 3600;

// Период обращения на ISCO ВТОРЫМ ПУТЁМ, целиком в СИ: T = 2π·√(R³/GM), где
// R = 3·r_s в метрах, а GM в м³/с². Ни omegaKepler, ни единиц r_s/c здесь нет
// вовсе — иначе якорь сверял бы функцию с ней же самой.
const iscoPeriodSeconds = 2 * Math.PI * Math.sqrt((R_IN * num('R_S')) ** 3 / num('GM'));
// Он же через геометризованные единицы — тот путь, которым идёт приложение.
const iscoPeriodViaOmega = 2 * Math.PI / omegaKepler(R_IN) * RS_OVER_C;

process.stdout.write(`
═══ ТУРБУЛЕНТНОСТЬ (веха 2.5, задача 2) ═══

Хеш: Math.imul против BigInt — совпал во всех 4096 пробах.
Трилинейная свёртка: вложенные mix против явной суммы восьми узлов —
  худшее расхождение ${convMismatch.toExponential(3)} (это округление double, а не разные ответы).

ЗНАЧЕНИЯ ШУМА В ПЯТИ ТОЧКАХ. Готовый к вставке массив [r, φ, tEmit, n]:

const TURBULENCE_NOISE_PROBE = [
${NOISE_PROBE.map(([r, phi, t]) => `  [${r.toFixed(7).padStart(10)}, ${phi.toFixed(7).padStart(10)}, `
  + `${t.toFixed(1).padStart(6)}, ${turbulenceNoise(r, phi, t).toFixed(7).padStart(10)}],`).join('\n')}
];

  метка ψ = φ − Ω(r)·tEmit и время в оборотах вихря τ = tEmit·Ω/(2π·${TURB_TURNOVERS}) в этих точках:
${NOISE_PROBE.map(([r, phi, t]) => `  r = ${r.toFixed(4).padStart(8)}: Ω = ${omegaKepler(r).toFixed(8)}, `
  + `ψ = ${turbulenceLabelPhi(r, phi, t).toFixed(6).padStart(11)} рад, `
  + `τ = ${(t * omegaKepler(r) / (2 * Math.PI * TURB_TURNOVERS)).toFixed(6).padStart(10)}`).join('\n')}

АЗИМУТ ОПОРНЫХ ПИКСЕЛЕЙ в плоскости диска, рад. Готовый к вставке массив:

const DISK_AZIMUTH_ANCHOR = [
${anchors.map((a) => `  [${String(a.x).padStart(3)}, ${String(a.y).padStart(3)}, ${a.psi.toFixed(6).padStart(10)}],`).join('\n')}
];

  сходимость эталона по шагу ×${REFINE_CHECK / REFINE} и отклонение СХЕМЫ шейдера, рад:
${anchors.map((a) => `  (${a.x}, ${a.y}) ψ = ${a.psi.toFixed(6).padStart(10)}: `
  + `сходимость ${exp(a.convPsi)}, схема шейдера ${exp(a.emPsi)}`).join('\n')}
  худшее отклонение схемы шейдера по азимуту: ${Math.max(...anchors.map((a) => a.emPsi)).toExponential(3)} рад

ЧУВСТВИТЕЛЬНОСТЬ ШУМА К ГЕОМЕТРИИ — число, решающее, можно ли сверять шум
шейдера с ЛИТЕРАЛОМ. Шум берётся в лагранжевой метке, а в метку входит
Ω(r)·tEmit, поэтому неточность радиуса и времени вдоль луча превращается в поворот узора.
Часы пробы ${TURB_PROBE_SIM_TIME}, то есть tEmit = −tRay.

${anchors.map((a) => `  (${a.x}, ${a.y}) n = ${a.noise.toFixed(6).padStart(9)}: `
  + `сходимость ${exp(a.noiseConv)}, схема шейдера ${a.noiseEm.toExponential(3)}`).join('\n')}
  худшее по набору: ${Math.max(...anchors.map((a) => a.noiseEm)).toExponential(3)} при размахе шума 2

РЕШЁТКА ШУМА: ЧТО ПОКРЫВАЕТ СДВИГ И ЧТО ЕГО НА САМОМ ДЕЛЕ ОГРАНИЧИВАЕТ.
Это два РАЗНЫХ вопроса, и путать их нельзя.

  СДВИГУ NOISE_LATTICE_BIAS = ${NOISE_BIAS} надо покрыть только ОТРИЦАТЕЛЬНУЮ ветку,
  потому что прибавляется он к уже целому номеру ячейки, после floor:
    по пространству  R_out/масштаб·2^${TURB_OCTAVES - 1} = ${(R_OUT / TURB_BASE_SCALE * 2 ** (TURB_OCTAVES - 1)).toFixed(1)} ячейки
    по времени при часах ${TURB_PROBE_SIM_TIME}  меньше одной
  То есть хватило бы двух десятков; ${NOISE_BIAS} взято потому, что запас не стоит ничего.

  А НАСТОЯЩИЙ ПРЕДЕЛ у координаты другой и от сдвига НЕ ЗАВИСИТ: целые точны во
  float32 до 2²⁴, и третья координата дорастает до этого предела за ${biasHours.toFixed(0)} ч
  сеанса (быстрее всего — на октаве ${TURB_OCTAVES - 1} у r = ${R_IN} r_s, ${(tauPerSimUnit * simPerWallSecond).toExponential(3)} ячейки за секунду
  стены). Упереться в него нельзя: квантование float32 останавливает сами часы
  через 49…99 ч (задача 1), то есть на два порядка раньше.

МАКСИМУМ ЯРКОСТИ КАДРА С ТУРБУЛЕНТНОСТЬЮ — тот кадр, который видит
человек, а не тот, по которому выбрана экспозиция:

  размах шума по всем попаданиям кадра: ${noiseLo.toFixed(4)}…${noiseHi.toFixed(4)}
  гладкий пик кадра:            ${frameMax.toFixed(4)} ед. буфера, на экране ${toneMap(frameMax * EXPOSURE).toFixed(4)}
  пик с турбулентностью:      ${turbMax.toFixed(4)} ед. буфера, на экране ${toneMap(turbMax * EXPOSURE).toFixed(4)}
  пиксель ${turbMaxPx}, r = ${turbMaxHit.r.toFixed(4)} r_s, n = ${turbMaxN.toFixed(4)}, множитель температуры ${(1 + TURB_AMPLITUDE * turbMaxN).toFixed(4)}
  потолок DISK_PEAK_LUMINANCE = ${PEAK_LUMINANCE.toFixed(4)} ед. буфера
  турбулентный пик ВЫШЕ потолка на ${((turbMax / PEAK_LUMINANCE - 1) * 100).toFixed(2)} %
  гипотетический худший случай (гребень n = 1 на самом ярком пикселе):
    ${crestAtFramePeak.toFixed(4)} ед. буфера, на экране ${toneMap(crestAtFramePeak * EXPOSURE).toFixed(4)} — ${crestAtFramePeak * EXPOSURE < WHITE_POINT ? 'пересвета нет' : 'ПЕРЕСВЕТ'}
  верхняя грань при |cos α| = 1 И гребне n = 1: ${crestAtRingPeak.toFixed(4)} ед. буфера,
    на экране ${toneMap(crestAtRingPeak * EXPOSURE).toFixed(4)} (наибольшее g·T по кольцу ${ringPeakGT.toFixed(2)} K)

ПЕРИОД ОБРАЩЕНИЯ НА ISCO — внешний якорь для Ω(r), считается в СИ:

const ISCO_PERIOD_SECONDS = ${iscoPeriodSeconds.toFixed(4)};

  T = 2π·√(R³/GM) при R = ${R_IN}·r_s = ${(R_IN * num('R_S')).toExponential(6)} м и GM = ${num('GM').toExponential(6)} м³/с²
  тот же период через Ω(r) в единицах r_s/c: ${iscoPeriodViaOmega.toFixed(4)} с
  расхождение двух путей: ${(Math.abs(iscoPeriodViaOmega / iscoPeriodSeconds - 1)).toExponential(2)}
  это ${(iscoPeriodSeconds / 60).toFixed(2)} мин; дизайн вехи называет 1954.5 с — ниже на
  ${((1 - 1954.5 / iscoPeriodSeconds) * 100).toFixed(3)} %, потому что берёт массу 4.297e6 M☉ и другую солнечную массу

═══ СМАЗ (задача 5) ═══

ВЫДЕРЖКА В ОБОРОТ НА ISCO — та самая, которую требует план вехи. Готовый к
вставке литерал, единицы r_s/c:

const MOTION_BLUR_SHUTTER = ${ISCO_TURN.toFixed(7)};

  T = 2π/Ω(${R_IN}) = ${ISCO_TURN.toFixed(7)} r_s/c = ${(ISCO_TURN * RS_OVER_C).toFixed(1)} с
  выборок ${BLUR_SAMPLES}, правило средней точки: смещения ${blurOffsets(ISCO_TURN, BLUR_SAMPLES).map((d) => d.toFixed(3)).join(' ')} r_s/c

ОТНОШЕНИЕ ЯРКОСТИ СМАЗАННОГО КАДРА К ГЛАДКОМУ в опорных пикселях. Готовый к
вставке массив:

const MOTION_BLUR_ANCHOR = [
${anchors.map((a) => `  [${String(a.x).padStart(3)}, ${String(a.y).padStart(3)}, ${a.blurRatio.toFixed(7)}],`).join('\n')}
];

НАСКОЛЬКО ИМЕННО УЗОР СМЫВАЕТСЯ, и ответ у каждого пикселя свой. За выдержку
в оборот на ISCO вещество на радиусе r проходит Ω(r)·T = 2π·(${R_IN}/r)^1.5, то есть
полный круг только у самого внутреннего края. Контраст — это |отношение − 1|,
то есть насколько яркость пикселя отличается от гладкого диска:

${anchors.map((a) => {
  const before = Math.abs(a.ratio - 1), after = Math.abs(a.blurRatio - 1);
  return `  (${String(a.x).padStart(3)},${String(a.y).padStart(3)}) r = ${a.r.toFixed(3).padStart(7)} r_s, `
    + `путь ${(a.blurSweep / (2 * Math.PI) * 100).toFixed(1).padStart(5)} % оборота: контраст `
    + `${before.toFixed(6)} → ${after.toFixed(6)}, `
    + (after < before ? `упал в ${(before / after).toFixed(2)} раза`
                      : `ВЫРОС в ${(after / before).toFixed(2)} раза`);
}).join('\n')}

  По набору контраст падает в ${(anchors.reduce((s, a) => s + Math.abs(a.ratio - 1), 0)
    / anchors.reduce((s, a) => s + Math.abs(a.blurRatio - 1), 0)).toFixed(2)} раза (сумма модулей до и после).

  ПАДАЕТ ОН НЕ ВЕЗДЕ, и это не сбой, а арифметика среднего. Контраст здесь —
  расстояние от единицы, то есть от ГЛАДКОГО диска, а не от локального среднего
  узора. Пиксель, у которого мгновенная яркость случайно легла почти на гладкую
  (${(() => { const w = anchors.reduce((m, a) => Math.abs(a.ratio - 1) < Math.abs(m.ratio - 1) ? a : m);
    return `(${w.x},${w.y}), контраст ${Math.abs(w.ratio - 1).toFixed(6)}`; })()}), от усреднения по времени только
  уходит от неё: соседние по времени состояния к единице ближе не были. Растёт
  контраст у ${anchors.filter((a) => Math.abs(a.blurRatio - 1) > Math.abs(a.ratio - 1)).length} пикселей из ${anchors.length}, падает у ${anchors.filter((a) => Math.abs(a.blurRatio - 1) < Math.abs(a.ratio - 1)).length}.

  «ПОЧТИ ОСЕСИММЕТРИЧНАЯ», как выражается план вехи, ВЫШЛА НЕ ТАМ, ГДЕ ОБЕЩАНО.
  Сильнее всего смылась СЕРЕДИНА кольца, а не внутренний край: ${(() => {
    const w = anchors.reduce((m, a) => (Math.abs(a.ratio - 1) / Math.abs(a.blurRatio - 1))
      > (Math.abs(m.ratio - 1) / Math.abs(m.blurRatio - 1)) ? a : m);
    return `(${w.x},${w.y}), r = ${w.r.toFixed(1)} r_s, контраст упал в `
         + `${(Math.abs(w.ratio - 1) / Math.abs(w.blurRatio - 1)).toFixed(2)} раза`; })()}.
  На внешнем крае, ${(() => { const o = anchors.reduce((m, a) => a.r > m.r ? a : m);
    return `r = ${o.r.toFixed(1)} r_s`; })()}, за тот же оборот ISCO вещество проходит ${(() => {
    const o = anchors.reduce((m, a) => a.r > m.r ? a : m);
    return (o.blurSweep / (2 * Math.PI) * 100).toFixed(1); })()} % круга,
  и смывать там нечего — это ожидаемо. А вот на ВНУТРЕННЕМ, ${(() => {
    const inn = anchors.reduce((m, a) => a.r < m.r ? a : m);
    return `r = ${inn.r.toFixed(3)} r_s и ${(inn.blurSweep / (2 * Math.PI) * 100).toFixed(1)} % оборота`; })()},
  контраст упал всего в ${(() => { const inn = anchors.reduce((m, a) => a.r < m.r ? a : m);
    return (Math.abs(inn.ratio - 1) / Math.abs(inn.blurRatio - 1)).toFixed(2); })()} раза, и это НЕ физика, а ошибка квадратуры:
  выборок ${BLUR_SAMPLES} на весь оборот, то есть на самом внутреннем пикселе набора соседние
  выборки отстоят на ${(() => {
    const inn = anchors.reduce((m, a) => a.r < m.r ? a : m);
    return (inn.blurSweep / BLUR_SAMPLES * 180 / Math.PI).toFixed(1); })()}° по азимуту — сойтись к азимутальному
  среднему восьми выборкам там не хватает. Отсюда же и чувствительность строки
  §8 к самому числу выборок (сигнал «выборок вдвое меньше» ниже).

ДОПУСК MOTION_BLUR_RATIO_TOL = ${MOTION_BLUR_TOL}, зажат ДВУМЯ гейтами:
  снизу чувствительность к геометрии (схема шейдера): ${blurSensitivity.toExponential(3)}
${anchors.map((a) => `    (${String(a.x).padStart(3)},${String(a.y).padStart(3)}) ${a.blurEm.toExponential(3)}`).join('\n')}
  сверху слабейшая из порч, зажимающих гейт tol: ${blurWeakestDefect.toExponential(3)}
${BLUR_DEFECTS.map((d) => `    ${d.name.padEnd(36)} ${d.signal.toExponential(3)}`
  + `  гейт ${d.gates}, запас ×${(d.signal / MOTION_BLUR_TOL).toFixed(1)}`).join('\n')}
  годное окно гейта tol с запасом ×${ANCHOR_FITNESS_MARGIN}: ${(blurSensitivity * ANCHOR_FITNESS_MARGIN).toExponential(3)}…${(blurWeakestDefect / ANCHOR_FITNESS_MARGIN).toExponential(3)}
  потолок гейта shutter с запасом ×${BLUR_SHUTTER_MARGIN}: ${(blurShutterDefect / BLUR_SHUTTER_MARGIN).toExponential(3)}

  ПОЧЕМУ У ВЫДЕРЖКИ СВОЙ ГЕЙТ И СВОЙ ЗАПАС. Пятипроцентная ошибка выдержки даёт
  ${blurShutterDefect.toExponential(3)}, то есть в ${(blurShutterDefect / blurSensitivity).toFixed(1)} раза выше собственного шума строки
  (${blurSensitivity.toExponential(3)}). ${ANCHOR_FITNESS_MARGIN * ANCHOR_FITNESS_MARGIN > blurShutterDefect / blurSensitivity
    ? `Требовать ×${ANCHOR_FITNESS_MARGIN} с обеих сторон при таком окне нельзя
  арифметически: ${ANCHOR_FITNESS_MARGIN}·${ANCHOR_FITNESS_MARGIN} = ${ANCHOR_FITNESS_MARGIN * ANCHOR_FITNESS_MARGIN} больше ${(blurShutterDefect / blurSensitivity).toFixed(1)}. Гейт поэтому разделён.`
    : `Требовать ×${ANCHOR_FITNESS_MARGIN} с обеих сторон при таком окне
  арифметически можно: ${ANCHOR_FITNESS_MARGIN}·${ANCHOR_FITNESS_MARGIN} = ${ANCHOR_FITNESS_MARGIN * ANCHOR_FITNESS_MARGIN} не больше ${(blurShutterDefect / blurSensitivity).toFixed(1)}. Гейт разделили на вехе 2.5,
  когда разделение было 14.7 и ×${ANCHOR_FITNESS_MARGIN} не проходил; запас ×${BLUR_SHUTTER_MARGIN} поставлен вехой 4а
  по выросшему разделению.`} Годное окно
  обоих гейтов — ${(blurSensitivity * ANCHOR_FITNESS_MARGIN).toExponential(3)}…${(blurShutterDefect / BLUR_SHUTTER_MARGIN).toExponential(3)}, геометрическая середина ${Math.sqrt(blurSensitivity * ANCHOR_FITNESS_MARGIN * blurShutterDefect / BLUR_SHUTTER_MARGIN).toExponential(3)};
  допуск выше пола в ${(MOTION_BLUR_TOL / (blurSensitivity * ANCHOR_FITNESS_MARGIN)).toFixed(2)} раза и ниже потолка в ${(blurShutterDefect / BLUR_SHUTTER_MARGIN / MOTION_BLUR_TOL).toFixed(2)}. Остальные порчи строка ловит с
  запасом ×${Math.min(...BLUR_DEFECTS.filter((d) => d.gates === 'tol').map((d) => d.signal / MOTION_BLUR_TOL)).toFixed(0)} и больше.

ПРОИЗВОДСТВЕННАЯ ВЫДЕРЖКА, единицы r_s/c: доля ${SHUTTER_FRACTION} интервала кадра, кадр
переводится в время симуляции ускорением ×${TIME_COMPRESSION} и единицей r_s/c = ${RS_OVER_C.toFixed(4)} с.
Готовый к вставке массив [кадров/с, выдержка]:

const SHUTTER_FOR_FPS = [
${BLUR_FPS.map((f) => `  [${String(f).padStart(3)}, ${shutterAt(f).toExponential(12)}],`).join('\n')}
];

  То же в долях оборота на ISCO: ${BLUR_FPS.map((f) => `${f} к/с — ${(100 * shutterAt(f) / ISCO_TURN).toFixed(4)} %`).join(', ')}.
  ЗАВИСИМОСТЬ ОТ ЧАСТОТЫ КАДРОВ ЗДЕСЬ И ВИДНА: на 30 к/с выдержка ВДВОЕ длиннее,
  чем на 60. Так устроена настоящая камера с постоянным углом затвора, и так же
  устроен кадр приложения — две машины покажут разный смаз.

  ЗНАКОВ ЗДЕСЬ ТРИНАДЦАТЬ, И ЭТО НЕ ЩЕГОЛЬСТВО. Приложение получает время кадра
  В МИЛЛИСЕКУНДАХ и делит его на 1000, эталон делит единицу на частоту — две
  разные расстановки скобок, и расходятся они на ${Math.max(...BLUR_FPS.map((f) => {
    const gen = shutterAt(f);
    const app = SHUTTER_FRACTION * ((1000 / f) / 1000) * TIME_COMPRESSION / RS_OVER_C;
    return Math.abs(app - gen) / gen;
  })).toExponential(3)} относительных, то есть на
  последних битах double. Округли литерал до девяти знаков после запятой — и он
  разойдётся с приложением на ${Math.max(...BLUR_FPS.map((f) => {
    const gen = shutterAt(f);
    return Math.abs(Number(gen.toFixed(9)) - gen) / gen;
  })).toExponential(2)}, то есть в десять миллионов раз сильнее, чем сама
  расстановка скобок. Допуск строки §8 тогда пришлось бы брать по ОКРУГЛЕНИЮ
  ПЕЧАТИ, а не по свойству кода: замерено пробоем, строка краснела на 30 к/с при
  допуске 1e-9. Тринадцать знаков оставляют округление печати на ${Math.max(...BLUR_FPS.map((f) => {
    const gen = shutterAt(f);
    return Math.abs(Number(gen.toExponential(12)) - gen) / gen;
  })).toExponential(2)}.

ЗНАК ЗАКРУТКИ. Скорость вещества v̂ = n̂ × r̂; для прямой до камеры
v̂·(camPos − P) = −|camPos|·sin i·cos ψ точно, потому что v̂ ⊥ P.
Косинус к прямой на камеру против настоящего (тетрадного) cos α:

${anchors.map((a) => `  (${a.x}, ${a.y}) ψ = ${a.psi.toFixed(4).padStart(8)}: прямая ${straightCos(a).toFixed(6).padStart(9)}, `
  + `тетрад ${a.cosA.toFixed(6).padStart(9)}, знаки ${Math.sign(straightCos(a)) === Math.sign(a.cosA) ? 'СОВПАЛИ' : 'РАЗОШЛИСЬ'}`).join('\n')}

  зеркальная пара у пика профиля — та, на которой §8 меряет знак закрутки:
  приближающаяся сторона имеет cos ψ < 0, удаляющаяся — cos ψ > 0

ОПОРНЫЕ ПИКСЕЛИ ТУРБУЛЕНТНОСТИ при часах ${TURB_PROBE_SIM_TIME}: [x, y, отношение видимых яркостей, Ω].

ОТНОШЕНИЕ, А НЕ ШУМ, и это несущее решение. Шейдер отдаёт Y₁/Y₀ = Y((1 + A·n)·T)/Y(T);
поделив на A и сверяя чистый n, набор сокращает амплитуду алгебраически и
перестаёт видеть её величину вовсе — замерено ре-ревью: 0.06, 0.24 и даже 1.0
давали 99 из 99 при выбитом добела диске. В литерале ниже амплитуда ${TURB_AMPLITUDE} ОСТАЛАСЬ.

Готовый к вставке массив:

const TURBULENCE_ANCHOR = [
${anchors.map((a) => `  [${String(a.x).padStart(3)}, ${String(a.y).padStart(3)}, ${a.ratio.toFixed(7).padStart(10)}, ${a.omega.toFixed(8)}],`).join('\n')}
];

СКОРОСТЬ СНОСА — чем обоснован допуск двухчасовой пробы. Проверка §8 берёт
поле шума шейдера при часах t₀ + Δt и сверяет его с полем при t₀,
ПОВЕРНУТЫМ на ОФЛАЙН-величину Ω(r)·Δt. Совпадение точным не бывает:
метка поворотом совмещается точно, а третья координата решётки — время в
оборотах вихря — уезжает на Δτ = Ω·Δt/(2π·${TURB_TURNOVERS}), и это собственная
погрешность строки, неустранимая по построению.

Порча, ради которой строка заведена, — Ω, делённая на 2π в МЕТКЕ (путаница
«радианы против оборотов»). Форму узора она не трогает, поэтому литералы
шума под неё перегенерируются без следа, а узор на экране ползёт вшестеро
медленнее физики.

${(() => {
  const dts = [0.5, 1, 2, 5, 10, 20];
  const rows = dts.map((dt) => {
    let sys = 0, sig = 0;
    for (const a of anchors) {
      const t0 = TURB_PROBE_SIM_TIME - a.tRay;
      // собственная погрешность: чистый код, разница только в времени вихря
      const at1 = turbulenceNoise(a.r, a.psi, t0 + dt);
      const rot = turbulenceNoise(a.r, a.psi - a.omega * dt, t0);
      sys = Math.max(sys, Math.abs(at1 - rot));
      // сигнал порчи: обе стороны считаются испорченным кодом,
      // а поворот берётся из ЧИСТОГО офлайн-литерала
      const lever = { labelOmegaScale: 1 / (2 * Math.PI) };
      const badT1 = turbulenceNoise(a.r, a.psi, t0 + dt, lever);
      const badRot = turbulenceNoise(a.r, a.psi - a.omega * dt, t0, lever);
      sig = Math.max(sig, Math.abs(badT1 - badRot));
    }
    return { dt, sys, sig };
  });
  const detail = (dt) => anchors.map((a) => {
    const t0 = TURB_PROBE_SIM_TIME - a.tRay;
    const lever = { labelOmegaScale: 1 / (2 * Math.PI) };
    const sys = Math.abs(turbulenceNoise(a.r, a.psi, t0 + dt)
                       - turbulenceNoise(a.r, a.psi - a.omega * dt, t0));
    const sig = Math.abs(turbulenceNoise(a.r, a.psi, t0 + dt, lever)
                       - turbulenceNoise(a.r, a.psi - a.omega * dt, t0, lever));
    return `    (${a.x}, ${a.y}) r=${a.r.toFixed(2).padStart(5)} Ω·Δt=${(a.omega * dt).toFixed(4)} рад: `
         + `погрешность ${sys.toFixed(6)}, сигнал ${sig.toFixed(6)}`;
  }).join('\n');
  return rows.map((r) => `  Δt = ${String(r.dt).padStart(4)} r_s/c: собственная погрешность ${r.sys.toFixed(6)}, `
    + `сигнал порчи ${r.sig.toFixed(6)}, разделение ×${(r.sig / r.sys).toFixed(1)}`
    + (r.dt === SWIRL_DT ? `\n` + detail(r.dt) : '')).join('\n');
})()}

СИГНАЛЫ ПОРЧ по шуму — чем зажат сверху допуск проверки шума. Худшее
абсолютное отклонение по набору опорных пикселей, при размахе шума 2:

${noiseDefectSignal.map((d) => `  ${d.name.padEnd(44)} ${d.worst.toFixed(6)}`).join('\n')}

  снизу тот же допуск зажат чувствительностью к геометрии: ${Math.max(...anchors.map((a) => a.noiseEm)).toExponential(3)}

ТО ЖЕ В ЕДИНИЦАХ ОТНОШЕНИЯ ВИДИМЫХ ЯРКОСТЕЙ — там, где стоит допуск строки
опорных пикселей. Пересчёт не линейный: отношение идёт как Y(T), на холодной
части диска круче четвёртой степени.

  чувствительность к геометрии:            ${Math.max(...anchors.map((a) => a.ratioEm)).toExponential(3)}
${noiseDefectSignal.map((d) => {
  let worst = 0;
  for (const a of anchors) {
    const bad = turbulenceNoise(a.r, a.psi, TURB_PROBE_SIM_TIME - a.tRay, d.lever);
    worst = Math.max(worst, Math.abs(
      relLuminance(diskRadiance(a.r, a.cosA, 1 + TURB_AMPLITUDE * bad)) / relLuminance(a.rgb) - a.ratio));
  }
  return `  ${d.name.padEnd(42)} ${worst.toFixed(6)}`;
}).join('\n')}

ДВЕ ФОРМЫ ПОРЧИ СКОРОСТИ СНОСА, и наборы красных пикселей у них РАЗНЫЕ. Строка
§8 обещает по той, что трогает только метку; вторая приведена, чтобы разница
была замерена, а не заявлена. Допуск ${TURB_DRIFT_TOL}, Δt = ${SWIRL_DT}:

${(() => {
  const forms = [['только метка (обещана строкой)', { labelOmegaScale: 1 / (2 * Math.PI) }],
                 ['метка И время вихря', { omegaScale: 1 / (2 * Math.PI) }]];
  return forms.map(([name, lever]) => {
    const sig = anchors.map((a) => {
      const t0 = TURB_PROBE_SIM_TIME - a.tRay;
      return { a, v: Math.abs(turbulenceNoise(a.r, a.psi, t0 + SWIRL_DT, lever)
                            - turbulenceNoise(a.r, a.psi - a.omega * SWIRL_DT, t0, lever)) };
    });
    const red = sig.filter((x) => x.v > TURB_DRIFT_TOL);
    return `  ${name.padEnd(32)} красных ${red.length} из ${anchors.length}, `
         + `худший ${Math.max(...sig.map((x) => x.v)).toFixed(4)}
`
         + `    ${sig.map((x) => `(${x.a.x},${x.a.y}) ${x.v.toFixed(4)}${x.v > TURB_DRIFT_TOL ? '*' : ' '}`).join('  ')}`;
  }).join('\n');
})()}
  (звёздочкой помечены красные)

СИГНАЛ ПОДМЕНЫ САМОЙ АМПЛИТУДЫ — то, ради чего литерал и держит отношение.
Худшее отклонение по набору, если производственная амплитуда уедет:
${[0.5, 0.9, 0.95, 1.05, 1.1, 1.5, 2].map((k) => {
  let worst = 0;
  for (const a of anchors) {
    worst = Math.max(worst, Math.abs(
      relLuminance(diskRadiance(a.r, a.cosA, 1 + TURB_AMPLITUDE * k * a.noise)) / relLuminance(a.rgb) - a.ratio));
  }
  return `  амплитуда ×${String(k).padEnd(5)} (${(TURB_AMPLITUDE * k).toFixed(3)}): ${worst.toFixed(6)}`;
}).join('\n')}

ВОЗМУЩЕНА ТЕМПЕРАТУРА, А НЕ ЯРКОСТЬ. При амплитуде ${TURB_AMPLITUDE} отношение ВИДИМЫХ
ЯРКОСТЕЙ выходит Y((1 + A·n)·T)/Y(T) — болометрическое было бы (1 + A·n)⁴, — а
отношения КАНАЛОВ расходятся: цветность берётся при возмущённой температуре, и
горячее выходит синее.

${anchors.map((a) => `  (${a.x}, ${a.y}) n = ${a.noise.toFixed(6).padStart(9)}: видимая яркость ×${a.lumRatio.toFixed(6)} `
  + `против болометрической (1+A·n)⁴ = ${((1 + TURB_AMPLITUDE * a.noise) ** 4).toFixed(6)}, разбег синего к красному `
  + `${(a.hueShift * a.noise * 100).toFixed(4)} %`).join('\n')}

  разбег, отнесённый к самому шуму — им зажат снизу порог проверки:
${anchors.map((a) => `    (${a.x}, ${a.y}) ${a.hueShift.toFixed(6)}`).join('\n')}
  слабейший по набору: ${Math.min(...anchors.map((a) => a.hueShift)).toFixed(6)} на единицу шума
  у ВОЗМУЩЁННОЙ ЯРКОСТИ вместо температуры этот разбег равен нулю тождественно

ПЕРИОДИЧНОСТЬ ПО АЗИМУТУ. Метка лежит на окружности, поэтому φ и φ + 2π —
одна и та же точка. Худшее расхождение по пяти пробным точкам:
${(() => {
  let worst = 0;
  for (const [r, phi, t] of NOISE_PROBE) {
    worst = Math.max(worst, Math.abs(turbulenceNoise(r, phi + 2 * Math.PI, t) - turbulenceNoise(r, phi, t)));
  }
  return `  ${worst.toExponential(3)} — это округление double, а не шов`;
})()}
  если бы шум брался прямо от (r, ψ), а не от метки (r·cos ψ, r·sin ψ),
  на стыке ψ = ±π стоял бы шов; сигнал такой порчи считать нечем, кроме как
  сравнением с самим собой, поэтому §8 меряет ИМЕННО периодичность

СНОС НЕ СОХРАНЯЕТ УЗОР ЦЕЛИКОМ, и это важно для того, кто будет читать план
вехи. План требовал проверки «узор на (r, φ, t) совпадает с узором на
(r, φ + Ω·Δt, t + Δt)». МЕТКА при таком сдвиге и правда не меняется — но
третья координата решётки, время в оборотах вихря, меняется, и шум вместе с
ней. Замер на r = ${R_IN} r_s, φ = 1:
${[1, 5, 20, 46.1718].map((dt) => {
  const before = turbulenceNoise(R_IN, 1, 0);
  const after = turbulenceNoise(R_IN, 1 + omegaKepler(R_IN) * dt, dt);
  return `  Δt = ${String(dt).padStart(8)} r_s/c: ${before.toFixed(6)} против ${after.toFixed(6)}, `
       + `расхождение ${Math.abs(after - before).toFixed(6)}`;
}).join('\n')}
  то есть плановая проверка была бы КРАСНОЙ НА ВЕРНОЙ ФИЗИКЕ: её посылка верна
  только для вмороженных намертво вихрей, а декорреляцию вводит тот же план
`);

// ------------------------------------------------ горячие пятна (задача 3)

process.stdout.write(`
═══ ГОРЯЧИЕ ПЯТНА (веха 2.5, задача 3) ═══

РАДИУСЫ И ПЕРИОДЫ. Радиусы взяты из наблюдений GRAVITY, периоды ПОСЧИТАНЫ по
T = 2π/Ω(r) = 2π·√(2r³) и переведены в секунды через r_s/c = ${RS_OVER_C.toFixed(4)} с.
ЕДИНИЦЫ РАЗНЫЕ: наблюдённая вилка 6–10 r_g — это 3–5 r_s, потому что r_g = r_s/2.

${hotPeriods.map((p) => `  ${p.r.toFixed(1)} r_s = ${p.rg.toFixed(1)} r_g: `
  + `Ω = ${p.omega.toFixed(8)}, T = ${p.T.toFixed(4)} r_s/c = ${p.sec.toFixed(1)} с = ${p.min.toFixed(2)} мин`
  + `  радиус ${p.inBand ? 'В вилке 6–10 r_g' : 'ВНЕ вилки 6–10 r_g'}, `
  + `период ${p.inPeriodBand ? 'В вилке 40–60 мин' : 'ВНЕ вилки 40–60 мин'}`).join('\n')}

  на экране при ускорении ×${TIME_COMPRESSION}: ${hotPeriods.map((p) => `${(p.T / (TIME_COMPRESSION / RS_OVER_C)).toFixed(2)} с`).join(', ')}

ПОТОЛОК ЯРКОСТИ КАДРА СО ВСПЫШКОЙ — то, чем сверху ограничена амплитуда, и
ограничена она НЕ физикой. Кривая Рейнхарда при белой точке ${WHITE_POINT} и экспозиции
${EXPOSURE} выводит на единицу значение буфера ${clipAtBuffer.toFixed(4)}; всё выше канвас срезает в
плоское белое. Верхняя грань добавки в пикселе — огибающая на пике и пятно
точно на его азимуте, то есть хорда |r − r_k|.

  гладкий пик кадра                             ${frameMax.toFixed(4)} ед., экран ${toneMap(frameMax * EXPOSURE).toFixed(4)}
  пик с турбулентностью (задача 2)              ${turbMax.toFixed(4)} ед., экран ${toneMap(turbMax * EXPOSURE).toFixed(4)}
  пик со вспышкой в её максимуме                ${hotCeilingAlone.lum.toFixed(4)} ед., экран ${hotCeilingAlone.screen.toFixed(4)}
    пиксель ${hotCeilingAlone.px}, r = ${hotCeilingAlone.hit.r.toFixed(4)} r_s, добавка ${hotCeilingAlone.boost.toFixed(4)}
  то же вместе с замеренным гребнем n = ${noiseHi.toFixed(2)}   ${hotCeilingWithNoise.lum.toFixed(4)} ед., экран ${hotCeilingWithNoise.screen.toFixed(4)}
  гипотетический гребень n = 1 и вспышка разом  ${hotCeilingWorst.lum.toFixed(4)} ед., экран ${hotCeilingWorst.screen.toFixed(4)}
  запас до обрезки в худшей строке: ${((1 - hotCeilingWorst.screen) * 100).toFixed(2)} %

ПОЛОЖЕНИЕ И ОГИБАЮЩАЯ ВСПЫШЕК на трёх временах. Готовый к вставке массив
[t, номер пятна, азимут в радианах, огибающая]:

${HOT_LITERALS.HOTSPOT_STATE_PROBE}

  разбор по поколениям и фазам жизни:
${hotState.map((s) => `  t = ${String(s.t).padStart(5)}, пятно ${s.k} (r = ${HOT_RADII[s.k].toFixed(1)}): `
  + `поколение ${String(s.gen).padStart(3)}, фаза ${s.phase.toFixed(6)}, огибающая ${s.env.toFixed(6)}`).join('\n')}

  азимут НЕ приводится к (−π, π]: он входит только под косинус разности.

ПРОБА ЧИСТОТЫ — точки, на которых §8 сверяет саму добавку. Входы округлены до
седьмого знака здесь же. Готовый к вставке массив [r, φ, t, добавка]:

${HOT_LITERALS.HOTSPOT_PURITY_PROBE}

  наибольшая добавка по набору ${Math.max(...hotPurity.map((p) => p.boost)).toFixed(7)} — набор НЕ пуст, и это
  половина утверждения: строка, у которой все вспышки погасли, зелёная даром;
  наименьшая ${Math.min(...hotPurity.map((p) => p.boost)).toExponential(3)} — вдали от вспышек добавки нет

БИММИНГ НА ВСПЫШКЕ. Пятно ${beamSpot} (r = ${HOT_RADII[beamSpot].toFixed(1)} r_s), поколение ${beamGen}: сначала оно
проходит над ПРИБЛИЖАЮЩЕЙСЯ точкой зеркальной пары, потом над УДАЛЯЮЩЕЙСЯ.
Ехать ему при этом НЕ пол-оборота: зеркало кадра переворачивает азимут как
ψ → π − ψ, поэтому проехать надо π − 2ψ = ${(omegaKepler(HOT_RADII[beamSpot]) * (beamFar.tEmit - beamNear.tEmit)).toFixed(4)} рад, то есть ${((beamFar.tEmit - beamNear.tEmit) / hotspotLifetime(HOT_RADII[beamSpot])).toFixed(4)} оборота.
Пара та же, что у строки приёмки вехи 2: один радиус, cos α
перевёрнут, поэтому T_emit у пары общая и в отношении остаётся один множитель g
(через видимую яркость Y(g·T)), помноженный на отношение добавок.

${HOT_LITERALS.HOTSPOT_BEAMING}
const HOTSPOT_BEAMING_RATIO = ${beamRatio.toFixed(5)};

  приближающаяся (${pairPx.x},${pairPx.y}): r = ${pairPx.r.toFixed(4)}, cos α = ${pairPx.cosA.toFixed(6)}, g = ${pairPx.g.toFixed(6)}
    tRay = ${pairPx.tRay.toFixed(4)}, азимут ${pairPx.psi.toFixed(6)}, фаза жизни ${beamNear.phase.toFixed(6)}
    добавка к множителю температуры ${beamA.boost.toFixed(6)}, сам множитель ${beamA.f.toFixed(6)}
    яркость гладкая ${beamA.smooth.toFixed(6)}, со вспышкой ${beamA.hot.toFixed(6)}
  удаляющаяся (${pairMirror.x},${pairMirror.y}): r = ${pairMirror.r.toFixed(4)}, cos α = ${pairMirror.cosA.toFixed(6)}, g = ${pairMirror.g.toFixed(6)}
    tRay = ${pairMirror.tRay.toFixed(4)}, азимут ${pairMirror.psi.toFixed(6)}, фаза жизни ${beamFar.phase.toFixed(6)}
    добавка к множителю температуры ${beamB.boost.toFixed(6)}, сам множитель ${beamB.f.toFixed(6)}
    яркость гладкая ${beamB.smooth.toFixed(6)}, со вспышкой ${beamB.hot.toFixed(6)}

  ЧТО ВСПЫШКА ДЕЛАЕТ НА ЭКРАНЕ, после экспозиции и кривой сжатия. Число это
  сильно зависит от места: на самом ярком пятне кадра кривая уже насыщена, а на
  тусклой стороне тот же множитель яркости даёт куда больший ход.
    приближающаяся: ${toneMap(beamA.smooth * EXPOSURE).toFixed(4)} → ${toneMap(beamA.hot * EXPOSURE).toFixed(4)} (код sRGB ${srgbCode(toneMap(beamA.smooth * EXPOSURE))} → ${srgbCode(toneMap(beamA.hot * EXPOSURE))})
    удаляющаяся:    ${toneMap(beamB.smooth * EXPOSURE).toFixed(4)} → ${toneMap(beamB.hot * EXPOSURE).toFixed(4)} (код sRGB ${srgbCode(toneMap(beamB.smooth * EXPOSURE))} → ${srgbCode(toneMap(beamB.hot * EXPOSURE))})
    СРАВНЕНИЕ НЕ РОВНОЕ: над удаляющейся точкой то же пятно проходит на спаде
    огибающей, и добавка там вшестеро слабее. Тот же ПИКОВЫЙ множитель ${beamA.q.toFixed(4)},
    приложенный к тусклой стороне, дал бы ${toneMap(beamB.smooth * beamA.q * EXPOSURE).toFixed(4)} (код ${srgbCode(toneMap(beamB.smooth * beamA.q * EXPOSURE))}) против ${srgbCode(toneMap(beamB.smooth * EXPOSURE))} —
    ход в ${srgbCode(toneMap(beamB.smooth * beamA.q * EXPOSURE)) - srgbCode(toneMap(beamB.smooth * EXPOSURE))} кодов вместо ${srgbCode(toneMap(beamA.hot * EXPOSURE)) - srgbCode(toneMap(beamA.smooth * EXPOSURE))} на ярком месте, где кривая уже насыщена.
    То есть ВИДНА вспышка тем лучше, чем тусклее место, на которое она села.

  отношение ΔL приближающейся к ΔL удаляющейся: ${beamRatio.toFixed(4)}
  = отношение гладких видимых яркостей пары ${(beamA.smooth / beamB.smooth).toFixed(4)}
    × отношение добавок (q_п − 1)/(q_у − 1) = ${((beamA.q - 1) / (beamB.q - 1)).toFixed(4)}
  (болометрически гладкое отношение было бы чистым биммингом (g_п/g_у)⁴ = ${((pairPx.g / pairMirror.g) ** 4).toFixed(4)})

  СОБСТВЕННАЯ ПОГРЕШНОСТЬ СТРОКИ (схема шейдера плюс округление часов до float32):
    по отношению ΔL: ${beamRatioFloor.toExponential(3)}
    по множителю L/L_гладкого: ${beamQFloor.toExponential(3)}

  СИГНАЛЫ ПОРЧ, относительные:
${BEAM_DEFECTS.map((d) => `    ${d.name.padEnd(46)} отношение ${d.ratio.toExponential(3)}, множитель ${d.q.toExponential(3)}`
  + `  ${d.gates === 'none' ? '(гейт не трогает)' : `зажимает гейт ${d.gates}`}`).join('\n')}
`);

// ---------------------------------------------------- свечение (задача 4)

process.stdout.write(`
═══ СВЕЧЕНИЕ (веха 2.5, задача 4) ═══

ЯДРО. Сумма ${BLOOM_SIGMA_FRAC.length} гауссиан с равными весами и геометрически растущими σ.
Ширины заданы в ДОЛЯХ ВЫСОТЫ кадра, поэтому ореол не меняет углового размера
при смене масштаба рендера. Усечение на ${BLOOM_RADIUS_SIGMAS}σ, отсчёты перенормированы на
собственную сумму — без этого оборванный хвост уносил бы энергию.

  на пробе §8 (${BLOOM_PROBE_SIZE}×${BLOOM_PROBE_SIZE}):
${BLOOM_SIGMA_FRAC.map((f, i) => {
  const sg = bloomSigmaPx(i, BLOOM_PROBE_SIZE);
  const R = bloomRadiusPx(sg);
  const taps = bloomTaps1D(sg, R);
  const cut = 1 - (() => {
    // сколько веса отброшено усечением, ОТНОСИТЕЛЬНО неусечённой суммы
    let full = 0;
    for (let d = -4 * R - 8; d <= 4 * R + 8; d++) full += Math.exp(-0.5 * d * d / (sg * sg));
    let kept = 0;
    for (let d = -R; d <= R; d++) kept += Math.exp(-0.5 * d * d / (sg * sg));
    return kept / full;
  })();
  return `    доля ${String(f).padEnd(7)} σ = ${sg.toFixed(4).padStart(8)} px, радиус ${String(R).padStart(3)}, `
       + `в центре ${taps[R].toFixed(6)}, усечение отбросило ${(cut * 100).toFixed(4)} %`;
}).join('\n')}

  на живом кадре 1080p при масштабе по умолчанию 0.6 (высота таргета 648):
${BLOOM_SIGMA_FRAC.map((f, i) => {
  const sg = bloomSigmaPx(i, 648);
  return `    доля ${String(f).padEnd(7)} σ = ${sg.toFixed(4).padStart(8)} px, радиус ${String(bloomRadiusPx(sg)).padStart(3)}`;
}).join('\n')}
  потолок цикла ${BLOOM_MAX_RADIUS} отсчётов: самая широкая гауссиана упирается в него при
  высоте таргета ${Math.floor(BLOOM_MAX_RADIUS / (BLOOM_RADIUS_SIGMAS * BLOOM_SIGMA_FRAC[BLOOM_SIGMA_FRAC.length - 1]))} пикселей и выше — там ореол начинает поджиматься

ПРОФИЛЬ ОРЕОЛА В ОПОРНЫХ ТОЧКАХ. Готовый к вставке массив [dx, dy, значение
пикселя пробы в ед. буфера] при заливке КРАСНОГО канала ${BLOOM_PROBE_FILL[0]} (по каналам
${BLOOM_PROBE_FILL.join(' ')} — они РАЗНЫЕ, иначе перестановку каналов набор не увидел бы),
пороге ${BLOOM_THRESHOLD} (надпороговая часть ${bloomProbeH}) и силе ${BLOOM_STRENGTH}:

${BLOOM_LITERALS.BLOOM_HALO_PROBE}

  разбор: значение = сила × ядро × надпороговая часть, сила в ответе ОСТАЁТСЯ
${bloomHalo.map((p) => `    (${p.dx},${p.dy}) ядро ${p.k.toExponential(6)} → ${p.value.toExponential(6)}`).join('\n')}
  слабейшая точка ${bloomHaloMin.toExponential(3)} при границе нормальных half-float ${BLOOM_HALF_MIN_NORMAL.toExponential(3)}
  размах набора ${(bloomHaloMax / bloomHaloMin).toFixed(2)}× — строка меряет форму, а не одно число

ДОПУСК СТРОКИ ОРЕОЛА ${BLOOM_HALO_TOL.toExponential(1)}, зажат двусторонне:
  снизу округление half-float на двух записях подряд ${BLOOM_FORMAT_FLOOR.toExponential(3)}
  сверху слабейшая из порч ${bloomTolCeiling.toExponential(3)}
  окно с запасом ${BLOOM_TOL_MARGIN}×: ${(BLOOM_FORMAT_FLOOR * BLOOM_TOL_MARGIN).toExponential(2)}…${(bloomTolCeiling / BLOOM_TOL_MARGIN).toExponential(2)}
  у набора float32 — ${BLOOM_HALO_TOL_FLOAT.toExponential(1)}: снизу две записи float32 ${BLOOM_FORMAT_FLOOR_FLOAT.toExponential(3)}, сверху одна половинная ${(2 ** -11).toExponential(3)}, окно с запасом ${BLOOM_TOL_MARGIN}× — ${(BLOOM_FORMAT_FLOOR_FLOAT * BLOOM_TOL_MARGIN).toExponential(2)}…${(2 ** -11 / BLOOM_TOL_MARGIN).toExponential(2)}

ДОПУСК ЯКОРЯ СУММЫ ${BLOOM_SUM_TOL.toExponential(1)}, зажат ТОЛЬКО СВЕРХУ:
  сигнал аддитивной схемы s·H/L по каналам ${bloomAdditiveSignals.map((v) => v.toExponential(3)).join(' ')}
  строка берёт худший канал, значит видит ${bloomSumCeiling.toExponential(3)}; потолок с запасом
  ${BLOOM_TOL_MARGIN}×: ${(bloomSumCeiling / BLOOM_TOL_MARGIN).toExponential(2)}
  снизу гейта НЕТ намеренно: пол — абсолютный шаг half-float у центрального
  пикселя, отнесённый к сумме канала, строгая оценка ≈6e-4 даёт запас всего
  ×4.2, и гейт краснел бы от выбора заливки, а не от дефекта. Пол остаётся
  замером: строка печатает его в колонке «факт» на каждом прогоне.
  заливка по каналам ${BLOOM_PROBE_FILL.join(' ')} — попарно разные и все выше порога, оба
  условия проверены гейтом выше

  СИГНАЛЫ ПОРЧ, относительные, худшая точка набора:
${BLOOM_DEFECTS.map((d) => `    ${d.name.padEnd(40)} ${d.signal.toExponential(3)}`
  + `  ${d.gates === 'none' ? '(гейт не трогает)' : `зажимает гейт ${d.gates}`}`).join('\n')}

  ЧТО ДАЁТ ДИАГОНАЛЬНАЯ ТОЧКА, И ЧЕГО ОНА НЕ ДАЁТ. Подмену «профиль дважды»
  ловят ВСЕ точки набора, и осевые — сильнее диагональной; порчи, которую
  ловила бы ОДНА диагональ, среди перечисленных нет. Она заведена как
  единственная связь набора с ядром МЕЖДУ осями, и это всё, что она обещает.
  Сигнал этой подмены по точкам, относительный:
${bloomHalo.map((p) => `    (${p.dx},${p.dy})${p.dx === p.dy ? ' диагональ' : '         '} `
  + `${(Math.abs(BLOOM_STRENGTH * bloomKernelCross(BLOOM_PROBE_SIZE, p.dx, p.dy) * bloomProbeH - p.value) / p.value).toFixed(2)}`).join('\n')}

  ЧЕГО НИ ОДНА СТРОКА НЕ ЛОВИТ, и это сказано вслух: забытую перенормировку
  усечённого ядра. Она меняет ответ на ${(() => {
  let worst = 0;
  for (const p of bloomHalo) {
    // ядро, поделённое на непрерывную сумму σ√(2π) вместо суммы отсчётов
    let acc = 0;
    const wsum = BLOOM_WEIGHTS.reduce((a, b) => a + b, 0);
    for (let i = 0; i < BLOOM_SIGMA_FRAC.length; i++) {
      const sg = bloomSigmaPx(i, BLOOM_PROBE_SIZE), R = bloomRadiusPx(sg);
      const norm = sg * Math.sqrt(2 * Math.PI);
      const gx = Math.abs(p.dx) <= R ? Math.exp(-0.5 * p.dx * p.dx / (sg * sg)) / norm : 0;
      const gy = Math.abs(p.dy) <= R ? Math.exp(-0.5 * p.dy * p.dy / (sg * sg)) / norm : 0;
      acc += BLOOM_WEIGHTS[i] * gx * gy;
    }
    const v = BLOOM_STRENGTH * (acc / wsum) * bloomProbeH;
    worst = Math.max(worst, Math.abs(v - p.value) / p.value);
  }
  return worst.toExponential(3);
})()} относительных — это НИЖЕ допуска
  строки и ниже того, что видит якорь суммы. Перенормировка стоит в коде
  потому, что она верна, а не потому, что её кто-то стережёт.

СВЕЧЕНИЕ НА НАСТОЯЩЕМ КАДРЕ ДИСКА (${W}×${H}, звёзд в офлайн-кадре нет).

  пикселей с диском                       ${bloomHitPixels} из ${W * H} (${(100 * bloomHitPixels / (W * H)).toFixed(2)} %)
  из них выше порога ${BLOOM_THRESHOLD}                  ${bloomAbovePixels} (${(100 * bloomAbovePixels / (W * H)).toFixed(2)} % кадра)
  сумма по кадру до                       ${bloomFrameSumBefore.toFixed(4)} ед. буфера
  сумма по кадру после                    ${bloomFrameSumAfter.toFixed(4)} ед. буфера
  УШЛО ЗА КРАЙ КАДРА                      ${(bloomFrameLoss * 100).toExponential(3)} % полной суммы,
                                          ${(bloomEscaped * 100).toFixed(4)} % перераспределяемого света
  Ноль здесь не удача, а следствие геометрии, и она замерена ПО ОСЯМ РАЗДЕЛЬНО:
  ближайший надпороговый пиксель отстоит от края кадра по горизонтали на
  ${bloomEdgeMarginX} пикселей (${(100 * bloomEdgeMarginX / (W / 2)).toFixed(1)} % полуширины), по вертикали на ${bloomEdgeMarginY} (${(100 * bloomEdgeMarginY / (H / 2)).toFixed(1)} % полувысоты),
  при радиусе самой широкой свёртки ${bloomRadiusPx(bloomSigmaPx(BLOOM_SIGMA_FRAC.length - 1, H))} пикселей. Связывает ГОРИЗОНТАЛЬ: запас
  ${(bloomEdgeMarginX / bloomRadiusPx(bloomSigmaPx(BLOOM_SIGMA_FRAC.length - 1, H))).toFixed(2)}× против ${(bloomEdgeMarginY / bloomRadiusPx(bloomSigmaPx(BLOOM_SIGMA_FRAC.length - 1, H))).toFixed(2)}× по вертикали.

  ПЕРЕСЧЁТ НА ПОЛЕ ЗРЕНИЯ ЖИВОГО ПРИЛОЖЕНИЯ (${LIVE_ASPECT.toFixed(4)}, половина поля ${LIVE_HALF_FOV_X_DEG}° по
  горизонтали, то есть ${(180 / Math.PI * Math.atan(LIVE_TAN_Y)).toFixed(1)}° по вертикали, против ${HALF_FOV_DEG}° и ${(180 / Math.PI * Math.atan(PROBE_TAN_Y)).toFixed(1)}° у пробы).
  Увеличение действует на РАССТОЯНИЕ точки ОТ ЦЕНТРА, а не на зазор у края:
  n′ = n · tan(полполя пробы) / tan(полполя живого), зазор = 1 − n′. По
  горизонтали живое поле ШИРЕ пробы, и кольцо там отходит от края; по вертикали
  оно у́же, и кольцо к краю подходит — связывающая ось МЕНЯЕТСЯ на вертикаль.

    по горизонтали  n ${(1 - bloomEdgeMarginX / (W / 2)).toFixed(4)} → ${((1 - bloomEdgeMarginX / (W / 2)) * PROBE_TAN_X / LIVE_TAN_X).toFixed(4)}, зазор ${bloomLiveGapX.toFixed(4)} высоты кадра, запас ${bloomLiveMarginX.toFixed(1)}×
    по вертикали    n ${(1 - bloomEdgeMarginY / (H / 2)).toFixed(4)} → ${((1 - bloomEdgeMarginY / (H / 2)) * PROBE_TAN_Y / LIVE_TAN_Y).toFixed(4)}, зазор ${bloomLiveGapY.toFixed(4)} высоты кадра, запас ${bloomLiveMarginY.toFixed(1)}×
    радиус свёртки  ${bloomLiveRadiusFrac.toFixed(4)} высоты кадра (${BLOOM_RADIUS_SIGMAS}σ у самой широкой гауссианы)

  ИТОГО НА ЖИВОМ КАДРЕ ЗАПАС ${Math.min(bloomLiveMarginX, bloomLiveMarginY).toFixed(1)}× — больше, чем ${(bloomEdgeMargin / bloomRadiusPx(bloomSigmaPx(BLOOM_SIGMA_FRAC.length - 1, H))).toFixed(1)}× у пробы, и связывает
  теперь вертикаль. Это ВЫВОД из замера пробы, а не отдельный замер живого
  кадра: набор надпороговых пикселей на живом кадре свой (там другое
  разрешение и есть звёзды), а перенесена отсюда только его УГЛОВАЯ граница.

  Это и есть цена граничной политики «ноль за краем»: свет, рассеянный наружу,
  из кадра уходит. На импульсе в центре пробы §8 эта величина равна нулю по
  построению, поэтому якорь там требует ТОЧНОГО равенства сумм.

  ЧТО СВЕЧЕНИЕ ДЕЛАЕТ С ПИКОМ КАДРА:
    пик до            ${bloomPeakBefore.toFixed(4)} ед. буфера, на экране ${toneMap(bloomPeakBefore * EXPOSURE).toFixed(4)} (код sRGB ${srgbCode(toneMap(bloomPeakBefore * EXPOSURE))})
    он же после       ${bloomPeakAfter.toFixed(4)} ед. буфера, на экране ${toneMap(bloomPeakAfter * EXPOSURE).toFixed(4)} (код sRGB ${srgbCode(toneMap(bloomPeakAfter * EXPOSURE))})
    максимум кадра после свечения ${bloomNewPeak.toFixed(4)} ед., на экране ${toneMap(bloomNewPeak * EXPOSURE).toFixed(4)}
    провал ядра ${((1 - bloomPeakAfter / bloomPeakBefore) * 100).toFixed(2)} % при силе ${BLOOM_STRENGTH} — меньше самой силы, потому что
    часть перераспределённого света возвращается в тот же пиксель ядром

  ГДЕ ОРЕОЛ ВИДЕН ЛУЧШЕ ВСЕГО: пиксель ${bloomGainK % W},${Math.floor(bloomGainK / W)}, подъём ${bloomGainCodes} кодов sRGB
    ${bloomLumAt(bloomFrame, bloomGainK).toFixed(6)} → ${bloomLumAt(bloomApplied.out, bloomGainK).toFixed(6)} ед. буфера,
    на экране ${toneMap(bloomLumAt(bloomFrame, bloomGainK) * EXPOSURE).toFixed(4)} → ${toneMap(bloomLumAt(bloomApplied.out, bloomGainK) * EXPOSURE).toFixed(4)}

  СРЕДНИЙ УРОВЕНЬ КАДРА НА ЭКРАНЕ — это и есть неравенство Йенсена, на которое
  ссылается §1 index.html. Пик и один выигравший пиксель — ДВЕ ТОЧКИ; величина,
  о которой там сказано, вот она:
    средний уровень   ${bloomScreenMeanBefore.toFixed(6)} → ${bloomScreenMeanAfter.toFixed(6)} (${((bloomScreenMeanAfter / bloomScreenMeanBefore - 1) * 100).toFixed(3)} %)
    средний код sRGB  ${bloomCodeMeanBefore.toFixed(4)} → ${bloomCodeMeanAfter.toFixed(4)}
    поярчало ${bloomBrighterPx} пикселей, потускнело ${bloomDimmerPx}, не изменилось ${W * H - bloomBrighterPx - bloomDimmerPx}
  Сумма в ЛИНЕЙНОМ свете при этом сохраняется (${bloomFrameSumBefore.toFixed(4)} → ${bloomFrameSumAfter.toFixed(4)} выше). Кадр
  на экране СВЕТЛЕЕТ потому, что кривая сжатия вогнутая: перенос энергии с
  яркого пикселя на тёмный поднимает среднее значение кривой. Свечение — ручка
  яркости, и правило проекта держится не на сохранении суммы, а на именованности
  всех шести констант прохода.
`);

// ==================== КРАЙ ТЕНИ У ПАДАЮЩЕГО НАБЛЮДАТЕЛЯ (веха 4а, задача 2) ====
//
// Эталон строк §8 «луч: край тени у падающего…» — CPU и GPU. Таблицу разведки
// 2026-09-13 пересчитывает этот файл СОБСТВЕННЫМ кодом: скрипты разведки не
// сохранены, а сверяться с числом из диалога нельзя.
//
// Наблюдатель падает по дождевой линии — радиально, из покоя на бесконечности,
// β = √(r_s/r). Край — угол от НАДИРА до ближайшего к нему направления, откуда
// приходит свет неба. Считается ДВУМЯ способами, у которых общего только
// метрика, и эталон не выдаётся, если они разошлись.
//
// ЗАЧЕМ ДВА, И ЧЕМ ОНИ НЕЗАВИСИМЫ ОТ ШЕЙДЕРА. Шейдер и §3 запускают луч формой
// Бине с начальным w = −u·(β + d_r)/d_⊥. Ни один из способов ниже этой формулы
// не использует: первый — замкнутая форма через статичный край и аберрацию СТО,
// второй — полная нулевая геодезика в координатах Пенлеве–Гулстранда по
// аффинному параметру, запущенная прямо из тетрады дождевого наблюдателя.
// Ошибка в переносе w в шейдер поэтому видна против обоих.

// Прицельный параметр фотонной сферы, единицы r_s: b_c = 3√3·M = √27/2·r_s.
// Определение, а не подобранное число (MTW «Gravitation», §25.6). Литералом, а
// не через num(): в index.html он записан выражением Math.sqrt(27) / 2, а разбор
// принимает только арифметику.
const FALL_B_CRIT = Math.sqrt(27) / 2;

// Опорные радиусы — таблица разведки из спеки вехи 4а (раздел «Опорные числа»):
// шесть точек от старта до 2 r_s, пара по обе стороны фотонной сферы, где край
// меняет ветвь, и точка горизонта. Сам горизонт r = 1 взять нельзя: статичного
// наблюдателя там нет, и первому способу не с чего аберрировать; 1.0001 — на
// 1e-4 снаружи, и край там отличается от края в точке паузы (x = 1 − 1.1e-7,
// внутри) на 0.0017°, печать ниже.
const FALL_EDGE_RADII = [35, 20, 10, 5, 3, 2, 1.51, 1.49, 1.0001];

// СПОСОБ 1 — статичный край плюс аберрация СТО. Годится ТОЛЬКО там, где есть
// статичный наблюдатель, то есть снаружи горизонта.
//   sin θ_ст = (b_c/r)·√(1 − r_s/r) — угол края от надира у висящего;
//   снаружи фотонной сферы край на входящей ветви (θ_ст ≤ 90°), внутри неё — на
//   выходящей (θ_ст = π − arcsin), потому что там светят только лучи, идущие
//   наружу с b < b_c;
//   d_r = −cos θ_ст — радиальная составляющая взгляда (+1 — зенит);
//   дождевой наблюдатель движется относительно висящего со скоростью β внутрь, и
//   направление взгляда переводится релятивистской аберрацией вдоль радиуса:
//   d_r′ = (d_r − β)/(1 − β·d_r).
function fallEdgeByAberration(r) {
  const s = (FALL_B_CRIT / r) * Math.sqrt(1 - RS / r);
  const thetaStatic = r >= 1.5 * RS ? Math.asin(s) : Math.PI - Math.asin(s);
  const dRadialStatic = -Math.cos(thetaStatic);
  const beta = Math.sqrt(RS / r);
  const dRadialRain = (dRadialStatic - beta) / (1 - beta * dRadialStatic);
  return { edge: Math.acos(-dRadialRain), thetaStatic };
}

// СПОСОБ 2 — полная нулевая геодезика в координатах Пенлеве–Гулстранда.
//   ds² = −(1 − β²)dT² + 2β·dT·dr + dr² + r²dφ²,  β = √(r_s/r);
//   g^TT = −1, g^Tr = β, g^rr = 1 − β², g^φφ = 1/r².
// Гамильтониан H = ½·g^μν·k_μ·k_ν = 0, k_T и k_φ сохраняются, интегрируются r и
// k_r по аффинному параметру λ (РК4, шаг FALL_PG_STEP_FRAC·r):
//   dr/dλ   = β·k_T + (1 − β²)·k_r
//   dk_r/dλ = −∂H/∂r = (β/2r)·k_T·k_r − k_r²/(2r²) + k_φ²/r³.
// Начальный импульс — из тетрады дождевого наблюдателя e₀ = ∂_T − β·∂_r,
// e_r = ∂_r, e_φ = ∂_φ/r: луч, прослеженный ОТ камеры в прошлое вдоль взгляда
// d, несёт k = E·(−e₀ + d_r·e_r + d_⊥·e_φ), откуда при E = 1
//   k_T = 1 + β·d_r,  k_r = d_r,  k_φ = r·d_⊥.
// Формы Бине и её начального w здесь нет нигде.
//
// ОСТАНОВКА — ПО ФОТОННОЙ СФЕРЕ, и она точная, а не приближённая. Радиальный
// потенциал нулевой геодезики u²(1 − r_s·u) растёт к r = 1.5 r_s и падает за
// ним, поэтому луч, идущий ВНУТРЬ на r ≤ 1.5, повернуть уже не может и уходит
// под горизонт (захват), а идущий НАРУЖУ на r ≥ 1.5 — не может тоже и уходит на
// бесконечность (небо). Остановка «у горизонта» здесь не годится: луч, уходящий
// в прошлое к горизонту снаружи, в координатах ПГ к нему лишь приближается, и
// k_r там расходится.
//
// k_T ≤ 0 — луч, у которого энергия на бесконечности неположительна. Снаружи
// горизонта таких нет (β < 1); внутри это лучи из белой дыры, и модель дыры,
// образованной коллапсом, делает их чёрными — правило разведки, объявленное в
// спеке вехи 4а.
const FALL_PG_STEP_FRAC = 2e-3;
function fallCapturedPG(r0, alpha, stepFrac) {
  const dRadial = -Math.cos(alpha), dPerp = Math.sin(alpha);
  const kT = 1 + Math.sqrt(RS / r0) * dRadial;
  if (kT <= 0) return true;
  const kPhi = r0 * dPerp;
  const rhs = (r, kr) => {
    const beta = Math.sqrt(RS / r);
    return [beta * kT + (1 - beta * beta) * kr,
            (beta / (2 * r)) * kT * kr - (kr * kr) / (2 * r * r) + (kPhi * kPhi) / (r * r * r)];
  };
  let r = r0, kr = dRadial;
  for (let i = 0; i < 1e7; i++) {
    const rDot = rhs(r, kr)[0];
    if (r <= 1.5 * RS && rDot < 0) return true;
    if (r >= 1.5 * RS && rDot > 0) return false;
    // Шаг по λ — доля r, а под горизонтом (веха 4б) — доля r²: там dr/dλ ≈ β²·k_r ∝ 1/r, и шаг ∝ r
    // давал бы за шаг Δr/r ∝ stepFrac/r (замер 3а: край на 0.00704 врал на 1.7e-7 рад); снаружи
    // множитель min(1, r) — единица, числа прежние.
    const h = stepFrac * r * Math.min(1, r);
    const a = rhs(r, kr);
    const b = rhs(r + 0.5 * h * a[0], kr + 0.5 * h * a[1]);
    const c = rhs(r + 0.5 * h * b[0], kr + 0.5 * h * b[1]);
    const d = rhs(r + h * c[0], kr + h * c[1]);
    r += (h / 6) * (a[0] + 2 * b[0] + 2 * c[0] + d[0]);
    kr += (h / 6) * (a[1] + 2 * b[1] + 2 * c[1] + d[1]);
  }
  throw new Error(`край у падающего: луч с r = ${r0} под углом ${alpha} не определился`);
}
// Деление пополам по углу от надира. Скобка проверяется на деле, а не
// предполагается: надир обязан быть захвачен, горизонталь — уйти (у падающего
// на всех опорных радиусах край ближе 90°).
const FALL_BISECT_ITERATIONS = 60;
function fallEdgeByGeodesic(r0, stepFrac = FALL_PG_STEP_FRAC) {
  let lo = 0, hi = Math.PI / 2;
  if (!fallCapturedPG(r0, lo, stepFrac) || fallCapturedPG(r0, hi, stepFrac)) {
    throw new Error(`край у падающего: скобка [0, π/2] не держит на r = ${r0}`);
  }
  for (let i = 0; i < FALL_BISECT_ITERATIONS; i++) {
    const mid = 0.5 * (lo + hi);
    if (fallCapturedPG(r0, mid, stepFrac)) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}

// ГЕЙТ: способы обязаны сойтись лучше FALL_EDGE_GATE_RAD на ВСЕХ опорных
// радиусах. Порог — из брифа задачи 2 вехи 4а, 1e-4 рад; сходятся они на
// порядки лучше (печать ниже), так что гейт краснеет от ошибки переноса
// формулы, а не от численного шума. Отдельно — сходимость второго способа по
// шагу: вдвое мельче шаг обязан дать тот же край.
const FALL_EDGE_GATE_RAD = 1e-4;
const fallRows = FALL_EDGE_RADII.map((r) => {
  const ab = fallEdgeByAberration(r);
  const geo = fallEdgeByGeodesic(r);
  const geoFine = fallEdgeByGeodesic(r, FALL_PG_STEP_FRAC / 2);
  return { r, ab: ab.edge, thetaStatic: ab.thetaStatic, geo, conv: Math.abs(geo - geoFine),
           diff: Math.abs(ab.edge - geo) };
});
const fallBad = fallRows.filter((x) => !(x.diff <= FALL_EDGE_GATE_RAD && x.conv <= FALL_EDGE_GATE_RAD));
if (fallBad.length) {
  throw new Error(`край у падающего: способы разошлись — ${fallBad.map((x) =>
    `r = ${x.r}: аберрация ${x.ab}, геодезика ${x.geo}, разница ${x.diff.toExponential(2)} рад, `
    + `сходимость по шагу ${x.conv.toExponential(2)} рад`).join('; ')}.
Эталон НЕ выдан.`);
}
// Край в точке паузы спуска: x = 0.999999887505 — так таблица shipStateAtTau
// читает τ горизонта (замер вехи 3). Это ВНУТРИ горизонта, первый способ там не
// определён, поэтому в эталон точка не идёт — только в печать, для сравнения с
// 1.0001.
const FALL_PAUSE_X = 0.999999887505;

// ГЕЙТ ОБРЫВА ТАБЛИЦЫ МИРОВОЙ ЛИНИИ (веха 4б, задача 2; решение плана 9). Литерал
// FALL_PAUSE_X выше — чтение τ(1) таблицей index.html, и на нём стоят эталоны края и
// времени излучения у падающего (здесь и ниже). Таблицу обрывает SHIP_R_MIN_RS
// (с вехи 4б — на первом узле под горизонтом), и её точность чтения обещана не хуже
// SHIP_X_TOL. Здесь та же таблица — своим кодом: РК4 по одному x (dx/dτ = −1/√x;
// вторая компонента в первую не входит, побитно — строка §8 «t не влияет на x»,
// поэтому одномерный шаг повторяет нулевую компоненту двумерного до бита) с шагом
// SHIP_TAU_STEP от SHIP_START_RS до первого узла не выше SHIP_R_MIN_RS, чтение —
// линейной интерполяцией, как shipStateAtTau. Два гейта, оба до печати эталонов:
//   • худшая хорда (середина каждого пролёта против (1.5·τ_ост)^{2/3}) — не выше
//     SHIP_X_TOL;
//   • чтение τ(1) = τ_всего − τ_г (как SHIP_TAU_HORIZON в §7) равно FALL_PAUSE_X до
//     12 знаков после точки — столько их у литерала.
// Печать — раздел «МИРОВАЯ ЛИНИЯ: ОБРЫВ ТАБЛИЦЫ» в конце файла.
const WL_STEP = num('SHIP_TAU_STEP');
const WL_X0 = num('SHIP_START_RS');
const WL_R_MIN = num('SHIP_R_MIN_RS');
const WL_X_TOL = num('SHIP_X_TOL');
const WL_TAU_TOTAL = (2 / 3) * (WL_X0 ** 1.5 - 0 ** 1.5);                       // shipTauClosed(0)
const WL_TAU_H = WL_TAU_TOTAL - num('PHYS.TAU_HORIZON_TO_SINGULARITY') / RS_OVER_C;   // SHIP_TAU_HORIZON
const wlNodes = [WL_X0];
for (let x = WL_X0; x > WL_R_MIN;) {
  const h = WL_STEP, f = (v) => -1 / Math.sqrt(v);
  const k1 = f(x), k2 = f(x + 0.5 * h * k1), k3 = f(x + 0.5 * h * k2), k4 = f(x + h * k3);
  x = x + (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
  if (!Number.isFinite(x) || x <= 0) break;
  wlNodes.push(x);
}
const wlRead = (tau) => {
  const clamped = Math.min(Math.max(tau, 0), (wlNodes.length - 1) * WL_STEP);
  const pos = clamped / WL_STEP;
  const i = Math.min(Math.floor(pos), wlNodes.length - 2);
  return wlNodes[i] + (wlNodes[i + 1] - wlNodes[i]) * (pos - i);
};
let wlChord = 0, wlChordAt = -1;
for (let i = 0; i < wlNodes.length - 1; i++) {
  const tau = (i + 0.5) * WL_STEP, want = Math.pow(1.5 * (WL_TAU_TOTAL - tau), 2 / 3);
  const d = Math.abs(wlRead(tau) - want) / want;
  if (!Number.isNaN(wlChord) && !(d <= wlChord)) { wlChord = d; wlChordAt = i; }
}
const wlHorizonRead = wlRead(WL_TAU_H);
if (!(wlChord <= WL_X_TOL) || wlHorizonRead.toFixed(12) !== FALL_PAUSE_X.toFixed(12)) {
  throw new Error(`мировая линия: гейт обрыва таблицы — худшая хорда ${wlChord.toExponential(4)} `
    + `(SHIP_X_TOL ${WL_X_TOL}, SHIP_R_MIN_RS ${WL_R_MIN}), чтение τ(1) ${wlHorizonRead.toFixed(15)} против `
    + `FALL_PAUSE_X ${FALL_PAUSE_X}.
Эталон НЕ выдан.`);
}
const fallPauseEdge = fallEdgeByGeodesic(FALL_PAUSE_X);
const fallDeg = (x) => x * 180 / Math.PI;

process.stdout.write(`
═══ КРАЙ ТЕНИ У ПАДАЮЩЕГО НАБЛЮДАТЕЛЯ (веха 4а, задача 2) ═══

Угол от надира до края тени, градусы. Способ 1 — статичный край плюс аберрация
СТО; способ 2 — нулевая геодезика в координатах ПГ по аффинному параметру, шаг
${FALL_PG_STEP_FRAC}·r. Гейт — схождение лучше ${FALL_EDGE_GATE_RAD} рад и сходимость по шагу там же.

     r, r_s   аберрация      геодезика ПГ   разница, рад  сходимость   статичный край
${fallRows.map((x) => `  ${String(x.r).padStart(9)}  ${fallDeg(x.ab).toFixed(7).padStart(11)}°  ${fallDeg(x.geo).toFixed(7).padStart(11)}°  `
  + `${x.diff.toExponential(2).padStart(10)}  ${x.conv.toExponential(2).padStart(9)}  ${fallDeg(x.thetaStatic).toFixed(4).padStart(9)}°`).join('\n')}

  контроль статичного края: на 35 r_s ${fallDeg(fallRows[0].thetaStatic).toFixed(4)}° (веха 1 держит его через радиус тени
  2.5991 r_s), на 3 r_s ${fallDeg(fallRows[FALL_EDGE_RADII.indexOf(3)].thetaStatic).toFixed(6)}° — ровно 45°: (√27/2 / 3)·√(2/3) = √2/2
  точка паузы x = ${FALL_PAUSE_X} (внутри горизонта, только способ 2): ${fallDeg(fallPauseEdge).toFixed(7)}°,
  от 1.0001 r_s отличается на ${(fallDeg(fallPauseEdge) - fallDeg(fallRows[FALL_EDGE_RADII.indexOf(1.0001)].geo)).toFixed(7)}°

Готовый к вставке массив [r, край в градусах], шесть знаков — округление печати
5e-7°, на три порядка ниже любого допуска строк:

const SHADOW_EDGE_FALLING_ANCHORS = [
${fallRows.map((x) => `  [${String(x.r).padStart(6)}, ${fallDeg(x.geo).toFixed(6).padStart(10)}],`).join('\n')}
];
`);

// ============== ВРЕМЯ ИЗЛУЧЕНИЯ У ПАДАЮЩЕЙ КАМЕРЫ (веха 4а, задача 2) ==========
//
// Эталон строки §8 «время излучения у падающего…». У падающей камеры шейдер
// копит вдоль луча не координатное время Шварцшильда t, а время
// Пенлеве–Гулстранда T: t расходится на горизонте, и его квадратура у камеры на
// горизонте разваливается (замер задачи 2: на 1.0001 r_s время излучения
// выходило +154…+445 r_s/c, то есть ПОЗЖЕ наблюдения, на паузе — ~1e8). Время
// излучения шейдер отдаёт в t Шварцшильда — по нему вращается вещество диска:
//     t_изл = T_кам − ΔT − f(r_изл),  f(x) = 2√x + ln|(√x − 1)/(√x + 1)| = T − t,
// где ΔT = T_кам − T_изл > 0 — время пути. Литерал ниже снят при T_кам = 0.
//
// Опорные лучи лежат в плоскости x–z: камера на +z, взгляд под углом α от
// надира в сторону +x. Плоскость диска пересекает эту плоскость по оси x, то
// есть луч встречает диск на φ = φ_корень (π/2 при нынешней нормали), и
// сравнивать можно ровно в этой точке, без поиска смены знака.
//
// ДВА НЕЗАВИСИМЫХ СПОСОБА, как у края тени.
//   (А) полная нулевая геодезика в координатах ПГ по аффинному параметру —
//       тот же гамильтониан, что у края тени выше, плюс dT/dλ = −k_T + β·k_r;
//       шаг доводится ровно до φ_корень делением пополам;
//   (Б) форма Бине с дождевым начальным w и координатное время Шварцшильда
//       корректированной трапецией, мелким шагом, ограниченным так, что u за
//       шаг меняется не больше чем на 0.2 % от (1 − u), — логарифмическая
//       особенность t у горизонта тогда разрешается; ΔT = Δt + f(r₀) − f(r_изл).
//       Годится только снаружи горизонта.
// Гейт: на r₀ > 1 способы сходятся по ΔT лучше FALL_TIME_GATE, и способ (А)
// сходится по шагу там же.
// ГЕЙТ ВЫВЕДЕН ИЗ ЛИТЕРАЛА — правилом соседа FALL_SHIFT_GATE (финальное ревью
// вехи 4а, отложенная 1; прежнее 1e-6 стояло без вывода, «на три порядка ниже
// допуска строки»). СВЕРХУ: t_изл идёт в FALLING_TIME_ANCHORS семью знаками
// после запятой, t_изл = −ΔT − f(r_изл), и ошибка ΔT входит в него один к
// одному. Полшага последнего знака — 0.5e-7 абсолютных; при наибольшем ΔT набора
// (46.3347977, r₀ = 35, α = 6.5°) это 0.5e-7/46.3348 = 1.079e-9 относительных.
// Гейт шире пропустил бы в литерал последний знак, неверный больше чем на
// единицу. Округлено вниз — 1e-9. СНИЗУ: замер — (А) по шагу до 2.7e-14,
// (А)−(Б) до 1.1e-11 (r₀ = 35, α = 6.5°); запас ×90.
const FALL_TIME_GATE = 1e-9;
const pgT = (x) => { const s = Math.sqrt(x); return 2 * s + Math.log(Math.abs((s - 1) / (s + 1))); };
const FALL_PHI_ROOT = Math.atan2(NORMAL[0], NORMAL[2]) + Math.PI / 2;

// phiRoot — угол пересечения в плоскости орбиты луча (веха 4б: лучи вне плоскости x–z, раздел
// «Лучи по обе стороны горизонта»); по умолчанию — FALL_PHI_ROOT вехи 4а.
function fallTimeByPG(r0, alpha, stepFrac = 1e-3, phiRoot = FALL_PHI_ROOT) {
  const dR = -Math.cos(alpha), dP = Math.sin(alpha);
  const kT = 1 + Math.sqrt(RS / r0) * dR, kPhi = r0 * dP;
  const rhs = (y) => {
    const r = y[0], kr = y[1], beta = Math.sqrt(RS / r);
    return [beta * kT + (1 - beta * beta) * kr,
            (beta / (2 * r)) * kT * kr - (kr * kr) / (2 * r * r) + (kPhi * kPhi) / (r * r * r),
            -kT + beta * kr,
            kPhi / (r * r)];
  };
  const step = (y, h) => {
    const a = rhs(y);
    const b = rhs(y.map((v, i) => v + 0.5 * h * a[i]));
    const c = rhs(y.map((v, i) => v + 0.5 * h * b[i]));
    const d = rhs(y.map((v, i) => v + h * c[i]));
    return y.map((v, i) => v + (h / 6) * (a[i] + 2 * b[i] + 2 * c[i] + d[i]));
  };
  let y = [r0, dR, 0, 0];                 // r, k_r, T − T_кам, φ
  for (let i = 0; i < 1e7; i++) {
    // Под горизонтом — доля r² (разбор у fallCapturedPG); снаружи прежнее.
    const h = stepFrac * Math.min(y[0], 5) * Math.min(1, y[0]);
    const next = step(y, h);
    if (next[3] >= phiRoot) {
      let lo = 0, hi = h;
      for (let k = 0; k < 60; k++) {
        const m = 0.5 * (lo + hi);
        if (step(y, m)[3] < phiRoot) lo = m; else hi = m;
      }
      const end = step(y, 0.5 * (lo + hi));
      return { r: end[0], dT: -end[2] };
    }
    y = next;
    // Нижний стоп — 0.1 r_s или половина радиуса камеры, что меньше: камера под горизонтом
    // (веха 4б) стоит глубже 0.1, а её лучи идут наружу; снаружи — прежние 0.1.
    if (y[0] > 1 / U_ESCAPE || y[0] < Math.min(0.1, 0.5 * r0)) return null;
  }
  return null;
}

const fallW0 = (r0, alpha) => { const u = 1 / r0; return u * (Math.cos(alpha) - Math.sqrt(RS * u)) / Math.sin(alpha); };
function fallTimeBySchwarzschild(r0, alpha, refine = 64) {
  let s = [1 / r0, fallW0(r0, alpha)];
  const b = bImpactFromState(s);
  let phi = 0, t = 0;
  for (let i = 0; i < 1e8; i++) {
    let h = Math.min(adaptiveStep(s[0], s[1], STEP_BASE / refine), 0.002 * (1 - RS * s[0]) / Math.abs(s[1]));
    const last = phi + h >= FALL_PHI_ROOT;
    if (last) h = FALL_PHI_ROOT - phi;
    const next = rk4Step(s, h);
    t += rayTimeStep(s[0], s[1], next[0], next[1], h, b);
    s = next; phi += h;
    if (last) { const r = 1 / s[0]; return { r, dT: t + pgT(r0) - pgT(r) }; }
    if (s[0] >= U_HORIZON || s[0] <= U_ESCAPE) return null;
  }
  return null;
}

// СХЕМА ШЕЙДЕРА ВЕХИ 4А — для выбора лучей, замера её собственной ошибки и сигналов
// порч; в литерал не идёт. Копия квадратуры GLSL_GEODESIC: подынтегральная dT/dφ в
// рационализированной форме (1/b² + r_s·u³)/(u²·(1/b − β·w)), β = √(r_s·u), и её
// производная по φ; корректированная трапеция НА КАЖДОМ шаге, шаг 0.04, бюджет 500,
// смена знака f = a·cos φ + b·sin φ и линейная интерполяция внутри шага. Правила
// длинного шага и стыка под горизонтом здесь нет: нынешняя схема main — scheme4bFrom,
// её ошибку печатает раздел (д) «Лучи по обе стороны горизонта».
function fallDTdphi(u, w, b) {
  const ib = 1 / b, beta = Math.sqrt(RS * u);
  return (ib * ib + RS * u * u * u) / (u * u * (ib - beta * w));
}
function fallDTdphi2(u, w, b) {
  const ib = 1 / b, beta = Math.sqrt(RS * u);
  const d = u * u * (ib - beta * w);
  const g = (ib * ib + RS * u * u * u) / d;
  const wDot = -u + 1.5 * RS * u * u;
  const dN = 3 * RS * u * u * w;
  const dD = 2 * u * w * (ib - beta * w) - u * u * (RS * w * w / (2 * beta) + beta * wDot);
  return (dN - g * dD) / d;
}
const fallStepPG = (u0, w0, u1, w1, h, b) =>
  0.5 * h * (fallDTdphi(u0, w0, b) + fallDTdphi(u1, w1, b))
  + h * h / 12 * (fallDTdphi2(u0, w0, b) - fallDTdphi2(u1, w1, b));
const fallStepPGTrapezoid = (u0, w0, u1, w1, h, b) =>
  0.5 * h * (fallDTdphi(u0, w0, b) + fallDTdphi(u1, w1, b));
// Порча знака в знаменателе: 1/b + β·w вместо 1/b − β·w.
const fallDTdphiBad = (u, w, b) => (1 / (b * b) + RS * u ** 3) / (u * u * (1 / b + Math.sqrt(RS * u) * w));
const fallStepPGBadSign = (u0, w0, u1, w1, h, b) => {
  const e = 1e-6, dd = (u, w) => (fallDTdphiBad(u + e * w, w + e * (-u + 1.5 * RS * u * u), b)
    - fallDTdphiBad(u - e * w, w - e * (-u + 1.5 * RS * u * u), b)) / (2 * e);
  return 0.5 * h * (fallDTdphiBad(u0, w0, b) + fallDTdphiBad(u1, w1, b)) + h * h / 12 * (dd(u0, w0) - dd(u1, w1));
};
// withPG = false — сегодняшняя до правки схема: Шварцшильд и t_изл = T_кам − Δt.
function fallTimeShaderScheme(r0, alpha, stepFn = fallStepPG, withOffset = true) {
  let s = [1 / r0, fallW0(r0, alpha)];
  const b = bImpactFromState(s);
  const a = NORMAL[2], bb = NORMAL[0];
  let phi = 0, t = 0, fPrev = a;
  for (let i = 0; i < MAX_STEPS; i++) {
    const h = adaptiveStep(s[0], s[1], STEP_BASE);
    const prev = s, phiPrev = phi;
    s = rk4Step(s, h); phi += h;
    const fCur = a * Math.cos(phi) + bb * Math.sin(phi);
    if (planeCrossed(fPrev, fCur)) {
      const fr = fPrev / (fPrev - fCur);
      const uC = prev[0] + fr * (s[0] - prev[0]), rC = 1 / uC;
      if (rC >= R_IN && rC <= R_OUT) {
        const wC = prev[1] + fr * (s[1] - prev[1]);
        const tHit = t + stepFn(prev[0], prev[1], uC, wC, fr * h, b);
        return { r: rC, tEmit: -tHit - (withOffset ? pgT(rC) : 0) };
      }
    }
    t += stepFn(prev[0], prev[1], s[0], s[1], h, b);
    fPrev = fCur;
    if (s[0] >= U_HORIZON || s[0] <= U_ESCAPE) return null;
  }
  return null;
}

// ВЫБОР ОПОРНЫХ ЛУЧЕЙ — правилом, а не рукой. Сетка α шагом 0.5°; на каждом
// радиусе камеры два луча: чья точка пересечения ближе всего к пику профиля
// температуры DISK_T_PEAK_RADIUS_OVER_RS (самое яркое место диска, где узор
// турбулентности и вспышек и смотрят) и к геометрической середине кольца
// √(R_in·R_out). Радиусы камеры: старт (сверка на обычном радиусе), горизонт
// 1.0001 и точка паузы x = FALL_PAUSE_X, на 1.1e-7 внутри горизонта.
const FALL_TIME_RADII = [CAM_R, 1.0001, FALL_PAUSE_X];
const FALL_TIME_TARGETS = [R_PEAK, Math.sqrt(R_IN * R_OUT)];
const fallTimeRows = [];
for (const r0 of FALL_TIME_RADII) {
  const grid = [];
  for (let k = 1; k < 360; k++) {
    const aDeg = k * 0.5;
    // Сетку перебирает схема шейдера — она дешева (не больше 500 шагов) и
    // отдаёт радиус пересечения с точностью ~1e-4, а выбору луча больше не
    // нужно; эталон для выбранного луча считается ниже обоими способами.
    const hit = fallTimeShaderScheme(r0, aDeg * Math.PI / 180);
    if (hit) grid.push({ aDeg, r: hit.r });
  }
  if (!grid.length) throw new Error(`время у падающего: с r = ${r0} ни один луч сетки не попал в кольцо`);
  for (const target of FALL_TIME_TARGETS) {
    const best = grid.reduce((m, g) => (Math.abs(g.r - target) < Math.abs(m.r - target) ? g : m), grid[0]);
    const alpha = best.aDeg * Math.PI / 180;
    Object.assign(best, fallTimeByPG(r0, alpha));
    if (!(best.r >= R_IN && best.r <= R_OUT)) throw new Error(`время у падающего: эталон r₀ = ${r0}, α = ${best.aDeg}° мимо кольца`);
    const fine = fallTimeByPG(r0, alpha, 5e-4);
    const sw = r0 > 1 ? fallTimeBySchwarzschild(r0, alpha) : null;
    const tEmit = -best.dT - pgT(best.r);
    const sch = fallTimeShaderScheme(r0, alpha);
    const sig = {
      'схема Шварцшильда (до правки)': fallTimeShaderScheme(r0, alpha, rayTimeStep, false),
      'потерян f(r_изл)': fallTimeShaderScheme(r0, alpha, fallStepPG, false),
      'знак в знаменателе 1/b + β·w': fallTimeShaderScheme(r0, alpha, fallStepPGBadSign),
      'простая трапеция': fallTimeShaderScheme(r0, alpha, fallStepPGTrapezoid),
    };
    fallTimeRows.push({ r0, aDeg: best.aDeg, target, r: best.r, dT: best.dT, tEmit,
      conv: Math.abs(fine.dT - best.dT) / best.dT,
      swDiff: sw ? Math.abs(sw.dT - best.dT) / best.dT : null,
      scheme: sch ? Math.abs(sch.tEmit - tEmit) / Math.abs(tEmit) : Infinity,
      signals: Object.fromEntries(Object.entries(sig).map(([k, v]) =>
        [k, v ? Math.abs(v.tEmit - tEmit) / Math.abs(tEmit) : Infinity])) });
  }
}
const fallTimeBad = fallTimeRows.filter((x) => !(x.conv <= FALL_TIME_GATE)
  || (x.swDiff !== null && !(x.swDiff <= FALL_TIME_GATE)) || !(x.dT > 0));
if (fallTimeBad.length) {
  throw new Error(`время у падающего: способы разошлись или ΔT не положительно — ${fallTimeBad.map((x) =>
    `r₀ = ${x.r0}, α = ${x.aDeg}°: ΔT ${x.dT}, по шагу ${x.conv.toExponential(2)}, `
    + `против Шварцшильда ${x.swDiff === null ? '—' : x.swDiff.toExponential(2)}`).join('; ')}.
Эталон НЕ выдан.`);
}
const fallWorstScheme = Math.max(...fallTimeRows.map((x) => x.scheme));
const fallSignalNames = Object.keys(fallTimeRows[0].signals);
const fallSignalMax = Object.fromEntries(fallSignalNames.map((k) => [k, Math.max(...fallTimeRows.map((x) => x.signals[k]))]));

process.stdout.write(`
═══ ВРЕМЯ ИЗЛУЧЕНИЯ У ПАДАЮЩЕЙ КАМЕРЫ (веха 4а, задача 2) ═══

Лучи в плоскости x–z, пересечение с диском на φ = ${(FALL_PHI_ROOT * 180 / Math.PI).toFixed(3)}°. Время пути ΔT = T_кам − T_изл
(ПГ), время излучения t_изл = T_кам − ΔT − f(r_изл) при T_кам = 0. Способ (А) —
геодезика ПГ по аффинному параметру; (Б) — Бине и t Шварцшильда, только снаружи
горизонта. Гейт ${FALL_TIME_GATE}: сходимость (А) по шагу и расхождение (А) с (Б).

    r₀            α°     цель r   r_изл       ΔT          t_изл        по шагу   (А)−(Б)    схема 4а
${fallTimeRows.map((x) => `  ${String(x.r0).padEnd(14)} ${x.aDeg.toFixed(1).padStart(5)}  ${x.target.toFixed(3).padStart(6)}  ${x.r.toFixed(5).padStart(8)}  `
  + `${x.dT.toFixed(7).padStart(11)}  ${x.tEmit.toFixed(7).padStart(12)}  ${x.conv.toExponential(1)}  `
  + `${x.swDiff === null ? '    —    ' : x.swDiff.toExponential(1)}  ${x.scheme.toExponential(2)}`).join('\n')}

  время пути везде положительно: излучение раньше наблюдения (гейт)
  худшее отклонение схемы шейдера ВЕХИ 4А по t_изл (относительное): ${fallWorstScheme.toExponential(3)}
  (без правила длинного шага; нынешняя схема — раздел (д) «Лучи по обе стороны горизонта»)

СИГНАЛЫ ПОРЧ по t_изл на той же схеме вехи 4а, относительные, ХУДШИЙ луч набора
(строка краснеет от одного уехавшего луча):
${fallSignalNames.map((k) => `  ${k.padEnd(34)} ${fallSignalMax[k].toExponential(3)}`).join('\n')}

Готовый к вставке массив [r₀, α в градусах, r_изл, t_изл при T_кам = 0]:

const FALLING_TIME_ANCHORS = [
${fallTimeRows.map((x) => `  [${String(x.r0).padStart(14)}, ${x.aDeg.toFixed(1).padStart(5)}, ${x.r.toFixed(6).padStart(10)}, ${x.tEmit.toFixed(7).padStart(12)}],`).join('\n')}
];
`);

// ========= МНОЖИТЕЛЬ СДВИГА У ПАДАЮЩЕЙ КАМЕРЫ (веха 4а, задача 2, раунд 1) ======
//
// Эталон строки §8 «множитель сдвига у падающего…». Шейдер отдаёт в режиме
// DISK_DEBUG_SHIFT полный g = emissionShiftToInfinity · observerShiftFromInfinity,
// то есть РАЗРЕЗ на две половины. Эталон ниже считается БЕЗ разреза — прямо как
// отношение энергий фотона у приёмника и у излучателя, ни одна из половин в нём
// не участвует:
//     g = E_кам / E_изл,  E = −p·u = k·u  (k = −p — импульс луча, прослеженного в прошлое).
// E_кам = 1 по нормировке: k = −e₀ + d в тетраде дождевого наблюдателя, k·e₀ = 1.
// E_изл = k_μ·u^μ_Кеплер в точке пересечения, координаты ПГ:
//     u^T = 1/√(1 − 3M/r) = 1/√(1 − 1.5·r_s/r),  u^i = u^T·Ω·r·(n̂ × r̂)ⁱ,
// (у круговой орбиты dr = 0, поэтому dT = dt и dφ_диска/dT = Ω Кеплера), а
// ковариантные k_T и k_φ сохраняются вдоль луча, так что
//     k·u = u^T·(k_T + k_φ·Ω·(φ̂·v̂)),  v̂ = n̂ × r̂,
// φ̂ — касательная к плоскости луча в точке пересечения. Лучи — те же шесть, что
// у эталона времени излучения выше.
//
// ВТОРОЙ СПОСОБ — сам разрез, но с геометрией, посчитанной независимо от схемы
// шейдера: форма Бине с дождевым пуском, шаг в 64 раза мельче шейдерного и
// доведённый ровно до φ_корень, косинус угла в тетраде статичного наблюдателя в
// точке излучения (cosAngleAt, как diskCosAngle шейдера), и
//     g = emissionShiftToInfinity(r, cos α) · 1/(1 + β·d_r),  β = √(r_s/r₀).
// Совпадение (А) и (Б) — проверка самого разреза; гейт FALL_SHIFT_GATE.
// ГЕЙТ ВЫВЕДЕН ИЗ ЛИТЕРАЛА. СВЕРХУ: g идёт в FALLING_SHIFT_ANCHORS семью знаками
// после запятой, и полшага последнего знака при наибольшем g набора (1.4768736)
// — это 0.5e-7/1.4769 = 3.39e-8 относительных. Гейт шире пропустил бы в литерал
// последний знак, неверный больше чем на единицу. Округлено вниз — 3e-8. Рядом с
// допуском строки §8 (3e-4) это 1/10⁴, рядом с ошибкой схемы шейдера (5.33e-5) —
// 1/1800: в отклонение строки ошибка эталона заметно не входит. СНИЗУ: замер —
// (А) по шагу до 1.2e-14, (А)−(Б) до 4.7e-14, пол double; запас ×6·10⁵. Прежнее
// 1e-6 стояло без вывода (ре-ревью задачи 2 вехи 4а).
const FALL_SHIFT_GATE = 3e-8;
const FALL_E1 = [0, 0, 1];
const FALL_E2 = [1, 0, 0];
const fallBasisAt = (phi) => ({
  rad: add(mul(FALL_E1, Math.cos(phi)), mul(FALL_E2, Math.sin(phi))),
  tan: add(mul(FALL_E1, -Math.sin(phi)), mul(FALL_E2, Math.cos(phi))),
});

function fallShiftByPG(r0, alpha, stepFrac = 1e-3) {
  const res = fallTimeByPG(r0, alpha, stepFrac);
  if (!res) return null;
  const kT = 1 + Math.sqrt(RS / r0) * (-Math.cos(alpha));
  const kPhi = r0 * Math.sin(alpha);
  const { rad, tan } = fallBasisAt(FALL_PHI_ROOT);
  const vHat = norm(cross(NORMAL, rad));
  const uT = 1 / Math.sqrt(1 - 1.5 * RS / res.r);
  const kDotU = uT * (kT + kPhi * omegaKepler(res.r) * dot(tan, vHat));
  return { r: res.r, g: 1 / kDotU };
}

const fallObsClean = (r0, rHit, dRadial) => 1 / (1 + Math.sqrt(RS / r0) * dRadial);
function fallShiftBySplit(r0, alpha, refine = 64) {
  let s = [1 / r0, fallW0(r0, alpha)];
  let phi = 0;
  for (let i = 0; i < 1e8; i++) {
    let h = adaptiveStep(s[0], s[1], STEP_BASE / refine);
    const last = phi + h >= FALL_PHI_ROOT;
    if (last) h = FALL_PHI_ROOT - phi;
    s = rk4Step(s, h); phi += h;
    if (last) {
      const r = 1 / s[0];
      const { rad, tan } = fallBasisAt(FALL_PHI_ROOT);
      const cosA = cosAngleAt(rad, tan, r, -s[1] / (s[0] * s[0]));
      return { r, g: emissionShiftToInfinity(r, cosA) * fallObsClean(r0, r, -Math.cos(alpha)) };
    }
    if (s[0] <= U_ESCAPE) return null;
  }
  return null;
}

// СХЕМА ШЕЙДЕРА — ошибка её самой и сигналы порч; в литерал не идёт. Смена
// знака f, интерполяция внутри шага, касательная из интерполированного w — как
// в main; множитель наблюдателя — функцией obsFn, чтобы подставлять порчи.
function fallShiftShaderScheme(r0, alpha, obsFn = fallObsClean) {
  let s = [1 / r0, fallW0(r0, alpha)];
  const a = dot(FALL_E1, NORMAL), bb = dot(FALL_E2, NORMAL);
  let phi = 0, fPrev = a;
  for (let i = 0; i < MAX_STEPS; i++) {
    const h = adaptiveStep(s[0], s[1], STEP_BASE);
    const prev = s, phiPrev = phi;
    s = rk4Step(s, h); phi += h;
    const fCur = a * Math.cos(phi) + bb * Math.sin(phi);
    if (planeCrossed(fPrev, fCur)) {
      const fr = fPrev / (fPrev - fCur);
      const uC = prev[0] + fr * (s[0] - prev[0]), rC = 1 / uC;
      if (rC >= R_IN && rC <= R_OUT) {
        const wC = prev[1] + fr * (s[1] - prev[1]);
        const { rad, tan } = fallBasisAt(phiPrev + fr * h);
        const cosA = cosAngleAt(rad, tan, rC, -wC / (uC * uC));
        return { r: rC, g: emissionShiftToInfinity(rC, cosA) * obsFn(r0, rC, -Math.cos(alpha)) };
      }
    }
    fPrev = fCur;
    if (s[0] >= U_HORIZON || s[0] <= U_ESCAPE) return null;
  }
  return null;
}
const FALL_SHIFT_DEFECTS = {
  'знак в знаменателе 1 − β·d_r (или −cosFromOut в вызове)': (r0, rH, d) => 1 / (1 - Math.sqrt(RS / r0) * d),
  'β без корня, r_s/r₀': (r0, rH, d) => 1 / (1 + (RS / r0) * d),
  'в вызове радиус излучения вместо камеры': (r0, rH, d) => 1 / (1 + Math.sqrt(RS / rH) * d),
};

const fallShiftRows = fallTimeRows.map(({ r0, aDeg }) => {
  const alpha = aDeg * Math.PI / 180;
  const pg = fallShiftByPG(r0, alpha);
  const pgFine = fallShiftByPG(r0, alpha, 5e-4);
  const split = fallShiftBySplit(r0, alpha);
  const sch = fallShiftShaderScheme(r0, alpha);
  const rel = (v) => (v ? Math.abs(v.g - pg.g) / pg.g : Infinity);
  return { r0, aDeg, r: pg.r, g: pg.g, conv: Math.abs(pgFine.g - pg.g) / pg.g, split: rel(split),
           scheme: rel(sch),
           signals: Object.fromEntries(Object.entries(FALL_SHIFT_DEFECTS).map(([k, fn]) =>
             [k, rel(fallShiftShaderScheme(r0, alpha, fn))])) };
});
const fallShiftBad = fallShiftRows.filter((x) => !(x.conv <= FALL_SHIFT_GATE && x.split <= FALL_SHIFT_GATE));
if (fallShiftBad.length) {
  throw new Error(`множитель у падающего: способы разошлись — ${fallShiftBad.map((x) =>
    `r₀ = ${x.r0}, α = ${x.aDeg}°: по шагу ${x.conv.toExponential(2)}, против разреза ${x.split.toExponential(2)}`).join('; ')}.
Эталон НЕ выдан.`);
}
const fallShiftWorstScheme = Math.max(...fallShiftRows.map((x) => x.scheme));

process.stdout.write(`
═══ МНОЖИТЕЛЬ СДВИГА У ПАДАЮЩЕЙ КАМЕРЫ (веха 4а, задача 2, раунд правок 1) ═══

Полный g = E_кам/E_изл на тех же лучах, что у времени излучения. Способ (А) — без
разреза, k·u_Кеплер в координатах ПГ; (Б) — разрез на мелкой независимой
геометрии. Гейт ${FALL_SHIFT_GATE}: (А) по шагу и (А) против (Б).

    r₀            α°     r_изл       g           (А) по шагу  (А)−(Б)    схема шейдера
${fallShiftRows.map((x) => `  ${String(x.r0).padEnd(14)} ${x.aDeg.toFixed(1).padStart(5)}  ${x.r.toFixed(5).padStart(8)}  `
  + `${x.g.toFixed(7).padStart(10)}  ${x.conv.toExponential(1).padStart(9)}  ${x.split.toExponential(1)}  ${x.scheme.toExponential(2)}`).join('\n')}

  худшее отклонение СХЕМЫ шейдера по g (относительное): ${fallShiftWorstScheme.toExponential(3)}

СИГНАЛЫ ПОРЧ по g, относительные: худший луч набора и, в скобках, луч на старте
35 r_s и на паузе (у горизонта β ≈ 1, и порча «без корня» там не видна):
${Object.keys(FALL_SHIFT_DEFECTS).map((k) => `  ${k.padEnd(54)} ${Math.max(...fallShiftRows.map((x) => x.signals[k])).toExponential(3)}`
  + ` (${fallShiftRows.map((x) => x.signals[k].toExponential(1)).join(' ')})`).join('\n')}

Готовый к вставке массив [r₀, α в градусах, g]:

const FALLING_SHIFT_ANCHORS = [
${fallShiftRows.map((x) => `  [${String(x.r0).padStart(14)}, ${x.aDeg.toFixed(1).padStart(5)}, ${x.g.toFixed(7)}],`).join('\n')}
];
`);

// ================ ЗВЁЗДЫ: СПЕКТРАЛЬНЫЕ КЛАССЫ ИЗ BSC5 (веха 4а, задача 4) =======
// Гейты — выше, у разбора каталога; здесь печать. Накопленные доли считаются
// ТАК ЖЕ, как в §3 index.html (прочие — в последний класс), но заново: сверять
// §3 с ним же самим смысла нет, а печать нужна как свидетельство, что доли
// приложения — это доли каталога.
const starCountsMerged = starCountsCatalog.map((n, i) =>
  (i === starCountsCatalog.length - 1 ? n + starClassCounts['прочие'] : n));
let starCumAcc = 0;
const starCumulative = starCountsMerged.map((n) => (starCumAcc += n) / starCountsTotal);
const starPct = (n) => (100 * n / starCountsTotal).toFixed(2).padStart(6);
// Масштаб неба — та же выкладка, что у STAR_V0_FLUX в index.html, заново: там
// выражение, здесь печать чисел, на которые ссылается его комментарий.
const starVmagMin = Math.min(...starVmagCatalog);
const starSpotOmega = Array.from({ length: num('STAR_LAYERS') }, (_, l) =>
  num('STAR_SPOT_PROFILE_INTEGRAL') * Math.PI * (num('STAR_RADIUS') / (num('STAR_SCALE') * num('STAR_LAYER_STEP') ** l)) ** 2);
// Решение владельца D-4а-5 (2026-09-29): на пороге — Сириус ПЕРВОГО слоя (до него
// — последнего, 2026-09-28; печать ниже даёт оба числа).
const starV0Flux = BLOOM_THRESHOLD * starSpotOmega[0] * 10 ** (0.4 * starVmagMin);
const starV0FluxLastLayer = BLOOM_THRESHOLD * starSpotOmega.at(-1) * 10 ** (0.4 * starVmagMin);
// ПО Y — КРИТЕРИЙ МАСШТАБА: яркость Y центра пятна звезды слоя l на бесконечности —
// её пик V0·10^(−0.4V)/Ω_l, и он выше порога при V < V_min + 2.5·lg(Ω₀/Ω_l). Счёт —
// по всем записям копии (они сверены с каталогом значение в значение выше).
const starVmagAboveThreshold = starSpotOmega.map((o) => starVmagMin + 2.5 * Math.log10(starSpotOmega[0] / o));
const starRecordsAboveThreshold = starVmagAboveThreshold.map((vc) => starVmagCatalog.filter((v) => v < vc).length);

// СВЕТИТСЯ ЖЕ ТО, ЧТО ВЫШЕ ПОРОГА ПО НАИБОЛЬШЕМУ КАНАЛУ: проход свечения режет
// каждый канал отдельно (H = max(L − порог, 0) в FRAG_BLOOM_* index.html), а
// цветность нормирована на Y = 1 (blackbodyChromaticity выше, копия §3), так что
// у цветной звезды наибольший канал больше Y. Центр пятна слоя l при множителе
// наблюдателя g (§4 starRadiance): наибольший канал = пик·Y(gT)/Y(T)·m(gT), где
// m(T) — наибольший канал цветности единичной яркости. T внутри класса записи
// равномерна (§4 starTemperature), поэтому у записи не «да/нет», а ДОЛЯ температур
// класса, при которых центр её пятна выше порога: 1 — светится наверняка, больше
// нуля — возможно. Отрезок класса — STAR_CLASS_GRID середин равных долей.
// Почему 4000 — сходимость: при 40 000 печать байт в байт та же, суммы
// изображений сдвигаются не больше чем на 4.085e-4 (4e-4 — после округления
// печати). На редкой сетке последний знак
// части сумм уже не устойчив: у висящей камеры 145.2498 лежит в 2e-4 от границы
// округления 145.25, и при 1000 печать уже 145.3 и 157.8 вместо 145.2 и 157.7
// (замеры раундов правок 2–3 задачи 4).
const STAR_CLASS_GRID = 4000;
const starMaxChannel = (T) => Math.max(...blackbodyChromaticity(T));
// F_g(T) = Y(gT)/Y(T)·m(gT) на сетке каждого класса, по возрастанию: доля записи —
// сколько значений сетки выше порога/пик, бинарным поиском.
const starClassF = (g) => STAR_CLASS_TEMPS.map(([cold, hot]) => Array.from({ length: STAR_CLASS_GRID }, (_, k) => {
  const T = cold + (hot - cold) * (k + 0.5) / STAR_CLASS_GRID;
  return visibleLum(g * T) / visibleLum(T) * starMaxChannel(g * T);
}).sort((a, b) => a - b));
const fractionAbove = (sorted, x) => {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] > x) hi = mid; else lo = mid + 1; }
  return (sorted.length - lo) / sorted.length;
};
// Записи копии с классом: класс за классом, как STAR_CATALOG_VMAG (прочие — в M).
const starRecords = STAR_CLASS_LETTERS.flatMap((c, ci) => starClassVmag[c].slice().sort((a, b) => a - b).map((v) => [ci, v]));
// Звёзд в слое l на всей сфере — математическое ожидание: на единицу площади
// сферы слоя (1 − STAR_THRESHOLD)·2·STAR_RADIUS (ячеек со звездой — доля
// порога, шар задевает сферу из слоя толщиной 2R, тот же вывод, что у плотности
// потока строки §8), площадь 4π·scale_l². Запись разыгрывается равномерно,
// поэтому у каждой записи в слое в среднем starsInLayer/записей изображений.
const starsInLayer = Array.from({ length: num('STAR_LAYERS') }, (_, l) => (1 - num('STAR_THRESHOLD')) * 2 * num('STAR_RADIUS')
  * 4 * Math.PI * (num('STAR_SCALE') * num('STAR_LAYER_STEP') ** l) ** 2);
// refLayer — слой, в котором Сириус стоит на пороге по Y: 0 — нынешний критерий,
// последний — прежний (2026-09-28).
function starGlowCount(g, refLayer = 0) {
  const F = starClassF(g);
  const yRatio = STAR_CLASS_TEMPS.map(([cold, hot]) => Array.from({ length: STAR_CLASS_GRID }, (_, k) => {
    const T = cold + (hot - cold) * (k + 0.5) / STAR_CLASS_GRID;
    return visibleLum(g * T) / visibleLum(T);
  }).sort((a, b) => a - b));
  return starSpotOmega.map((o, l) => {
    let sure = 0, maybe = 0, sum = 0, sureY = 0, maybeY = 0, sumY = 0;
    for (const [ci, v] of starRecords) {
      // порог/пик = 10^(0.4·(V − V_min))·Ω_l/Ω₀ — тождество выкладки
      // STAR_V0_FLUX; так пиксель критерия (V_min, первый слой) даёт ровно 1, и
      // «на пороге» по Y не считается «выше» из-за округления пути через поток.
      const x = 10 ** (0.4 * (v - starVmagMin)) * (o / starSpotOmega[refLayer]);
      const p = fractionAbove(F[ci], x), pY = fractionAbove(yRatio[ci], x);
      if (p === 1) sure++;
      if (p > 0) maybe++;
      sum += p;
      if (pY === 1) sureY++;
      if (pY > 0) maybeY++;
      sumY += pY;
    }
    const per = starsInLayer[l] / starRecords.length;
    return { sure, maybe, images: sum * per, sureY, maybeY, imagesY: sumY * per };
  });
}
const starGlowInf = starGlowCount(1);
const starGlowStart = starGlowCount(CAM_OBSERVER_SHIFT);
const starGlowOldInf = starGlowCount(1, starSpotOmega.length - 1);

// ПИКСЕЛЬ КАК МАТРИЦА (решение владельца D-4а-7, 2026-11-11). Пиксель кадра
// отдаёт не профиль пятна в направлении своего центра, а его среднее по своей
// площадке (§4 spotPixelCoverage в index.html), и светится теперь не центр пятна, а
// самый яркий пиксель изображения звезды: пик пятна, умноженный на среднее
// профиля по этому пикселю. Множитель k — функция радиуса пятна в пикселях
// (слой и масштаб рендера) и того, куда звезда легла внутри пикселя; положение
// равномерно, поэтому у записи, как и с T внутри класса, — доля: средняя по
// положениям доля T класса, при которых пик·k выше порога. Счёт — тот же, что
// выше (starGlowCount), с порогом/пик, делённым на k. Небо неискажённое (у
// линзы изображение то сжато, то растянуто, и k там свой), пиксель — у оси
// объектива: радиус пятна в пикселях — (R/scale)·f, f = W/(2·tg(поле/2)).
// Среднее профиля по пикселю — численно: PIXEL_CELLS² клеток по 3×3 узла
// Гаусса; самый яркий — из 3×3 пикселей вокруг звезды. Положений звезды
// PIXEL_OFFSETS² на четверти пикселя [0, ½]² — остальное даёт симметрия.
// Кадры — по умолчанию и «Максимум» на экране 1920 px (экран владельца).
const PIXEL_SCREEN_WIDTH = 1920;
const PIXEL_FRAME_WIDTHS = [num('DEFAULT_RENDER_SCALE'), num('MAX_RENDER_SCALE')].map((s) => Math.round(PIXEL_SCREEN_WIDTH * s));
const PIXEL_OFFSETS = 12;
const PIXEL_CELLS = 8;
const pixelFocal = (W) => W / (2 * Math.tan(num('DEFAULT_FOV_X_DEG') * Math.PI / 180));
const spotP = (r) => (r >= 1 ? 0 : 1 - r * r * (3 - 2 * r));
function pixelMean(rPx, ox, oy, i, j) {
  const X = [-Math.sqrt(0.6), 0, Math.sqrt(0.6)], Wt = [5 / 9, 8 / 9, 5 / 9];
  let sum = 0;
  for (let a = 0; a < PIXEL_CELLS; a++) for (let b = 0; b < PIXEL_CELLS; b++) {
    for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) {
      const x = i - 0.5 + (a + 0.5 + 0.5 * X[p]) / PIXEL_CELLS, y = j - 0.5 + (b + 0.5 + 0.5 * X[q]) / PIXEL_CELLS;
      sum += Wt[p] * Wt[q] * spotP(Math.hypot(x - ox, y - oy) / rPx);
    }
  }
  return sum / (4 * PIXEL_CELLS * PIXEL_CELLS);
}
// k по положениям для слоя l и кадра W: массив PIXEL_OFFSETS² чисел.
const pixelPeak = PIXEL_FRAME_WIDTHS.map((W) => starSpotOmega.map((o, l) => {
  const rPx = num('STAR_RADIUS') / (num('STAR_SCALE') * num('STAR_LAYER_STEP') ** l) * pixelFocal(W);
  const ks = [];
  for (let u = 0; u < PIXEL_OFFSETS; u++) for (let v = 0; v < PIXEL_OFFSETS; v++) {
    const ox = 0.5 * (u + 0.5) / PIXEL_OFFSETS, oy = 0.5 * (v + 0.5) / PIXEL_OFFSETS;
    let k = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) k = Math.max(k, pixelMean(rPx, ox, oy, i, j));
    ks.push(k);
  }
  return { rPx, ks, lo: Math.min(...ks), hi: Math.max(...ks) };
}));
function pixelGlowCount(g, W) {
  const F = starClassF(g);
  const yRatio = STAR_CLASS_TEMPS.map(([cold, hot]) => Array.from({ length: STAR_CLASS_GRID }, (_, k) => {
    const T = cold + (hot - cold) * (k + 0.5) / STAR_CLASS_GRID;
    return visibleLum(g * T) / visibleLum(T);
  }).sort((a, b) => a - b));
  return starSpotOmega.map((o, l) => {
    const { ks } = pixelPeak[W][l];
    let sure = 0, maybe = 0, sum = 0, sureY = 0, maybeY = 0, sumY = 0;
    for (const [ci, v] of starRecords) {
      const x = 10 ** (0.4 * (v - starVmagMin)) * (o / starSpotOmega[0]);
      let p = 0, pY = 0;
      for (const k of ks) { p += fractionAbove(F[ci], x / k); pY += fractionAbove(yRatio[ci], x / k); }
      p /= ks.length; pY /= ks.length;
      if (p === 1) sure++;
      if (p > 0) maybe++;
      sum += p;
      if (pY === 1) sureY++;
      if (pY > 0) maybeY++;
      sumY += pY;
    }
    const per = starsInLayer[l] / starRecords.length;
    return { sure, maybe, images: sum * per, sureY, maybeY, imagesY: sumY * per };
  });
}
const pixelGlow = PIXEL_FRAME_WIDTHS.map((_, w) => [pixelGlowCount(1, w), pixelGlowCount(CAM_OBSERVER_SHIFT, w)]);
// Сириус первого слоя — тот самый пиксель критерия: по Y ровно порог при любой T
// класса, наибольший канал — m(T) порога. Класс записи с V_min — из копии.
const starBrightestClass = starRecords.find(([, v]) => v === starVmagMin)[0];
const [starBrightestCold, starBrightestHot] = STAR_CLASS_TEMPS[starBrightestClass];
const starChannelNames = ['R', 'G', 'B'];
const starRatioAt = (T) => {
  const c = blackbodyChromaticity(T);
  const k = c.indexOf(Math.max(...c));
  return `${starChannelNames[k]} ${c[k].toFixed(4)}`;
};

// ЦВЕТНОСТЬ ЗА ГРАНИЦЕЙ ЛОКУСА И КРУТИЗНА ЯРКОСТИ — числа, на которые ссылаются
// комментарии §4 starRadiance и STAR_FRAME_TOL. Цветность чёрного тела — точная
// сумма Планка по таблице CIE (planckChromaticitySum), предел T → ∞ — закон
// Рэлея — Джинса B ∝ λ⁻⁴; край локуса — приближение Kim et al. у границы
// PLANCK_LOCUS_T_MAX: на нём цветность замирала до задачи 5а вехи 4б.
const starLocusRows = [T_LOCUS_MAX, 50000, Infinity].map((T) => {
  const [x, y] = planckChromaticitySum(T);
  return { T, x, y, dx: Math.abs(x - kimEdge[0]), dy: Math.abs(y - kimEdge[1]) };
});
// d ln Y/d ln T центральной разностью по ln T, шаг 1e-4: ошибка разности ∝ шаг²,
// то есть ~1e-8 от величины порядка десяти — ниже четвёртой цифры печати.
const starSlope = (T) => (Math.log(visibleLum(T * Math.exp(1e-4))) - Math.log(visibleLum(T * Math.exp(-1e-4)))) / 2e-4;
const starSlopeMax = (g) => {
  let best = { slope: -Infinity, T: NaN };
  for (const [cold, hot] of STAR_CLASS_TEMPS) {
    for (let k = 0; k <= STAR_CLASS_GRID; k++) {
      const T = g * (cold + (hot - cold) * k / STAR_CLASS_GRID);
      const s = starSlope(T);
      if (s > best.slope) best = { slope: s, T };
    }
  }
  return best;
};
const starSlopeInf = starSlopeMax(1), starSlopeStart = starSlopeMax(CAM_OBSERVER_SHIFT);

process.stdout.write(`
═══ ЗВЁЗДЫ: СПЕКТРАЛЬНЫЕ КЛАССЫ ИЗ BSC5 (веха 4а, задача 4) ═══

Каталог tools/data/BSC5_catalog.dat — MD5 совпал с записанным при скачивании, ReadMe тоже.
Колонки по ReadMe: Vmag — байты ${BSC_VMAG[0] + 1}–${BSC_VMAG[1]}, SpType — ${BSC_SPTYPE[0] + 1}–${BSC_SPTYPE[1]}.
Правило разбора класса сошлось со всеми ${SPTYPE_RULE_EXAMPLES.length} примерами.

  записей в каталоге               ${starCatalogTally.records}
  без видимой величины             ${starCatalogTally.noVmag}
  слабее ${VMAG_LIMIT}^m                      ${starCatalogTally.fainter}
  класс не разобран                ${starCatalogTally.unparsed.length}: ${starCatalogTally.unparsed.join(', ')}
  в распределении                  ${starCountsTotal}

    класс   звёзд    доля, %   T, K            накопленная доля (прочие — в ${STAR_CLASS_LETTERS.at(-1)})
${STAR_CLASS_LETTERS.map((c, i) => `    ${c}      ${String(starCountsCatalog[i]).padStart(6)}    ${starPct(starCountsCatalog[i])}   `
  + `${String(STAR_CLASS_TEMPS[i][1]).padStart(5)}–${String(STAR_CLASS_TEMPS[i][0]).padEnd(6)}  ${starCumulative[i].toFixed(6)}`).join('\n')}
    прочие  ${String(starClassCounts['прочие']).padStart(6)}    ${starPct(starClassCounts['прочие'])}

Величины V (копия STAR_CATALOG_VMAG сверена значение в значение): ${STAR_CLASS_LETTERS.map((c) =>
  `${c} ${starClassVmag[c].length ? Math.min(...starClassVmag[c]).toFixed(2) : '—'}…${starClassVmag[c].length ? Math.max(...starClassVmag[c]).toFixed(2) : '—'}`).join(', ')}.

МАСШТАБ НЕБА (решение владельца D-4а-5, 2026-09-29): поток звезды нулевой величины STAR_V0_FLUX выведен
так, что центр пятна самой яркой звезды (V = ${starVmagMin.toFixed(2)}) в ПЕРВОМ, самом крупном слое светит
ровно на пороге свечения BLOOM_THRESHOLD = ${BLOOM_THRESHOLD} ПО ОБЩЕЙ ЯРКОСТИ Y.
  телесный угол пятна по слоям (ср): ${starSpotOmega.map((o) => o.toExponential(4)).join(', ')}
  STAR_V0_FLUX = ${BLOOM_THRESHOLD} · ${starSpotOmega[0].toExponential(4)} · 10^(0.4·${starVmagMin.toFixed(2)}) = ${starV0Flux.toExponential(4)} ед. буфера · ср = ${(starV0Flux * LUMINANCE_UNIT).toFixed(2)} лк
  пик самой яркой звезды по слоям (Y), ед. буфера: ${starSpotOmega.map((o) => (starV0Flux * 10 ** (-0.4 * starVmagMin) / o).toFixed(4)).join(', ')}
  пик звезды V = 5 по слоям (Y), ед. буфера: ${starSpotOmega.map((o) => (starV0Flux * 10 ** (-0.4 * 5) / o).toExponential(3)).join(', ')}
  против настоящей освещённости от звезды нулевой величины (2.1…2.54 мклк по сводкам): ×${((starV0Flux * LUMINANCE_UNIT) / 2.54e-6).toExponential(2)}…×${((starV0Flux * LUMINANCE_UNIT) / 2.1e-6).toExponential(2)}
  прежний критерий (2026-09-28, по последнему слою): STAR_V0_FLUX = ${starV0FluxLastLayer.toExponential(4)}, в ${(starV0Flux / starV0FluxLastLayer).toFixed(4)} раза меньше;
    Сириус по слоям ${starSpotOmega.map((o) => (starV0FluxLastLayer * 10 ** (-0.4 * starVmagMin) / o).toFixed(4)).join(', ')}, звезда V = 5 в первом слое ${(starV0FluxLastLayer * 10 ** (-0.4 * 5) / starSpotOmega[0]).toExponential(3)}

СВЕЧЕНИЕ РЕЖЕТ КАЖДЫЙ КАНАЛ, а цветность нормирована на Y = 1: у цветной звезды наибольший канал больше Y.
Наибольший канал цветности единичной яркости на краях классов (холодный … горячий):
${STAR_CLASS_LETTERS.map((c, i) => `    ${c}: ${starRatioAt(STAR_CLASS_TEMPS[i][0])} … ${starRatioAt(STAR_CLASS_TEMPS[i][1])}`).join('\n')}
  самая яркая запись — класс ${STAR_CLASS_LETTERS[starBrightestClass]}: в первом слое на бесконечности Y ровно на пороге, а наибольший канал
    в ${starMaxChannel(starBrightestCold).toFixed(4)}…${starMaxChannel(starBrightestHot).toFixed(4)} раза выше порога (${starRatioAt(starBrightestCold)} при ${starBrightestCold} K, ${starRatioAt(starBrightestHot)} при ${starBrightestHot} K):
    надпороговая часть — ${(starMaxChannel(starBrightestCold) - 1).toFixed(4)}…${(starMaxChannel(starBrightestHot) - 1).toFixed(4)} порога в одном канале; по профилю пятна она внутри
    доли радиуса, где 1 − smoothstep(0, 1, x) > 1/m — до x = ${(() => { const m = starMaxChannel(starBrightestHot); let lo = 0, hi = 1; for (let i = 0; i < 60; i++) { const x = (lo + hi) / 2; if (1 - x * x * (3 - 2 * x) > 1 / m) lo = x; else hi = x; } return lo.toFixed(4); })()} при ${starBrightestHot} K

ВЫШЕ ПОРОГА — ПО НАИБОЛЬШЕМУ КАНАЛУ (так светится), рядом — ПО Y (так стоит критерий). T внутри класса
равномерна, поэтому запись светится «наверняка» (при любой T класса) или «возможно» (при части T). Изображений
на всей сфере — математическое ожидание (звёзд в слоях ${starsInLayer.map((n) => n.toFixed(1)).join(', ')}, запись равномерна по ${starRecords.length}).
  по Y на бесконечности — звёзды ярче V по слоям: ${starVmagAboveThreshold.map((v) => v.toFixed(4)).join(', ')}; записей ${starRecordsAboveThreshold.join(', ')}
${[['на бесконечности, g = 1', starGlowInf], [`висящая камера на старте, g = ${CAM_OBSERVER_SHIFT.toFixed(6)}`, starGlowStart]].map(([label, rows]) =>
  `  ${label}:\n`
  + rows.map((r, l) => `    слой ${l + 1}: по каналу записей ${r.sure} наверняка / ${r.maybe} возможно, изображений ${r.images.toFixed(1)}; `
    + `по Y ${r.sureY} / ${r.maybeY}, изображений ${r.imagesY.toFixed(1)}`).join('\n')
  + `\n    всего изображений на сфере: по каналу ${rows.reduce((a, r) => a + r.images, 0).toFixed(1)}, по Y ${rows.reduce((a, r) => a + r.imagesY, 0).toFixed(1)}`).join('\n')}
  прежний критерий (по последнему слою), на бесконечности: по каналу записей ${starGlowOldInf.map((r) => `${r.sure}/${r.maybe}`).join(', ')}, изображений ${starGlowOldInf.reduce((a, r) => a + r.images, 0).toFixed(1)}; по Y ${starGlowOldInf.map((r) => `${r.sureY}/${r.maybeY}`).join(', ')}

ПИКСЕЛЬ КАК МАТРИЦА (D-4а-7): светится самый яркий пиксель изображения звезды — пик пятна × k, k — среднее профиля
по пикселю, где его больше всего; звезда равномерно внутри пикселя (${PIXEL_OFFSETS}² положений на четверти), небо
неискажённое, пиксель у оси объектива, кадр W px при поле ${2 * num('DEFAULT_FOV_X_DEG')}° (экран ${PIXEL_SCREEN_WIDTH} px).
${PIXEL_FRAME_WIDTHS.map((W, w) => `  кадр ${W} px: радиус пятна по слоям ${pixelPeak[w].map((r) => `${r.rPx.toFixed(3)}`).join(', ')} px; k по слоям `
  + `${pixelPeak[w].map((r) => `${r.lo.toFixed(4)}…${r.hi.toFixed(4)}`).join(', ')}\n`
  + [['на бесконечности, g = 1', pixelGlow[w][0]], [`висящая камера на старте, g = ${CAM_OBSERVER_SHIFT.toFixed(6)}`, pixelGlow[w][1]]].map(([label, rows]) =>
    `    ${label}:\n`
    + rows.map((r, l) => `      слой ${l + 1}: по каналу записей ${r.sure} наверняка / ${r.maybe} возможно, изображений ${r.images.toFixed(1)}; `
      + `по Y ${r.sureY} / ${r.maybeY}, изображений ${r.imagesY.toFixed(1)}`).join('\n')
    + `\n      всего изображений на сфере: по каналу ${rows.reduce((a, r) => a + r.images, 0).toFixed(1)}, по Y ${rows.reduce((a, r) => a + r.imagesY, 0).toFixed(1)}`).join('\n')).join('\n')}

ЦВЕТНОСТЬ ЗА ГРАНИЦЕЙ ЛОКУСА (PLANCK_LOCUS_T_MAX = ${T_LOCUS_MAX} K): приложение считает её интегралами CIE (до задачи 5а
вехи 4б зажимало температуру на Kim et al. у границы, (x, y) = (${kimEdge[0].toFixed(5)}, ${kimEdge[1].toFixed(5)})). Точная сумма Планка по
таблице CIE и отход прежней, зажатой цветности от неё:
${starLocusRows.map((r) => `    ${r.T === Infinity ? 'T → ∞    ' : `${r.T} K`.padEnd(10)} (${r.x.toFixed(5)}, ${r.y.toFixed(5)})   |Δx| ${r.dx.toFixed(4)}, |Δy| ${r.dy.toFixed(4)}`).join('\n')}

КРУТИЗНА ВИДИМОЙ ЯРКОСТИ d ln Y/d ln T (точная сумма по CIE) — наибольшая на отрезках классов:
    при g = 1: ${starSlopeInf.slope.toFixed(4)} при ${starSlopeInf.T.toFixed(0)} K; при множителе висящей камеры ${CAM_OBSERVER_SHIFT.toFixed(6)}: ${starSlopeStart.slope.toFixed(4)} при ${starSlopeStart.T.toFixed(0)} K
`);

// ================ МИРОВАЯ ЛИНИЯ: ОБРЫВ ТАБЛИЦЫ (веха 4б, задача 2) ============
// Печать гейта, который стоит у FALL_PAUSE_X (раздел «Край тени у падающего»).
process.stdout.write(`
═══ МИРОВАЯ ЛИНИЯ: ОБРЫВ ТАБЛИЦЫ (веха 4б, задача 2) ═══

Таблица РК4 шагом SHIP_TAU_STEP = ${WL_STEP} от SHIP_START_RS = ${WL_X0} до первого узла не выше SHIP_R_MIN_RS = ${WL_R_MIN}
(своим кодом, одна компонента x); чтение — линейная интерполяция, как shipStateAtTau. Гейты (exit=1): худшая
хорда ≤ SHIP_X_TOL; чтение τ(1) равно FALL_PAUSE_X до 12 знаков.

  узлов ${wlNodes.length}, последний ${wlNodes.length - 1}: x = ${wlNodes[wlNodes.length - 1].toFixed(12)}, τ_ост = ${(WL_TAU_TOTAL - (wlNodes.length - 1) * WL_STEP).toFixed(12)} r_s/c
  худшая хорда (середины всех пролётов против (1.5·τ_ост)^⅔): ${wlChord.toExponential(4)} в пролёте ${wlChordAt}–${wlChordAt + 1},
    x = ${Math.pow(1.5 * (WL_TAU_TOTAL - (wlChordAt + 0.5) * WL_STEP), 2 / 3).toFixed(6)}; запас до SHIP_X_TOL = ${WL_X_TOL.toExponential(0)} ×${(WL_X_TOL / wlChord).toFixed(3)}
  τ(1) = τ_всего − τ_г = ${WL_TAU_H.toFixed(12)} r_s/c читается как x = ${wlHorizonRead.toFixed(15)}; FALL_PAUSE_X = ${FALL_PAUSE_X} — равны до 12 знаков
`);

// ══════ ЛУЧИ ПО ОБЕ СТОРОНЫ ГОРИЗОНТА (веха 4б, задача 3а): классы, край внутри, время, схема ══════
//
// Внешние эталоны строк задач 3а и 3б — считаются ДО кода, который они держат. Пять частей:
//   (а) классы лучей у падающего: форма Бине мелким шагом против полного аналитического правила;
//   (б) край тени под горизонтом: замкнутая форма из тетрады против геодезики ПГ (способ 2 выше);
//   (в) время излучения: геодезика ПГ (fallTimeByPG) против интеграла ∫|dT/dr|dr по лучу без
//       точки поворота — снаружи у надира и под горизонтом, у малых b;
//   (г) висящая камера у малых b: трапеция t Шварцшильда на длинном шаге — замер до правки и
//       правило 4б (ГЛ-8 по ln u), гейт;
//   (д) копия схемы шейдера 4б: шаг adaptiveStep(u, w) с зажимом перелёта, квадратура отрезка под
//       горизонтом и стык, время на длинном шаге — против ∫|dT/dr|dr на всей сетке b.
// Формы Бине и пуска луча из index.html здесь нет: геометрия луча — своя (первые интегралы,
// тетрада), правило шага и пороги — копией/через num(), как у прочих разделов.
const SEARCH_ITERATIONS = num('SHADOW_SEARCH_ITERATIONS');
// Граница радиальной ветки шейдера: sin α < RADIAL_EPS (GLSL, §4) — литерал GLSL: num() его не читает (там
// «const float»), и он берётся регэкспом из того же текста index.html — смена порога в шейдере сдвинет и сетку (д)
// (доводка 1 задачи 3а, ревью Н-code-7; до неё здесь стояла копия 1e-6 рукой). b_рад(x) = x·RADIAL_EPS/(1 + 1/√x) —
// наименьшее b луча, которое кадр ведёт не радиальной веткой (спека 4б, «Квадратура внутреннего отрезка»).
const FALL_RADIAL_EPS_MATCH = SOURCE.match(/const float RADIAL_EPS = ([0-9.e+-]+);/);
if (!FALL_RADIAL_EPS_MATCH) throw new Error('в index.html не найдена константа GLSL RADIAL_EPS');
const FALL_RADIAL_EPS = Number(FALL_RADIAL_EPS_MATCH[1]);
const fallBRadial = (x) => x * FALL_RADIAL_EPS / (1 + Math.sqrt(RS / x));

// Луч падающего наблюдателя по углу α от надира (спека 4б, «Край тени и классы»):
// β = √(r_s/x), E = 1 − β·cos α (энергия на бесконечности при E камеры = 1), b = x·sin α/E —
// СО ЗНАКОМ (у E < 0 и b < 0), w₀ = u·(cos α − β)/sin α. Из тетрады дождевого наблюдателя:
// k_T = E, k_φ = x·sin α, b = k_φ/k_T; w₀ — из dr/dλ ∝ β + d_r, r·dφ/dλ ∝ d_⊥.
const fallRay = (x, a) => {
  const u = RS / x, beta = Math.sqrt(RS * u), E = 1 - beta * Math.cos(a);
  return { u, beta, E, b: x * Math.sin(a) / E, w0: u * (Math.cos(a) - beta) / Math.sin(a) };
};

// Узлы и веса Гаусса–Лежандра на [−1, 1]: корни Pₙ Ньютоном от cos(π(i − ¼)/(n + ½)), веса
// 2/((1 − x²)·Pₙ′(x)²) (Абрамовиц–Стиган 25.4.29). Своя копия — независимо от §3.
function glNodes(n) {
  const xs = [], ws = [];
  for (let i = 1; i <= n; i++) {
    let z = Math.cos(Math.PI * (i - 0.25) / (n + 0.5)), dp = 0;
    for (let it = 0; it < 100; it++) {
      let p1 = 1, p2 = 0;
      for (let j = 1; j <= n; j++) { const p3 = p2; p2 = p1; p1 = ((2 * j - 1) * z * p2 - (j - 1) * p3) / j; }
      dp = n * (z * p1 - p2) / (z * z - 1);
      const z1 = z; z = z1 - p1 / dp;
      if (Math.abs(z - z1) < 1e-16) break;
    }
    xs.push(z); ws.push(2 / ((1 - z * z) * dp * dp));
  }
  return { xs, ws };
}
const GEN_GL16 = glNodes(16), GEN_GL32 = glNodes(32);   // GEN_GL8 — у emulateShader: он нужен раньше
const glPanel = (fn, lo, hi, nodes) => {
  if (!(hi > lo)) return 0;
  const m = 0.5 * (hi + lo), hw = 0.5 * (hi - lo);
  let s = 0;
  for (let i = 0; i < nodes.xs.length; i++) s += nodes.ws[i] * fn(m + hw * nodes.xs[i]);
  return s * hw;
};
// Адаптивная квадратура с общим абсолютным допуском: eps = tol·|оценка интеграла ГЛ-32| делится
// пополам на каждом делении панели; панель принята, когда ГЛ-16 целиком и сумма ГЛ-16 двух
// половин разошлись не больше её доли eps (ошибка суммы половин — на порядки ниже этой разности).
// ПОЛ ОКРУГЛЕНИЯ: у луча с b у самого b_c подынтегральное ∝ 1/R, а R² = 1 − b²u²(1 − u) у фотонной
// сферы — разность близких чисел (R² до 2e-6 при b = b_c·(1 − 1e-6)), и шум double в нём —
// ε/R² относительных. Допуск, которого шум не пускает, делил бы панели до глубины без конца;
// поэтому панель принята и тогда, когда разность не выше 1e-14·noise(середина)·|панель| —
// noise(l) отдаёт вызывающий (1/min(1, R²)). Глубина — не больше GL_ADAPT_DEPTH (страж).
// Эталон, не схема: цена не важна.
const GL_ADAPT_DEPTH = 30;
function glAdaptive(fn, lo, hi, tol = 1e-13, noise = null) {
  if (!(hi > lo)) return 0;
  const eps = tol * Math.abs(glPanel(fn, lo, hi, GEN_GL32)) + 1e-300;
  const rec = (a, c, whole, e, depth) => {
    const m = 0.5 * (a + c), left = glPanel(fn, a, m, GEN_GL16), right = glPanel(fn, m, c, GEN_GL16);
    const floor = noise ? 1e-14 * noise(m) * (Math.abs(left) + Math.abs(right)) : 0;
    if (depth >= GL_ADAPT_DEPTH || Math.abs(left + right - whole) <= Math.max(e, floor)) return left + right;
    return rec(a, m, left, e / 2, depth + 1) + rec(m, c, right, e / 2, depth + 1);
  };
  return rec(lo, hi, glPanel(fn, lo, hi, GEN_GL16), eps, 0);
}

// ─────────────── (а) КЛАССЫ ЛУЧЕЙ: форма Бине без стопа по фотонной сфере ───────────────
//
// ПОЛНОЕ АНАЛИТИЧЕСКОЕ ПРАВИЛО (спека 4б, «Край тени и классы»): A — E ≤ 0 (луч из белой дыры,
// чёрный в модели коллапса, Р-2); иначе при x ≤ 1.5: чёрный ⇔ луч, прослеженный назад, идёт
// внутрь (w₀ > 0) — класс B — или b ≥ b_c — класс C; при x > 1.5: чёрный ⇔ внутрь И b < b_c (B);
// прочие — D (небо).
function fallClassRule(x, a) {
  const { E, b, w0 } = fallRay(x, a);
  if (E <= 0) return 'A';
  if (w0 > 0 && (x <= 1.5 * RS || b < FALL_B_CRIT)) return 'B';
  if (w0 <= 0 && b >= FALL_B_CRIT && x <= 1.5 * RS) return 'C';
  return 'D';
}
// Правило критика К-2 (только печать): «при x < 1.5 чёрный ⇔ E ≤ 0 или b ≥ b_c» — теряет
// входящие лучи у надира на 1 < x < 1.5 (спека: 63 расхождения из 358 на 1.45).
const fallBlackCritic = (x, a) => {
  const { E, b, w0 } = fallRay(x, a);
  if (x < 1.5 * RS) return E <= 0 || b >= FALL_B_CRIT;
  return w0 > 0 && b < FALL_B_CRIT;
};
// ЭТАЛОН: форма Бине РК4 мелким шагом от состояния камеры (u₀, w₀). Остановки — ТОЛЬКО
// «u ≥ 1 и w > 0» (захват: внутрь горизонта, прослеженный назад, — вход в него извне) и
// «u ≤ U_ESCAPE» (уход: первым до r = 100 луч доходит, удаляясь, и не вернётся). Стопа по
// фотонной сфере нет: на 1 < x < 1.5 он тавтологичен спорной ветке «w₀ > 0» (спека, «Внешние
// якоря внутри»). E ≤ 0 не интегрируется: это модель коллапса, а не геодезика. Шаг —
// FALL_BINET_H по φ, но |Δu| за шаг не больше FALL_BINET_H·u (под горизонтом u до 100 и |w₀|
// до 10³/sin α) и не больше FALL_BINET_H/√u по кривизне u″ ≈ 1.5u².
const FALL_BINET_H = 1e-3;
const FALL_BINET_MAX_STEPS = 4e6;
function fallBlackByBinet(x, a) {
  const { u, w0, E } = fallRay(x, a);
  if (E <= 0) return true;
  let s = [u, w0];
  for (let i = 0; i < FALL_BINET_MAX_STEPS; i++) {
    const h = FALL_BINET_H * Math.min(1, s[0] / Math.abs(s[1]), 1 / Math.sqrt(Math.max(s[0], 1)));
    s = rk4Step(s, h);
    if (s[0] >= U_HORIZON && s[1] > 0) return true;
    if (s[0] <= U_ESCAPE) return false;
  }
  throw new Error(`классы у падающего: луч x = ${x}, α = ${a} не определился за ${FALL_BINET_MAX_STEPS} шагов`);
}
// Опорные радиусы — спека, «Внешние якоря внутри»: четыре между горизонтом и фотонной сферой
// (там ветка «w₀ > 0» спорна), четыре под горизонтом. Сетка α = k·0.5°, k = 1…359; лучи ближе
// FALL_CLASS_BAND рад к углу, где b = b_c, не сравниваются — там число витков у фотонной сферы
// растёт как −ln|b − b_c|, и исход решает шаг, а не правило.
const FALL_CLASS_X = [1.45, 1.4, 1.2, 1.05, 0.9, 0.5, 0.1, 0.01];
const FALL_CLASS_BAND = 1e-3;
const fallBcAngles = (x) => {
  const out = [], N = 20000, f = (a) => fallRay(x, a).b - FALL_B_CRIT;
  for (let i = 1; i < N; i++) {
    let lo = Math.PI * i / N, hi = Math.PI * (i + 1) / N;
    if (!(f(lo) * f(hi) < 0)) continue;
    for (let k = 0; k < 60; k++) { const m = 0.5 * (lo + hi); if (f(m) * f(lo) > 0) lo = m; else hi = m; }
    out.push(0.5 * (lo + hi));
  }
  return out;
};
const fallClassRows = FALL_CLASS_X.map((x) => {
  const bc = fallBcAngles(x);
  const row = { x, n: 0, skipped: 0, bad: 0, badCritic: 0, count: { A: 0, B: 0, C: 0, D: 0 }, firstBad: null };
  for (let k = 1; k < 360; k++) {
    const a = k * 0.5 * Math.PI / 180;
    if (bc.some((c) => Math.abs(a - c) < FALL_CLASS_BAND)) { row.skipped++; continue; }
    const cls = fallClassRule(x, a), black = fallBlackByBinet(x, a);
    row.n++; row.count[cls]++;
    if ((cls !== 'D') !== black) { row.bad++; if (row.firstBad === null) row.firstBad = k * 0.5; }
    if (fallBlackCritic(x, a) !== black) row.badCritic++;
  }
  return row;
});
const fallClassBad = fallClassRows.filter((r) => !(r.n > 0 && r.bad === 0));

// ─────────────── (б) КРАЙ ТЕНИ ПОД ГОРИЗОНТОМ: замкнутая форма против геодезики ───────────────
//
// Край — луч с b = b_c на выходящей ветви: x·sin α = b_c·(1 − β·cos α) (из b = x·sin α/E), то
// есть x·sin α + b_c·β·cos α = b_c, или R·sin(α + ψ) = b_c, R = √(x² + b_c²β²), ψ = atan2(b_c·β, x).
// Корни α = asin(b_c/R) − ψ и π − asin(b_c/R) − ψ. Под горизонтом β > 1, ψ > asin(b_c/R), и
// первый корень отрицателен: корень один, второй (спека: «под горизонтом корень один»).
// Способ 2 — fallEdgeByGeodesic выше (геодезика ПГ, остановка по фотонной сфере точная: внутрь
// при r ≤ 1.5 поворота нет). Формы Бине и eq. 61 Риазуэло (её копия — в §3) здесь нет.
function fallEdgeClosedInside(x) {
  const beta = Math.sqrt(RS / x);
  const R = Math.hypot(x, FALL_B_CRIT * beta), psi = Math.atan2(FALL_B_CRIT * beta, x);
  return Math.PI - Math.asin(FALL_B_CRIT / R) - psi;
}
// Радиусы — спека 4б, таблица «Край тени и классы»: от 0.9 до точки 10 g (0.0224787) и
// последнего кадра 60 Гц (0.00704). Гейт согласия способов — FALL_EDGE_INSIDE_GATE: оба точны
// до округления (спека: формы до 1.3e-14 рад, геодезика до 6e-12), 1e-9 рад ниже любой
// порчи формы на шесть порядков и выше шума на два.
const FALL_EDGE_INSIDE_X = [0.9, 0.5, 0.25, 0.1, 0.04, 0.0224787, 0.01, 0.00704];
const FALL_EDGE_INSIDE_GATE = 1e-9;
// Опора спеки (градусы, шесть знаков) — только печать: спека, «Опорные числа».
const FALL_EDGE_INSIDE_SPEC = { 0.5: 53.270266, 0.25: 62.792733, 0.1: 72.263813, 0.04: 78.639521,
  0.0224787: 81.451520, 0.01: 84.282883, 0.00704: 85.199982 };

// СХЕМА ШЕЙДЕРА 4Б — захват луча падающего на бюджете (копия traceFromCameraFalling §3 и GLSL
// задачи 3б): E ≤ 0 — чёрный до всего; под горизонтом старт со стыка (u, w) = (1, −1/b) со
// знаковым b (отрезок до u = 1 — квадратура, на судьбу не влияет); снаружи — от (u₀, w₀); шаг —
// adaptiveStep(u, w) с зажимом перелёта; после шага «u ≥ 1» — захват (ответ контроллера О-3:
// правило прежнее), «u ≤ U_ESCAPE» — уход, исчерпание бюджета — захват.
function fallSchemeCaptured(x, a, budget = MAX_STEPS) {
  const { u, E, b, w0 } = fallRay(x, a);
  if (E <= 0) return true;
  let s = u > U_HORIZON ? [U_HORIZON, -1 / b] : [u, w0];
  for (let i = 0; i < budget; i++) {
    s = rk4Step(s, adaptiveStep(s[0], s[1], STEP_BASE));
    if (s[0] >= U_HORIZON) return true;
    if (s[0] <= U_ESCAPE) return false;
  }
  return true;
}
// Край схемы — деление пополам по α на [0, π/2] (SHADOW_SEARCH_MAX_ANGLE §3 — выражение
// Math.PI / 2, num() его не берёт) с SHADOW_SEARCH_ITERATIONS итерациями: ровно как
// shadowEdgeFalling §3. Это ПРЕДСКАЗАНИЕ строки «край (CPU)», её чистая ошибка.
function fallSchemeEdge(x, budget = MAX_STEPS) {
  let lo = 0, hi = Math.PI / 2;
  for (let i = 0; i < SEARCH_ITERATIONS; i++) {
    const m = 0.5 * (lo + hi);
    if (fallSchemeCaptured(x, m, budget)) lo = m; else hi = m;
  }
  return 0.5 * (lo + hi);
}
// Допуск строки «край (CPU)» под горизонтом — полем якоря: ×4 над чистой ошибкой схемы на своей
// точке (бюджет 500), округлено вверх до двух значащих (правило гейтов генератора). Наружные
// якоря держат прежний SHADOW_EDGE_FALLING_TOL (там схема не менялась: зажим перелёта лучей у
// края не трогает).
const roundUp2 = (v) => { const p = 10 ** (Math.floor(Math.log10(v)) - 1); return Math.ceil(v / p - 1e-9) * p; };
const fallEdgeInsideRows = FALL_EDGE_INSIDE_X.map((x) => {
  const closed = fallEdgeClosedInside(x);
  const geo = fallEdgeByGeodesic(x), geoFine = fallEdgeByGeodesic(x, FALL_PG_STEP_FRAC / 2);
  const scheme = fallSchemeEdge(x);
  const err = Math.abs(scheme - closed) / closed;
  return { x, closed, geo, diff: Math.abs(closed - geo), conv: Math.abs(geo - geoFine), scheme, err, tol: roundUp2(4 * err) };
});
const fallEdgeInsideBad = fallEdgeInsideRows.filter((r) => !(r.diff <= FALL_EDGE_INSIDE_GATE && r.conv <= FALL_EDGE_INSIDE_GATE));

// ─────────────── (в) ВРЕМЯ ИЗЛУЧЕНИЯ: геодезика ПГ против ∫|dT/dr|dr ───────────────
//
// Луч без точки поворота, прослеженный от камеры в прошлое: r монотонно, и время пути и φ —
// интегралы по r. Из t Шварцшильда, |dt/dr| = 1/((1 − 1/r)·R), R = √(1 − b²/r² + b²/r³), и
// T = t + f(r), f′(r) = √r/(r − 1):
//   луч наружу (в прошлом r растёт): |dT/dr| = (1 + b²/r³)/(R·(1 + R/√r)) — регулярно на r = 1,
//   годится и под горизонтом (там R > 1);
//   луч внутрь (r падает; только снаружи, до кольца): |dT/dr| = (1 + b²/r³)/(R·(1 − R/√r));
//   |dφ/dr| = b/(r²·R).
// Висящей камере (раздел (г)) нужен сам |dt/dr|. Интегралы — по ln r: таблица накопленных φ и
// времени по панелям (glAdaptive, допуск 1e-14), точка пересечения — корень φ(r) = φ_корень + kπ
// делением пополам внутри панели. Независимо от fallTimeByPG: там гамильтониан ПГ по аффинному
// параметру, здесь — первые интегралы по r. Лучи с точкой поворота (b > b_c снаружи) — не здесь.
const FALL_REF_PANELS = 400;
function fallRefTable(r0, b, outward, metric = 'ПГ', corrupt = 1) {
  const R = (r) => Math.sqrt(1 - b * b / (r * r) + b * b / (r * r * r));
  const gPhi = (l) => { const r = Math.exp(l); return Math.abs(b) / (r * R(r)); };
  const gT = metric === 'ПГ'
    ? (l) => { const r = Math.exp(l), q = R(r), sq = Math.sqrt(r); return corrupt * r * (1 + b * b / (r * r * r)) / (q * (outward ? 1 + q / sq : 1 - q / sq)); }
    : (l) => { const r = Math.exp(l); return r / ((1 - RS / r) * R(r)); };
  const l0 = Math.log(r0), l1 = Math.log(outward ? R_OUT * 1.001 : R_IN * 0.999);
  if (outward ? !(l1 > l0) : !(l1 < l0)) return null;
  const ls = [], phis = [0], ts = [0];
  for (let i = 0; i <= FALL_REF_PANELS; i++) ls.push(l0 + (l1 - l0) * i / FALL_REF_PANELS);
  const noise = (l) => { const r = Math.exp(l); return 1 / Math.min(1, 1 - b * b / (r * r) + b * b / (r * r * r)); };
  const seg = (fn, a, c) => (c > a ? glAdaptive(fn, a, c, 1e-13, noise) : glAdaptive(fn, c, a, 1e-13, noise));
  for (let i = 0; i < FALL_REF_PANELS; i++) {
    phis.push(phis[i] + seg(gPhi, ls[i], ls[i + 1]));
    ts.push(ts[i] + seg(gT, ls[i], ls[i + 1]));
  }
  return { ls, phis, ts, gPhi, gT, seg };
}
// Первое пересечение плоскости диска в кольце [R_IN, R_OUT]: корни φ = φ_корень + kπ по порядку.
function fallRefCross(tab, phiRoot) {
  if (!tab) return null;
  const { ls, phis, ts, gPhi, gT, seg } = tab, last = phis[phis.length - 1];
  for (let k = 0; phiRoot + k * Math.PI <= last; k++) {
    const target = phiRoot + k * Math.PI;
    let i = 0;
    while (phis[i + 1] < target) i++;
    let lo = ls[i], hi = ls[i + 1];
    for (let it = 0; it < 80; it++) {
      const m = 0.5 * (lo + hi);
      if (phis[i] + seg(gPhi, ls[i], m) < target) lo = m; else hi = m;
      if (lo === hi) break;
    }
    const l = 0.5 * (lo + hi), r = Math.exp(l);
    if (r >= R_IN && r <= R_OUT) {
      const ringMargin = Math.min(Math.abs(r - R_IN), Math.abs(r - R_OUT)) / r;
      return { r, dT: ts[i] + seg(gT, ls[i], l), ringMargin };
    }
  }
  return null;
}
// Корень плоскости диска в плоскости орбиты луча. Камера на +z, базис луча e₁ = +z (от дыры),
// e₂ = (cos ψ, sin ψ, 0) — поперечная часть взгляда; точка орбиты P = r·(cos φ·e₁ + sin φ·e₂),
// диск N·P = 0, N = NORMAL: N_z·cos φ + (N_x·cos ψ + N_y·sin ψ)·sin φ = 0, корень в (0, π).
// ψ = 0 — плоскость x–z эталона вехи 4а (φ_корень = FALL_PHI_ROOT = 90°); ψ = −90° — ближняя к
// камере сторона кольца (φ_корень = 90° − i = 10°).
const fallPhiRoot = (psi) => {
  const c = NORMAL[0] * Math.cos(psi) + NORMAL[1] * Math.sin(psi);
  const phi = Math.atan2(-NORMAL[2], c);
  return phi > 0 ? phi : phi + Math.PI;
};
const deg2rad = (d) => d * Math.PI / 180;
// Опорные лучи (план задачи 3а, шаг 1 (в); спека 4б, «Время излучения на длинных шагах»):
//   • снаружи, 35 и 5 r_s: лучи у надира (внутрь, b < b_c) на ближнюю сторону кольца (ψ = −90°) —
//     там схема 4а врала до 0.232 отн. (35 r_s, b = 0.63, r = 3.28); сетка α 0.1° от надира: луч с
//     наименьшим b, который ещё попадает в кольцо (эталоном ∫), и луч с b, ближайшим к вдвое
//     большему (на 35 r_s это b ≈ 0.6 и 1.2 спеки; на 5 r_s лучи с b ≲ 1.2 кольца не достигают);
//   • под горизонтом, 0.5, 0.1, 0.04, 0.01: правилом 4а (плоскость x–z, сетка α 0.5°, ближайший к
//     пику профиля и к середине кольца — по радиусу схемы 4б, раздел (д)), уточнённым сеткой
//     FALL_TIME_FINE_DEG в ±0.5° от выбранного узла (ниже, у цикла), и лучи верхней
//     полусферы (α > 90°, сетка 0.1°) с b из FALL_TIME_SMALL_B — ближайшим по ln b, у которого φ
//     на середине кольца лежит в (90° − i, 90°): тогда ψ (шаг 0.1°) наводит пересечение на неё.
//     Лучи с b ≲ 3e-2 из этих глубин кольца не достигают ни при каком ψ (φ не набирает 10°) —
//     печать называет, что выбрано.
const FALL_TIME_NADIR_X = [35, 5];
const FALL_TIME_INSIDE_X = [0.5, 0.1, 0.04, 0.01];
// Сетка α под цель по радиусу под горизонтом — выбор доводки 1 задачи 3а (без замера; r_изл выбранных лучей — в
// печати (в)): три знака градуса — столько печатает массив якорей.
const FALL_TIME_FINE_DEG = 1e-3;
const FALL_TIME_SMALL_B = [1e-3, 0.3];
const FALL_TIME_MID_R = Math.sqrt(R_IN * R_OUT);
const fallPhiAlong = (x, b, r) => {
  const R = (rr) => Math.sqrt(1 - b * b / (rr * rr) + b * b / (rr * rr * rr));
  return glAdaptive((l) => { const rr = Math.exp(l); return Math.abs(b) / (rr * R(rr)); }, Math.log(x), Math.log(r), 1e-13,
    (l) => { const rr = Math.exp(l); return 1 / Math.min(1, R(rr) ** 2); });
};
const fallTimeAnchorRays = [];
for (const x of FALL_TIME_NADIR_X) {
  const cand = [];
  for (let k = 1; k < 900; k++) {
    const aDeg = k / 10, ray = fallRay(x, deg2rad(aDeg));
    if (!(ray.w0 > 0 && ray.b < FALL_B_CRIT)) break;   // от надира: пока луч идёт внутрь и без поворота
    if (fallRefCross(fallRefTable(x, ray.b, false), fallPhiRoot(deg2rad(-90)))) cand.push({ aDeg, b: ray.b });
  }
  if (!cand.length) throw new Error(`время у падающего: с x = ${x} ни один луч у надира не попал в кольцо`);
  const first = cand[0], twice = cand.reduce((m, c) => (Math.abs(c.b - 2 * first.b) < Math.abs(m.b - 2 * first.b) ? c : m), cand[0]);
  for (const [c, why] of [[first, 'у надира, наименьшее b в кольце'], [twice, 'у надира, b вдвое больше']]) {
    fallTimeAnchorRays.push({ r0: x, aDeg: c.aDeg, psiDeg: -90, b: c.b, why });
  }
}
for (const x of FALL_TIME_INSIDE_X) {
  const grid = [];
  for (let k = 1; k < 360; k++) {
    const hit = fallScheme4b(x, deg2rad(k * 0.5), 0);
    if (hit.hit) grid.push({ aDeg: k * 0.5, r: hit.r });
  }
  if (!grid.length) throw new Error(`время у падающего: с x = ${x} ни один луч сетки 4а не попал в кольцо`);
  for (const target of FALL_TIME_TARGETS) {
    const best = grid.reduce((m, g) => (Math.abs(g.r - target) < Math.abs(m.r - target) ? g : m), grid[0]);
    // Под горизонтом кольцо занимает доли градуса, и узлу 0.5° обе цели — один луч: на 0.04 попадает только 80.0°
    // (r 17.9 вместо пика 4.08), на 0.01 — только 84.5° (луча к середине кольца нет; ревью задачи 3а, D2 и
    // Н-code-3). Цель — сеткой FALL_TIME_FINE_DEG в ±0.5° от узла правила 4а: при r(α), монотонном в кольце, она
    // лежит между ним и соседним узлом.
    let fine = null;
    for (let k = -500; k <= 500; k++) {
      const aDeg = Number((best.aDeg + k * FALL_TIME_FINE_DEG).toFixed(3));
      const hit = fallScheme4b(x, deg2rad(aDeg), 0);
      if (hit.hit && (fine === null || Math.abs(hit.r - target) < Math.abs(fine.r - target))) fine = { aDeg, r: hit.r };
    }
    fallTimeAnchorRays.push({ r0: x, aDeg: fine.aDeg, aDec: 3, psiDeg: 0, b: fallRay(x, deg2rad(fine.aDeg)).b,
                              why: `правило 4а и сетка ${FALL_TIME_FINE_DEG}°, цель r ${target.toFixed(3)}` });
  }
  for (const bWant of FALL_TIME_SMALL_B) {
    let pick = null;
    for (let k = 901; k < 1800; k++) {
      const aDeg = k / 10, ray = fallRay(x, deg2rad(aDeg));
      const phiMid = fallPhiAlong(x, ray.b, FALL_TIME_MID_R);
      if (!(phiMid > fallPhiRoot(deg2rad(-90)) && phiMid < Math.PI / 2)) continue;
      if (pick === null || Math.abs(Math.log(ray.b / bWant)) < Math.abs(Math.log(pick.b / bWant))) pick = { aDeg, b: ray.b, phiMid };
    }
    if (pick === null) continue;
    // ψ ∈ (−180°, 0): N_z·cos φ + N_y·sin ψ·sin φ = 0 — sin ψ = −N_z/(N_y·tg φ).
    const psi = Math.asin(-NORMAL[2] / (NORMAL[1] * Math.tan(pick.phiMid)));
    fallTimeAnchorRays.push({ r0: x, aDeg: pick.aDeg, psiDeg: Math.round(psi * 1800 / Math.PI) / 10, b: pick.b,
                              why: `верхняя полусфера, ближайшее к ${bWant} b, достающее до кольца` });
  }
}
// Дубли — один раз (на сетке 0.5° правило 4а давало на 0.04 и 0.01 один луч обеим целям; с уточнением — нет).
const fallTimeAnchorUnique = fallTimeAnchorRays.filter((ry, i) =>
  fallTimeAnchorRays.findIndex((o) => o.r0 === ry.r0 && o.aDeg === ry.aDeg && o.psiDeg === ry.psiDeg) === i);
const fallTimeAnchors = fallTimeAnchorUnique.map((ry) => {
  const a = deg2rad(ry.aDeg), phiRoot = fallPhiRoot(deg2rad(ry.psiDeg)), ray = fallRay(ry.r0, a);
  const pg = fallTimeByPG(ry.r0, a, 1e-3, phiRoot), pgFine = fallTimeByPG(ry.r0, a, 5e-4, phiRoot);
  const ig = fallRefCross(fallRefTable(ry.r0, ray.b, ray.w0 < 0), phiRoot);
  const out = { ...ry, phiRoot };
  if (!pg || !pgFine || !ig) return { ...out, fail: `пересечения нет: ПГ ${pg ? pg.r.toFixed(4) : '—'}, интеграл ${ig ? ig.r.toFixed(4) : '—'}` };
  return { ...out, r: pg.r, dT: pg.dT, tEmit: -pg.dT - pgT(pg.r), conv: Math.abs(pgFine.dT - pg.dT) / pg.dT,
           diff: Math.abs(ig.dT - pg.dT) / pg.dT, rDiff: Math.abs(ig.r - pg.r) / pg.r };
});
const fallTimeAnchorsBad = fallTimeAnchors.filter((x) => x.fail || !(x.r >= R_IN && x.r <= R_OUT)
  || !(x.conv <= FALL_TIME_GATE && x.diff <= FALL_TIME_GATE && x.dT > 0));

// ─────────────── (д) КОПИЯ СХЕМЫ ШЕЙДЕРА 4Б С ВРЕМЕНЕМ ───────────────
//
// Отрезок под горизонтом — квадратура двумя панелями ГЛ-16 по s = √r (спека 4б, «Квадратура
// внутреннего отрезка»): разрез s* = min(1, max(√x₀, b^{1/3})); Δφ — по s на [√x₀, s*] плюс
// хвост по u на [1, 1/s*²]; ΔT — по s на [√x₀, s*] и [s*, 1]; подынтегральные масштабированные
// (b²Q̃ = b²(1 − s²) + s⁶), 1/b не вычисляется.
function fallHorizonSegment(x0, b) {
  const s0 = Math.sqrt(x0), sc = Math.min(1, Math.max(s0, Math.cbrt(b)));
  const fPhiS = (s) => 2 * b / Math.sqrt(b * b * (1 - s * s) + s ** 6);
  const fPhiU = (u) => b / Math.sqrt(1 - b * b * u * u + b * b * u * u * u);
  const fTS = (s) => { const q = Math.sqrt(b * b * (1 - s * s) + s ** 6); return 2 * s * s * (b * b + s ** 6) / (q * (s ** 4 + q)); };
  return { dPhi: glPanel(fPhiS, s0, sc, GEN_GL16) + glPanel(fPhiU, 1, 1 / (sc * sc), GEN_GL16),
           dT: glPanel(fTS, s0, sc, GEN_GL16) + glPanel(fTS, sc, 1, GEN_GL16) };
}
// Время на длинном шаге: ГЛ-8 по ln u вдоль первого интеграла w(u) = sgn·√(1/b² − u² + r_s·u³),
// подынтегральное d(время)/d ln u = u·(d(время)/dφ)/w. На таком шаге точки поворота нет (при
// h ≤ 0.04 условие |Δu| > 0.2·u требует |w| ≳ 5u); встретилась (w² ≤ 0 в узле) — null, и шаг идёт
// трапецией. dTdphi — подынтегральное своей камеры: ПГ у падающей, t Шварцшильда у висящей.
function timeLongStep(ua, ub, sgnW, b, dTdphi) {
  const la = Math.log(ua), lb = Math.log(ub);
  let s = 0;
  for (let i = 0; i < GEN_GL8.xs.length; i++) {
    const u = Math.exp(0.5 * (la + lb) + 0.5 * (lb - la) * GEN_GL8.xs[i]);
    const w2 = 1 / (b * b) - u * u + RS * u * u * u;
    if (!(w2 > 0)) return null;
    const w = sgnW * Math.sqrt(w2);
    s += GEN_GL8.ws[i] * u * dTdphi(u, w, b) / w;
  }
  return s * 0.5 * (lb - la);
}
// Время шага по правилу 4б: длинный шаг (u_след > 0, |Δu| > TIME_LONG_STEP_DU·min(u_пред, u_след)) —
// ГЛ-8; прочие — корректированная трапеция своей камеры, до бита прежняя. stat — для печати:
// число длинных шагов и худшее расхождение ГЛ-8 с трапецией на коротких шагах у порога
// (½·TIME_LONG_STEP_DU·min(u) < |Δu| ≤ TIME_LONG_STEP_DU·min(u); на шагах у точки поворота ГЛ-8 по ln u
// неприменима — она и не зовётся). Это относительная разница времени ОДНОГО шага — на столько переключение
// у порога меняет вклад шага, — а не ошибка t_изл (её держит гейт (д)); печать худшего, без порога: «сходятся»
// плана (задача 3а, шаг 1 (д)) числа не даёт ни план, ни спека (решение доводки 1 задачи 3а). longStep = false —
// трапеция на каждом шаге (схема до правки: замер раздела (г)).
function timeStep4b(ua, wa, ub, wb, h, b, trap, dTdphi, stat, longStep = true) {
  if (longStep && ub > 0 && Math.abs(ub - ua) > TIME_LONG_STEP_DU * Math.min(ua, ub)) {
    const t = timeLongStep(ua, ub, Math.sign(wa), b, dTdphi);
    if (t !== null) { if (stat) stat.long++; return t; }
  }
  const tt = trap(ua, wa, ub, wb, h, b);
  if (stat && ub > 0 && Math.abs(ub - ua) > 0.5 * TIME_LONG_STEP_DU * Math.min(ua, ub)) {
    const t8 = timeLongStep(ua, ub, Math.sign(wa), b, dTdphi);
    if (t8 !== null) stat.shortWorst = Math.max(stat.shortWorst, Math.abs(t8 - tt) / Math.abs(tt));
  }
  return tt;
}
// Схема шейдера 4б для луча с прицельным b в плоскости азимута ψ (копия main задачи 3б): старт —
// s0 = [u₀, w₀] снаружи, у падающей под горизонтом (s0 = null) — со стыка: (1, −1/b), φ = Δφ,
// fPrev = f(Δφ), tRay = ΔT. Шаг adaptiveStep(u, w) (зажим перелёта), РК4; плоскость диска
// f(φ) = N_z·cos φ + (N_x·cos ψ + N_y·sin ψ)·sin φ, смена знака — линейная доля шага по φ; время —
// timeStep4b. После шага «u ≥ 1» — захват (О-3), «u ≤ U_ESCAPE» — уход. Падающая: время ПГ,
// t_изл = −tRay − f(r_изл) при T_кам = 0; висящая: время t, t_изл = −tRay при t_кам = 0.
function scheme4bFrom(x0, s0, b, psi, { falling = true, budget = MAX_STEPS, stat = null, longStep = true } = {}) {
  const fa = NORMAL[2], fb = NORMAL[0] * Math.cos(psi) + NORMAL[1] * Math.sin(psi);
  const f = (phi) => fa * Math.cos(phi) + fb * Math.sin(phi);
  const tr = falling ? fallStepPG : rayTimeStep;
  const dd = falling ? fallDTdphi : (u, w, bb) => dtRayDphi(u, bb);
  let s, phi = 0, t = 0;
  if (s0 === null) { const seg = fallHorizonSegment(x0, b); s = [U_HORIZON, -1 / b]; phi = seg.dPhi; t = seg.dT; }
  else s = s0;
  let fPrev = f(phi);
  for (let i = 0; i < budget; i++) {
    const h = adaptiveStep(s[0], s[1], STEP_BASE);
    const prev = s;
    s = rk4Step(s, h); phi += h;
    const fCur = f(phi);
    if (planeCrossed(fPrev, fCur)) {
      const fr = fPrev / (fPrev - fCur);
      const uC = prev[0] + fr * (s[0] - prev[0]), rC = 1 / uC;
      if (rC >= R_IN && rC <= R_OUT) {
        const wC = prev[1] + fr * (s[1] - prev[1]);
        const tHit = t + timeStep4b(prev[0], prev[1], uC, wC, fr * h, b, tr, dd, stat, longStep);
        return { hit: true, r: rC, tEmit: -tHit - (falling ? pgT(rC) : 0), step: i };
      }
    }
    t += timeStep4b(prev[0], prev[1], s[0], s[1], h, b, tr, dd, stat, longStep);
    fPrev = fCur;
    if (s[0] >= U_HORIZON) return { hit: false, fate: 'захват' };
    if (s[0] <= U_ESCAPE) return { hit: false, fate: 'уход' };
  }
  return { hit: false, fate: 'бюджет' };
}
// Падающая камера по углу α от надира и азимуту ψ: E ≤ 0 — чёрный; под горизонтом — стык со
// знаковым b = x·sin α/E; снаружи — пуск (u₀, w₀) и b из первого интеграла (bImpactFromState,
// как сегодня в main: иначе сдвинулось бы время во всех кадрах 4а на уровне float32).
function fallScheme4b(x0, alpha, psi, opts = {}) {
  const ray = fallRay(x0, alpha);
  if (ray.E <= 0) return { hit: false, fate: 'E ≤ 0' };
  if (ray.u > U_HORIZON) return scheme4bFrom(x0, null, ray.b, psi, opts);
  const s0 = [ray.u, ray.w0];
  return scheme4bFrom(x0, s0, bImpactFromState(s0), psi, opts);
}
// ГЕЙТ (д). Сетка — план задачи 3а, шаг 1 (д): x₀ из якорей (в) — 35, 5, 0.5, 0.1, 0.04, 0.01;
// b — логарифмически от b_рад(x₀) до b_c·(1 − 1e-6), FALL_SCHEME_NB узлов; азимут ψ — шагом 6°;
// снаружи — лучи наружу и внутрь (у лучей внутрь b < b_c — без точки поворота), под горизонтом —
// наружу (там все). Геометрия [F4 §1] спеки: камера на оси, диск под i = 80°, кольцо 3…20 r_s.
// Требование спеки («Время излучения на длинном шаге»): t_изл не хуже FALLING_TIME_TOL/4 отн. и
// радиус пересечения не хуже FALLING_TIME_TOL отн. на каждом луче, попавшем в кольцо по эталону и
// по схеме; попаданий > 0 на каждом x₀. Лучи, у которых эталон и схема разошлись в «есть/нет
// диска» (пересечение у края кольца: доля шага по φ годна до 1.8e-4 по r), печатаются числом.
const FALLING_TIME_TOL = num('FALLING_TIME_TOL');
const FALL_SCHEME_X = [35, 5, 0.5, 0.1, 0.04, 0.01];
const FALL_SCHEME_NB = 48;
const FALL_SCHEME_PSI = Array.from({ length: 60 }, (_, i) => deg2rad(6 * i));
function schemeGateRows(xs, falling, longStep = true) {
  return xs.map((x0) => {
    const u0 = RS / x0, bLo = fallBRadial(x0), bHi = FALL_B_CRIT * (1 - 1e-6);
    const row = { x0, rays: 0, hits: 0, mism: 0, mismBudget: 0, mismEdge: 0, mismOther: 0, worstT: 0, worstR: 0, at: null,
                  stat: { long: 0, shortWorst: 0 } };
    for (let ib = 0; ib < FALL_SCHEME_NB; ib++) {
      const b = Math.exp(Math.log(bLo) + (Math.log(bHi) - Math.log(bLo)) * ib / (FALL_SCHEME_NB - 1));
      const dirs = x0 < RS ? [+1] : [+1, -1];   // +1 — наружу (w < 0), −1 — внутрь (w > 0)
      for (const dir of dirs) {
        let s0 = null;
        if (x0 >= RS) {
          const w2 = 1 / (b * b) - u0 * u0 + RS * u0 * u0 * u0;
          if (!(w2 > 0)) continue;
          s0 = [u0, dir > 0 ? -Math.sqrt(w2) : Math.sqrt(w2)];
        }
        const tab = fallRefTable(x0, b, dir > 0, falling ? 'ПГ' : 'Ш');
        for (const psi of FALL_SCHEME_PSI) {
          const ref = fallRefCross(tab, fallPhiRoot(psi));
          // счёт шагов и сверка ГЛ-8 с трапецией — только у лучей, чьё время идёт в кадр (попавших в
          // кольцо): у прочих время копится до горизонта, где подынтегральное лучей внутрь расходится
          const st = { long: 0, shortWorst: 0 };
          const sch = scheme4bFrom(x0, s0, b, psi, { falling, stat: st, longStep });
          if (sch.hit && ref) { row.stat.long += st.long; row.stat.shortWorst = Math.max(row.stat.shortWorst, st.shortWorst); }
          row.rays++;
          if (!!ref !== sch.hit) {
            // «есть/нет диска»: бюджет схемы кончился у фотонной сферы (луч у b_c — та же полоса, что
            // у края тени; замер Р-3); или пересечение у края кольца, где доля шага по φ годна до
            // 1.8e-4 по r (спека) — в пределах FALLING_TIME_TOL от края; прочее — расхождение.
            row.mism++;
            const rr = ref ? ref.r : sch.r;
            if (!sch.hit && sch.fate === 'бюджет') row.mismBudget++;
            else if (Math.min(Math.abs(rr - R_IN) / R_IN, Math.abs(rr - R_OUT) / R_OUT) <= FALLING_TIME_TOL) row.mismEdge++;
            else row.mismOther++;
            continue;
          }
          if (!ref) continue;
          row.hits++;
          const tRef = -ref.dT - (falling ? pgT(ref.r) : 0);
          const dt = Math.abs(sch.tEmit - tRef) / Math.abs(tRef), dr = Math.abs(sch.r - ref.r) / ref.r;
          if (!(dt <= row.worstT)) { row.worstT = dt; row.at = { b, psi, tEmit: sch.tEmit, tRef, r: sch.r, rRef: ref.r, step: sch.step }; }
          row.worstR = Math.max(row.worstR, dr);
        }
      }
    }
    return row;
  });
}
const fallSchemeRows = schemeGateRows(FALL_SCHEME_X, true);
const fallSchemeBad = fallSchemeRows.filter((r) => !(r.hits > 0 && r.worstT <= FALLING_TIME_TOL / 4 && r.worstR <= FALLING_TIME_TOL
  && r.mismOther === 0));

// ─────────────── (г) ВИСЯЩАЯ КАМЕРА У МАЛЫХ b ───────────────
//
// Висящая копит t Шварцшильда, и на длинном шаге трапеция врёт и у неё. Ответ контроллера О-2:
// одно правило для всех камер — ГЛ-8 по ln u на длинном шаге и у висящей. Замер — на 35 r_s
// (старт; камера, которую видит весь набор), сетка b и ψ раздела (д), эталон ∫|dt/dr|dr: печать
// ошибки до правки (трапеция на каждом шаге) и гейт после (правило 4б) — FALLING_TIME_TOL/4, как
// у падающей. Этот гейт считает своей копией схемы и index.html не видит: правило в самом
// приложении держит строка §8 «время вдоль луча: опорные пиксели…», её допуск — TIME_ANCHOR_TOL.
const HANG_SCHEME_X = [CAM_R];
const HANG_LONG_STEP = true;   // правило 4б у висящей (О-2); false — схема до правки
const hangBefore = schemeGateRows(HANG_SCHEME_X, false, false);
const hangRows = schemeGateRows(HANG_SCHEME_X, false, HANG_LONG_STEP);
const hangBad = hangRows.filter((r) => !(r.hits > 0 && r.worstT <= FALLING_TIME_TOL / 4 && r.worstR <= FALLING_TIME_TOL
  && r.mismOther === 0));

// ─────────────── гейты (а)–(д): все до печати; не сошлось — эталон НЕ выдан ───────────────
const gates3a = [];
if (fallClassBad.length) gates3a.push(`(а) классы у падающего: полное правило разошлось с формой Бине — ${fallClassBad.map((r) =>
  `x = ${r.x}: ${r.bad} из ${r.n} (первое α = ${r.firstBad}°)`).join('; ')}`);
if (fallEdgeInsideBad.length) gates3a.push(`(б) край под горизонтом: замкнутая форма и геодезика ПГ разошлись — ${fallEdgeInsideBad.map((r) =>
  `x = ${r.x}: ${r.diff.toExponential(2)} рад (сходимость по шагу ${r.conv.toExponential(2)})`).join('; ')} при гейте ${FALL_EDGE_INSIDE_GATE}`);
if (fallTimeAnchorsBad.length) gates3a.push(`(в) время излучения: способы разошлись — ${fallTimeAnchorsBad.map((x) =>
  `x = ${x.r0}, α = ${x.aDeg}°, ψ = ${x.psiDeg}°: ${x.fail || `ΔT ${x.dT}, по шагу ${x.conv.toExponential(2)}, против ∫|dT/dr|dr ${x.diff.toExponential(2)}, r ${x.r.toFixed(4)}`}`).join('; ')} при гейте ${FALL_TIME_GATE}`);
if (hangBad.length) gates3a.push(`(г) висящая камера: t_изл схемы 4б против ∫|dt/dr|dr — ${hangBad.map((r) =>
  `x = ${r.x0}: ${r.worstT.toExponential(3)} отн., радиус ${r.worstR.toExponential(3)}, попаданий ${r.hits}`).join('; ')} при требовании ${FALLING_TIME_TOL / 4} и ${FALLING_TIME_TOL}`);
if (fallSchemeBad.length) gates3a.push(`(д) схема шейдера 4б: t_изл против ∫|dT/dr|dr — ${fallSchemeBad.map((r) =>
  `x = ${r.x0}: ${r.worstT.toExponential(3)} отн.${r.at ? ` (b = ${r.at.b.toExponential(3)}, шаг ${r.at.step})` : ''}, радиус ${r.worstR.toExponential(3)}, попаданий ${r.hits}`).join('; ')} при требовании ${FALLING_TIME_TOL / 4} и ${FALLING_TIME_TOL}`);
if (gates3a.length) throw new Error(`лучи по обе стороны горизонта (задача 3а вехи 4б): ${gates3a.join(' | ')}.
Эталон НЕ выдан.`);

const fmtE = (v, d = 2) => (Number.isFinite(v) ? v.toExponential(d) : String(v));
process.stdout.write(`
═══ ЛУЧИ ПО ОБЕ СТОРОНЫ ГОРИЗОНТА (веха 4б, задача 3а) ═══

(а) КЛАССЫ ЛУЧЕЙ У ПАДАЮЩЕГО. Форма Бине РК4 (шаг ${FALL_BINET_H} по φ, |Δu| ≤ ${FALL_BINET_H}·u), остановки только
«u ≥ 1 и w > 0» и «u ≤ U_ESCAPE», против полного аналитического правила (A — E ≤ 0; B — внутрь и (x ≤ 1.5 или
b < b_c); C — наружу, b ≥ b_c, x ≤ 1.5; D — небо). Сетка α = k·0.5°, k = 1…359, без лучей ближе ${FALL_CLASS_BAND} рад к
b = b_c. Гейт: 0 расхождений на каждом x.

      x    лучей  у b_c     A     B     C     D   расхождений   правило критика К-2
${fallClassRows.map((r) => `  ${String(r.x).padStart(5)}  ${String(r.n).padStart(6)}  ${String(r.skipped).padStart(5)}  ${['A', 'B', 'C', 'D'].map((c) => String(r.count[c]).padStart(4)).join('  ')}  ${String(r.bad).padStart(10)}   ${String(r.badCritic).padStart(5)} из ${r.n}`).join('\n')}

(б) КРАЙ ТЕНИ ПОД ГОРИЗОНТОМ, градусы от надира. Замкнутая форма x·sin α = b_c·(1 − β·cos α) (под горизонтом
корень один) против геодезики ПГ (способ 2 раздела вехи 4а), гейт ${FALL_EDGE_INSIDE_GATE} рад и сходимость по шагу там же;
схема шейдера 4б (стык, шаг с зажимом, захват «u ≥ 1», бюджет ${MAX_STEPS}, ${SEARCH_ITERATIONS} делений пополам) — её
чистая ошибка; допуск строки «край (CPU)» — ×4 над ней, округлено вверх до двух знаков.

        x       замкнутая      геодезика ПГ   разница, рад  сходимость   спека        схема ${MAX_STEPS}      чистая отн.  допуск
${fallEdgeInsideRows.map((r) => `  ${String(r.x).padStart(9)}  ${fallDeg(r.closed).toFixed(7).padStart(11)}°  ${fallDeg(r.geo).toFixed(7).padStart(11)}°  ${fmtE(r.diff).padStart(10)}  ${fmtE(r.conv).padStart(9)}  `
  + `${(FALL_EDGE_INSIDE_SPEC[r.x] === undefined ? '—' : FALL_EDGE_INSIDE_SPEC[r.x].toFixed(6) + '°').padStart(11)}  ${fallDeg(r.scheme).toFixed(7).padStart(11)}°  ${fmtE(r.err).padStart(9)}  ${r.tol.toExponential(1)}`).join('\n')}

Готовый к вставке массив [x, край в градусах, допуск строки «край (CPU)»] под горизонтом (наружные якоря —
SHADOW_EDGE_FALLING_ANCHORS раздела вехи 4а выше); семь знаков — округление печати 5e-8°, не больше 1.2e-9 отн. и не меньше чем в 110 раз
ниже допуска своей точки (у шести знаков округление 5e-7° съедало до 9 % допуска на 0.00704):

const SHADOW_EDGE_FALLING_INSIDE_ANCHORS = [
${fallEdgeInsideRows.map((r) => `  [${String(r.x).padStart(9)}, ${fallDeg(r.closed).toFixed(7).padStart(11)}, ${r.tol.toExponential(1)}],`).join('\n')}
];

(в) ВРЕМЯ ИЗЛУЧЕНИЯ ПО ОБЕ СТОРОНЫ ГОРИЗОНТА. Геодезика ПГ по аффинному параметру (fallTimeByPG, шаг 1e-3·r и
5e-4·r) против ∫|dT/dr|dr и ∫b/(r²R)dr по лучу без точки поворота (адаптивная ГЛ-16 по ln r). Камера на +z,
луч под α от надира в плоскости азимута ψ (ψ = 0 — плоскость x–z вехи 4а); пересечение — первое в кольце.
Гейт ${FALL_TIME_GATE}: сходимость ПГ по шагу и расхождение способов по ΔT.

      x₀           α°       ψ°      b          φ_корень°  r_изл       ΔT            t_изл          по шагу   против ∫   по r      выбор
${fallTimeAnchors.map((x) => `  ${String(x.r0).padEnd(8)}  ${x.aDeg.toFixed(x.aDec ?? 1).padStart(6)}  ${x.psiDeg.toFixed(1).padStart(6)}  ${fmtE(x.b, 3).padStart(9)}  ${fallDeg(x.phiRoot).toFixed(3).padStart(8)}  `
  + `${x.r.toFixed(6).padStart(10)}  ${x.dT.toFixed(9).padStart(13)}  ${x.tEmit.toFixed(9).padStart(14)}  ${fmtE(x.conv, 1)}  ${fmtE(x.diff, 1)}  ${fmtE(x.rDiff, 1)}  ${x.why}`).join('\n')}

Готовый к вставке массив [r₀, α°, ψ°, r_изл, t_изл при T_кам = 0] — лучи вехи 4а (ψ = 0, раздел выше) и новые:

const FALLING_TIME_ANCHORS = [
${fallTimeRows.map((x) => `  [${String(x.r0).padStart(14)}, ${x.aDeg.toFixed(1).padStart(5)}, ${(0).toFixed(1).padStart(6)}, ${x.r.toFixed(6).padStart(10)}, ${x.tEmit.toFixed(7).padStart(12)}],`).join('\n')}
${fallTimeAnchors.map((x) => `  [${String(x.r0).padStart(14)}, ${x.aDeg.toFixed(x.aDec ?? 1).padStart(5)}, ${x.psiDeg.toFixed(1).padStart(6)}, ${x.r.toFixed(6).padStart(10)}, ${x.tEmit.toFixed(7).padStart(12)}],`).join('\n')}
];

(г) ВИСЯЩАЯ КАМЕРА НА ${CAM_R} r_s, время t Шварцшильда против ∫|dt/dr|dr (сетка b и ψ раздела (д), лучи внутрь и
наружу без точки поворота). До правки — корректированная трапеция на каждом шаге; правило 4б — ГЛ-8 по ln u на
шаге с |Δu| > TIME_LONG_STEP_DU·min(u) = ${TIME_LONG_STEP_DU}·min(u) (ответ контроллера О-2). Гейт: ${FALLING_TIME_TOL / 4} отн. и радиус ${FALLING_TIME_TOL}.

${[['до правки', hangBefore], ['правило 4б', hangRows]].map(([label, rows]) => rows.map((r) => `  ${label.padEnd(11)} x₀ = ${r.x0}: лучей ${r.rays}, попаданий ${r.hits}, «есть/нет» ${r.mism} (бюджет ${r.mismBudget}, у края кольца ${r.mismEdge}, прочие ${r.mismOther}); t_изл худшее ${fmtE(r.worstT, 3)}`
  + `${r.at ? ` (b = ${fmtE(r.at.b, 3)}, ψ = ${fallDeg(r.at.psi).toFixed(0)}°, шаг ${r.at.step}: ${r.at.tEmit.toFixed(4)} против ${r.at.tRef.toFixed(4)}, r ${r.at.rRef.toFixed(4)})` : ''}; радиус худшее ${fmtE(r.worstR, 3)}; длинных шагов у попавших ${r.stat.long}`).join('\n')).join('\n')}

(д) СХЕМА ШЕЙДЕРА 4Б У ПАДАЮЩЕЙ: шаг adaptiveStep(u, w) с зажимом перелёта U_OVERSHOOT_MAX = ${U_OVERSHOOT_MAX}, без
полки ADAPT_MIN; под горизонтом — квадратура двумя панелями ГЛ-16 и стык (1, −1/b), φ = Δφ, fPrev = f(Δφ), tRay = ΔT;
время — ГЛ-8 по ln u на шаге с |Δu| > ${TIME_LONG_STEP_DU}·min(u), иначе корректированная трапеция. Эталон — ∫|dT/dr|dr.
Сетка: b от b_рад(x₀) = x₀·${FALL_RADIAL_EPS}/(1 + 1/√x₀) до b_c·(1 − 1e-6), ${FALL_SCHEME_NB} узлов по ln b; ψ — ${FALL_SCHEME_PSI.length} азимутов шагом 6°.
Требование: t_изл ≤ ${FALLING_TIME_TOL / 4} отн., радиус ≤ ${FALLING_TIME_TOL} отн., попаданий > 0; «есть/нет диска» — только
по бюджету схемы (луч у b_c) или у края кольца (в пределах ${FALLING_TIME_TOL} отн.).

${fallSchemeRows.map((r) => `  x₀ = ${String(r.x0).padEnd(5)} лучей ${String(r.rays).padStart(5)}, попаданий ${String(r.hits).padStart(5)}, «есть/нет» ${r.mism} (бюджет ${r.mismBudget}, у края кольца ${r.mismEdge}, прочие ${r.mismOther}); t_изл худшее ${fmtE(r.worstT, 3)}`
  + `${r.at ? ` (b = ${fmtE(r.at.b, 3)}, ψ = ${fallDeg(r.at.psi).toFixed(0)}°, шаг ${r.at.step}: t_изл ${r.at.tEmit.toFixed(5)} против ${r.at.tRef.toFixed(5)}, r ${r.at.r.toFixed(4)} против ${r.at.rRef.toFixed(4)})` : ''}`
  + `; радиус худшее ${fmtE(r.worstR, 3)}; длинных шагов у попавших ${r.stat.long}; ГЛ-8 против трапеции на коротких шагах у порога — худшее ${fmtE(r.stat.shortWorst, 2)}`).join('\n')}
`);

// ══════ ЯРКОСТЬ И ЦВЕТНОСТЬ ВЫШЕ ПРЕЖНИХ КРАЁВ (веха 4б, задача 5а) ══════
// Гейты стоят у разложения яркости и у planckLocusXy; здесь — печать.
process.stdout.write(`
═══ ЯРКОСТЬ И ЦВЕТНОСТЬ ВЫШЕ ПРЕЖНИХ КРАЁВ (веха 4б, задача 5а) ═══

(а) ЯРКОСТЬ ВЫШЕ ${T_HOT} K. Y(T) = A·T − B + C/T, кд/м², из суммы по ȳ CIE (1 нм), десятью знаками:
${LUMINANCE_RJ_NAMES.map((n, i) => `  const ${n} = ${luminanceRjPrinted[i].replace('e+', 'e')};`).join('\n')}
  худшая отн. ошибка с этими литералами на [${T_HOT.toExponential(0)}, ${T_HOT_TOP.toExponential(0)}] K: ${luminanceRjWorst.err.toExponential(2)} при ${luminanceRjWorst.T.toExponential(2)} K, гейт ${LUMINANCE_RJ_GATE.toExponential(0)};
  прежняя асимптота K ∝ T⁻³ от ${T_HOT.toExponential(0)} K: ${[1e7, 1e9, T_HOT_TOP].map((T) => `${(100 * (T / T_HOT * cieXyz(T_HOT)[1] / cieXyz(T)[1] - 1)).toFixed(3)} % на ${T.toExponential(0)} K`).join(', ')}
  Y на 5e4, 1e5, 1e6, 1e7, 1e14 K, кд/м²: ${[5e4, 1e5, 1e6, 1e7, 1e14].map((T) => cieXyz(T)[1].toExponential(7)).join(', ')}

(б) ЦВЕТНОСТЬ ВЫШЕ ${T_LOCUS_MAX} K. Ошибка против суммы по x̄, ȳ, z̄ CIE, наибольшая по x и по y (при K):
${[[`Kim et al. на [${T_LOCUS_MIN}, ${T_LOCUS_MAX}] K`, kimWorst], ...[2, 3, 4, 5].map((n) => [`многочлен степени ${n}`, chromaPolyWorst(chromaPolynomial(n))]),
  [`приложение, степень ${chromaDegree}`, chromaHot]]
  .map(([label, w]) => `  ${label.padEnd(34)} ${w.d[0].toExponential(2)} (${w.T[0].toPrecision(3)})   ${w.d[1].toExponential(2)} (${w.T[1].toPrecision(3)})`).join('\n')}
  гейт — шаг float32 у цветности: ${CHROMA_HOT_GATE.toExponential(2)}
  скачок на стыке ${T_LOCUS_MAX} K, Kim et al. против суммы: ${chromaJump.map((d) => d.toExponential(4)).join(' по x, ')} по y
    (порог скачка в §8 — он же, вверх до четырёх знаков: CHROMA_JUMP_X = ${chromaJumpUp[0].toExponential()}, CHROMA_JUMP_Y = ${chromaJumpUp[1].toExponential()})

Готовые к вставке коэффициенты (v = ${T_LOCUS_MAX} K/T), двенадцать знаков после запятой:

${CHROMA_HOT_NAMES.map((n, j) => `const ${n} = [${chromaHotPrinted[j].join(', ')}];`).join('\n')}

Готовый к вставке массив [T, K; x; y]:

const CHROMA_ANCHORS = [
${chromaAnchors.map(([T, x, y]) => `  [${String(T).padStart(9)}, ${x.toFixed(9)}, ${y.toFixed(9)}],`).join('\n')}
];
`);
