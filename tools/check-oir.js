/*
 * Checks data/oir.json on its own: every question except the analogies is
 * solved again from its text alone (not from the generator's working), and must
 * have four different options with the solved answer at the marked place.
 * Analogies are written by hand and NOT checked here: a person must read them.
 * It knows a few rules per type, so a question may still have a second answer
 * by a rule that is not in this file.
 *
 *   node tools/check-oir.js        exit 1 on any problem
 */
'use strict';

const fs = require('fs');
const path = require('path');

const bank = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'oir.json'), 'utf8'));
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const problems = [];
const nums = (s) => (s.match(/-?\d+(\.\d+)?/g) || []).map(Number);
// "What comes next? 4, 9, 16, ?" -> [4, 9, 16]
const seriesOf = (q) => nums(q.replace(/^What comes next\?\s*/, '').replace(/,\s*\?\s*$/, ''));
const isPrime = (n) => { if (n < 2) return false; for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; };

// The next term if the series follows one simple rule, else null.
function nextOf(t) {
  const d = t.slice(1).map((x, i) => x - t[i]);
  if (d.every((x) => x === d[0])) return t[t.length - 1] + d[0];
  if (t.every((x) => x !== 0)) {
    const r = t[1] / t[0];
    if (t.slice(1).every((x, i) => x === t[i] * r)) return t[t.length - 1] * r;
  }
  const dd = d.slice(1).map((x, i) => x - d[i]);
  if (dd.every((x) => x === dd[0])) return t[t.length - 1] + d[d.length - 1] + dd[0];
  const ev = t.filter((_, i) => i % 2 === 0), od = t.filter((_, i) => i % 2 === 1);
  const step = (s) => (s.length > 1 && s.slice(1).every((x, i) => x - s[i] === s[1] - s[0]) ? s[1] - s[0] : null);
  if (step(ev) !== null && step(od) !== null) return t.length % 2 === 0 ? ev[ev.length - 1] + step(ev) : od[od.length - 1] + step(od);
  const p = t[1] - 2 * t[0];
  if (t.slice(1).every((x, i) => x === 2 * t[i] + p)) return 2 * t[t.length - 1] + p;
  return null;
}

