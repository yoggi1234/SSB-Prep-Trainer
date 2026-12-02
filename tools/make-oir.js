/*
 * Builds data/oir.json: an original OIR (Officer Intelligence Rating) practice
 * bank for the SSB screening stage. Every question is made here by a rule, so
 * nothing is copied from a book, a coaching site or a past paper, and every
 * answer is worked out by the same code that wrote the question (then checked
 * again by tools/check-oir.js).
 *
 *   node tools/make-oir.js            -> data/oir.json
 *   node tools/make-oir.js --per 60   -> 60 questions of each type
 *
 * Verbal types only for now. Non-verbal (figure series, mirror images,
 * embedded figures) need drawn pictures and come later.
 *
 * Each item: { id, type, q, options: [4 strings], answer: 0-3, explain, level }
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data', 'oir.json');
const argPer = process.argv.indexOf('--per');
const PER = argPer > 0 ? Math.max(5, parseInt(process.argv[argPer + 1], 10) || 40) : 40;

/* ------------------------------------------------------------ helpers */

// A fixed-seed random generator, so the same command always writes the same bank.
let seed = 20261201;
function rnd() {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (list) => list[Math.floor(rnd() * list.length)];
function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const letter = (n) => A[((n % 26) + 26) % 26];
const pos = (ch) => A.indexOf(ch.toUpperCase());

// Four distinct options, the answer among them at a random place.
function options(answer, wrong) {
  const seen = new Set([String(answer)]);
  const out = [];
  for (const w of wrong) {
    const s = String(w);
    if (!seen.has(s) && s !== '' && s !== 'NaN') { seen.add(s); out.push(s); }
    if (out.length === 3) break;
  }
  if (out.length < 3) return null;
  const all = shuffle([String(answer)].concat(out));
  return { options: all, answer: all.indexOf(String(answer)) };
}
function near(n, spread) {
  const out = [];
  for (let d = 1; out.length < 8; d++) {
    out.push(n + d * spread, n - d * spread);
  }
  return shuffle(out).filter((x) => x > 0);
}

/* ------------------------------------------------------------ types */

// 1. Number series: find the next number.
function numberSeries() {
  const kind = pick(['add', 'mul', 'square', 'diff', 'alt', 'addmul']);
  let terms = [];
  let next;
  let explain;
  if (kind === 'add') {
    const a = int(2, 40), d = int(3, 17);
    terms = [0, 1, 2, 3, 4].map((i) => a + i * d);
    next = a + 5 * d;
    explain = 'Each number is ' + d + ' more than the one before.';
  } else if (kind === 'mul') {
    const a = int(1, 6), r = pick([2, 3]);
    terms = [0, 1, 2, 3, 4].map((i) => a * Math.pow(r, i));
    next = a * Math.pow(r, 5);
    explain = 'Each number is ' + r + ' times the one before.';
  } else if (kind === 'square') {
    const s = int(2, 9), plus = pick([0, 1, -1, 2]);
    terms = [0, 1, 2, 3, 4].map((i) => (s + i) * (s + i) + plus);
    next = (s + 5) * (s + 5) + plus;
    explain = 'The numbers are squares (' + s + '², ' + (s + 1) + '², …)' + (plus ? (plus > 0 ? ' plus ' + plus : ' minus ' + -plus) : '') + '.';
  } else if (kind === 'diff') {
    const a = int(1, 20), d = int(1, 5), step = int(1, 3);
    let v = a, g = d;
    terms = [];
    for (let i = 0; i < 5; i++) { terms.push(v); v += g; g += step; }
    next = v;
    explain = 'The gaps grow by ' + step + ' each time (' + d + ', ' + (d + step) + ', ' + (d + 2 * step) + ', …).';
  } else if (kind === 'alt') {
    const a = int(5, 30), b = int(40, 90), d1 = int(2, 6), d2 = int(2, 6);
    terms = [a, b, a + d1, b - d2, a + 2 * d1];
    next = b - 2 * d2;
    explain = 'Two series take turns: ' + a + ', ' + (a + d1) + ', ' + (a + 2 * d1) + ' (add ' + d1 + ') and ' + b + ', ' + (b - d2) + ', … (subtract ' + d2 + ').';
  } else {
    const a = int(1, 5), m = 2, p = int(1, 3);
    let v = a;
    terms = [];
    for (let i = 0; i < 5; i++) { terms.push(v); v = v * m + p; }
    next = v;
    explain = 'Each number is doubled and ' + p + ' is added.';
  }
  const o = options(next, near(next, Math.max(1, Math.round(Math.abs(next) * 0.08)) || 1));
  if (!o) return null;
  return Object.assign({ type: 'number-series', q: 'What comes next? ' + terms.join(', ') + ', ?', explain }, o, { check: { terms, kind } });
}

// 2. Letter series: find the next group.
function letterSeries() {
  const start = int(0, 25), step = pick([1, 2, 3, 4, 5]), len = pick([1, 2]);
  const group = (i) => {
    let s = '';
    for (let k = 0; k < len; k++) s += letter(start + i * step + k * (len === 2 ? int(1, 1) * 7 : 0));
    return s;
  };
  // Two-letter groups: the second letter keeps a fixed distance (7) from the first.
  const terms = [0, 1, 2, 3].map(group);
  const next = group(4);
  const wrong = [group(5), group(3), letter(start + 4 * step + 1) + (len === 2 ? letter(start + 4 * step + 8) : ''),
    letter(start + 4 * step - 1) + (len === 2 ? letter(start + 4 * step + 6) : ''), letter(start + 4 * step + 2) + (len === 2 ? letter(start + 4 * step + 9) : '')];
  const o = options(next, wrong);
  if (!o) return null;
  return Object.assign({ type: 'letter-series', q: 'What comes next? ' + terms.join(', ') + ', ?',
    explain: 'Each step moves ' + step + ' letter' + (step > 1 ? 's' : '') + ' forward in the alphabet' + (len === 2 ? '; the second letter stays 7 after the first' : '') + ' (Z wraps to A).' }, o, { check: { start, step, len } });
}

// 3. Coding-decoding: a letter shift.
const CODE_WORDS = ['ARMY', 'NAVY', 'RANK', 'FLAG', 'DUTY', 'MARCH', 'BRAVE', 'HONOUR', 'TEAM', 'SALUTE', 'CAMP', 'TROOP', 'RIFLE', 'GUARD', 'SHIP', 'PLANE', 'CADET', 'BADGE', 'MEDAL', 'VALOUR', 'RADAR', 'TANK', 'FORT', 'SWORD', 'UNITY', 'TRUST', 'FOCUS', 'COURAGE', 'LEADER', 'SPIRIT'];
const shiftWord = (w, k) => w.split('').map((c) => letter(pos(c) + k)).join('');
function coding() {
  const k = pick([1, 2, 3, -1, -2, 4]);
  const a = pick(CODE_WORDS);
  let b = pick(CODE_WORDS);
  while (b === a) b = pick(CODE_WORDS);
  const answer = shiftWord(b, k);
  const wrong = [shiftWord(b, k + 1), shiftWord(b, k - 1), shiftWord(b, -k), b.split('').reverse().map((c) => letter(pos(c) + k)).join('')];
  const o = options(answer, wrong);
  if (!o) return null;
  return Object.assign({ type: 'coding', q: 'If ' + a + ' is written as ' + shiftWord(a, k) + ', how is ' + b + ' written in that code?',
    explain: 'Each letter moves ' + Math.abs(k) + ' place' + (Math.abs(k) > 1 ? 's' : '') + (k > 0 ? ' forward' : ' back') + ' in the alphabet.' }, o, { check: { a, b, k } });
}

// 4. Odd one out (numbers).
const isPrime = (n) => { if (n < 2) return false; for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; };
function oddOne() {
  const kind = pick(['prime', 'square', 'even', 'multiple']);
  let group = [];
  let odd;
  let explain;
  if (kind === 'prime') {
    const primes = []; for (let n = 11; n < 100; n++) if (isPrime(n)) primes.push(n);
    group = shuffle(primes).slice(0, 3);
    do { odd = int(12, 99); } while (isPrime(odd) || odd % 2 === 0 || odd % 5 === 0);
    explain = 'All the others are prime numbers; ' + odd + ' is not.';
  } else if (kind === 'square') {
    group = shuffle([16, 25, 36, 49, 64, 81, 100, 121, 144]).slice(0, 3);
    do { odd = int(15, 140); } while (Number.isInteger(Math.sqrt(odd)));
    explain = 'All the others are perfect squares; ' + odd + ' is not.';
  } else if (kind === 'even') {
    group = [0, 1, 2].map(() => int(10, 98) * 2);
    odd = int(10, 98) * 2 + 1;
    explain = 'All the others are even; ' + odd + ' is odd.';
  } else {
    const m = pick([3, 7, 9, 11, 13]);
    group = shuffle([2, 3, 4, 5, 6, 7, 8, 9]).slice(0, 3).map((x) => x * m);
    do { odd = int(15, 120); } while (odd % m === 0);
    explain = 'All the others are multiples of ' + m + '; ' + odd + ' is not.';
  }
  if (new Set(group).size < 3 || group.includes(odd)) return null;
  // No second rule may single out another number ("88, 42, 66, 33": 42 is not a
  // multiple of 11, but 33 is the only odd one): such a question has two answers.
  const four = group.concat([odd]);
  const rules = [isPrime, (n) => Number.isInteger(Math.sqrt(n)), (n) => n % 2 === 0].concat([3, 5, 7, 9, 11, 13].map((m) => (n) => n % m === 0));
  const outliers = new Set();
  rules.forEach((r) => {
    const yes = four.filter(r);
    if (yes.length === 3) outliers.add(four.find((n) => !r(n)));
    if (yes.length === 1) outliers.add(yes[0]);
  });
  if (outliers.size !== 1 || !outliers.has(odd)) return null;
  const all = shuffle(four.map(String));
  return { type: 'odd-one-out', q: 'Which number is the odd one out: ' + all.join(', ') + '?', options: all, answer: all.indexOf(String(odd)), explain, check: { kind, odd, group } };
}

// 5. Directions: final distance and direction.
const DIRS = ['North', 'East', 'South', 'West'];
const DV = [[0, 1], [1, 0], [0, -1], [-1, 0]];
function directions() {
  let d = int(0, 3);
  let x = 0, y = 0;
  const steps = [];
  const n = pick([2, 3, 3, 4]);
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const turn = pick(['right', 'left']);
      d = (d + (turn === 'right' ? 1 : 3)) % 4;
      steps.push('turns ' + turn + ' and walks ' + 0);
    }
    const len = int(2, 9);
    x += DV[d][0] * len; y += DV[d][1] * len;
    if (i === 0) steps.push('walks ' + len + ' km ' + DIRS[d]);
    else steps[steps.length - 1] = steps[steps.length - 1].replace(/walks 0$/, 'walks ' + len + ' km');
  }
  const dist = Math.sqrt(x * x + y * y);
  if (!Number.isInteger(dist) || dist === 0) return null;
  const ns = y > 0 ? 'North' : y < 0 ? 'South' : '';
  const ew = x > 0 ? 'East' : x < 0 ? 'West' : '';
  const way = ns && ew ? ns + '-' + ew : ns || ew;
  const answer = dist + ' km ' + way;
  const flip = { North: 'South', South: 'North', East: 'West', West: 'East' };
  const wayFlip = way.split('-').map((w) => flip[w]).join('-');
  const wrong = [dist + ' km ' + wayFlip, (dist + 2) + ' km ' + way, (Math.abs(x) + Math.abs(y)) + ' km ' + way, Math.max(1, dist - 1) + ' km ' + way];
  const o = options(answer, wrong);
  if (!o) return null;
  return Object.assign({ type: 'directions', q: 'Ravi ' + steps.join(', then ') + '. How far is he from his starting point, and in which direction?',
    explain: 'He ends ' + Math.abs(x) + ' km ' + (x >= 0 ? 'East' : 'West') + ' and ' + Math.abs(y) + ' km ' + (y >= 0 ? 'North' : 'South') + ' of the start: √(' + x * x + ' + ' + y * y + ') = ' + dist + ' km.' }, o, { check: { x, y } });
}

