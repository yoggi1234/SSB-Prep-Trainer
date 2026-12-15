/*
 * The phone's tips and news notifications, as pure functions.
 *
 * Everything here is text and time arithmetic with no device underneath, so the
 * same file runs in the page (window.SSB_NOTIFY), on the phone and in the
 * desktop smoke suite (require() from src/main.js), and the smoke can prove the
 * lines and the schedule without a phone. The phone bridge (mobile/notify.js)
 * only hands the plan to the notification plugin.
 *
 *   watLine(word, hint)        a 4-8 word line with the WAT word in CAPITALS,
 *                              cut from one of its model sentences, or ''
 *   newsLine(title, words)     a 5-8 word piece of a headline holding a WAT
 *                              word (in CAPITALS), or null
 *   slots(now, settings, h)    the send times of the next h hours
 *   plan(input)                the WAT + News notifications for those times
 *
 * Settings: { wat, news, updates, freq: 'hourly'|'2h'|'4x'|'daily',
 *             from: 'HH:MM', to: 'HH:MM' (active hours), dailyAt: 'HH:MM',
 *             sections: [news section keys, 'state' = the profile's state] }
 */
(function (root) {
  'use strict';

  var MIN_WORDS = 5;
  var MAX_WORDS = 8;
  // WAT model sentences follow the 4-7 word rule (2026-12-15), so a whole
  // 4-word sentence is a good WAT line; news lines keep the 5-word floor.
  var WAT_MIN_WORDS = 4;
  var HOUR = 3600 * 1000;

  /* ---------------------------------------------------------------- words */

  // A line may not end on one of these: it would stop mid-meaning
  // ("... is the first step towards"). Object pronouns may end one ("fight it").
  var NO_END = ' a an the to of and or but so nor yet for with in on at by from into onto as than that which who whom whose ' +
    'his her their its our my your is are was were be been being has have had will would can could should shall may ' +
    'might must do does did not no very more most this these those every each any some when while if because before ' +
    'after until without about over under through towards toward across against between among upon he she they we i ' +
    'also just only even both either neither such own same ';
  // A cut-down line may not open on these (a dangling joint or a dependent clause).
  var NO_START = ' and or but so nor yet then of to for with in on at by from as than that which who whom whose because ' +
    'while when if although though since until unless whereas ';
  // A clause that starts with one of these depends on another; it is not a line by itself.
  var SUBORDINATE = ' because while when if although though since until unless whereas as after before ';
  // Joints a sentence may be cut at: the phrase that follows is an extra that
  // can go without breaking what came before ("... the first step | towards a
  // better life"). Not "into", "from", "by" or "to": "turned X into Y",
  // "replaced by" and "a way to" lose their meaning when cut there.
  var CUT_BEFORE = ' with towards toward for in on at during after before through across without under over ' +
    'near beside beyond despite against around until while because and but so ';
  var JOINERS = ' and but so yet or then ';
  // WAT words that are too plain to carry a headline ("next week", "from Delhi",
  // "new rules"): a news line is never built on them.
  var NEWS_SKIP = ' all down each far from just must near new news next off once over will you yes done give take make ' +
    'keep know need feel time day end last call line run move type size area city home man son word work way live read ' +
    'best big good bad old fine fit lead plan play talk wait walk say set high top first united general today week ' +
    'month year years days ';
  // WAT words that are in half of all headlines: used only when a headline
  // holds no other ("PRIZE given to Olympic winners", not "GOVERNMENT announces ...").
  var NEWS_PLAIN = ' government india indian minister police court state country nation people world public party ' +
    'report chief leader team international national global army navy defence military force forces ' +
    'air force war security ';

  function has(list, w) {
    return list.indexOf(' ' + String(w || '').toLowerCase() + ' ') >= 0;
  }

  // The letters of a token without the quotes and punctuation around it
  // ("‘India’s" -> "india's", "fire." -> "fire").
  function bare(tok) {
    return String(tok || '').toLowerCase().replace(/[’‘]/g, "'").replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
  }

  // Does this token spell the word or a plain inflection of it?
  // escape -> escapes, escaped, escaping; win -> winning; duty -> duties.
  function inflects(tok, word) {
    var t = bare(tok);
    var w = String(word || '').toLowerCase();
    if (!t || !w) return false;
    if (t === w) return true;
    var sufA = ['s', 'es', 'ed', 'd', 'ing', 'er', 'ers', 'ly', 'y', 'ness', 'ment', 'ments', 'ful', "'s"];
    var i;
    for (i = 0; i < sufA.length; i++) if (t === w + sufA[i]) return true;
    if (/e$/.test(w)) {
      var stem = w.slice(0, -1);
      var sufE = ['ing', 'ed', 'er', 'ers', 'ion', 'ions'];
      for (i = 0; i < sufE.length; i++) if (t === stem + sufE[i]) return true;
    }
    if (/[^aeiou]y$/.test(w)) {
      var stemY = w.slice(0, -1);
      var sufY = ['ies', 'ied', 'ier', 'iest', 'ily', 'iness'];
      for (i = 0; i < sufY.length; i++) if (t === stemY + sufY[i]) return true;
    }
    // Doubled last consonant: win -> winning, plan -> planned.
    if (/[^aeiou][aeiou][bdgklmnprt]$/.test(w)) {
      var dbl = w + w.slice(-1);
      if (t === dbl + 'ing' || t === dbl + 'ed' || t === dbl + 'er' || t === dbl + 'ers') return true;
    }
    return false;
  }

  // Where the word (one word or a phrase like "air force") sits in the tokens:
  // [start, end) or null. The exact spelling is looked for first, so "unit"
  // finds "unit" and not "United" earlier in the sentence. In a phrase only the
  // last word may be inflected ("coast guards").
  function locate(tokens, word) {
    var parts = String(word || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!parts.length) return null;
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i + parts.length <= tokens.length; i++) {
        var ok = true;
        for (var k = 0; k < parts.length && ok; k++) {
          var last = k === parts.length - 1;
          ok = pass === 0 || !last ? bare(tokens[i + k]) === parts[k] : inflects(tokens[i + k], parts[k]);
        }
        if (ok) return [i, i + parts.length];
      }
    }
    return null;
  }

  function tidy(tokens) {
    // Quotes are dropped at the edges of a token; an apostrophe inside a word stays.
    // ("‘Nuclear" -> "Nuclear", "safer’:" -> "safer:").
    var out = tokens.map(function (t) {
      return String(t).replace(/^[‘“"']+/, '').replace(/[’”"']+([.,;:!?]*)$/, '$1');
    }).filter(Boolean);
    if (!out.length) return '';
    out[out.length - 1] = out[out.length - 1].replace(/[.,;:!?\-–—|’”"']+$/, '');
    out[0] = out[0].replace(/^[\-–—|:,;]+/, '');
    var text = out.join(' ').replace(/\s+/g, ' ').trim();
    // A cut-down line starts with a capital, as a sentence does.
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function wordCount(text) {
    return String(text || '').split(/\s+/).filter(Boolean).length;
  }

  // tokens[s..e) as a line, with the word's tokens [ws, we) in capitals.
  function mark(tokens, s, e, ws, we) {
    var part = tokens.slice(s, e).map(function (t, k) {
      return s + k >= ws && s + k < we ? String(t).toUpperCase() : t;
    });
    return tidy(part);
  }

  /* ------------------------------------------------------------ WAT lines */

  // Ranges [s, e) of a sentence's tokens: clauses, split after a , ; : or a
  // dash, and before a joining "and/but/so".
  function clauses(tokens) {
    var out = [];
    var s = 0;
    for (var i = 0; i < tokens.length; i++) {
      var endHere = /[,;:]$/.test(tokens[i]) || /^[-–—]+$/.test(tokens[i]);
      var joinNext = i + 1 < tokens.length && has(JOINERS, bare(tokens[i + 1]));
      if (endHere || joinNext) {
        out.push([s, i + 1]);
        s = i + 1;
      }
    }
    if (s < tokens.length) out.push([s, tokens.length]);
    return out;
  }

  function okEnd(tokens, e) {
    return e > 0 && !has(NO_END, bare(tokens[e - 1]));
  }

  // One model sentence -> { text, quality } or null. Quality, best first:
  //   3    the whole sentence
  //   2.5  whole clauses from the start of the sentence
  //   2.2  whole clauses after a comma (a clause of its own)
  //   2    the start of the sentence with a trailing phrase dropped
  //   1.5  a clause after "and/but" (its subject is in the clause before)
  //   1    a later clause with a trailing phrase dropped
  function fromSentence(sentence, word, minWhole) {
    var tokens = String(sentence || '').replace(/[.!?]+\s*$/, '').trim().split(/\s+/).filter(Boolean);
    var hit = locate(tokens, word);
    if (!hit) return null;
    var ws = hit[0];
    var we = hit[1];
    var n = tokens.length;
    if (n >= (minWhole || MIN_WORDS) && n <= MAX_WORDS && okEnd(tokens, n)) return { text: mark(tokens, 0, n, ws, we), quality: 3 };

    var best = null;
    var offer = function (s, e, q) {
      if (!best || q > best.q || (q === best.q && e - s > best.e - best.s)) best = { s: s, e: e, q: q };
    };
    // A leading "and/but/so" is dropped; a dependent clause cannot open a line.
    var opening = function (s) {
      var joined = false;
      while (s < ws && has(JOINERS, bare(tokens[s]))) { s++; joined = true; }
      if (s !== ws && (has(SUBORDINATE, bare(tokens[s])) || has(NO_START, bare(tokens[s])))) return null;
      return { s: s, joined: joined };
    };

    // Whole clauses around the word, as many as fit in eight words.
    var cl = clauses(tokens);
    var ca = 0;
    var cb = 0;
    cl.forEach(function (c, k) {
      if (ws >= c[0] && ws < c[1]) ca = k;
      if (we - 1 >= c[0] && we - 1 < c[1]) cb = k;
    });
    for (var a = 0; a <= ca; a++) {
      for (var b = cb; b < cl.length; b++) {
        var op = opening(cl[a][0]);
        var e = cl[b][1];
        if (!op) continue;
        var len = e - op.s;
        if (len < MIN_WORDS || len > MAX_WORDS || !okEnd(tokens, e)) continue;
        offer(op.s, e, op.s === 0 ? 2.5 : op.joined ? 1.5 : 2.2);
      }
    }

    // Drop a trailing phrase: cut before "towards / with / for / and ..." after
    // the word, keeping the start of the clause that holds it.
    var start = opening(cl[ca][0]);
    if (start) {
      for (var c = we; c < n; c++) {
        var size = c - start.s;
        if (has(CUT_BEFORE, bare(tokens[c])) && size >= MIN_WORDS && size <= MAX_WORDS && okEnd(tokens, c)) {
          offer(start.s, c, start.s === 0 ? 2 : 1);
        }
      }
    }
    return best ? { text: mark(tokens, best.s, best.e, ws, we), quality: best.q } : null;
  }

  // The best line for a word from its model sentences, or '' when none can be
  // cut cleanly (that word is then left out of the notifications).
  var STYLES = ['positive', 'leadership', 'natural', 'general'];
  function watLine(word, hint) {
    if (!word || !hint) return '';
    var best = null;
    STYLES.forEach(function (st, k) {
      var got = fromSentence(hint[st], word, WAT_MIN_WORDS);
      if (!got) return;
      var n = wordCount(got.text);
      if (n < WAT_MIN_WORDS || n > MAX_WORDS) return;
      var score = got.quality * 10 - k;
      if (!best || score > best.score) best = { text: got.text, score: score };
    });
    return best ? best.text : '';
  }

  /* ----------------------------------------------------------- news lines */

  // Google News titles end in " - Publisher"; the board usually splits it off
  // already, but a title kept from elsewhere may still carry it.
  function stripSource(title) {
    var t = String(title || '').replace(/\s+/g, ' ').trim();
    var m = /^(.{20,}?)\s+[-–—|]\s+[^-–—|]{2,60}$/.exec(t);
    return m ? m[1].trim() : t;
  }

  var SEP_TOKEN = /^[-–—|:]+$/;
  var MONTHS = ' jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august ' +
    'september october november december ';
  // A long headline is cut before a phrase that only adds detail ("Indian AIR
  // FORCE jets fly past | at Republic Day parade rehearsal"), never in the
  // middle of what happened.
  var NEWS_CUT = CUT_BEFORE + ' as amid ahead from via says said ';
  // Names that hold a WAT word but are not about it ("UNITED Nations", "Press
  // INFORMATION Bureau", "Western Air COMMAND"): the pair around the word.
  var NEWS_NAMES = ' united nations|united states|united kingdom|united arab|general assembly|secretary general|' +
    'attorney general|director general|solicitor general|world bank|world cup|world health|world economic|world trade|' +
    'press information|information bureau|public health|human rights|high court|supreme court|security council|' +
    'prime minister|chief minister|home minister|air command|naval command|western command|eastern command|' +
    'northern command|southern command|central command|training command|air chief|chief marshal|vice chief|' +
    'test course|flying course|staff college|defence college|war college|national defence|good friday|new year|' +
    'independence day|republic day|army day|navy day|force day|police station|force station|force academy ';

  // A news line may not end on these either ("Index RISES to 536.85, up").
  var NEWS_NO_END = ' up out off says said vs v ';
  // Headlines about sexual violence or gore are never sent to a phone as a tip.
  // Whole words only: "grapes", "stability" and "governing bodies" stay.
  var NEWS_AVOID = /\b(rap(e|ed|es|ist|ists)|molest\w*|sexual\w*|sex|porn\w*|nude|strangl\w*|stab(bed|bing|s)|behead\w*|lynch\w*|corpses?|bodies (found|recovered)|suicide|murder\w*|acid attack)\b/i;

  function capital(tok) {
    return /^[‘“"'(]?[A-Z]/.test(String(tok || ''));
  }
  function isNum(tok) {
    return /\d/.test(String(tok || ''));
  }
  function isMonth(tok) {
    return has(MONTHS, bare(tok));
  }

  // The parts of a headline: "Military Digest | When Nehru ..." or "Operation
  // Sindoor: Forging One Force" has two. [start, end) each, separators left out.
  function headParts(tokens) {
    var out = [];
    var s = 0;
    for (var i = 0; i < tokens.length; i++) {
      if (SEP_TOKEN.test(tokens[i])) {
        if (i > s) out.push([s, i]);
        s = i + 1;
      } else if (/[:;|?]['’”"]?$/.test(tokens[i])) {
        out.push([s, i + 1]);
        s = i + 1;
      }
    }
    if (s < tokens.length) out.push([s, tokens.length]);
    return out;
  }

  // Can tokens[s..e) stand as a line? 5-8 words, mostly words (not a score,
  // a date or a price list), not cut at a "..." the feed added, and not
  // ending on "the", a number or a month ("World Press FREEDOM Day 3",
  // "MATCH 93, 24 Jan 2027").
  function newsOk(tokens, s, e) {
    var real = 0;
    var nums = 0;
    var words = 0;
    for (var i = s; i < e; i++) {
      var t = tokens[i];
      if (SEP_TOKEN.test(t)) continue;
      if (/\.\.\.|…/.test(t)) return false;
      real++;
      // A fixture ("India vs Sri Lanka, 1st ODI") is a score card, not news.
      if (/^(vs|v)$/.test(bare(t))) return false;
      if (isNum(t)) {
        nums++;
        if (isMonth(tokens[i - 1]) || isMonth(tokens[i + 1])) return false;
      } else if (/[a-z]{2,}/i.test(bare(t))) words++;
    }
    var last = tokens[e - 1];
    if (real < MIN_WORDS || real > MAX_WORDS) return false;
    if (nums > 2 || words < 4 || words < real - 2) return false;
    // Not cut inside a quoted name ("World Rugby's 'Rugby for All Award'").
    var opens = 0;
    var closes = 0;
    for (var q = s; q < e; q++) {
      if (/^['‘“"]/.test(tokens[q])) opens++;
      if (/['’”"][.,;:!?]*$/.test(tokens[q])) closes++;
    }
    if (opens > closes) return false;
    return !isNum(last) && !isMonth(last) && !has(NO_END, bare(last)) && !has(NEWS_NO_END, bare(last));
  }

  var NAME_SET = Object.create(null);
  NEWS_NAMES.split('|').forEach(function (p) {
    p = p.trim();
    if (p) NAME_SET[p] = 1;
  });

  // Is the word at [ws, we) part of a name rather than news about it?
  function inName(tokens, ws, we, single, sentenceCase, partStart) {
    var first = bare(tokens[ws]);
    var last = bare(tokens[we - 1]);
    var before = bare(tokens[ws - 1]);
    var after = bare(tokens[we]);
    var after2 = bare(tokens[we + 1]);
    if (before && NAME_SET[before + ' ' + first]) return true;
    if (after && (NAME_SET[last + ' ' + after] || NAME_SET[last + ' ' + after.replace(/s$/, '')])) return true;
    if (after && after2 && NAME_SET[last + ' ' + after + ' ' + after2]) return true;
    // In a sentence-case headline a capital in mid-sentence marks a name
    // ("Press Information Bureau"). Phrases ("Air Force") are names already.
    return single && sentenceCase && ws !== partStart && capital(tokens[ws]);
  }

  // A 5-8 word piece of one headline holding a WAT word, the word in CAPITALS.
  // The piece always starts where the headline (or one of its parts) starts,
  // so who did it stays in ("United Nations ACCUSES Israel of war crimes", not
  // "ACCUSES Israel of war crimes in Lebanon"), and it ends where the part ends
  // or before a phrase that only adds detail. A headline with no such piece
  // gives null: no News line beats a broken one.
  // words: an array of WAT words (phrases allowed). Plain words ("next", "new")
  // are never used; common ones ("government", "army") only when no other fits.
  function newsLine(title, words) {
    var clean = stripSource(title);
    var tokens = clean.split(/\s+/).filter(Boolean);
    if (tokens.length < MIN_WORDS || NEWS_AVOID.test(clean)) return null;
    // A headline in capitals (a press release) has no word to mark.
    var lettered = tokens.filter(function (t) { return /[a-z]{2,}/i.test(t); });
    var shouting = lettered.filter(function (t) { return t === t.toUpperCase(); }).length;
    if (!lettered.length || shouting > lettered.length * 0.6) return null;
    var caps = tokens.filter(capital).length;
    var sentenceCase = caps <= tokens.length * 0.6;
    var parts = headParts(tokens);
    var realAll = tokens.filter(function (t) { return !SEP_TOKEN.test(t); }).length;

    var seen = Object.create(null);
    var best = null;
    (words || []).forEach(function (w) {
      var key = String(w || '').trim().toLowerCase();
      if (!key || seen[key] || key.length < 3 || has(NEWS_SKIP, key)) return;
      seen[key] = 1;
      var hit = locate(tokens, key);
      if (!hit) return;
      var ws = hit[0];
      var we = hit[1];
      var part = parts.filter(function (p) { return ws >= p[0] && ws < p[1]; })[0];
      if (!part || we > part[1]) return;
      if (inName(tokens, ws, we, key.indexOf(' ') < 0, sentenceCase, part[0])) return;
      var bonus = (has(NEWS_PLAIN, key) ? -3 : 0) + key.length * 0.05;
      var offer = function (s, e, score) {
        if (!newsOk(tokens, s, e)) return;
        score += bonus + (e - s) * 0.1;
        if (!best || score > best.score) best = { s: s, e: e, ws: ws, we: we, word: key, score: score };
      };
      // A short headline whole, across its "Label: headline" break; not
      // across " - " or " | ", which join a page title to a site name
      // ("Know the PM - PM India").
      if (realAll === tokens.length && realAll >= MIN_WORDS && realAll <= MAX_WORDS) offer(0, tokens.length, 6);
      // A part that does not open with a capital continues the one before
      // ("...; cites drone strikes on rescuers"): it has no subject.
      var s = part[0];
      if (s !== 0 && !capital(tokens[s]) && !isNum(tokens[s])) return;
      for (var e = we; e <= Math.min(part[1], s + MAX_WORDS); e++) {
        var atEnd = e === part[1];
        var comma = !atEnd && /,$/.test(tokens[e - 1]);
        var cut = !atEnd && !comma && has(NEWS_CUT, bare(tokens[e]));
        // "... for a sustainable | and peaceful future" stops inside a name
        // for something: not before "and/or" right after "a/the X".
        if (cut && has(JOINERS, bare(tokens[e])) && has(' a an the ', bare(tokens[e - 2]))) cut = false;
        if (!atEnd && !comma && !cut) continue;
        var inner = 0;
        for (var k = s; k < e - 1; k++) if (/,$/.test(tokens[k])) inner++;
        offer(s, e, (s === 0 ? 2 : 1) + (atEnd ? 3 : 0) + (comma ? 1 : 0) - inner * 0.5);
      }
    });
    if (!best) return null;
    var piece = [];
    var ws = -1;
    var we = -1;
    for (var i = best.s; i < best.e; i++) {
      if (SEP_TOKEN.test(tokens[i])) continue;
      if (i === best.ws) ws = piece.length;
      piece.push(tokens[i]);
      if (i === best.we - 1) we = piece.length;
    }
    var text = mark(piece, 0, piece.length, ws, we);
    // A question stays a question.
    if (/\?['’”"]?$/.test(tokens[best.e - 1])) text += '?';
    var count = wordCount(text);
    if (count < MIN_WORDS || count > MAX_WORDS) return null;
    return { text: text, word: best.word, title: clean };
  }

  /* ------------------------------------------------------------- schedule */

  var DEFAULTS = { wat: true, news: true, updates: true, freq: 'hourly', from: '07:00', to: '22:00', dailyAt: '08:00', sections: null };

  function settings(s) {
    var o = {};
    var k;
    for (k in DEFAULTS) o[k] = DEFAULTS[k];
    for (k in s || {}) if (s[k] !== undefined && s[k] !== null) o[k] = s[k];
    if (['hourly', '2h', '4x', 'daily'].indexOf(o.freq) < 0) o.freq = 'hourly';
    ['from', 'to', 'dailyAt'].forEach(function (key) { if (minutes(o[key]) < 0) o[key] = DEFAULTS[key]; });
    return o;
  }

  // 'HH:MM' -> minutes after midnight, or -1.
  function minutes(hhmm) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
    if (!m) return -1;
    var h = +m[1];
    var mi = +m[2];
    return h < 24 && mi < 60 ? h * 60 + mi : -1;
  }

  // Inside the active hours? from == to means all day; from > to runs past midnight.
  function active(ms, set) {
    var o = settings(set);
    var from = minutes(o.from);
    var to = minutes(o.to);
    if (from === to) return true;
    var d = new Date(ms);
    var m = d.getHours() * 60 + d.getMinutes();
    return from < to ? m >= from && m < to : m >= from || m < to;
  }

  function at(day, mins) {
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, mins, 0, 0).getTime();
  }

  // The send times in (now, now + hours]: every hour or every two hours from
  // the start of the active hours, four spread evenly through them, or once a
  // day at dailyAt. Nothing outside the active hours, ever (a daily time
  // outside them sends nothing; Settings says so).
  function slots(now, set, hours) {
    var o = settings(set);
    var span = (hours || 48) * HOUR;
    var from = minutes(o.from);
    var to = minutes(o.to);
    var len = (to - from + 1440) % 1440 || 1440;
    var out = [];
    var base = new Date(now);
    for (var d = -1; d <= Math.ceil(span / (24 * HOUR)) + 1; d++) {
      var day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + d);
      var times = [];
      if (o.freq === 'daily') times.push(at(day, minutes(o.dailyAt)));
      else if (o.freq === '4x') {
        for (var q = 0; q < 4; q++) times.push(at(day, from + Math.round(((q + 0.5) * len) / 4 / 15) * 15));
      } else {
        var step = o.freq === '2h' ? 120 : 60;
        for (var m = 0; m < len; m += step) times.push(at(day, from + m));
      }
      times.forEach(function (t) {
        if (t > now + 30 * 1000 && t <= now + span && active(t, o) && out.indexOf(t) < 0) out.push(t);
      });
    }
    return out.sort(function (a, b) { return a - b; });
  }

  // The latest send time at or before now (within the last day), for "WAT of
  // the hour"; with none, the start of the current hour.
  function lastSlot(now, set) {
    var list = slots(now - 26 * HOUR, set, 26).filter(function (t) { return t <= now; });
    if (list.length) return list[list.length - 1];
    var d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()).getTime();
  }

  // The send times of one day for these settings, as minutes after midnight
  // (a window past midnight wraps), sorted.
  function dayMinutes(o) {
    var from = minutes(o.from);
    var to = minutes(o.to);
    var len = (to - from + 1440) % 1440 || 1440;
    var list = [];
    if (o.freq === 'daily') list.push(minutes(o.dailyAt));
    else if (o.freq === '4x') {
      for (var q = 0; q < 4; q++) list.push(from + Math.round(((q + 0.5) * len) / 4 / 15) * 15);
    } else {
      var step = o.freq === '2h' ? 120 : 60;
      for (var m = 0; m < len; m += step) list.push(from + m);
    }
    var seen = Object.create(null);
    return list.map(function (x) { return x % 1440; })
      .filter(function (x) { return seen[x] ? false : (seen[x] = 1); })
      .sort(function (a, b) { return a - b; });
  }

  // The number of a send time in the endless run of this schedule's send
  // times: consecutive slots get consecutive numbers, across nights too. The
  // old count of quarter-hours moved in steps of 4 for hourly slots, so with
  // an even pool most words never came up (301 of 1,204 in three years).
  function slotOrdinal(t, set) {
    var o = settings(set);
    var list = dayMinutes(o);
    var d = new Date(t);
    var day = Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / (24 * HOUR));
    var m = d.getHours() * 60 + d.getMinutes();
    var idx = -1;
    for (var i = 0; i < list.length; i++) if (list[i] <= m) idx = i;
    if (idx < 0) {
      day -= 1;
      idx = list.length - 1;
    }
    return day * list.length + idx;
  }

  // The WAT word for one send time: a fixed stride through the pool by slot
  // number, so the same time always gives the same word (the Home row matches
  // the notification) and n slots in a row show n different words.
  function pickWord(pool, t, set) {
    if (!pool || !pool.length) return '';
    var n = pool.length;
    var stride = [7919, 7927, 7933].filter(function (p) { return n % p !== 0; })[0] % n;
    var q = slotOrdinal(t, set) % n;
    return pool[(q * stride) % n];
  }

  // Headlines from the ticked sections only. "state" is the profile's state.
  function headlinesFor(items, sections) {
    var keep = Object.create(null);
    (sections || []).forEach(function (k) { keep[String(k)] = 1; });
    return (items || []).filter(function (h) { return h && h.title && keep[String(h.section || '')]; });
  }

  /*
   * The notifications for the next hours. input:
   *   now, settings, hours (48)
   *   pool:      WAT words to use, in a fixed order (unattempted first is the caller's choice)
   *   lines:     { word: line } from watLine()
   *   headlines: news board items ({ section, title, link })
   *   words:     every WAT word, for finding one in a headline
   *   newsAt:    when the headlines were fetched (no news after 24 h of that)
   *   idBase:    first notification id (default 70000)
   * Each slot: WAT at the slot, News 30 seconds later. A headline is not
   * repeated within six hours; with none left the slot has no News. Which
   * headline a slot gets follows its slot number, not the order of this call,
   * so the plan rebuilt at every app start sends the same thing for the same
   * slot instead of starting the list again (one headline every hour).
   */
  function plan(input) {
    var o = settings(input.settings);
    var now = input.now || Date.now();
    var list = slots(now, o, input.hours || 48);
    var base = input.idBase || 70000;
    var lines = input.lines || {};
    var pool = (input.pool || []).filter(function (w) { return lines[w]; });
    var pairs = [];
    if (o.news) {
      var seen = Object.create(null);
      headlinesFor(input.headlines, o.sections || []).forEach(function (h) {
        var got = newsLine(h.title, input.words || []);
        if (!got || seen[got.text]) return;
        seen[got.text] = 1;
        pairs.push({ text: got.text, word: got.word, title: got.title, link: h.link || '', section: h.section || '', long: newsLong(got.text, got.title, h), lastAt: -Infinity });
      });
      // A fixed order, whatever order the board fetched them in.
      pairs.sort(function (a, b) { return a.text < b.text ? -1 : a.text > b.text ? 1 : 0; });
    }
    var newsUntil = input.newsAt ? input.newsAt + 24 * HOUR : now + 24 * HOUR;
    var out = [];
    list.forEach(function (t, i) {
      if (o.wat && pool.length) {
        var w = pickWord(pool, t, o);
        out.push({ id: base + i * 2, at: t, kind: 'wat', title: 'WAT', body: lines[w], extra: { kind: 'wat', word: w, line: lines[w], slot: t } });
      }
      if (o.news && pairs.length && t <= newsUntil) {
        var start = slotOrdinal(t, o) % pairs.length;
        for (var k = 0; k < pairs.length; k++) {
          var p = pairs[(start + k) % pairs.length];
          if (t - p.lastAt < 6 * HOUR) continue;
          p.lastAt = t;
          out.push({ id: base + i * 2 + 1, at: t + 30 * 1000, kind: 'news', title: 'News', body: p.text, largeBody: p.long, extra: { kind: 'news', word: p.word, line: p.text, title: p.title, link: p.link, slot: t } });
          break;
        }
      }
    });
    return out;
  }

  // The pulled-down text of a News notification: the short line, then the
  // whole headline and where it is from, so the reader knows what it is about.
  function newsLong(line, title, h) {
    h = h || {};
    var from = [h.label || '', h.source || ''].filter(Boolean).join(' · ');
    return String(line || '') + '\n\n' + String(title || h.title || '') + (from ? '\n— ' + from : '');
  }

  var api = {
    newsLong: newsLong,
    MIN_WORDS: MIN_WORDS,
    MAX_WORDS: MAX_WORDS,
    DEFAULTS: DEFAULTS,
    settings: settings,
    minutes: minutes,
    active: active,
    inflects: inflects,
    watLine: watLine,
    stripSource: stripSource,
    newsLine: newsLine,
    slots: slots,
    lastSlot: lastSlot,
    pickWord: pickWord,
    slotOrdinal: slotOrdinal,
    headlinesFor: headlinesFor,
    plan: plan,
    wordCount: wordCount
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SSB_NOTIFY = api;
})(typeof window !== 'undefined' ? window : null);