function solve(it) {
  const q = it.q;
  switch (it.type) {
    case 'number-series': {
      const n = nextOf(seriesOf(q));
      return n === null ? null : String(n);
    }
    case 'letter-series': {
      const groups = q.replace(/^What comes next\? /, '').split(', ').slice(0, -1);
      const step = (A.indexOf(groups[1][0]) - A.indexOf(groups[0][0]) + 26) % 26;
      return groups[0].split('').map((c, k) => A[(A.indexOf(groups[groups.length - 1][k]) + step) % 26]).join('');
    }
    case 'coding': {
      const m = /^If (\w+) is written as (\w+), how is (\w+) written/.exec(q);
      const k = (A.indexOf(m[2][0]) - A.indexOf(m[1][0]) + 26) % 26;
      if (!m[1].split('').every((c, i) => (A.indexOf(m[2][i]) - A.indexOf(c) + 26) % 26 === k)) return null;
      return m[3].split('').map((c) => A[(A.indexOf(c) + k) % 26]).join('');
    }
    case 'odd-one-out': {
      const o = it.options.map(Number);
      const tests = [isPrime, (n) => Number.isInteger(Math.sqrt(n)), (n) => n % 2 === 0].concat([3, 7, 9, 11, 13].map((m) => (n) => n % m === 0));
      for (const t of tests) {
        const fails = o.filter((n) => !t(n));
        if (fails.length === 1) return String(fails[0]);
      }
      return null;
    }
    case 'directions': {
      const dirs = { North: [0, 1], East: [1, 0], South: [0, -1], West: [-1, 0] };
      const order = ['North', 'East', 'South', 'West'];
      let d = order.indexOf(/walks \d+ km (\w+)/.exec(q)[1]);
      let x = 0, y = 0;
      const parts = q.replace(/\. How far.*$/, '').split(', then ');
      parts.forEach((p, i) => {
        if (i > 0) d = (d + (/turns right/.test(p) ? 1 : 3)) % 4;
        const len = Number(/walks (\d+) km/.exec(p)[1]);
        x += dirs[order[d]][0] * len; y += dirs[order[d]][1] * len;
      });
      const dist = Math.sqrt(x * x + y * y);
      const way = [y > 0 ? 'North' : y < 0 ? 'South' : '', x > 0 ? 'East' : x < 0 ? 'West' : ''].filter(Boolean).join('-');
      return dist + ' km ' + way;
    }
    case 'ranking': {
      const n = nums(q);
      if (/position from the right/.test(q)) return String(n[0] - n[1] + 1);
      return String(n[0] + n[1] - 1);
    }
    case 'alphabet': {
      const n = nums(q);
      const to = /to the right/.test(q) ? n[1] + n[0] : n[1] - n[0];
      return A[to - 1];
    }
    case 'clock': {
      const m = /at (\d+):(\d+)/.exec(q);
      let a = Math.abs(30 * (Number(m[1]) % 12) - 5.5 * Number(m[2]));
      if (a > 180) a = 360 - a;
      return (Number.isInteger(a) ? String(a) : a.toFixed(1)) + '°';
    }
    case 'symbols': {
      const map = {};
      q.replace(/'(.)' means '(.)'/g, (_, a, b) => { map[a] = b; return ''; });
      const e = /what is (\d+) (.) (\d+) (.) (\d+)\?/.exec(q);
      const js = (s) => ({ '+': '+', '-': '-', '×': '*', '÷': '/' }[map[s]]);
      // eslint-disable-next-line no-new-func
      const v = Function('return ' + e[1] + js(e[2]) + e[3] + js(e[4]) + e[5])();
      return Number.isInteger(v) ? String(v) : null;
    }
    case 'relations': {
      if (/is the father of .+\. .+ is the father of/.test(q)) return 'Grandfather';
      if (/are brothers\. .+ is the daughter of .+ and .+ is the son of/.test(q)) return 'Cousin';
      if (/are brothers\./.test(q)) return 'Uncle';
      if (/is married to/.test(q)) return 'Father-in-law';
      const m = /How is (\w+) related to (\w+)\?/.exec(q);
      const sister = /^(\w+) is the sister of/.exec(q)[1];
      return m[1] === sister ? 'Aunt' : 'Nephew';
    }
    case 'analogy':
      return it.options[it.answer]; // written by hand: checked by reading
    default:
      return null;
  }
}

const byType = {};
for (const it of bank.items) {
  byType[it.type] = (byType[it.type] || 0) + 1;
  const where = it.id + ': ' + it.q;
  if (!Array.isArray(it.options) || it.options.length !== 4 || new Set(it.options).size !== 4) { problems.push(where + ' -> options not 4 different'); continue; }
  if (!(it.answer >= 0 && it.answer < 4)) { problems.push(where + ' -> bad answer index'); continue; }
  if (!it.explain || it.explain.length < 15) problems.push(where + ' -> no explanation');
  let got;
  try { got = solve(it); } catch (err) { problems.push(where + ' -> could not solve: ' + err.message); continue; }
  if (got === null || got === undefined) { problems.push(where + ' -> no unique rule found'); continue; }
  if (it.options[it.answer] !== got) problems.push(where + ' -> marked ' + it.options[it.answer] + ', solved ' + got);
  if (it.options.filter((o) => o === got).length !== 1) problems.push(where + ' -> the solved answer is not exactly one option');
  if (it.type === 'number-series') {
    // No wrong option may also fit the series.
    const t = seriesOf(it.q);
    it.options.forEach((o, i) => { if (i !== it.answer && nextOf(t) === Number(o)) problems.push(where + ' -> two options fit'); });
  }
}
console.log('checked', bank.items.length, 'questions', byType);
if (problems.length) {
  console.log(problems.length + ' problem(s):');
  problems.slice(0, 40).forEach((p) => console.log('  ' + p));
  process.exit(1);
}
const unread = byType.analogy || 0;
console.log((bank.items.length - unread) + ' answers solved again and matched; ' + unread + ' analogies not checked (a person must read them)');