// 6. Ranking: position from the other end.
function ranking() {
  const total = int(15, 60);
  const left = int(2, total - 1);
  const right = total - left + 1;
  const kind = pick(['right', 'total']);
  if (kind === 'right') {
    const o = options(right, [right + 1, right - 1, total - left, left]);
    if (!o) return null;
    return Object.assign({ type: 'ranking', q: 'In a row of ' + total + ' cadets, Arjun is ' + left + ord(left) + ' from the left. What is his position from the right?',
      explain: 'Position from right = total − position from left + 1 = ' + total + ' − ' + left + ' + 1 = ' + right + '.' }, o, { check: { total, left, right, kind } });
  }
  const o = options(total, [total + 1, total - 1, left + right]);
  if (!o) return null;
  return Object.assign({ type: 'ranking', q: 'Arjun is ' + left + ord(left) + ' from the left and ' + right + ord(right) + ' from the right in a row of cadets. How many cadets are in the row?',
    explain: 'Total = left + right − 1 = ' + left + ' + ' + right + ' − 1 = ' + total + '.' }, o, { check: { total, left, right, kind } });
}
function ord(n) {
  const s = n % 100;
  if (s >= 11 && s <= 13) return 'th';
  return { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
}

// 7. Alphabet positions.
function alphabet() {
  const from = int(1, 20), k = int(2, 9), dir = pick(['right', 'left']);
  const target = dir === 'right' ? from + k : from - k;
  if (target < 1 || target > 26) return null;
  const answer = A[target - 1];
  const wrong = [A[(target) % 26], A[(target - 2 + 26) % 26], A[(dir === 'right' ? from - k : from + k) - 1] || A[(target + 2) % 26], A[(target + 1) % 26]];
  const o = options(answer, wrong);
  if (!o) return null;
  return Object.assign({ type: 'alphabet', q: 'In the English alphabet, which letter is ' + k + ord(k) + ' to the ' + dir + ' of the ' + from + ord(from) + ' letter from the left?',
    explain: 'The ' + from + ord(from) + ' letter is ' + A[from - 1] + '; ' + k + ' places to the ' + dir + ' is ' + answer + ' (the ' + target + ord(target) + ' letter).' }, o, { check: { from, k, dir, target } });
}

// 8. Clock angle.
function clock() {
  const h = int(1, 12), m = pick([0, 10, 15, 20, 30, 40, 45, 50]);
  let angle = Math.abs(30 * (h % 12) - 5.5 * m);
  if (angle > 180) angle = 360 - angle;
  const fmt = (a) => (Number.isInteger(a) ? String(a) : a.toFixed(1)) + '°';
  const answer = fmt(angle);
  const wrong = [fmt(Math.abs(angle - 30)), fmt(angle + 30), fmt(360 - angle), fmt(Math.abs(30 * (h % 12) - 6 * m) % 360)];
  const o = options(answer, wrong);
  if (!o) return null;
  return Object.assign({ type: 'clock', q: 'What is the smaller angle between the hour and minute hands of a clock at ' + h + ':' + String(m).padStart(2, '0') + '?',
    explain: 'Angle = |30 × hours − 5.5 × minutes| = |30 × ' + (h % 12) + ' − 5.5 × ' + m + '| = ' + fmt(Math.abs(30 * (h % 12) - 5.5 * m)) + (Math.abs(30 * (h % 12) - 5.5 * m) > 180 ? '; the smaller angle is 360° minus that = ' + answer : '') + '.' }, o, { check: { h, m, angle } });
}

// 9. Changed symbols (mathematical operations).
function symbols() {
  const ops = { '+': (a, b) => a + b, '-': (a, b) => a - b, '×': (a, b) => a * b, '÷': (a, b) => a / b };
  const swap = shuffle(['+', '-', '×', '÷']); // '+' stands for swap[0], and so on
  const map = { '+': swap[0], '-': swap[1], '×': swap[2], '÷': swap[3] };
  const b = int(2, 6);
  const a = b * int(2, 9);
  const c = int(2, 9), d = int(1, 9);
  const shown = ['+', '-', '×', '÷'];
  const s1 = pick(shown), s2 = pick(shown.filter((x) => x !== s1));
  // a s1 b s2 c with the real meaning, BODMAS. Both signs used must change
  // meaning, or the question tests nothing.
  const real1 = map[s1], real2 = map[s2];
  if (real1 === s1 || real2 === s2) return null;
  const prec = (op) => (op === '×' || op === '÷' ? 2 : 1);
  let value;
  if (prec(real2) > prec(real1)) value = ops[real1](a, ops[real2](b, c));
  else value = ops[real2](ops[real1](a, b), c);
  if (!Number.isInteger(value)) return null;
  const naive = ops[s2](ops[s1](a, b), c);
  const wrong = [naive, value + d, value - d, value * 2];
  const o = options(value, wrong.filter((x) => Number.isInteger(x)));
  if (!o) return null;
  const rule = shown.map((s) => "'" + s + "' means '" + map[s] + "'").join(', ');
  return Object.assign({ type: 'symbols', q: 'If ' + rule + ', what is ' + a + ' ' + s1 + ' ' + b + ' ' + s2 + ' ' + c + '?',
    explain: 'Replace the signs: ' + a + ' ' + real1 + ' ' + b + ' ' + real2 + ' ' + c + ', then work it out (× and ÷ first) = ' + value + '.' }, o, { check: { a, b, c, s1, s2, map, value } });
}

// 10. Blood relations (one family, fixed facts).
const MALE = ['Arun', 'Vikram', 'Rohit', 'Kabir', 'Manav', 'Dev'];
const FEMALE = ['Meera', 'Anita', 'Pooja', 'Kavya', 'Riya', 'Sana'];
function relations() {
  const kind = pick(['grandfather', 'uncle', 'aunt', 'cousin', 'nephew', 'father-in-law']);
  const m = shuffle(MALE), f = shuffle(FEMALE);
  let q;
  let answer;
  let explain;
  if (kind === 'grandfather') {
    q = m[0] + ' is the father of ' + m[1] + '. ' + m[1] + ' is the father of ' + f[0] + '. How is ' + m[0] + ' related to ' + f[0] + '?';
    answer = 'Grandfather'; explain = m[0] + ' is the father of ' + f[0] + "'s father.";
  } else if (kind === 'uncle') {
    q = m[0] + ' and ' + m[1] + ' are brothers. ' + f[0] + ' is the daughter of ' + m[1] + '. How is ' + m[0] + ' related to ' + f[0] + '?';
    answer = 'Uncle'; explain = m[0] + ' is the brother of ' + f[0] + "'s father.";
  } else if (kind === 'aunt') {
    q = f[0] + ' is the sister of ' + m[0] + '. ' + m[1] + ' is the son of ' + m[0] + '. How is ' + f[0] + ' related to ' + m[1] + '?';
    answer = 'Aunt'; explain = f[0] + ' is the sister of ' + m[1] + "'s father.";
  } else if (kind === 'cousin') {
    q = m[0] + ' and ' + m[1] + ' are brothers. ' + f[0] + ' is the daughter of ' + m[0] + ' and ' + m[2] + ' is the son of ' + m[1] + '. How is ' + f[0] + ' related to ' + m[2] + '?';
    answer = 'Cousin'; explain = 'Their fathers are brothers.';
  } else if (kind === 'nephew') {
    q = f[0] + ' is the sister of ' + m[0] + '. ' + m[1] + ' is the son of ' + m[0] + '. How is ' + m[1] + ' related to ' + f[0] + '?';
    answer = 'Nephew'; explain = m[1] + ' is the son of ' + f[0] + "'s brother.";
  } else {
    q = m[0] + ' is the father of ' + f[0] + '. ' + f[0] + ' is married to ' + m[1] + '. How is ' + m[0] + ' related to ' + m[1] + '?';
    answer = 'Father-in-law'; explain = m[0] + ' is the father of ' + m[1] + "'s wife.";
  }
  const pool = ['Grandfather', 'Uncle', 'Aunt', 'Cousin', 'Nephew', 'Father-in-law', 'Brother', 'Father', 'Son', 'Niece', 'Brother-in-law'];
  const o = options(answer, shuffle(pool.filter((p) => p !== answer)));
  return Object.assign({ type: 'relations', q, explain }, o, { check: { kind } });
}

// 11. Word analogy (common facts, written for this app).
const ANALOGY = [
  ['Doctor', 'Hospital', 'Teacher', 'School'], ['Pilot', 'Aircraft', 'Captain', 'Ship'], ['Soldier', 'Army', 'Sailor', 'Navy'],
  ['Pen', 'Write', 'Knife', 'Cut'], ['Eye', 'See', 'Ear', 'Hear'], ['Bird', 'Nest', 'Bee', 'Hive'], ['Cow', 'Calf', 'Dog', 'Puppy'],
  ['Water', 'Thirst', 'Food', 'Hunger'], ['Book', 'Library', 'Painting', 'Gallery'], ['Wheel', 'Car', 'Wing', 'Aircraft'],
  ['Day', 'Night', 'Summer', 'Winter'], ['Gold', 'Metal', 'Rose', 'Flower'], ['Thermometer', 'Temperature', 'Barometer', 'Pressure'],
  ['Kilogram', 'Mass', 'Metre', 'Length'], ['Lion', 'Roar', 'Elephant', 'Trumpet'], ['Brick', 'Wall', 'Page', 'Book'],
  ['Farmer', 'Crop', 'Tailor', 'Clothes'], ['Rain', 'Umbrella', 'Sun', 'Sunglasses'], ['Fish', 'Water', 'Camel', 'Desert'],
  ['General', 'Army', 'Admiral', 'Navy'], ['Seed', 'Tree', 'Egg', 'Bird'], ['Coal', 'Mine', 'Water', 'Well'],
  ['Map', 'Route', 'Compass', 'Direction'], ['Helmet', 'Head', 'Glove', 'Hand'], ['Court', 'Judge', 'Parliament', 'Speaker'],
  ['Cricket', 'Bat', 'Hockey', 'Stick'], ['Ink', 'Pen', 'Graphite', 'Pencil'], ['Hour', 'Day', 'Month', 'Year'],
  ['Clock', 'Time', 'Scale', 'Length'], ['Ship', 'Harbour', 'Aircraft', 'Hangar']
];
let anIdx = 0;
function analogy() {
  const row = ANALOGY[anIdx++ % ANALOGY.length];
  const others = shuffle(ANALOGY.filter((r) => r !== row)).map((r) => pick([r[0], r[1], r[2], r[3]]));
  const o = options(row[3], others.filter((w) => w !== row[2]));
  if (!o) return null;
  return Object.assign({ type: 'analogy', q: row[0] + ' : ' + row[1] + ' :: ' + row[2] + ' : ?',
    explain: 'The second word relates to the first in the same way: ' + row[0] + ' → ' + row[1] + ', so ' + row[2] + ' → ' + row[3] + '.' }, o, { check: { row } });
}

/* ------------------------------------------------------------ build */

const MAKERS = [numberSeries, letterSeries, coding, oddOne, directions, ranking, alphabet, clock, symbols, relations, analogy];
const items = [];
const seen = new Set();
for (const make of MAKERS) {
  let made = 0;
  let tries = 0;
  const per = make === analogy ? Math.min(PER, ANALOGY.length) : PER;
  while (made < per && tries < per * 60) {
    tries++;
    const it = make();
    if (!it || seen.has(it.q)) continue;
    seen.add(it.q);
    made++;
    const level = it.type === 'symbols' || it.type === 'directions' || it.type === 'clock' ? 'medium' : 'easy';
    items.push({ id: it.type + '-' + String(made).padStart(3, '0'), type: it.type, level, q: it.q, options: it.options, answer: it.answer, explain: it.explain, check: it.check });
  }
}
const bank = {
  format: 1,
  made: 'tools/make-oir.js (original, rule-made; all but the hand-written analogies solved again by tools/check-oir.js)',
  test: { questions: 40, minutes: 30, note: 'A real OIR paper is two tests of verbal and non-verbal questions; practise at about 40 questions in 30 minutes.' },
  items
};
fs.writeFileSync(OUT, JSON.stringify(bank, null, 1) + '\n', 'utf8');
const byType = {};
items.forEach((i) => { byType[i.type] = (byType[i.type] || 0) + 1; });
console.log('oir.json:', items.length, 'questions', byType);
