'use strict';

/* SSB Prep Trainer - renderer. Plain DOM, no frameworks, no network. */
(function () {
  var appEl = document.getElementById('app');
  var toastEl = document.getElementById('toast');
  var toastTimer = null;

  /* ------------------------------------------------------------- helpers */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function clock(ms) {
    var total = Math.max(0, Math.ceil(ms / 1000));
    return pad2(Math.floor(total / 60)) + ':' + pad2(total % 60);
  }

  function fmtDate(iso) {
    try {
      var d = new Date(iso);
      return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (_) {
      return String(iso || '');
    }
  }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.hidden = true;
    }, 2600);
  }

  // WCAG contrast between two hex colours, so the theme check can prove the
  // softer background did not cost legibility.
  function contrastRatio(a, b) {
    function lum(hex) {
      var h = String(hex).replace('#', '');
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var rgb = [0, 2, 4].map(function (i) {
        var c = parseInt(h.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    }
    var l1 = lum(a);
    var l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  // A picture can arrive as an absolute path on this computer, as a URL the
  // page can load as-is (the Android bundle uses 'data/tat-classic/…'), or as
  // a data:/blob: URL from the phone's own picker. Only a Windows path needs
  // turning into a file:// URL; the rest must be left alone or the picture
  // silently fails to load.
  function fileUrl(p) {
    var s = String(p == null ? '' : p).replace(/\\/g, '/');
    if (/^(data:|blob:|https?:|file:|content:)/i.test(s)) return s;
    // Freebuff (2027-01-01): in the Web UI (browser) a file:// path cannot load.
    // Local pictures are served by the local Web UI server instead.
    if (window.api && window.api.webui) {
      if (/^[a-zA-Z]:\//.test(s) || s.charAt(0) === '/') return '/api/local?p=' + encodeURIComponent(s);
      return s;
    }
    if (/^[a-zA-Z]:\//.test(s)) return 'file:///' + s;
    if (s.charAt(0) === '/') return 'file://' + s;
    return s;
  }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  /* --------------------------------------------------------------- state */

  var S = {
    view: 'home',
    data: { wat: null, srt: null, tat: null },
    config: {},
    attempts: [],
    tatImages: [],
    tatLibrary: [],
    tatClassic: [],
    tatBin: [],
    tatGone: 0,
    tatGoneItems: [],
    newsIndex: null,
    dashSel: 0,
    dashAuto: true,
    dashTimer: null,
    lectures: [],
    hints: {}, // word -> { simple, natural, positive, leadership, factual, general }
    meaningToken: 0,
    pending: { test: 'wat', setIndex: 0, source: 'builtin' },
    session: null,
    refs: null,
    openAttempt: null
  };

  var TICK = null;

  /* ------------------------------------------------------------ metadata */

  var META = {
    tat: {
      code: 'TAT',
      name: 'Thematic Apperception Test',
      blurb: 'Story writing on picture prompts. 12 slides (11 scenes + 1 blank).'
    },
    wat: {
      code: 'WAT',
      name: 'Word Association Test',
      blurb: 'One word at a time; write the first meaningful sentence it brings to mind.'
    },
    srt: {
      code: 'SRT',
      name: 'Situation Reaction Test',
      blurb: 'Reactions to situations, written against the clock. Realistic, practical action.'
    }
  };

  function builtinSets(test) {
    if (test === 'tat') return [{ id: 'tat-shuffled', name: 'Shuffled pictures', items: [] }];
    var pack = S.data[test];
    if (!pack || !Array.isArray(pack.sets)) return [];
    return pack.sets.map(function (s) {
      return { id: s.id, name: s.name, items: s.items || s.words || s.situations || s.scenes || [], slides: s.slides };
    });
  }

  function customSets(test) {
    var c = (S.config.custom && S.config.custom[test]) || [];
    return c.map(function (s) {
      return { id: s.id, name: s.name + ' (mine)', items: s.items.slice(), custom: true };
    });
  }

  // Sets published by the master PC and fetched with Refresh content. On the
  // master itself its own sets are already listed as "(mine)", so those ids are skipped.
  function sharedSets(test) {
    var pack = S.config && S.config.sharedContent;
    var list = (pack && Array.isArray(pack[test])) ? pack[test] : [];
    var own = {};
    ((S.config.custom && S.config.custom[test]) || []).forEach(function (c) { own[c.id] = 1; });
    return list.filter(function (x) { return x && !own[x.id] && Array.isArray(x.items) && x.items.length; }).map(function (x) {
      return { id: 'shared-' + x.id, name: x.name + ' (update)', items: x.items.slice(), shared: true };
    });
  }

  function allSets(test) {
    return builtinSets(test).concat(sharedSets(test), customSets(test));
  }

  /* ------------------------------------ WAT: attempted words and meanings */
  // A word shown in a WAT test is "attempted": it leaves the normal sets (so a
  // set never repeats a word) and lives in the Attempted WAT set until it is
  // moved back. Kept in the store, so a new version of the app keeps it.
  function wkey(w) {
    return String(w || '').trim().toLowerCase();
  }
  function watDone() {
    return (S.config && S.config.watDone) || {};
  }
  function isWatDone(w) {
    return !!watDone()[wkey(w)];
  }
  function freshWords(items) {
    return (items || []).filter(function (w) { return !isWatDone(w); });
  }
  function attemptedWords() {
    var d = watDone();
    return Object.keys(d).map(function (k) { return d[k]; })
      .sort(function (a, b) { return a.at === b.at ? (a.w < b.w ? -1 : 1) : a.at < b.at ? 1 : -1; });
  }
  function saveWatDone(m) {
    S.config.watDone = m;
    window.api.setConfig({ watDone: m });
  }
  function markWatDone(words) {
    var m = Object.assign({}, watDone());
    var today = new Date().toISOString().slice(0, 10);
    (words || []).forEach(function (w) {
      var k = wkey(w);
      if (k && !m[k]) m[k] = { w: String(w).trim(), at: today };
    });
    saveWatDone(m);
  }
  function unmarkWat(words) {
    var m = Object.assign({}, watDone());
    (words || []).forEach(function (w) { delete m[wkey(w)]; });
    saveWatDone(m);
  }

  // English and Hindi meaning: the bundled list first, then what this device
  // learned (online lookups), then the hand-written hint line for English.
  function meaningOf(word) {
    var k = wkey(word);
    var m = (S.meanings || {})[k] || {};
    var c = ((S.config && S.config.watMeaningCache) || {})[k] || {};
    var h = (S.hints || {})[k] || {};
    return { en: m.en || c.en || h.simple || '', hi: m.hi || c.hi || '' };
  }

  // The meaning engine: any word without both meanings (a custom, shared or
  // uploaded set) is looked up once - English from the offline dictionary,
  // then the internet for whatever is still missing - and remembered here.
  // Each finished step is dated in the cache even when it found nothing -
  // "dict" for the offline dictionary, "tried" for the whole lookup - so a word
  // with no meaning to find is not looked up again on every launch (on the
  // phone each dictionary lookup can mean reading the whole 19 MB file). It is
  // tried again after MEANING_RETRY_DAYS.
  var MEANING = { queue: [], busy: false, tried: {}, saveTimer: null };
  var MEANING_RETRY_DAYS = 30;
  function meaningRecent(day) {
    var at = day ? Date.parse(day) : NaN;
    return isFinite(at) && Date.now() - at < MEANING_RETRY_DAYS * 86400000;
  }
  function meaningCached(k) {
    return ((S.config && S.config.watMeaningCache) || {})[k] || {};
  }
  function queueMeanings(words) {
    (words || []).forEach(function (w) {
      var k = wkey(w);
      if (!k || MEANING.tried[k]) return;
      var m = meaningOf(k);
      if (m.en && m.hi) return;
      MEANING.tried[k] = 1;
      if (meaningRecent(meaningCached(k).tried)) return;
      MEANING.queue.push(String(w).trim());
    });
    pumpMeanings();
  }
  // stamp: 'dict' or 'tried', the step that has just finished for this word.
  function rememberMeaning(word, en, hi, stamp) {
    var k = wkey(word);
    if (!k) return;
    var cache = Object.assign({}, (S.config && S.config.watMeaningCache) || {});
    var old = cache[k] || {};
    var rec = Object.assign({}, old, { en: old.en || en || '', hi: old.hi || hi || '' });
    if (stamp) rec[stamp] = new Date().toISOString().slice(0, 10);
    cache[k] = rec;
    S.config.watMeaningCache = cache;
    if (MEANING.saveTimer) clearTimeout(MEANING.saveTimer);
    MEANING.saveTimer = setTimeout(function () { window.api.setConfig({ watMeaningCache: S.config.watMeaningCache }); }, 1500);
  }
  function pumpMeanings() {
    if (MEANING.busy || !MEANING.queue.length) return;
    MEANING.busy = true;
    var word = MEANING.queue.shift();
    var have = meaningOf(word);
    var askDict = !have.en && !!window.api.dictGet && !meaningRecent(meaningCached(wkey(word)).dict);
    var offline = askDict ? window.api.dictGet(wkey(word)).catch(function () { return null; }) : Promise.resolve(null);
    offline
      .then(function (res) {
        var en = '';
        if (res && res.ok && res.entry && res.entry.senses && res.entry.senses.length) {
          en = res.entry.senses[0].def;
          res.entry.senses.forEach(function (s) { if (s.def && s.def.length < en.length) en = s.def; });
        }
        if (askDict) rememberMeaning(word, en, '', 'dict');
        if (meaningOf(word).hi || !window.api.wordLookup) return null;
        return window.api.wordLookup(word).catch(function () { return null; });
      })
      .then(function (res) {
        // Offline: try this word again on the next launch, not in a loop now,
        // and not dated, so the next launch really does try it.
        if (res && res.error === 'offline') {
          MEANING.queue = [];
          return;
        }
        // A dropped connection is not "no meaning": leave it undated to retry.
        if (!res || res.error === 'network') return;
        if (res && res.ok) rememberMeaning(word, res.en, res.hi, 'tried');
        else rememberMeaning(word, '', '', 'tried');
      })
      .catch(function () {})
      .then(function () {
        MEANING.busy = false;
        setTimeout(pumpMeanings, 350);
      });
  }
  function scanMeanings() {
    var words = [];
    allSets('wat').forEach(function (s) { words = words.concat(s.items || []); });
    attemptedWords().forEach(function (x) { words.push(x.w); });
    queueMeanings(words);
  }

  /* ------------------------------- attempted TAT / PPDT pictures (review) */
  // Pictures are not held out of later sets (there are too few of them), but
  // each one you attempt is listed so you can add a photo of your answer and
  // share the lot as a PDF. Bundled pictures are remembered by id, your own by
  // ownPicKey, so the list survives a new version of the app and a restart.
  function picKey(p) {
    var id = String((p && (p.id || p.picId)) || '');
    if (id && !/^mine-/.test(id)) return id;
    return 'file-' + ownPicKey((p && (p.file || p.src)) || '');
  }
  // Your own picture's lasting name: the stored key on the phone (its address
  // there is an object URL made afresh every launch), the full path on the PC
  // (two folders can hold a picture of the same name).
  function ownPicKey(file) {
    var f = String(file || '');
    var k = window.api && typeof window.api.tatImageKey === 'function' ? window.api.tatImageKey(f) : '';
    return String(k || f);
  }
  // Entries saved earlier under the file name alone stay as they are: they
  // still list (with the saved title and file) and keep their response photos.
  function picDone(test) {
    return ((S.config && S.config.picDone) || {})[test] || {};
  }
  function markPicDone(test, pics) {
    var all = Object.assign({}, (S.config && S.config.picDone) || {});
    var m = Object.assign({}, all[test] || {});
    var today = new Date().toISOString().slice(0, 10);
    (pics || []).forEach(function (p) {
      if (!p) return;
      var k = picKey(p);
      if (!m[k]) m[k] = { key: k, id: p.id || p.picId || '', file: p.file || p.src || '', title: p.title || p.prompt || '', at: today };
    });
    all[test] = m;
    S.config.picDone = all;
    window.api.setConfig({ picDone: all });
  }
  function unmarkPic(test, key) {
    var all = Object.assign({}, (S.config && S.config.picDone) || {});
    var m = Object.assign({}, all[test] || {});
    delete m[key];
    all[test] = m;
    S.config.picDone = all;
    window.api.setConfig({ picDone: all });
  }
  function attemptedPics(test) {
    var d = picDone(test);
    var pool = picturePool();
    return Object.keys(d).map(function (k) {
      var r = d[k];
      var live = pool.filter(function (p) { return picKey(p) === k; })[0];
      return { key: k, title: (live && live.title) || r.title || 'Picture', src: fileUrl((live && live.file) || r.file), at: r.at };
    }).sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  }

  /* ------------------------------------------- photos of written answers */
  // Stored as files by the app (userData/responses on the PC, the app's own
  // storage on the phone); the store only keeps their ids under a key such
  // as 'wat', 'tat:ppdt-004' or 'ppdt:ppdt-004'.
  function photoIds(key) {
    return (((S.config && S.config.responsePhotos) || {})[key] || []).slice();
  }
  function setPhotoIds(key, ids) {
    var all = Object.assign({}, (S.config && S.config.responsePhotos) || {});
    if (ids.length) all[key] = ids; else delete all[key];
    S.config.responsePhotos = all;
    return window.api.setConfig({ responsePhotos: all });
  }
  // Ask for a picture (camera or gallery on the phone, a file on the PC) and
  // shrink it to a sensible size before it is kept.
  function pickPhoto() {
    return new Promise(function (resolve) {
      var input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.style.display = 'none';
      input.addEventListener('change', function () {
        var f = input.files && input.files[0];
        document.body.removeChild(input);
        if (!f) return resolve(null);
        var reader = new FileReader();
        reader.onload = function () { shrinkImage(String(reader.result), 1600).then(resolve, function () { resolve(null); }); };
        reader.onerror = function () { resolve(null); };
        reader.readAsDataURL(f);
      });
      document.body.appendChild(input);
      input.click();
    });
  }
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('image')); };
      img.src = src;
    });
  }
  function shrinkImage(dataUrl, max) {
    return loadImage(dataUrl).then(function (img) {
      var k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.85);
    });
  }
  function addPhoto(key, replaceId) {
    return pickPhoto().then(function (dataUrl) {
      if (!dataUrl) return false;
      var id = replaceId || (key + '-' + Date.now().toString(36)).replace(/[^a-zA-Z0-9_-]/g, '_');
      return window.api.photoSave(id, dataUrl).then(function (r) {
        if (!r || !r.ok) { toast('The photo could not be saved.'); return false; }
        var ids = photoIds(key);
        if (ids.indexOf(id) < 0) ids.push(id);
        return Promise.resolve(setPhotoIds(key, ids)).then(function () {
          toast(replaceId ? 'Photo replaced.' : 'Photo added.');
          return true;
        });
      });
    });
  }
  function removePhoto(key, id) {
    return window.api.photoDelete(id).then(function () {
      return setPhotoIds(key, photoIds(key).filter(function (x) { return x !== id; }));
    });
  }
  // A strip of thumbnails with Replace / Remove, filled in after the page is drawn.
  function photoStripHtml(key) {
    var ids = photoIds(key);
    return '<div class="photo-strip" data-photos="' + esc(key) + '">' +
      ids.map(function (id) {
        return '<figure class="photo-thumb"><img data-photo="' + esc(id) + '" alt="My response" />' +
          '<figcaption><button class="btn sm ghost" data-photo-replace="' + esc(id) + '" data-key="' + esc(key) + '">Replace</button>' +
          '<button class="btn sm ghost" data-photo-remove="' + esc(id) + '" data-key="' + esc(key) + '">Remove</button></figcaption></figure>';
      }).join('') +
      '<button class="btn sm" data-photo-add="' + esc(key) + '">' + (ids.length ? '+ Add another photo' : 'Upload my response') + '</button>' +
      '</div>';
  }
  function wirePhotoStrips(root) {
    var el = root || document;
    Array.prototype.forEach.call(el.querySelectorAll('img[data-photo]'), function (img) {
      window.api.photoRead(img.getAttribute('data-photo')).then(function (r) {
        if (r && r.ok) img.src = r.dataUrl;
        else img.alt = 'Photo missing';
      });
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-photo-add]'), function (b) {
      b.addEventListener('click', function () {
        addPhoto(b.getAttribute('data-photo-add')).then(function (ok) { if (ok) render(); });
      });
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-photo-replace]'), function (b) {
      b.addEventListener('click', function () {
        addPhoto(b.getAttribute('data-key'), b.getAttribute('data-photo-replace')).then(function (ok) { if (ok) render(); });
      });
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-photo-remove]'), function (b) {
      b.addEventListener('click', function () {
        if (!window.confirm('Remove this photo of your response?')) return;
        removePhoto(b.getAttribute('data-key'), b.getAttribute('data-photo-remove')).then(render);
      });
    });
  }

  /* ----------------------------------------- shareable PDF (pure JS) */
  // Pages are drawn on A4 canvases (so Hindi is shaped by the system font) and
  // packed as JPEG pages into a small PDF. No library, works the same on the
  // PC and the phone.
  var PDF_W = 1240;
  var PDF_H = 1754;
  var PDF_FONT = '"Segoe UI", "Nirmala UI", "Noto Sans Devanagari", "Mangal", Roboto, sans-serif';

  function pdfPage(title, sub) {
    var c = document.createElement('canvas');
    c.width = PDF_W;
    c.height = PDF_H;
    var g = c.getContext('2d');
    g.fillStyle = '#fbfaf5';
    g.fillRect(0, 0, PDF_W, PDF_H);
    g.fillStyle = '#2d3a1f';
    g.fillRect(0, 0, PDF_W, 130);
    g.fillStyle = '#f3efd9';
    g.font = 'bold 44px ' + PDF_FONT;
    g.fillText(title, 60, 78);
    g.font = '24px ' + PDF_FONT;
    g.fillText(sub || '', 60, 115);
    g.fillStyle = '#6b6b5a';
    g.font = '20px ' + PDF_FONT;
    g.fillText('Made with SSB Prep Trainer', 60, PDF_H - 40);
    return { canvas: c, g: g, y: 180 };
  }
  function wrapLines(g, text, maxW) {
    var words = String(text || '').split(/\s+/);
    var lines = [];
    var line = '';
    words.forEach(function (w) {
      var t = line ? line + ' ' + w : w;
      if (g.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
    });
    if (line) lines.push(line);
    return lines;
  }
  function b64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  // A drawn page becomes JPEG bytes at once and its canvas is let go: a page
  // canvas holds about 8.7 MB, so keeping a hundred of them until the end ran
  // the phone's WebView out of memory. A canvas the WebView cannot export
  // ("data:," comes back) is marked failed, left out and reported.
  function encodePage(c) {
    var url = '';
    var w = c.width;
    var h = c.height;
    try { url = String(c.toDataURL('image/jpeg', 0.86) || ''); } catch (_) { url = ''; }
    c.width = 0;
    c.height = 0;
    var b64 = url.split(',')[1] || '';
    if (!/^data:image\/jpeg/i.test(url) || !b64) return { failed: true };
    try { return { bytes: b64ToBytes(b64), width: w, height: h }; } catch (_) { return { failed: true }; }
  }
  // pages: [{bytes, width, height}] from encodePage (failed ones left out first).
  function jpegPagesToPdf(pages) {
    var chunks = [];
    var size = 0;
    var offsets = [];
    var push = function (part) {
      var b = typeof part === 'string' ? new TextEncoder().encode(part) : part;
      chunks.push(b);
      size += b.length;
    };
    var obj = function (n, head, stream) {
      offsets[n] = size;
      push(n + ' 0 obj\n' + head);
      if (stream) { push('\nstream\n'); push(stream); push('\nendstream'); }
      push('\nendobj\n');
    };
    var n = pages.length;
    // 1 catalog, 2 pages, then per page: page, content, image.
    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    var kids = [];
    for (var i = 0; i < n; i++) kids.push((3 + i * 3) + ' 0 R');
    obj(2, '<< /Type /Pages /Count ' + n + ' /Kids [' + kids.join(' ') + '] >>');
    pages.forEach(function (pg, i) {
      var p = 3 + i * 3;
      var jpg = pg.bytes;
      var content = 'q 595.28 0 0 841.89 0 0 cm /Im0 Do Q';
      obj(p, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ' + (p + 2) + ' 0 R >> >> /Contents ' + (p + 1) + ' 0 R >>');
      obj(p + 1, '<< /Length ' + content.length + ' >>', new TextEncoder().encode(content));
      obj(p + 2, '<< /Type /XObject /Subtype /Image /Width ' + pg.width + ' /Height ' + pg.height +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpg.length + ' >>', jpg);
    });
    var xref = size;
    var total = 3 + n * 3;
    var x = 'xref\n0 ' + total + '\n0000000000 65535 f \n';
    for (var k = 1; k < total; k++) x += String(offsets[k]).padStart(10, '0') + ' 00000 n \n';
    push(x + 'trailer\n<< /Size ' + total + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    var out = new Uint8Array(size);
    var at = 0;
    chunks.forEach(function (b) { out.set(b, at); at += b.length; });
    return out;
  }
  // A picture the canvas may export: on the PC a file is read by the main process.
  function drawableSrc(src) {
    if (!onPhone() && window.api.imageRead && /^file:/i.test(String(src))) {
      return window.api.imageRead(src).then(function (r) { return r && r.ok ? r.dataUrl : ''; });
    }
    return Promise.resolve(src);
  }
  function drawFit(page, img, top, maxH) {
    var maxW = PDF_W - 120;
    var k = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight, 4);
    var w = img.naturalWidth * k;
    var h = img.naturalHeight * k;
    page.g.drawImage(img, (PDF_W - w) / 2, top, w, h);
    return top + h;
  }
  // Photo pages for one key: each photo on its own page under a heading.
  function photoPages(key, heading, sub) {
    var ids = photoIds(key);
    return ids.reduce(function (p, id, i) {
      return p.then(function (pages) {
        return window.api.photoRead(id).then(function (r) {
          if (!r || !r.ok) return pages;
          return loadImage(r.dataUrl).then(function (img) {
            var page = pdfPage(heading, sub + (ids.length > 1 ? ' · photo ' + (i + 1) + ' of ' + ids.length : ''));
            drawFit(page, img, 170, PDF_H - 260);
            return pages.concat(encodePage(page.canvas));
          }, function () { return pages; });
        }).catch(function () { return pages; });
      });
    }, Promise.resolve([]));
  }
  // pages: what encodePage returned for each drawn page.
  function sharePdf(name, pages) {
    pages = pages || [];
    var good = pages.filter(function (p) { return p && !p.failed && p.bytes; });
    var failed = pages.length - good.length;
    var lost = failed === 1 ? ' One page could not be drawn and was left out.'
      : failed > 1 ? ' ' + failed + ' pages could not be drawn and were left out.' : '';
    if (!good.length) {
      toast(failed ? 'The PDF could not be made: this device could not draw its pages.' : 'Nothing to put in the PDF yet.');
      return Promise.resolve();
    }
    toast('Making the PDF…');
    var b64;
    try {
      b64 = bytesToB64(jpegPagesToPdf(good));
    } catch (e) {
      toast('The PDF could not be saved: ' + ((e && e.message) || e));
      return Promise.resolve();
    }
    return Promise.resolve(window.api.shareFile({ name: name, base64: b64 })).then(function (r) {
      if (r && r.ok) toast('PDF saved' + (r.path ? ': ' + r.path : '') + '. Share it from there.' + lost);
      else if (r && r.error !== 'cancelled') toast('The PDF could not be saved.');
    }).catch(function (e) {
      toast('The PDF could not be saved: ' + ((e && e.message) || e));
    });
  }
  function todayLabel() {
    return new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // My completed WAT words with English and Hindi meaning, and optionally the
  // photos of my written responses after them.
  function watWordsPdf(withResponses) {
    var words = attemptedWords();
    if (!words.length) { toast('No attempted WAT words yet.'); return Promise.resolve(); }
    var pages = [];
    var page = pdfPage('My completed WAT words', words.length + ' words · ' + todayLabel());
    var colW = [70, 300, 390, 360];
    var x0 = 60;
    var head = function (pg) {
      pg.g.fillStyle = '#2d3a1f';
      pg.g.font = 'bold 26px ' + PDF_FONT;
      ['#', 'Word', 'English meaning', 'हिंदी अर्थ'].forEach(function (t, i) {
        var x = x0 + colW.slice(0, i).reduce(function (a, b) { return a + b; }, 0);
        pg.g.fillText(t, x, pg.y);
      });
      pg.y += 18;
      pg.g.fillRect(x0, pg.y, PDF_W - 120, 3);
      pg.y += 40;
    };
    head(page);
    words.forEach(function (w, i) {
      var m = meaningOf(w.w);
      page.g.font = '26px ' + PDF_FONT;
      var en = wrapLines(page.g, m.en || '—', colW[2] - 20);
      var hi = wrapLines(page.g, m.hi || '—', colW[3] - 10);
      var rows = Math.max(en.length, hi.length, 1);
      var h = rows * 34 + 18;
      if (page.y + h > PDF_H - 90) { pages.push(encodePage(page.canvas)); page = pdfPage('My completed WAT words (continued)', todayLabel()); head(page); }
      var g = page.g;
      g.fillStyle = i % 2 ? '#f1efe4' : '#fbfaf5';
      g.fillRect(x0 - 10, page.y - 30, PDF_W - 100, h);
      g.fillStyle = '#1d2414';
      g.font = '24px ' + PDF_FONT;
      g.fillText(String(i + 1), x0, page.y);
      g.font = 'bold 28px ' + PDF_FONT;
      g.fillText(w.w, x0 + colW[0], page.y);
      g.font = '26px ' + PDF_FONT;
      en.forEach(function (l, j) { g.fillText(l, x0 + colW[0] + colW[1], page.y + j * 34); });
      hi.forEach(function (l, j) { g.fillText(l, x0 + colW[0] + colW[1] + colW[2], page.y + j * 34); });
      page.y += h;
    });
    pages.push(encodePage(page.canvas));
    var more = withResponses ? photoPages('wat', 'My WAT responses', 'Photos of my written sentences') : Promise.resolve([]);
    return more.then(function (extra) {
      return sharePdf('My-WAT-words' + (withResponses ? '-with-responses' : '') + '.pdf', pages.concat(extra));
    });
  }

  // Attempted TAT or PPDT pictures, each with my response photos when asked.
  function picturesPdf(test, withResponses) {
    var pics = attemptedPics(test);
    if (!pics.length) { toast('No attempted pictures yet.'); return Promise.resolve(); }
    var label = test.toUpperCase();
    toast('Drawing ' + pics.length + ' pictures…');
    return pics.reduce(function (p, pic, i) {
      return p.then(function (pages) {
        return drawableSrc(pic.src).then(loadImage).then(function (img) {
          var page = pdfPage('My ' + label + ' pictures', 'Picture ' + (i + 1) + ' of ' + pics.length + ' · ' + pic.title);
          var bottom = drawFit(page, img, 170, withResponses ? 760 : PDF_H - 300);
          var key = test + ':' + pic.key;
          var ids = photoIds(key);
          page.g.fillStyle = '#1d2414';
          page.g.font = '24px ' + PDF_FONT;
          page.g.fillText(withResponses ? (ids.length ? 'My response follows.' : 'No response photo added for this picture.') : 'Write your own story for this picture.', 60, bottom + 50);
          if (!withResponses || !ids.length) return pages.concat(encodePage(page.canvas));
          // The first response photo under the picture, any others on their own
          // pages. Each page is encoded as soon as it is drawn; a photo that
          // cannot be read is left out without losing the pages already made.
          return window.api.photoRead(ids[0]).then(function (r) {
            if (!r || !r.ok) return null;
            return loadImage(r.dataUrl).then(function (ph) {
              drawFit(page, ph, bottom + 80, PDF_H - bottom - 200);
            }, function () {});
          }, function () {}).then(function () {
            var done = pages.concat(encodePage(page.canvas));
            return ids.slice(1).reduce(function (q, id, j) {
              return q.then(function (acc) {
                return window.api.photoRead(id).then(function (r2) {
                  if (!r2 || !r2.ok) return acc;
                  return loadImage(r2.dataUrl).then(function (im) {
                    var pg = pdfPage('My ' + label + ' response', pic.title + ' · photo ' + (j + 2));
                    drawFit(pg, im, 170, PDF_H - 260);
                    return acc.concat(encodePage(pg.canvas));
                  });
                }).catch(function () { return acc; });
              });
            }, Promise.resolve(done));
          });
        }).catch(function () { return pages; });
      });
    }, Promise.resolve([])).then(function (pages) {
      return sharePdf('My-' + label + '-pictures' + (withResponses ? '-with-responses' : '') + '.pdf', pages);
    });
  }

  /* -------------------------------------------- the Attempted cards */
  function attemptedWatCardHtml() {
    var words = attemptedWords();
    var open = !!S.watListOpen;
    return '<h2>Attempted WAT</h2>' +
      '<div class="card" id="attWat">' +
      (words.length
        ? '<p class="small muted" style="margin-top:0">' + words.length + ' word' + (words.length === 1 ? '' : 's') +
          ' you have already done. They are kept out of the normal sets, so no set repeats a word.</p>' +
          '<div class="row"><button class="btn primary" id="attPractise">Practise these words</button>' +
          '<button class="btn" id="attList">' + (open ? 'Hide the list' : 'Show the list') + '</button>' +
          '<button class="btn ghost" id="attAllBack">Move all to main sets</button></div>' +
          '<h3>Share my completed WAT words</h3>' +
          '<p class="small muted">A PDF with each word and its English and Hindi meaning.</p>' +
          '<div class="row"><button class="btn" id="attPdf">PDF of words</button>' +
          '<button class="btn" id="attPdfResp">PDF with my responses</button></div>' +
          '<h3>My responses</h3><p class="small muted">Add photos of the sentences you wrote. They stay on this device and go into the PDF with responses.</p>' +
          photoStripHtml('wat') +
          (open
            ? '<div class="att-list">' + words.map(function (w) {
              var m = meaningOf(w.w);
              return '<div class="att-row"><b>' + esc(w.w) + '</b>' +
                '<span class="small">' + esc(m.en || 'meaning not found yet') + (m.hi ? ' · <span lang="hi">' + esc(m.hi) + '</span>' : '') + '</span>' +
                '<button class="btn sm ghost" data-unwat="' + esc(w.w) + '">Add to main set</button></div>';
            }).join('') + '</div>'
            : '')
        : '<p class="small muted" style="margin:0">Words you finish in a WAT test come here and leave the normal sets, so you never get the same word twice.</p>') +
      '</div>';
  }
  function wireAttemptedWat() {
    var card = document.getElementById('attWat');
    if (!card) return;
    var on = function (id, fn) { var b = document.getElementById(id); if (b) b.addEventListener('click', fn); };
    on('attPractise', function () {
      var words = attemptedWords().map(function (x) { return x.w; });
      startWithSet('wat', { name: 'Attempted WAT · ' + words.length + ' words', items: shuffle(words), attempted: true });
    });
    on('attList', function () { S.watListOpen = !S.watListOpen; render(); });
    on('attAllBack', function () {
      if (!window.confirm('Move all attempted words back into the main sets?')) return;
      unmarkWat(attemptedWords().map(function (x) { return x.w; }));
      toast('All words are back in the main sets.');
      render();
    });
    on('attPdf', function () { watWordsPdf(false); });
    on('attPdfResp', function () { watWordsPdf(true); });
    Array.prototype.forEach.call(card.querySelectorAll('[data-unwat]'), function (b) {
      b.addEventListener('click', function () {
        unmarkWat([b.getAttribute('data-unwat')]);
        toast('"' + b.getAttribute('data-unwat') + '" is back in the main sets.');
        render();
      });
    });
    wirePhotoStrips(card);
  }

  function attemptedPicturesCardHtml(test) {
    var pics = attemptedPics(test);
    var label = test.toUpperCase();
    var open = !!(S.picListOpen && S.picListOpen[test]);
    return '<h2>Attempted ' + label + ' pictures</h2>' +
      '<div class="card" id="attPics-' + test + '">' +
      (pics.length
        ? '<p class="small muted" style="margin-top:0">' + pics.length + ' picture' + (pics.length === 1 ? '' : 's') + ' you have attempted. ' +
          'Upload a photo of your written story under each one.</p>' +
          '<div class="row"><button class="btn" data-pics-open="' + test + '">' + (open ? 'Hide pictures' : 'Show pictures') + '</button>' +
          '<button class="btn" data-pics-pdf="' + test + '">PDF of pictures</button>' +
          '<button class="btn" data-pics-pdfr="' + test + '">PDF with my responses</button></div>' +
          (open
            ? '<div class="att-pics">' + pics.map(function (p) {
              return '<div class="att-pic"><img src="' + esc(p.src) + '" alt="' + esc(p.title) + '" loading="lazy" />' +
                '<div class="small"><b>' + esc(p.title) + '</b> · ' + esc(p.at) + '</div>' +
                photoStripHtml(test + ':' + p.key) +
                '<button class="btn sm ghost" data-pic-forget="' + esc(p.key) + '" data-test="' + test + '">Remove from attempted</button></div>';
            }).join('') + '</div>'
            : '')
        : '<p class="small muted" style="margin:0">Pictures you attempt come here, so you can add a photo of your story and share them as a PDF.</p>') +
      '</div>';
  }
  function wireAttemptedPictures(test) {
    var card = document.getElementById('attPics-' + test);
    if (!card) return;
    Array.prototype.forEach.call(card.querySelectorAll('[data-pics-open]'), function (b) {
      b.addEventListener('click', function () {
        S.picListOpen = S.picListOpen || {};
        S.picListOpen[test] = !S.picListOpen[test];
        render();
      });
    });
    Array.prototype.forEach.call(card.querySelectorAll('[data-pics-pdf]'), function (b) {
      b.addEventListener('click', function () { picturesPdf(test, false); });
    });
    Array.prototype.forEach.call(card.querySelectorAll('[data-pics-pdfr]'), function (b) {
      b.addEventListener('click', function () { picturesPdf(test, true); });
    });
    Array.prototype.forEach.call(card.querySelectorAll('[data-pic-forget]'), function (b) {
      b.addEventListener('click', function () {
        unmarkPic(test, b.getAttribute('data-pic-forget'));
        render();
      });
    });
    wirePhotoStrips(card);
  }

  function sharedLabel() {
    var pack = S.config && S.config.sharedContent;
    if (!pack) return 'No content updates on this ' + (onPhone() ? 'phone' : 'computer') + ' yet.';
    var d = '';
    try { d = new Date(pack.published).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (_) {}
    return 'Content update v' + pack.version + (d ? ' (' + d + ')' : '') + ': ' + (pack.wat || []).length + ' WAT and ' + (pack.srt || []).length + ' SRT sets, ' + (pack.lect || []).length + ' lecture topics.';
  }

  // Refresh content: read the master's pack and keep it in the settings, so it
  // works offline afterwards on this device.
  function refreshContent(btn, test) {
    if (!window.api.contentFetch) return;
    if (!(S.config && S.config.onlineEnabled)) {
      toast('Turn on Online lookup in Settings first, then press Refresh content.');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Refreshing…';
    var before = sharedSets(test).length;
    var oldVer = (S.config.sharedContent && S.config.sharedContent.version) || 0;
    window.api.contentFetch().then(function (r) {
      if (!r || !r.ok) {
        btn.disabled = false;
        btn.textContent = 'Refresh content';
        toast(r && r.error === 'none' ? 'The master has not published any content yet.'
          : r && r.error === 'offline' ? 'Turn on Online lookup in Settings first.'
          : r && r.error === 'damaged' ? 'The content file looks damaged, so it was not used. Ask the master to publish again.'
          : 'Could not reach the content server. Check the internet and try again.');
        return;
      }
      S.config.sharedContent = r.pack;
      S.lectures = lectWithWritten(S.lecturesBase || []);
      return Promise.resolve(window.api.setConfig({ sharedContent: r.pack })).then(function () {
        var now = sharedSets(test).length;
        var nTopics = (r.pack.lect || []).length;
        toast(r.pack.version === oldVer ? 'Already up to date (v' + r.pack.version + ').'
          : test === 'lect'
            ? 'Updated to v' + r.pack.version + ': ' + nTopics + ' lecture topic' + (nTopics === 1 ? '' : 's') + ' from the master.'
            : 'Updated to v' + r.pack.version + ': ' + now + ' ' + test.toUpperCase() + ' set' + (now === 1 ? '' : 's') + ' from the master' + (now > before ? ' (' + (now - before) + ' new)' : '') + '.');
        render();
      });
    }, function () {
      btn.disabled = false;
      btn.textContent = 'Refresh content';
      toast('Could not reach the content server.');
    });
  }

  function builtinRaw(test) {
    var pack = S.data[test];
    if (!pack || !Array.isArray(pack.sets)) return [];
    return pack.sets;
  }

  /* ------------------------------------------------------------- render */

  // The dashboard is the only navigation surface: every section is a tile, and
  // the top bar keeps nothing but the name and the connection light. Adding a
  // screen means adding a tile here (and a branch in render()).
  var TILES = [
    { id: 'tutorial', label: 'How to use this app', code: 'HELP' },
    { id: 'tat', label: 'TAT', code: 'TAT', test: true },
    { id: 'wat', label: 'WAT', code: 'WAT', test: true },
    { id: 'srt', label: 'SRT', code: 'SRT', test: true },
    { id: 'ppdt', label: 'PPDT', code: 'PPDT' },
    { id: 'lecturette', label: 'Lecturette', code: 'LECT' },
    { id: 'topics', label: 'Important Topics', code: 'NOTES' },
    { id: 'digest', label: 'News Digest', code: 'NEWS' },
    { id: 'timeline', label: 'News Timeline', code: 'LINE' },
    { id: 'paper', label: 'Newspaper', code: 'PAPER' },
    { id: 'discover', label: 'Discover', code: 'FIND' },
    // These live in the ☰ menu, not on the Home grid.
    { id: 'add', label: 'Add material', code: 'ADD', menu: true },
    { id: 'bin', label: 'Bin', code: 'BIN', menu: true },
    { id: 'settings', label: 'Settings', code: 'SET', menu: true },
    { id: 'suggest', label: 'Suggestions', code: 'IDEA', menu: true },
    { id: 'donate', label: 'Donate', code: 'GIVE', menu: true },
    { id: 'shareapp', label: 'Share the app', code: 'SHARE', menu: true }
  ];

  // The same screens run on Windows and inside the Android app; copy that
  // names a file, a folder, a keyboard or the PC asks this first.
  function onPhone() {
    return !!(window.api && window.api.android);
  }

  function netChip() {
    // S.net: 'checking' | 'online' | 'offline' | 'disabled'. The page itself
    // can never reach the network (CSP), so this mirrors the main process's
    // honest probe. Offline is not an error state — it just means extras are
    // unavailable and everything keeps working from bundled data.
    var st = S.net || 'checking';
    var map = {
      checking: ['', 'checking…'],
      online: ['ok', 'online'],
      offline: ['', 'offline'],
      disabled: ['', 'online off']
    };
    var m = map[st] || map.checking;
    return (
      '<span class="chip ' + m[0] + ' net-chip net-' + st + '" id="netChip" ' +
      'title="Extra online features use the internet. Everything else works without it.">' +
      esc(m[1]) + '</span>'
    );
  }

  // Ask the main process whether the internet is reachable, then update the
  // chip without a full re-render. Cheap, cached, and safe to call often.
  function refreshNet(initial) {
    window.api
      .onlineProbe()
      .then(function (res) {
        S.net = !res || res.enabled === false ? 'disabled' : res.online ? 'online' : 'offline';
        updateNetChip();
      })
      .catch(function () {
        S.net = 'offline';
        updateNetChip();
      })
      .then(function () {
        // Re-check in the background so a dropped connection is noticed and a
        // restored one is picked up, without ever prompting the user.
        if (initial) setTimeout(function () { refreshNet(true); }, 60000);
      });
  }

  function updateNetChip() {
    var el = document.getElementById('netChip');
    if (!el) return;
    var st = S.net || 'checking';
    var map = {
      checking: ['', 'checking…'],
      online: ['ok', 'online'],
      offline: ['', 'offline'],
      disabled: ['', 'online off']
    };
    var m = map[st] || map.checking;
    el.className = 'chip ' + m[0] + ' net-chip net-' + st;
    el.textContent = m[1];
  }
  function icon(id) {
    var set = window.SSB_ICONS || {};
    return set[id] ? '<span class="ico" aria-hidden="true">' + set[id] + '</span>' : '';
  }

  function topbar() {
    // The ☰ menu holds Settings, Add material, Bin, Suggestions and Donate;
    // every other section is a tile on Home. Home is one tap from anywhere.
    return (
      '<div class="topbar">' +
      '<button class="menu-btn" id="menuBtn" aria-label="Menu" title="Menu">' + (icon('menu') || '☰') + '</button>' +
      '<div class="brand"><img class="brand-logo" src="logo.png" alt="" /> SSB Prep Trainer' +
      netChip() + '</div>' +
      '<div class="topnav">' +
      '<button class="navlink' +
      (S.view === 'home' ? ' active' : '') +
      '" data-goto="home" title="Back to Home">⌂ Home</button>' +
      // Freebuff (2027-01-01): Web UI (PC only). Opens the same app in the
      // PC browser; hidden in the browser page itself (webui) and on phones.
      (window.api && window.api.webUiOpen && !window.api.webui
        ? '<button class="navlink webui-link" id="webUiBtn" title="Open the same app in your web browser on this PC">Web UI</button>'
        : '') +
      '</div>' +
      '</div>'
    );
  }

  function drawerHtml() {
    var items = [{ id: 'home', label: 'Home' }].concat(TILES.filter(function (t) { return t.menu; }));
    if (S.isMaster) items.push({ id: 'owner', label: 'Owner desk (bulletin, donations, inbox)' });
    return '<div class="drawer-back" id="drawerBack" hidden></div>' +
      '<nav class="drawer" id="drawer" hidden aria-label="Menu">' +
      '<div class="drawer-head"><img class="brand-logo" src="logo.png" alt="" /> SSB Prep Trainer</div>' +
      items.map(function (t) {
        return '<button class="drawer-item' + (S.view === t.id ? ' active' : '') + '" data-menu="' + t.id + '">' +
          (icon(t.id) || '<span class="ico ico-txt">' + esc((t.code || 'HOME').slice(0, 2)) + '</span>') + '<span>' + esc(t.label) + '</span></button>';
      }).join('') +
      '</nav>';
  }

  function wireDrawer() {
    var btn = document.getElementById('menuBtn');
    var dr = document.getElementById('drawer');
    var back = document.getElementById('drawerBack');
    if (!btn || !dr) return;
    var show = function (on) { dr.hidden = !on; back.hidden = !on; dr.classList.toggle('open', on); };
    btn.addEventListener('click', function () { show(dr.hidden); });
    back.addEventListener('click', function () { show(false); });
    Array.prototype.forEach.call(dr.querySelectorAll('[data-menu]'), function (b) {
      b.addEventListener('click', function () { show(false); goto(b.getAttribute('data-menu')); });
    });
  }

  function shell(bodyHtml) {
    appEl.innerHTML = topbar() + drawerHtml() + bodyHtml;
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-goto]'), function (b) {
      b.addEventListener('click', function () {
        goto(b.getAttribute('data-goto'));
      });
    });
    wireDrawer();
    wireExternal(appEl);
    wireSuggestBox();
    wireWebUi();
  }

  // Freebuff (2027-01-01): the Web UI button opens the local site in the browser.
  function wireWebUi() {
    var b = document.getElementById('webUiBtn');
    if (!b || !window.api || !window.api.webUiOpen) return;
    b.addEventListener('click', function () {
      b.disabled = true;
      window.api.webUiOpen().then(function (r) {
        b.disabled = false;
        if (r && r.ok && r.url) toast('Web UI opened in your browser: ' + r.url);
        else toast('The Web UI could not start: ' + ((r && r.error) || 'unknown error'));
      }).catch(function (e) {
        b.disabled = false;
        toast('The Web UI could not start: ' + ((e && e.message) || e));
      });
    });
  }

  // Every screen (not the running tests) ends with the red suggestion box.
  function body(content) {
    var box = S.view === 'suggest' ? '' : suggestBoxHtml();
    shell('<div class="scroll"><div class="wrap">' + content + box + '</div></div>');
  }

  function goto(view) {
    if (S.view === 'diagnostics' && view !== 'diagnostics' && DIAG_TIMER) {
      clearInterval(DIAG_TIMER);
      DIAG_TIMER = null;
    }
    if (S.session) {
      var name = META[S.session.test] ? META[S.session.test].code : 'test';
      var leave = window.confirm(
        'Your ' + name + ' attempt is still running.\n\nLeave without saving it?'
      );
      if (!leave) return;
      S.session = null;
      S.refs = null;
      stopTick();
      window.api.keepAwake(false);
    }
    if (view !== 'home') stopDashTimer();
    if (view !== 'donate') S.donateIntro = false;
    if (view !== 'lecturette') {
      stopLectTimer();
      window.api.keepAwake(false);
      var lex = lectState();
      lex.run = null;
      lex.mode = 'list';
      lex.summary = null;
    }
    // The share folder is read again each time the Owner desk opens.
    if (view === 'owner' && S.view !== 'owner' && !S.shareBusy) S.shareSt = undefined;
    S.view = view;
    render();
  }

  function render() {
    if (S.view === 'home') return renderHome();
    if (S.view === 'library') return renderLibrary();
    if (S.view === 'history') return renderHistory();
    if (S.view === 'settings') return renderSettings();
    if (S.view === 'setup') return renderSetup();
    if (S.view === 'result') return renderResult();
    if (S.view === 'lecturette') return renderLecturette();
    if (S.view === 'ppdt') return renderPpdt();
    if (S.view === 'digest') return renderDigest();
    if (S.view === 'timeline') return renderTimeline();
    if (S.view === 'topics') return renderTopics();
    if (S.view === 'paper') return renderPaper();
    if (S.view === 'tutorial') return renderTutorial();
    if (S.view === 'add') return renderAdd();
    if (S.view === 'bin') return renderBin();
    if (S.view === 'diagnostics') return renderDiagnostics();
    if (S.view === 'profile') return renderProfile();
    if (S.view === 'suggest') return renderSuggest();
    if (S.view === 'donate') return renderDonate();
    if (S.view === 'shareapp') return renderShareApp();
    if (S.view === 'owner') return renderOwner();
    if (S.view === 'discover') return renderDiscover();
    if (S.view.indexOf('run:') === 0) return; // run views mount themselves
    return renderHome();
  }

  /* ------------------------------------------------------------ home view */



  /* ----------------------------------------------------------- dashboard */

  function lectScriptCount() {
    return lectTopics().filter(function (t) {
      return t.source === 'curated' || t.source === 'draft';
    }).length;
  }

  // One tile's blurb and its three little facts. Test tiles show their live
  // timings; the other sections show a count that matters for that screen.
  function dashMeta(t) {
    if (t.id === 'suggest') return { code: t.code, chip: 'send', blurb: 'Tell the owner what to improve, with a screenshot, or send your own sets.', rows: '' };
    if (t.id === 'donate') return { code: t.code, chip: 'support', blurb: 'Help keep this free app alive.', rows: '' };
    if (t.id === 'shareapp') return { code: t.code, chip: 'share', blurb: 'Download for PC or Android, or send the app to a friend.', rows: '' };
    if (t.test) {
      var m = META[t.id];
      var sets = allSets(t.id);
      var rows = '';
      if (t.id === 'wat') {
        rows =
          '<li><span>Words per set</span><b>60</b></li>' +
          '<li><span>Time per word</span><b>' + S.config.watPerWordSec + ' sec</b></li>' +
          '<li><span>Total</span><b>' + clock(60 * S.config.watPerWordSec * 1000) + '</b></li>';
      } else if (t.id === 'srt') {
        rows =
          '<li><span>Situations per set</span><b>60</b></li>' +
          '<li><span>Total time</span><b>' + S.config.srtTotalMin + ' min</b></li>' +
          '<li><span>Avg per situation</span><b>~30 sec</b></li>';
      } else {
        rows =
          '<li><span>Slides</span><b>11 + 1 blank</b></li>' +
          '<li><span>Picture / write</span><b>' + S.config.tatViewSec + 's / ' + S.config.tatWriteSec / 60 + ' min</b></li>' +
          '<li><span>Total</span><b>' +
          Math.round((12 * (S.config.tatViewSec + S.config.tatWriteSec)) / 60) +
          ' min</b></li>';
      }
      return {
        code: m.code,
        chip: m.name,
        blurb: m.blurb,
        rows: rows + '<li><span>Practice sets</span><b>' + sets.length + '</b></li>'
      };
    }
    if (t.id === 'ppdt') {
      var pc = S.config;
      return {
        code: t.code,
        chip: (S.ppdt || []).length + ' pictures',
        blurb: 'A hazy picture for 30 seconds, then your story — with five model stories to compare.',
        rows:
          '<li><span>Picture / write</span><b>' + (pc.ppdtViewSec || 30) + 's · ' +
          Math.round((pc.ppdtWriteSec || 240) / 60) + 'm</b></li>' +
          '<li><span>Blur</span><b>' + (pc.ppdtBlur == null ? 40 : pc.ppdtBlur) + '%</b></li>' +
          '<li><span>Model stories</span><b>5 per picture</b></li>'
      };
    }
    if (t.id === 'lecturette') {
      var topics = lectTopics().length;
      var scripts = lectScriptCount();
      return {
        code: t.code,
        chip: topics + ' topics',
        blurb: 'Press Generate for a full three-minute speech, with the latest news on that topic below it.',
        rows:
          '<li><span>Pattern</span><b>30s · 2m · 30s</b></li>' +
          '<li><span>Lectures written</span><b>' + Object.keys((S.config && S.config.lectWritten) || {}).length + '</b></li>' +
          '<li><span>Topics</span><b>' + topics + '</b></li>'
      };
    }
    if (t.id === 'library') {
      return {
        code: t.code,
        chip: '123,913 words',
        blurb: 'Every word with a plain meaning, search, sentiment tabs and a random-word drill.',
        rows:
          '<li><span>Lookup</span><b>offline + online</b></li>' +
          '<li><span>Model sentences</span><b>5 per word</b></li>' +
          '<li><span>Sets</span><b>custom</b></li>'
      };
    }
    if (t.id === 'digest') {
      return {
        code: t.code,
        chip: onPhone() ? 'today\'s edition' : 'separate engine',
        blurb: onPhone()
          ? 'Today\'s current affairs in twelve sections, built on the phone; an edition opens even offline.'
          : 'Free news feeds and your own newspaper PDFs into a 12-page daily digest.',
        rows:
          '<li><span>Sections</span><b>12</b></li>' +
          '<li><span>Feeds</span><b>' + (onPhone() ? 'Google News' : 'RSS + Google') + '</b></li>' +
          '<li><span>Output</span><b>' + (onPhone() ? 'on screen' : 'PDF') + '</b></li>'
      };
    }
    if (t.id === 'history') {
      return {
        code: t.code,
        chip: S.attempts.length + ' saved',
        blurb: 'Every attempt you saved, with what you wrote and how long you took.',
        rows:
          '<li><span>Export</span><b>text</b></li>' +
          '<li><span>Delete</span><b>per attempt</b></li>' +
          '<li><span>Storage</span><b>' + (onPhone() ? 'on this phone' : 'local file') + '</b></li>'
      };
    }
    if (t.id === 'add') {
      return {
        code: t.code,
        chip: 'your material',
        blurb: 'Upload PPDT and TAT pictures, and import WAT, SRT and lecture topics from Excel.',
        rows:
          '<li><span>TAT pictures</span><b>' + (S.tatImages || []).length + ' yours</b></li>' +
          '<li><span>WAT sets</span><b>' + customSets('wat').length + ' yours</b></li>' +
          '<li><span>Wrong picture?</span><b>move to bin</b></li>'
      };
    }
    if (t.id === 'tutorial') {
      return {
        code: t.code,
        chip: 'start here',
        blurb: 'A Hindi–English video of every feature, a short guide to each section, and how to add free AI keys for better answers.',
        rows:
          '<li><span>Video</span><b>Hindi + English</b></li>' +
          '<li><span>Guide</span><b>every section</b></li>' +
          '<li><span>AI keys</span><b>step by step</b></li>'
      };
    }
    if (t.id === 'paper') {
      return {
        code: t.code,
        chip: 'your PDF',
        blurb: 'Load a newspaper PDF: stories ranked and sorted, key points, notes and a 30-minute plan.',
        rows: ''
      };
    }
    if (t.id === 'topics') {
      var tdb = S.topicsDb && S.topicsDb.data && S.topicsDb.data.index;
      var tHave = tdb ? Object.keys(S.topicsDb.data.local || {}).length : 0;
      return {
        code: t.code,
        chip: tdb ? tdb.topics.length + ' topics' : 'study notes',
        blurb: 'Lecturette and GD notes, one PDF per topic. Download once, then read it offline.',
        rows:
          '<li><span>Source</span><b>GitHub</b></li>' +
          '<li><span>On this ' + (onPhone() ? 'phone' : 'PC') + '</span><b>' + (tdb ? tHave + ' PDFs' : 'none yet') + '</b></li>' +
          '<li><span>Updates</span><b>auto-checked</b></li>'
      };
    }
    if (t.id === 'discover') {
      var dcards = (S.config && S.config.discover && S.config.discover.cards) || {};
      var waiting = ['wat', 'srt', 'pic'].reduce(function (a, k) { return a + (Array.isArray(dcards[k]) ? dcards[k].length : 0); }, 0);
      return {
        code: t.code,
        chip: waiting ? waiting + ' waiting' : 'find new',
        blurb: 'New WAT words, SRT situations and pictures found for you: ❤️ Add puts one in your own set, 👎 steers the finder away.',
        rows: ''
      };
    }
    if (t.id === 'timeline') {
      return {
        code: t.code,
        chip: 'follow-ups',
        blurb: 'Every story from your digests and newspapers by section, with later reports added under the first one and the paper\'s cut-out a tap away.',
        rows: '<li><span>Grouped by</span><b>section</b></li><li><span>Search</span><b>any topic</b></li><li><span>Grows with</span><b>each digest</b></li>'
      };
    }
    if (t.id === 'bin') {
      var binN = (S.tatBin || []).length;
      return {
        code: t.code,
        chip: binN + ' waiting',
        blurb: 'Pictures you took out of the test. Nothing is destroyed until you say so.',
        rows:
          '<li><span>Restore</span><b>any time</b></li>' +
          '<li><span>Delete forever</span><b>one click</b></li>' +
          '<li><span>Stored</span><b>' + (onPhone() ? 'on this phone' : 'on this PC') + '</b></li>'
      };
    }
    return {
      code: t.code,
      chip: 'timings',
      blurb: 'Timings, shuffling, your own sets and the online switch.',
      rows:
        '<li><span>Online</span><b>' + (S.config.onlineEnabled ? 'on' : 'off') + '</b></li>' +
        '<li><span>WAT</span><b>' + S.config.watPerWordSec + 's per word</b></li>' +
        '<li><span>SRT</span><b>' + S.config.srtTotalMin + ' min</b></li>'
    };
  }

  // Home is a grid: one square tile per section, a military picture whose
  // name starts like the section (no letters in the picture), the name under it.
  function dashTile(t, i) {
    var meta = dashMeta(t);
    return (
      '<button class="grid-tile" data-tile="' + t.id + '" data-index="' + i + '" title="' + esc(meta.blurb) + '">' +
      (icon(t.id) || '<span class="ico ico-txt">' + esc(meta.code) + '</span>') +
      '<span class="grid-title">' + esc(t.label) + '</span>' +
      '<span class="grid-chip">' + esc(meta.chip) + '</span>' +
      '</button>'
    );
  }
  function homeTiles() {
    return TILES.filter(function (t) { return !t.menu; });
  }

  function stopDashTimer() {
    if (S.dashTimer) clearInterval(S.dashTimer);
    S.dashTimer = null;
  }

  function dashTiles() {
    return Array.prototype.slice.call(appEl.querySelectorAll('[data-tile]'));
  }

  function selectTile(i) {
    var tiles = dashTiles();
    if (!tiles.length) return;
    S.dashSel = (i + tiles.length) % tiles.length;
    tiles.forEach(function (el, idx) {
      el.classList.toggle('sel', idx === S.dashSel);
    });
  }

  function dashColumns() {
    var dash = document.getElementById('dash');
    if (!dash) return 1;
    var cols = getComputedStyle(dash).gridTemplateColumns.split(' ').filter(Boolean).length;
    return cols || 1;
  }

  function onDashKey(e) {
    if (S.view !== 'home') return;
    var tiles = dashTiles();
    if (!tiles.length) return;
    var cols = dashColumns();
    var step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? cols : e.key === 'ArrowUp' ? -cols : 0;
    if (!step) return;
    e.preventDefault();
    S.dashAuto = false;
    selectTile(S.dashSel + step);
    if (tiles[S.dashSel]) tiles[S.dashSel].focus();
  }

  function openTile(id) {
    stopDashTimer();
    var t = null;
    for (var i = 0; i < TILES.length; i++) if (TILES[i].id === id) t = TILES[i];
    if (t && t.test) {
      S.pending.test = id;
      S.pending.setIndex = 0;
      S.pending.source = 'builtin';
      S.view = 'setup';
      render();
      return;
    }
    goto(id);
  }

  function wireUpdate() {
    var later = document.getElementById('updateLater');
    if (later) later.addEventListener('click', function () { S.updateHidden = S.update.latest; render(); });
    if (document.querySelector('.update-note')) wireExternal(document.querySelector('.update-note'));
  }

  // A plain list: one tap or click opens a section, the page scrolls normally,
  // and on the PC the arrow keys move between rows (Enter opens). Nothing moves
  // on its own.
  function wireDash() {
    wireUpdate();
    var tiles = dashTiles();
    if (!tiles.length) return;
    stopDashTimer();
    S.dashAuto = false;
    S.dashSel = Math.min(S.dashSel || 0, tiles.length - 1);
    selectTile(S.dashSel);
    tiles.forEach(function (b, i) {
      b.addEventListener('focus', function () { selectTile(i); });
      b.addEventListener('click', function () { openTile(b.getAttribute('data-tile')); });
    });
    if (!S.dashKeysBound) {
      document.addEventListener('keydown', onDashKey);
      S.dashKeysBound = true;
    }
  }

  function renderHome() {
    var attempts = S.attempts;
    var counts = { tat: 0, wat: 0, srt: 0 };
    attempts.forEach(function (a) {
      if (counts[a.test] !== undefined) counts[a.test]++;
    });
    var last = attempts[0];
    var stats =
      '<div class="stat">' +
      '<div class="box"><div class="num">' + attempts.length + '</div><div class="lbl">saved attempts</div></div>' +
      '<div class="box"><div class="num">' + counts.tat + '</div><div class="lbl">TAT practices</div></div>' +
      '<div class="box"><div class="num">' + counts.wat + '</div><div class="lbl">WAT practices</div></div>' +
      '<div class="box"><div class="num">' + counts.srt + '</div><div class="lbl">SRT practices</div></div>' +
      '<div class="box"><div class="num">' + (S.tatBin || []).length + '</div><div class="lbl">pictures in the bin</div></div>' +
      '<div class="box"><div class="num">' + (last ? esc(last.setName) : '—') + '</div><div class="lbl">most recent set</div></div>' +
      '</div>';

    var tiles = homeTiles();
    var main =
      '<div class="dashhead">' +
      '<div>' +
      '<h1>Home</h1>' +
      '<p class="lead">' + (onPhone() ? 'Tap' : 'Click') + ' a section to open it; Settings, Add material, Bin, Suggestions and Donate are in the ☰ menu. ' +
      (S.config.onlineEnabled
        ? 'Everything works offline; online extras refresh when there is a connection.'
        : 'Online extras are off, so everything runs from what is saved here.') +
      (onPhone() ? '' : ' Keys: arrows to move, <b>Enter</b> to open.') + '</p>' +
      '</div>' +
      '<div class="dashbadge"><b>' + tiles.length + '</b><span>sections</span></div>' +
      '</div>' +
      updateBanner() +
      tourInvite() +
      '<div class="dash dash-grid" id="dash">' + tiles.map(dashTile).join('') + '</div>' +
      '<h2>At a glance</h2>' + stats +
      '<div class="note">Timings follow the format commonly reported for the SSB psychology battery: ' +
      '<b>TAT</b> 12 slides: ' + S.config.tatViewSec + ' seconds to view the picture and ' + S.config.tatWriteSec / 60 + ' minutes to write each story; ' +
      '<b>WAT</b> 60 words, one every ' + S.config.watPerWordSec + ' seconds; ' +
      '<b>SRT</b> 60 situations in ' + S.config.srtTotalMin + ' minutes. Change any of these in <b>Settings</b>.</div>' +
      '<p class="small muted" style="margin-top:14px">Practice material is compiled from publicly published SSB preparation material and rewritten for this app. ' +
      'See the material notes at the bottom of <b>Settings</b>.</p>';

    if (onPhone()) {
      renderHomePhone(main);
    } else {
      body(bulletinHtml() + main);
    }

    wireDash();
    wireTourInvite();
    wireBulletin();
  }

  // Phone Home (owner, 2026-12-13): the news board fills the screen. A bar at
  // the bottom holds Settings (far left), the other ☰ items and Exercises;
  // Exercises slides the sections (the old Home) up over the board, and the
  // same button or Back slides them down again. The tour opens it, since its
  // steps point at the tiles.
  function homeSheetOpen() {
    return !!S.exOpen || !!(window.SSBTour && window.SSBTour.active && window.SSBTour.active());
  }
  function renderHomePhone(main) {
    var item = function (id) {
      var t = TILES.filter(function (x) { return x.id === id; })[0];
      var short = { settings: 'Settings', add: 'Add', bin: 'Bin', suggest: 'Ideas', donate: 'Donate' }[id];
      return t ? '<button class="dock-item" data-menu="' + id + '" title="' + esc(t.label) + '">' +
        (icon(id) || '<span class="ico ico-txt">' + esc(t.code.slice(0, 2)) + '</span>') + '<span>' + short + '</span></button>' : '';
    };
    var open = homeSheetOpen();
    // Exercises sits in the middle of the bar, Settings at the far left.
    // Bin stays in the ☰ menu only (owner, 2026-12-13).
    var dock = item('settings') + item('add') +
      '<button class="dock-item dock-ex" id="dockEx" aria-expanded="' + open + '">' + (icon('wat') || '') +
      '<span>' + (open ? '▼ News board' : '▲ Exercises') + '</span></button>' +
      item('suggest') + item('donate');
    shell(
      '<div class="home-phone' + (open ? ' ex-open' : '') + '" id="homePhone">' +
      '<div class="hp-main">' +
      '<div class="hp-board">' + bulletinHtml() + '</div>' +
      '<div class="ex-sheet" id="exSheet"><div class="scroll"><div class="wrap">' + main + suggestBoxHtml() + '</div></div></div>' +
      '</div>' +
      '<nav class="dock" aria-label="Menu">' + dock + '</nav>' +
      '</div>'
    );
    Array.prototype.forEach.call(appEl.querySelectorAll('.dock [data-menu]'), function (b) {
      b.addEventListener('click', function () { goto(b.getAttribute('data-menu')); });
    });
    document.getElementById('dockEx').addEventListener('click', function () { setHomeSheet(!S.exOpen); });
    if (!DOCK_CYCLE) DOCK_CYCLE = setInterval(dockExCycle, 1600);
  }
  // The Exercises button names the sections in turn (TAT, WAT, SRT ...) with
  // their icons, in flickering neon yellow (owner, 2026-12-13). Open, it says
  // "News board" and holds still.
  var DOCK_CYCLE = null;
  var DOCK_I = 0;
  function dockExCycle() {
    var b = document.getElementById('dockEx');
    if (!b || S.exOpen || document.hidden) return;
    var list = [{ id: 'wat', label: 'Exercises' }].concat(homeTiles().filter(function (t) { return t.id !== 'tutorial'; }));
    DOCK_I = (DOCK_I + 1) % list.length;
    var t = list[DOCK_I];
    b.innerHTML = (icon(t.id) || '') + '<span>▲ ' + esc(t.label) + '</span>';
    b.classList.remove('nx-flick');
    void b.offsetWidth;
    b.classList.add('nx-flick');
  }
  function setHomeSheet(on) {
    var hp = document.getElementById('homePhone');
    if (!hp) return false;
    S.exOpen = !!on;
    hp.classList.toggle('ex-open', S.exOpen);
    var b = document.getElementById('dockEx');
    if (b) {
      b.setAttribute('aria-expanded', String(S.exOpen));
      b.innerHTML = (icon('wat') || '') + '<span>' + (S.exOpen ? '▼ News board' : '▲ Exercises') + '</span>';
      DOCK_I = 0;
    }
    return true;
  }

  /* ------------------------------------------------ bulletin (Home, top) */
  // Messages the owner publishes from the master PC (sent with the content
  // pack), rolling upward under the app name. Tapping one opens Suggestions,
  // so a "send me your sets" message leads straight to the way to send them.
  function bulletinItems() {
    var pack = S.config && S.config.sharedContent;
    var list = S.isMaster ? (S.config.masterBulletin || []) : (pack && Array.isArray(pack.bulletin) ? pack.bulletin : []);
    return list.filter(function (b) { return b && typeof b.text === 'string' && b.text.trim(); }).slice(0, 20);
  }
  /* ------------------------------------ profile and the Home news board */
  // The profile (asked once, on first start; changed in Settings) picks the
  // person's state and the News Digest sections they want. The news board on
  // Home shows the top 8 headlines of each (big newspapers first), fetched in the background
  // every 15 minutes, with the owner's notices in neon yellow between them.
  var NEWS_SECTIONS = [
    { key: 'national', label: 'National', q: 'India government OR Union Cabinet OR Supreme Court India' },
    { key: 'defence', label: 'Defence', q: 'Indian Army OR Indian Navy OR Indian Air Force OR DRDO' },
    { key: 'international', label: 'International', q: 'world news OR United Nations' },
    { key: 'regional', label: 'Regional (States)', q: 'state government India chief minister' },
    { key: 'neighbours', label: 'Neighbouring countries', q: 'Pakistan OR Bangladesh OR Nepal OR Sri Lanka OR China India' },
    { key: 'geopolitics', label: 'Geopolitics', q: 'India foreign policy OR Quad OR BRICS OR G20' },
    { key: 'economy', label: 'Economy', q: 'India economy OR GDP OR inflation OR RBI' },
    { key: 'politics', label: 'Politics', q: 'India politics OR Election Commission India' },
    { key: 'science', label: 'Science and space', q: 'ISRO OR India science research' },
    { key: 'sports', label: 'Sports', q: 'India sports' }
  ];
  // Fresh headlines every 15 minutes while the app is open (owner, 2026-12-13).
  var NB_EVERY = 15 * 60 * 1000;
  function profile() {
    return (S.config && S.config.profile) || {};
  }
  function boardSections() {
    var p = profile();
    var keys = p.sections && p.sections.length ? p.sections : ['national', 'defence', 'international'];
    var list = NEWS_SECTIONS.filter(function (s) { return keys.indexOf(s.key) >= 0; });
    if (p.state) list.unshift({ key: 'state', label: p.state, q: '"' + p.state + '" news' });
    return list;
  }
  function ago(ts) {
    var m = Math.max(0, Math.round((Date.now() - ts) / 60000));
    return m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago';
  }
  var NB_BUSY = false;
  function refreshNewsBoard(force, quiet) {
    if (NB_BUSY || !window.api.newsBoard || !S.config || !S.config.onlineEnabled) return;
    var nb = S.config.newsBoard || {};
    if (!force && nb.at && Date.now() - nb.at < NB_EVERY) return;
    NB_BUSY = true;
    // Sections ticked only for News notifications are fetched with the board
    // and marked `nf`: they feed the notifications, never the board itself.
    var shown = boardSections();
    var onBoard = {};
    shown.forEach(function (s) { onBoard[s.key] = 1; });
    var prev = nb.items || [];
    window.api.newsBoard({ sections: shown.concat(notifyOnlySections(onBoard)), per: 8 }).then(function (r) {
      NB_BUSY = false;
      if (r && r.ok) {
        var items = (r.items || []).map(function (h) { return onBoard[h.section] ? h : Object.assign({}, h, { nf: 1 }); });
        S.config.newsBoard = { at: r.at, items: items };
        window.api.setConfig({ newsBoard: S.config.newsBoard });
        if (S.view === 'home') redrawBoard();
        // New headlines: one News notification now (active hours, at most
        // every 30 minutes), and the schedule ahead rebuilt with them.
        notifyNewsNow(prev);
        rebuildNotifications();
      } else if (force && !quiet) toast('Could not fetch the news just now.');
    }, function () { NB_BUSY = false; });
  }
  // What's new: for four hours after this version first starts, the board leads
  // with these rows, tagged "New in <version>" in their own style (an outlined
  // green tag), apart from the headlines and the owner's yellow notices. After
  // that only news and notices remain. A row may open the screen it is about.
  var WHATS_NEW = {
    version: '1.0.29',
    hours: 4,
    items: [
      { text: 'Discover → Add your image: add your own photo or drawing for TAT or PPDT practice', go: 'discover' },
      { text: 'Practice from the web: TAT and PPDT picture searches, and links from the owner (in Discover)', go: 'discover' },
      { text: 'Phone: a WAT line and a news line arrive in your notification bar', go: '' },
      { text: 'Settings → Notifications: choose WAT, News, updates, news sections, how often and quiet hours', go: 'settings' },
      { text: 'WAT of the hour now leads the Home board', go: '' },
      { text: 'Phone: the app updates itself — download, restart, done (it rolls back if a patch fails)', go: '' }
    ]
  };
  // A phone running a web patch (see "Phone updates" below) shows that patch's
  // own notes as its What's new, with the patch version on the tag; everywhere
  // else this file's WHATS_NEW.
  function whatsNew() {
    var p = S.patchState && S.patchState.notes;
    if (p && p.version && Array.isArray(p.notes) && p.notes.length) {
      return { version: String(p.version), hours: 4, items: p.notes.map(function (t) { return { text: String(t), go: '' }; }) };
    }
    return WHATS_NEW;
  }
  // First start of this version (an update or a new install): the clock starts.
  function noteWhatsNew() {
    var wn = whatsNew();
    if (!S.config || S.config.whatsNewVersion === wn.version) return;
    S.config.whatsNewVersion = wn.version;
    S.config.whatsNewSince = Date.now();
    window.api.setConfig({ whatsNewVersion: S.config.whatsNewVersion, whatsNewSince: S.config.whatsNewSince });
  }
  function whatsNewItems() {
    var wn = whatsNew();
    var since = Number((S.config && S.config.whatsNewSince) || 0);
    if (!S.config || S.config.whatsNewVersion !== wn.version || !since) return [];
    var age = Date.now() - since;
    if (age < 0 || age >= wn.hours * 3600 * 1000) return [];
    return wn.items.map(function (it) { return { kind: 'new', text: it.text, go: it.go }; });
  }

  // Headlines, with a notice after every four so the owner's messages stand apart.
  // Headlines fetched only for News notifications (`nf`) stay off the board.
  // English headlines only on the board (owner, 2026-12-13): no Hindi or
  // other Indian-script titles, and no hashtag strings.
  function englishHeadline(t, src) {
    t = String(t || '');
    return !!t && !/[\u0900-\u0DFF\u3040-\u9FFF\uAC00-\uD7AF]/.test(t + ' ' + (src || '')) && !/(^|\s)#\w/.test(t);
  }
  function boardItems() {
    var notices = bulletinItems().map(function (n) { return { kind: 'notice', text: n.text, at: n.at }; });
    var heads = ((S.config && S.config.newsBoard && S.config.newsBoard.items) || []).filter(function (h) { return h && !h.nf && englishHeadline(h.title, h.source); })
      .map(function (h) { return Object.assign({ kind: 'news' }, h); });
    var out = [];
    var ni = 0;
    heads.forEach(function (h, i) {
      if (i % 4 === 0 && ni < notices.length) out.push(notices[ni++]);
      out.push(h);
    });
    while (ni < notices.length) out.push(notices[ni++]);
    return whatsNewItems().concat(out);
  }
  // A headline's age for the expanded row: "3 h ago", or nothing.
  function newsWhen(d) {
    var t = d ? Date.parse(d) : NaN;
    return isNaN(t) ? '' : ago(t);
  }
  function bulletinHtml() {
    var items = boardItems();
    var nb = (S.config && S.config.newsBoard) || {};
    var seen = (S.config && S.config.noticesSeenAt) || '';
    var unread = bulletinItems().some(function (b) { return String(b.at || '') > seen; });
    var head = '<div class="nb-head"><span class="bul-ico">' + (icon('bell') || '📣') + '</span><b>News board</b>' +
      (unread ? '<span class="chip ok">New notice</span>' : '') +
      '<span class="small muted nb-when">' + (nb.at ? 'updated ' + ago(nb.at)
        : S.config.onlineEnabled ? 'fetching your headlines…' : 'turn on Online lookup in Settings for news') + '</span>' +
      '<button class="btn sm ghost" id="nbRefresh">Refresh</button></div>' +
      // Pinned above the rolling list: an app update (phone) and the WAT of the hour.
      '<div class="nb-pinned" id="nbPinned">' + boardPinnedHtml() + '</div>';
    if (!items.length) {
      return '<div class="bulletin newsboard" id="bulletin">' + head +
        '<div class="nb-empty small muted">Top headlines from the sections in your profile appear here. Tap one to read it.</div></div>';
    }
    var wnVersion = whatsNew().version;
    var rows = items.map(function (it) {
      if (it.kind === 'new') {
        return '<li class="nb-new"' + (it.go ? ' data-new-go="' + esc(it.go) + '"' : '') + '><span class="nb-tag">New in ' + esc(wnVersion) + '</span>' +
          '<span class="nb-text">' + esc(it.text) + '</span></li>';
      }
      return it.kind === 'notice'
        ? '<li class="nb-notice" data-notice="1"><span class="nb-tag">Notice</span><span class="nb-text">' + esc(it.text) + '</span></li>'
        : '<li class="nb-news" data-link="' + esc(it.link || '') + '" data-src="' + esc(it.source || '') + '" data-when="' + esc(newsWhen(it.date)) + '"><span class="nb-tag">' + esc(it.label) + '</span>' +
          '<span class="nb-text">' + esc(it.title) + '</span>' + (it.source ? '<span class="nb-src">' + esc(it.source) + '</span>' : '') + '</li>';
    }).join('');
    var roll = items.length > 4;
    // The roll moves one copy up and starts again, so one copy must be taller
    // than the window: a short list is repeated (the tall phone board showed
    // a blank gap at the end otherwise).
    var reps = roll ? Math.max(1, Math.ceil(24 / items.length)) : 1;
    var copy = new Array(reps + 1).join(rows);
    return '<div class="bulletin newsboard" id="bulletin" aria-label="News board: headlines and notices">' + head +
      '<div class="nb-win"><ul class="nb-roll' + (roll ? ' rolling' : '') + '" style="--n:' + (items.length * reps) + '">' + copy + (roll ? copy : '') + '</ul></div></div>';
  }

  // First start: a short profile, then Home. Saved on the device only.
  function renderProfile() {
    var p = profile();
    var first = !p.done;
    var chosen = p.sections && p.sections.length ? p.sections : ['national', 'defence', 'international'];
    body(
      '<h1>' + (first ? 'Welcome! Build your profile' : 'My profile') + '</h1>' +
      '<p class="lead">Two quick choices. They stay on this ' + (onPhone() ? 'phone' : 'computer') + ' and fill the news board on Home. ' +
      'You can change them any time in Settings.</p>' +
      '<div class="card">' +
      '<div class="field"><label for="pfName">Your name<br><span class="small muted">Optional</span></label><div class="ctl"><input id="pfName" class="textinput" maxlength="40" value="' + esc(p.name || '') + '" /></div></div>' +
      '<div class="field"><label for="pfState">Your state<br><span class="small muted">Its top news joins your board</span></label><div class="ctl"><select id="pfState" class="textinput">' +
      '<option value="">No state news</option>' + DIGEST_STATES.map(function (s) {
        return '<option' + (s === p.state ? ' selected' : '') + '>' + esc(s) + '</option>';
      }).join('') + '</select></div></div>' +
      '<h3>News you want on your board</h3><div class="pf-grid">' + NEWS_SECTIONS.map(function (s) {
        return '<label class="pf-opt"><input type="checkbox" data-pfsec="' + s.key + '"' + (chosen.indexOf(s.key) >= 0 ? ' checked' : '') + ' /> ' + esc(s.label) + '</label>';
      }).join('') + '</div>' +
      '<p class="small muted">The top 5 headlines of each, big newspapers first, refreshed every 4–5 hours when you are online. Tap a headline to read it.</p>' +
      '<div class="row"><button class="btn primary" id="pfSave">' + (first ? 'Save and start' : 'Save') + '</button>' +
      '<button class="btn ghost" id="pfSkip">' + (first ? 'Skip for now' : 'Cancel') + '</button></div></div>'
    );
    document.getElementById('pfSave').addEventListener('click', function () {
      var secs = Array.prototype.filter.call(appEl.querySelectorAll('[data-pfsec]'), function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-pfsec'); });
      var next = {
        name: document.getElementById('pfName').value.trim().slice(0, 40),
        state: document.getElementById('pfState').value,
        sections: secs,
        done: true,
        at: new Date().toISOString().slice(0, 10)
      };
      var patch = { profile: next, newsBoard: null };
      S.config.profile = next;
      S.config.newsBoard = null;
      // The News Digest uses the same state.
      if (next.state) { S.config.digestState = next.state; patch.digestState = next.state; }
      window.api.setConfig(patch).then(function () {
        toast('Profile saved.');
        goto('home');
        refreshNewsBoard(true);
        // First start: the notification permission is asked once, right here.
        if (first) askNotifyOnce();
        else rebuildNotifications();
      });
    });
    document.getElementById('pfSkip').addEventListener('click', function () {
      if (!first) return goto('settings');
      var next = Object.assign({}, p, { done: true, sections: chosen, at: new Date().toISOString().slice(0, 10) });
      S.config.profile = next;
      window.api.setConfig({ profile: next }).then(function () { goto('home'); refreshNewsBoard(false); askNotifyOnce(); });
    });
  }
  // Tapping the strip opens every notice in a window (notices.js); "Send your
  // sets" in it leads to Suggestions. Without that module it goes straight there.
  function openNotices(preview) {
    var list = preview ? (S.config.masterBulletin || []) : bulletinItems();
    if (!window.SSB_NOTICES) { if (!preview) goto('suggest'); return; }
    var opts = {
      title: 'Notices',
      seenAt: S.config.noticesSeenAt || '',
      onSeen: function (at) {
        if (preview || !at || at === S.config.noticesSeenAt) return;
        S.config.noticesSeenAt = at;
        window.api.setConfig({ noticesSeenAt: at });
      },
      sendLabel: 'Send your sets / suggestion',
      // In the owner's preview the button is shown but does nothing.
      onSend: preview ? function () {} : function () { S.suggestFrom = 'Home'; goto('suggest'); }
    };
    if (preview) window.SSB_NOTICES.preview(list, opts);
    else window.SSB_NOTICES.open(list, opts);
  }
  // New headlines redraw only the board, so the Exercises sheet (phone) and
  // the tiles below (PC) stay where they are.
  function redrawBoard() {
    var old = document.getElementById('bulletin');
    if (!old) { render(); return; }
    var tmp = document.createElement('div');
    tmp.innerHTML = bulletinHtml();
    old.parentNode.replaceChild(tmp.firstChild, old);
    wireBulletin();
  }
  function wireBulletin() {
    var b = document.getElementById('bulletin');
    if (!b) return;
    var rf = document.getElementById('nbRefresh');
    if (rf) rf.addEventListener('click', function (e) { e.stopPropagation(); toast('Fetching the latest headlines…'); refreshNewsBoard(true); });
    b.addEventListener('click', function (e) {
      // The pinned rows: Download / Restart / Try again on an update, and the
      // WAT of the hour, which opens the WAT setup.
      var pb = e.target.closest && e.target.closest('[data-patch]');
      if (pb) { e.stopPropagation(); patchAction(pb.getAttribute('data-patch')); return; }
      // WAT of the hour and the questions do nothing on a tap (owner,
      // 2026-12-13: a stray touch opened WAT).
      var pin = e.target.closest && e.target.closest('.nb-pin');
      if (pin) return;
      // On the phone the headlines answer gestures instead (wireBoardGestures).
      if (onPhone()) return;
      var li = e.target.closest && e.target.closest('li');
      // A What's new row opens the screen it is about, or does nothing.
      if (li && li.classList.contains('nb-new')) {
        if (li.getAttribute('data-new-go')) goto(li.getAttribute('data-new-go'));
        return;
      }
      if (li && li.getAttribute('data-link')) { window.api.openExternal(li.getAttribute('data-link')); return; }
      if (li && li.getAttribute('data-notice')) { openNotices(false); return; }
      if (!li && bulletinItems().length) openNotices(false);
    });
    if (onPhone()) wireBoardGestures(b);
    wireBoardRoll(b);
  }

  // The headlines move up by themselves and can also be scrolled by hand
  // (owner, 2026-12-15): a finger (or the mouse over it on a PC) stops the
  // flow where it is, the list follows the finger, and when the finger lifts
  // the flow carries on from there. The list holds two copies; scrolling
  // wraps by one copy so it never runs out either way. Replaces the CSS
  // animation, which could not be dragged.
  var ROLL_SEC_PER_ROW = 3.6;
  function wireBoardRoll(b) {
    var win = b.querySelector('.nb-win');
    var ul = b.querySelector('.nb-roll.rolling');
    if (!win || !ul) return;
    var n = Number(ul.style.getPropertyValue('--n')) || ul.children.length / 2;
    // A refreshed board carries on from where the old one was.
    if (S.nbRoll && S.nbRoll.pos) win.scrollTop = S.nbRoll.pos;
    var R = { win: win, ul: ul, pos: win.scrollTop, touching: false, hover: false, resumeAt: 0, last: 0, n: n };
    S.nbRoll = R;
    var copyH = function () { return ul.scrollHeight / 2; };
    var wrap = function () {
      var h = copyH();
      if (h <= win.clientHeight) return;
      if (win.scrollTop >= h) { win.scrollTop -= h; }
      else if (win.scrollTop < 1 && !R.touching) { win.scrollTop += h; }
      R.pos = win.scrollTop;
    };
    var hold = function () { R.touching = true; R.resumeAt = Infinity; var h = copyH(); if (win.scrollTop < win.clientHeight && h > 2 * win.clientHeight) win.scrollTop += h; R.pos = win.scrollTop; };
    var lift = function () { R.touching = false; R.resumeAt = Date.now() + 700; };
    win.addEventListener('touchstart', hold, { passive: true });
    win.addEventListener('touchend', lift, { passive: true });
    win.addEventListener('touchcancel', lift, { passive: true });
    // Hover pauses for a real mouse only: a phone fires mouseenter on a touch
    // and never the leave, which left the roll stopped after the finger lifted.
    win.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') R.hover = true; });
    win.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') { R.hover = false; R.resumeAt = Date.now() + 300; } });
    win.addEventListener('wheel', function () { R.resumeAt = Date.now() + 1200; }, { passive: true });
    // Hand scrolling (and its fling) moves the list; the flow restarts from
    // the new place a moment after it settles.
    win.addEventListener('scroll', function () {
      if (Math.abs(win.scrollTop - R.pos) > 2) {
        R.pos = win.scrollTop;
        if (!R.touching) R.resumeAt = Math.max(R.resumeAt, Date.now() + 500);
        if (!R.touching) wrap();
      }
    }, { passive: true });
    if (!S.nbRollLoop) {
      S.nbRollLoop = true;
      var step = function (t) {
        var r = S.nbRoll;
        if (!r || !document.body.contains(r.win)) { S.nbRollLoop = false; S.nbRoll = null; return; }
        var dt = r.last ? Math.min(0.1, (t - r.last) / 1000) : 0;
        r.last = t;
        var still = r.touching || r.hover || S.nbPaused || Date.now() < r.resumeAt || motionReduced() ||
          r.ul.querySelector('li.nb-slid, li.nb-expanded');
        if (!still && dt) {
          var h = r.ul.scrollHeight / 2;
          r.pos += (h / (r.n * ROLL_SEC_PER_ROW)) * dt;
          if (r.pos >= h) r.pos -= h;
          r.win.scrollTop = r.pos;
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }

  // Phone headlines (owner, 2026-12-13), so a stray touch never stops the flow:
  // one tap does nothing, two taps stop or restart the scrolling, three taps
  // open the headline a little like a notification, and holding for 2 seconds
  // slides it halfway left to show "Read full news".
  function wireBoardGestures(b) {
    var win = b.querySelector('.nb-win');
    var ul = b.querySelector('.nb-roll');
    if (!win || !ul) return;
    var setPaused = function (on) {
      S.nbPaused = !!on;
      ul.classList.toggle('nb-paused', S.nbPaused);
      if (!S.nbPaused && S.nbRoll) S.nbRoll.resumeAt = 0;
    };
    if (S.nbPaused) setPaused(true);
    var taps = 0, tapTimer = null, tapLi = null, holdTimer = null, held = false, x0 = 0, y0 = 0;
    var closeSlides = function (except) {
      Array.prototype.forEach.call(ul.querySelectorAll('li.nb-slid'), function (l) { if (l !== except) l.classList.remove('nb-slid'); });
    };
    var openSlide = function (li) {
      if (li.classList.contains('nb-notice')) { openNotices(false); return; }
      if (li.classList.contains('nb-new')) { if (li.getAttribute('data-new-go')) goto(li.getAttribute('data-new-go')); return; }
      if (!li.getAttribute('data-link')) return;
      if (!li.querySelector('.nb-row-in')) {
        var inner = document.createElement('div');
        inner.className = 'nb-row-in';
        while (li.firstChild) inner.appendChild(li.firstChild);
        li.appendChild(inner);
        var act = document.createElement('div');
        act.className = 'nb-actions';
        act.innerHTML = '<button class="btn sm primary" data-nb-read>View news</button><button class="btn sm ghost" data-nb-close aria-label="Close">✕</button>';
        li.appendChild(act);
      }
      closeSlides(li);
      li.classList.add('nb-slid');
      setPaused(true);
    };
    var expand = function (li) {
      var on = !li.classList.contains('nb-expanded');
      Array.prototype.forEach.call(ul.querySelectorAll('li.nb-expanded'), function (l) { l.classList.remove('nb-expanded'); });
      if (on) {
        if (!li.querySelector('.nb-more')) {
          var more = document.createElement('div');
          more.className = 'nb-more small muted';
          var bits = [li.getAttribute('data-src'), li.getAttribute('data-when')].filter(Boolean);
          more.textContent = (bits.length ? bits.join(' · ') + ' · ' : '') + 'Hold 2 seconds to view the news';
          (li.querySelector('.nb-row-in') || li).appendChild(more);
        }
        li.classList.add('nb-expanded');
        setPaused(true);
      }
    };
    win.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    // The hold uses touch events: Android cancels a pointer that rests on a
    // moving list (it takes it for a scroll), which killed the 2-second timer.
    var startHold = function (target, x, y) {
      var li = target.closest && target.closest('li');
      if (!li || (target.closest && target.closest('.nb-actions'))) return;
      held = false; x0 = x; y0 = y;
      clearTimeout(holdTimer);
      holdTimer = setTimeout(function () { held = true; taps = 0; clearTimeout(tapTimer); openSlide(li); }, 2000);
    };
    var cancelHold = function () { clearTimeout(holdTimer); };
    var moved = function (x, y) { if (Math.abs(x - x0) > 14 || Math.abs(y - y0) > 14) cancelHold(); };
    win.addEventListener('touchstart', function (e) { var t = e.touches[0]; if (e.touches.length === 1) startHold(e.target, t.clientX, t.clientY); else cancelHold(); }, { passive: true });
    win.addEventListener('touchmove', function (e) { var t = e.touches[0]; if (t) moved(t.clientX, t.clientY); }, { passive: true });
    win.addEventListener('touchend', cancelHold);
    // A mouse (and the test harness) still works through pointer events.
    win.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'touch') startHold(e.target, e.clientX, e.clientY); });
    win.addEventListener('pointermove', function (e) { if (e.pointerType !== 'touch') moved(e.clientX, e.clientY); });
    win.addEventListener('pointerup', function (e) { if (e.pointerType !== 'touch') cancelHold(); });
    win.addEventListener('click', function (e) {
      e.stopPropagation();
      var rd = e.target.closest && e.target.closest('[data-nb-read]');
      if (rd) { var l = rd.closest('li'); if (l) window.api.openExternal(l.getAttribute('data-link')); return; }
      if (e.target.closest && e.target.closest('[data-nb-close]')) { closeSlides(null); setPaused(false); return; }
      if (held) { held = false; return; }
      var li = e.target.closest && e.target.closest('li');
      if (!li) return;
      if (tapLi !== li) taps = 0;
      tapLi = li;
      taps++;
      clearTimeout(tapTimer);
      tapTimer = setTimeout(function () {
        var n = taps;
        taps = 0;
        if (n === 2) {
          closeSlides(null);
          setPaused(!S.nbPaused);
          toast(S.nbPaused ? 'News paused. Tap twice to play.' : 'News playing.');
        } else if (n >= 3) {
          expand(li);
        }
      }, 400);
    });
  }

  /* ------------------------------------- WAT of the hour and notifications */
  // Every slot (hourly by default, inside the active hours) the phone shows a
  // WAT notification - a 4-8 word line from the word's model sentences with
  // the word in CAPITALS - and about 30 seconds later a News one: a 5-8 word
  // piece of a cached headline that holds a WAT word. The lines, the times and
  // the plan are pure functions in notify-core.js (window.SSB_NOTIFY); the phone
  // bridge (mobile/notify.js) only schedules them. Home shows the same WAT line
  // as "WAT of the hour", on the PC as well, with the word in neon green.
  var NC = window.SSB_NOTIFY || null;
  var WAT_LINES = null;

  // The notification bridge: the phone's, or the smoke suite's stand-in.
  function notifyBridge() {
    if (window.__notifyStub) return window.__notifyStub;
    return window.api && window.api.notifySchedule ? window.api : null;
  }

  function notifyDefaultSections() {
    var p = profile();
    var keys = (p.sections && p.sections.length ? p.sections : ['national', 'defence', 'international']).slice();
    if (p.state) keys.push('state');
    return keys;
  }

  // Settings -> Notifications, with the defaults filled in. News sections
  // default to the profile's (and its state), until the person ticks their own.
  function notifySettings() {
    var raw = (S.config && S.config.notify) || {};
    var o = NC ? NC.settings(raw) : Object.assign({}, raw);
    o.sections = Array.isArray(raw.sections) ? raw.sections.slice() : notifyDefaultSections();
    return o;
  }

  // Board sections that only News notifications want, fetched with the board.
  function notifyOnlySections(onBoard) {
    if (!notifyBridge()) return [];
    var n = notifySettings();
    if (!n.news) return [];
    return NEWS_SECTIONS.filter(function (s) { return n.sections.indexOf(s.key) >= 0 && !onBoard[s.key]; });
  }

  // { word: line } for every word with model sentences, built once.
  function watLines() {
    var hints = S.hints || {};
    var count = Object.keys(hints).length;
    if (WAT_LINES && WAT_LINES.count === count) return WAT_LINES.map;
    var map = {};
    if (NC) Object.keys(hints).forEach(function (w) {
      var line = NC.watLine(w, hints[w]);
      if (line) map[w] = line;
    });
    WAT_LINES = { count: count, map: map };
    return map;
  }

  // Words to send, in a fixed order: those not attempted yet, or all of them
  // once fewer than 20 are left.
  function notifyWatPool() {
    var all = Object.keys(watLines()).sort();
    var fresh = all.filter(function (w) { return !isWatDone(w); });
    return fresh.length >= 20 ? fresh : all;
  }

  // Every WAT word in the app's sets, for finding one in a headline.
  function watWordsAll() {
    var seen = {};
    var out = [];
    var add = function (w) {
      var k = wkey(w);
      if (k && !seen[k]) { seen[k] = 1; out.push(k); }
    };
    allSets('wat').forEach(function (s) { (s.items || []).forEach(add); });
    Object.keys(S.hints || {}).forEach(add);
    return out;
  }

  function watOfHour(now) {
    if (!NC) return null;
    var pool = notifyWatPool();
    if (!pool.length) return null;
    var set = notifySettings();
    var slot = NC.lastSlot(now || Date.now(), set);
    var w = NC.pickWord(pool, slot, set);
    return w ? { word: w, line: watLines()[w], slot: slot } : null;
  }

  // The line as HTML with the WAT word's capitals in the neon class.
  function watLineHtml(line, word) {
    var parts = String(word || '').split(/\s+/);
    return String(line || '').split(' ').map(function (tok) {
      var isWord = /[A-Z]/.test(tok) && tok === tok.toUpperCase() && parts.some(function (p) { return NC && NC.inflects(tok, p); });
      return isWord ? '<b class="nb-wat-word">' + esc(tok) + '</b>' : esc(tok);
    }).join(' ');
  }

  // WAT of the hour on Home cycles (owner, 2026-12-12): the hour's line, then
  // every model sentence of that word with the word in CAPITALS, one every
  // watCycleSec seconds (5 by default), then the next word in the pool.
  function watCycleSec() {
    var v = parseInt(S.config && S.config.watCycleSec, 10);
    return v >= 2 && v <= 60 ? v : 5;
  }
  function capsWord(sentence, word) {
    var parts = String(word || '').split(/\s+/);
    return String(sentence || '').split(' ').map(function (tok) {
      var core = tok.replace(/[^A-Za-z'-]/g, '');
      return core && parts.some(function (p) { return NC && NC.inflects(core, p); }) ? tok.toUpperCase() : tok;
    }).join(' ');
  }
  function watCycleLines(word, first) {
    var h = hintFor(word) || {};
    var out = first ? [first] : [];
    SENTENCE_STYLES.forEach(function (st) {
      var s = h[st.key];
      if (s) out.push(capsWord(String(s).replace(/\.$/, ''), word));
    });
    return out.filter(function (x, i) { return out.indexOf(x) === i; });
  }
  var WAT_CYCLE = null;
  function watCycleNow() {
    var w = watOfHour(Date.now());
    if (!w || !w.word) return null;
    var c = S.watCycle;
    // A new hour starts again from that hour's word.
    // So does a new word for this hour (attempting words changes the pool).
    if (!c || c.slot !== w.slot || c.base !== w.word || c.baseLine !== w.line) {
      c = S.watCycle = { slot: w.slot, base: w.word, baseLine: w.line, word: w.word, lines: watCycleLines(w.word, w.line), i: 0, at: Date.now() };
    }
    return c;
  }
  function watCycleStep() {
    var c = S.watCycle;
    if (!c) return;
    c.i++;
    c.at = Date.now();
    if (c.i >= c.lines.length) {
      var pool = notifyWatPool();
      var at = pool.indexOf(c.word);
      var next = pool[(at + 1) % pool.length] || c.word;
      c.word = next;
      c.lines = watCycleLines(next, watLines()[next]);
      c.i = 0;
    }
  }
  // A changing line fades out, swaps, and fades back in (owner, 2026-12-13:
  // the instant swap looked like a glitch).
  function fadeSwap(el, html) {
    if (!el) return;
    el.classList.add('nb-fading');
    setTimeout(function () { el.innerHTML = html; el.classList.remove('nb-fading'); }, 380);
  }
  function watCycleTick() {
    selfTick();
    var el = document.querySelector('#nbPinned .nb-wat .nb-text');
    var c = S.watCycle;
    if (!el || !c || document.hidden) return;
    if (Date.now() - c.at < watCycleSec() * 1000) return;
    watCycleStep();
    if (c.lines[c.i]) fadeSwap(el, watLineHtml(c.lines[c.i], c.word));
  }

  // "Do you know about yourself?" on Home (owner, 2026-12-13): interview
  // (PIQ/CIQ) questions to think over, one at a time, cycling like the WAT
  // line. Written for this app; grouped by what the interviewer is checking.
  var SELF_QUESTIONS = [
    ['Yourself', 'Describe yourself in three sentences.'],
    ['Yourself', 'Name five of your strengths and give an example of each.'],
    ['Yourself', 'Name three weaknesses and what you are doing about each one.'],
    ['Yourself', 'What makes you happy, and what makes you sad?'],
    ['Yourself', 'What was the best moment of your life so far, and the worst?'],
    ['Yourself', 'What are you afraid of, and how do you deal with it?'],
    ['Yourself', 'How do you keep yourself fit? What did you do this week?'],
    ['Yourself', 'Why do you think you are fit to be an officer?'],
    ['Yourself', 'How would your parents describe you in three words?'],
    ['Yourself', 'How would your best friend describe you?'],
    ['Yourself', 'What do you regret most, and what did it teach you?'],
    ['Yourself', 'Who is your role model, and what have you copied from them?'],
    ['Yourself', 'Tell me about a time you failed. What did you do next?'],
    ['Yourself', 'Tell me about a time you were embarrassed and how you handled it.'],
    ['Yourself', 'What bad habit have you dropped, and how did you do it?'],
    ['Yourself', 'When did you last argue with someone? Who was right?'],
    ['Name', 'What does your name mean, and who chose it?'],
    ['Name', 'Do you live up to your name? Give an example.'],
    ['Name', 'Name a well-known person who shares your name.'],
    ['Family', 'Who is in your family, and what does each person do?'],
    ['Family', 'Are you closer to your mother or your father? Why?'],
    ['Family', 'What have you learnt from your father? From your mother?'],
    ['Family', 'Whom do you go to first when you have a problem?'],
    ['Family', 'How do you help at home on a normal day?'],
    ['Family', 'How do you spend your pocket money, and how much do you save?'],
    ['Family', 'When did your parents last scold you, and why?'],
    ['Family', 'Compare yourself with your brother or sister: one way you are alike, one way you differ.'],
    ['Family', 'Whom do you admire most in your family, and why?'],
    ['Family', 'What do your parents think of your hobbies?'],
    ['Family', 'How do you get on with your neighbours?'],
    ['Friends', 'Who is your best friend? Describe them.'],
    ['Friends', 'Give one good and one bad quality of each of your close friends.'],
    ['Friends', 'Which quality of a friend would you like to learn?'],
    ['Friends', 'How do you make new friends? How many have you made here?'],
    ['Friends', 'Tell me about a time you helped a friend, and a time a friend helped you.'],
    ['Friends', 'What kind of people do you avoid, and why?'],
    ['Friends', 'How do you spend time with your friends?'],
    ['Friends', 'Three differences between you and your best friend?'],
    ['School', 'Walk me through your marks from class 10 to now. Why did they rise or fall?'],
    ['School', 'Which subject did you like most and least? Why?'],
    ['School', 'Which subject were you weak in, and how did you improve?'],
    ['School', 'Name a teacher you liked and one you did not. Why?'],
    ['School', 'Which responsibilities did you hold in school or college?'],
    ['School', 'How did you balance studies, sports and other activities?'],
    ['School', 'Tell me one school memory you will never forget.'],
    ['School', 'Are you satisfied with your marks? Are your parents?'],
    ['School', 'Describe your school: size, students, playground, activities.'],
    ['Routine', 'What is your routine on a weekday? On a weekend?'],
    ['Routine', 'How do you spend your free time?'],
    ['Routine', 'If you had two more free hours a day, what would you do?'],
    ['Hobbies', 'What is your hobby, and since when have you followed it?'],
    ['Hobbies', 'What have you learnt from your hobby?'],
    ['Hobbies', 'Have you achieved anything through your hobby?'],
    ['Hobbies', 'Why did you not make your hobby your career?'],
    ['Hobbies', 'Which newspapers, channels or magazines do you follow, and why?'],
    ['Hobbies', 'Make five questions about your own hobby and answer them.'],
    ['Activities', 'Were you in NCC, NSS or scouts? What did you do there?'],
    ['Activities', 'Which activity gave you your best experience, and which your worst?'],
    ['Activities', 'Who encouraged you to join your activities?'],
    ['Activities', 'Did activities ever hurt your studies? How did you manage?'],
    ['Sports', 'Which sport do you play, and at what level?'],
    ['Sports', 'State three rules of your sport and the size of its field or court.'],
    ['Sports', 'Who captains India in your sport, and what was the last big result?'],
    ['Sports', 'What has sport taught you?'],
    ['Sports', 'Do you prefer indoor or outdoor games? Why?'],
    ['Sports', 'Are you a team member or a captain? What would you change in your team?'],
    ['Hometown', 'Tell me about your hometown: what is it known for?'],
    ['Hometown', 'Who are your MLA, MP, Chief Minister and Governor?'],
    ['Hometown', 'How many districts does your state have? Name its neighbours.'],
    ['Hometown', 'What are the biggest problems of your district? How would you fix one?'],
    ['Hometown', 'If you were made head of your district for a year, what would you change?'],
    ['Hometown', 'Which places should a visitor see in your town and state?'],
    ['Hometown', 'Why was your state in the news recently?'],
    ['Hometown', 'How far is your town from the district headquarters and the state capital?'],
    ['Hometown', 'Name five things from your region: food, festival, place, person, product.'],
    ['Journey', 'How did you reach the SSB centre? How did you plan the journey?'],
    ['Journey', 'What did you notice on the way here?'],
    ['Armed forces', 'Why do you want to join the armed forces? Answer, then ask yourself "why" twice more.'],
    ['Armed forces', 'Who or what inspired you to join?'],
    ['Armed forces', 'A private job pays more and is safer. Why still choose the forces?'],
    ['Armed forces', 'Which arm or branch do you want, and why that one?'],
    ['Armed forces', 'Where and how long is the training for your entry?'],
    ['Armed forces', 'Name the three service chiefs and the Chief of Defence Staff.'],
    ['Armed forces', 'Why are Army Day, Navy Day and Air Force Day celebrated on their dates?'],
    ['Armed forces', 'Name three recent defence deals or joint exercises.'],
    ['Armed forces', 'What change would you like to see in the armed forces?'],
    ['Armed forces', 'What if your parents did not want you to join?'],
    ['Armed forces', 'Where do you see yourself ten years after commissioning?'],
    ['Armed forces', 'What qualities must an officer have? Which do you already show?'],
    ['SSB', 'Which psychology test did you like most, and why?'],
    ['SSB', 'Which GTO task did you like most, and why?'],
    ['SSB', 'Rate yourself out of 10 in psychology and in GTO. Why those numbers?'],
    ['SSB', 'How did you prepare for SSB? What did you learn from it?'],
    ['SSB', 'If you have been before: what was missing then, and what is different now?'],
    ['SSB', 'What will you do if you are not recommended this time?'],
    ['Future', 'What are your plans for the next five years?'],
    ['Future', 'What is your other career option, and how are you preparing for it?'],
    ['Current affairs', 'Tell me five national news items of this month.'],
    ['Current affairs', 'Tell me five international news items that involve India.'],
    ['Current affairs', 'What are today\'s three main headlines?'],
    ['Current affairs', 'How are India\'s relations with its neighbours right now?'],
    ['Organising', 'Your teacher falls ill on the day of a class trip. How do you still run it?'],
    ['Organising', 'How would you organise a cycle race in your town?'],
    ['Quick sums', 'How many centimetres in a foot, and how many feet in a metre?'],
    ['Quick sums', 'Your 100 m time in seconds: what is that speed in km/h?'],
    ['Quick sums', 'Estimate the length and height of the wall in front of you.'],
    ['Quick sums', 'Give five uses of a pencil other than writing.'],
    ['Studies', 'Explain your favourite subject\'s main idea to an eight-year-old.'],
    ['Studies', 'Where do you see your subject used in daily life?'],
    ['General', 'Name the north-eastern states and their capitals.'],
    ['General', 'Name the leaders of India\'s neighbouring countries.'],
    ['General', 'At the end of the interview: what would you like to ask me?']
  ];
  function selfState() {
    var s = S.selfQ;
    if (!s) {
      var order = SELF_QUESTIONS.map(function (_, i) { return i; });
      for (var i = order.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var t = order[i]; order[i] = order[j]; order[j] = t;
      }
      // Half a step behind the WAT line, so the two rows never change together.
      s = S.selfQ = { order: order, i: 0, at: Date.now() + watCycleSec() * 500 };
    }
    return s;
  }
  function selfLineHtml() {
    var s = selfState();
    var q = SELF_QUESTIONS[s.order[s.i % s.order.length]];
    return esc(q[1]) + ' <span class="nb-src">' + esc(q[0]) + '</span>';
  }
  function selfNext() {
    var s = selfState();
    s.i = (s.i + 1) % s.order.length;
    s.at = Date.now();
    fadeSwap(document.querySelector('#nbPinned .nb-self .nb-text'), selfLineHtml());
  }
  function selfTick() {
    var s = S.selfQ;
    if (!s || document.hidden || !document.querySelector('#nbPinned .nb-self')) return;
    if (Date.now() - s.at < watCycleSec() * 1000) return;
    selfNext();
  }

  function buildNotifyPlan(now) {
    var nb = (S.config && S.config.newsBoard) || {};
    return NC.plan({
      now: now,
      settings: notifySettings(),
      hours: 48,
      pool: notifyWatPool(),
      lines: watLines(),
      headlines: nb.items || [],
      words: watWordsAll(),
      newsAt: nb.at || 0
    });
  }

  // Cancel the old schedule and set the next 48 hours: at every app start, on
  // resume, after a news board refresh and whenever Settings change.
  var NOTIFY_SOON = null;
  function rebuildNotifications() {
    var b = notifyBridge();
    if (!b || !NC || !S.config) return Promise.resolve(null);
    var plan = buildNotifyPlan(Date.now());
    S.notifyPlan = plan;
    S.notifyBuiltAt = Date.now();
    return Promise.resolve(b.notifySchedule(plan)).then(function (r) {
      S.notifyLast = r || null;
      return r;
    }, function () { return null; });
  }
  function rebuildNotificationsSoon() {
    clearTimeout(NOTIFY_SOON);
    NOTIFY_SOON = setTimeout(function () {
      rebuildNotifications().then(showNotifyNext);
    }, 250);
  }

  // A board refresh brought headlines that were not there before: one News
  // notification now, inside the active hours, at most every 30 minutes.
  function notifyNewsNow(prevItems) {
    var b = notifyBridge();
    if (!b || !NC || !S.config) return null;
    var n = notifySettings();
    var now = Date.now();
    if (!n.news || !NC.active(now, n) || now - Number(S.config.notifyNewsAt || 0) < 30 * 60 * 1000) return null;
    var old = {};
    (prevItems || []).forEach(function (h) { old[String(h && h.title)] = 1; });
    var fresh = NC.headlinesFor(((S.config.newsBoard || {}).items || []).filter(function (h) { return !old[String(h.title)]; }), n.sections);
    var words = watWordsAll();
    for (var i = 0; i < fresh.length; i++) {
      var got = NC.newsLine(fresh[i].title, words);
      if (!got) continue;
      S.config.notifyNewsAt = now;
      window.api.setConfig({ notifyNewsAt: now });
      var item = { id: 79001, title: 'News', body: got.text, largeBody: NC.newsLong(got.text, got.title, fresh[i]), extra: { kind: 'news', word: got.word, line: got.text, title: got.title, link: fresh[i].link || '' } };
      b.notifyNow([item]);
      return item;
    }
    return null;
  }

  // Settings -> "Send a test notification": one WAT and one News now, from the
  // current settings (switches and news sections), whatever the time.
  function notifyTest() {
    var b = notifyBridge();
    if (!b || !NC) return Promise.resolve({ ok: false, error: 'unsupported' });
    var n = notifySettings();
    var list = [];
    var w = watOfHour(Date.now());
    if (n.wat && w && w.line) list.push({ id: 79002, title: 'WAT', body: w.line, extra: { kind: 'wat', word: w.word, line: w.line } });
    var noNews = false;
    if (n.news) {
      var heads = NC.headlinesFor(((S.config.newsBoard || {}).items || []), n.sections);
      var words = watWordsAll();
      var got = null;
      for (var i = 0; i < heads.length && !got; i++) {
        got = NC.newsLine(heads[i].title, words);
        if (got) { got.link = heads[i].link || ''; got.long = NC.newsLong(got.text, got.title, heads[i]); }
      }
      if (got) list.push({ id: 79003, title: 'News', body: got.text, largeBody: got.long, extra: { kind: 'news', word: got.word, line: got.text, title: got.title, link: got.link } });
      else noNews = true;
    }
    if (!list.length) return Promise.resolve({ ok: false, error: noNews ? 'no-news' : 'all-off', sent: [] });
    return Promise.resolve(b.notifyNow(list)).then(function (r) {
      return Object.assign({ sent: list, noNews: noNews }, r || {});
    });
  }

  // "Update <version> ready - tap to update", when App updates are on.
  function notifyUpdateReady(version) {
    var b = notifyBridge();
    if (!b || !notifySettings().updates) return;
    b.notifyNow([{ id: 79010, title: 'App update', body: 'Update ' + version + ' ready — tap to update', extra: { kind: 'update', version: version } }]);
  }

  // Asked once: after the profile builder on a first start, or at the first
  // start of this version for someone whose profile is already done.
  function askNotifyOnce() {
    var b = notifyBridge();
    if (!b || !b.notifyPermission || !S.config) return;
    var raw = S.config.notify || {};
    if (raw.asked) return;
    S.config.notify = Object.assign({}, raw, { asked: true });
    window.api.setConfig({ notify: S.config.notify });
    b.notifyPermission().then(function (r) {
      if (!r || !r.granted) return;
      rebuildNotifications();
      var n = notifySettings();
      toast('Notifications are on: a WAT tip and a news line ' + notifyFreqText(n) + ', ' + n.from + '–' + n.to + '. Change them in Settings → Notifications.');
    }, function () {});
  }

  function notifyFreqText(n) {
    return n.freq === '2h' ? 'every 2 hours' : n.freq === '4x' ? '4 times a day' : n.freq === 'daily' ? 'once a day at ' + n.dailyAt : 'every hour';
  }

  // A tap on a notification: WAT opens the WAT setup, News opens Home, an
  // update restarts into it. A running test is never left for it.
  function handleNotifyTap(x) {
    x = x || {};
    S.lastTap = x;
    if (testRunning()) { toast('Finish this test first.'); return; }
    if (x.kind === 'wat') {
      openTile('wat');
      if (x.line) toast(x.line);
    } else if (x.kind === 'update') {
      goto('home');
      if (S.patch && S.patch.phase === 'ready') patchAction('restart');
    } else goto('home');
  }

  // A test, a PPDT round or a lecturette in progress.
  function testRunning() {
    return !!S.session || (S.view === 'ppdt' && !!S.pp && S.pp.mode === 'run') || (S.view === 'lecturette' && !!lectState().run);
  }

  // Settings -> Notifications (only where notifications exist: the phone).
  function notifyCardHtml() {
    if (!notifyBridge() || !NC) return '';
    var n = notifySettings();
    var p = profile();
    var opt = function (v, label) { return '<option value="' + v + '"' + (n.freq === v ? ' selected' : '') + '>' + label + '</option>'; };
    var tog = function (label, sub, key) {
      return '<div class="field"><label>' + label + '<br><span class="small muted">' + sub + '</span></label>' +
        '<div class="ctl"><button class="toggle' + (n[key] ? ' on' : '') + '" data-nttoggle="' + key + '" aria-label="' + esc(label) + '"></button></div></div>';
    };
    var secs = [{ key: 'state', label: p.state ? 'My state (' + p.state + ')' : 'My state (pick it in your profile)' }]
      .concat(NEWS_SECTIONS.map(function (s) { return { key: s.key, label: s.label }; }));
    return '<h2>Notifications</h2>' +
      '<div class="card" id="ntCard">' +
      '<p class="small" id="ntStatus" style="margin-top:0">Checking whether notifications are allowed…</p>' +
      tog('WAT tips', 'A short line with a WAT word in CAPITALS, cut from its model sentences — words you have not attempted come first.', 'wat') +
      tog('News', 'About 30 seconds later: a piece of a real headline that holds a WAT word.', 'news') +
      tog('App updates', 'When an update for the app has downloaded.', 'updates') +
      '<div class="field"><label for="ntFreq">How often</label><div class="ctl"><select id="ntFreq" class="textinput">' +
      opt('hourly', 'Every hour') + opt('2h', 'Every 2 hours') + opt('4x', '4 times a day') + opt('daily', 'Once a day') + '</select></div></div>' +
      '<div class="field" id="ntDailyRow"' + (n.freq === 'daily' ? '' : ' hidden') + '><label for="ntDaily">Time<br><span class="small muted">For once a day</span></label>' +
      '<div class="ctl"><input type="time" id="ntDaily" class="textinput" value="' + esc(n.dailyAt) + '" /></div></div>' +
      '<div class="field"><label>Active hours<br><span class="small muted">Nothing is sent outside them.</span></label>' +
      '<div class="ctl"><span class="small muted">from</span><input type="time" id="ntFrom" class="textinput" value="' + esc(n.from) + '" />' +
      '<span class="small muted">to</span><input type="time" id="ntTo" class="textinput" value="' + esc(n.to) + '" /></div></div>' +
      '<p class="small nt-warn" id="ntWarn"></p>' +
      '<h3>Which news</h3><div class="pf-grid">' + secs.map(function (s) {
        return '<label class="pf-opt"><input type="checkbox" data-ntsec="' + s.key + '"' + (n.sections.indexOf(s.key) >= 0 ? ' checked' : '') + ' /> ' + esc(s.label) + '</label>';
      }).join('') + '</div>' +
      '<p class="small muted">Only headlines from the ticked sections are used. A ticked section that is not on your news board is fetched with it, for the notifications only.</p>' +
      '<div class="row"><button class="btn" id="ntTest">Send a test notification</button>' +
      '<button class="btn primary" id="ntAllow" hidden>Allow notifications</button><span class="small muted" id="ntOut"></span></div>' +
      '<p class="small muted" id="ntNext"></p>' +
      '</div>';
  }

  // "Next: Tue 19:00, 20:00 ..." under the card, and the daily-time warning.
  function showNotifyNext() {
    var el = document.getElementById('ntNext');
    var warn = document.getElementById('ntWarn');
    if (!el || !NC) return;
    var n = notifySettings();
    var times = NC.slots(Date.now(), n, 48).slice(0, 6).map(function (t) {
      var d = new Date(t);
      return d.toLocaleDateString(undefined, { weekday: 'short' }) + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    });
    var r = S.notifyLast;
    el.textContent = (!n.wat && !n.news) ? 'WAT tips and News are both off.'
      : times.length ? 'Next: ' + times.join(', ') + (r && r.ok ? ' · ' + r.count + ' scheduled' : '') : 'Nothing to send in the next two days.';
    if (warn) {
      var day = new Date();
      var mins = NC.minutes(n.dailyAt);
      var outside = n.freq === 'daily' && !NC.active(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, mins).getTime(), n);
      warn.textContent = outside ? 'The once-a-day time is outside your active hours, so nothing will be sent. Move one of them.' : '';
    }
  }

  function wireNotifyCard() {
    var card = document.getElementById('ntCard');
    var b = notifyBridge();
    if (!card || !b) return;
    var save = function (patch) {
      S.config.notify = Object.assign({}, S.config.notify || {}, patch);
      window.api.setConfig({ notify: S.config.notify });
      rebuildNotificationsSoon();
      showNotifyNext();
    };
    var status = function () {
      var st = document.getElementById('ntStatus');
      var allow = document.getElementById('ntAllow');
      Promise.resolve(b.notifyStatus ? b.notifyStatus() : { granted: true }).then(function (s) {
        if (!st) return;
        st.textContent = s && s.granted ? 'Notifications are allowed on this phone.' : 'Notifications are not allowed yet.';
        if (allow) allow.hidden = !!(s && s.granted);
      });
    };
    Array.prototype.forEach.call(card.querySelectorAll('[data-nttoggle]'), function (t) {
      t.addEventListener('click', function () {
        var key = t.getAttribute('data-nttoggle');
        var on = !notifySettings()[key];
        t.classList.toggle('on', on);
        var patch = {};
        patch[key] = on;
        save(patch);
      });
    });
    document.getElementById('ntFreq').addEventListener('change', function (e) {
      document.getElementById('ntDailyRow').hidden = e.target.value !== 'daily';
      save({ freq: e.target.value });
    });
    [['ntFrom', 'from'], ['ntTo', 'to'], ['ntDaily', 'dailyAt']].forEach(function (pair) {
      document.getElementById(pair[0]).addEventListener('change', function (e) {
        if (NC.minutes(e.target.value) < 0) return;
        var patch = {};
        patch[pair[1]] = e.target.value;
        save(patch);
      });
    });
    Array.prototype.forEach.call(card.querySelectorAll('[data-ntsec]'), function (c) {
      c.addEventListener('change', function () {
        var keys = Array.prototype.filter.call(card.querySelectorAll('[data-ntsec]'), function (x) { return x.checked; })
          .map(function (x) { return x.getAttribute('data-ntsec'); });
        save({ sections: keys });
        // A section the board does not carry is fetched for the notifications.
        refreshNewsBoard(true, true);
      });
    });
    document.getElementById('ntTest').addEventListener('click', function () {
      var out = document.getElementById('ntOut');
      out.textContent = 'Sending…';
      notifyTest().then(function (r) {
        if (r && r.ok) out.textContent = 'Sent' + (r.noNews ? ' (WAT only: no headline from your ticked sections holds a WAT word yet).' : '.');
        else if (r && r.error === 'all-off') out.textContent = 'WAT tips and News are both off.';
        else if (r && r.error === 'no-news') out.textContent = 'No headline from your ticked sections holds a WAT word yet. Refresh the news board.';
        else if (r && r.error === 'not-allowed') { out.textContent = 'Notifications are not allowed. Tap Allow notifications.'; status(); }
        else out.textContent = 'Could not send: ' + ((r && r.error) || 'unknown');
      });
    });
    document.getElementById('ntAllow').addEventListener('click', function () {
      Promise.resolve(b.notifyPermission()).then(function () { status(); rebuildNotificationsSoon(); });
    });
    status();
    showNotifyNext();
  }

  /* ----------------------------------------------- phone updates (patches) */
  // The phone's screens and features update without a new APK: a signed web
  // patch (mobile/updates.js checks the owner's signature and the zip's SHA-256).
  // Checked at start and at most every 4 hours; downloaded at once on Wi-Fi,
  // else by Download on the news board. When it is ready: "Restart to finish
  // the update" (one tap), or it applies by itself at the next start. Never
  // while a test, a PPDT round or a lecturette runs. The PC has none of this.
  var PATCH_EVERY = 4 * 3600 * 1000;
  function patchSupported() {
    return onPhone() && !!(window.api && window.api.patchCheck) && !!(S.patchState && S.patchState.supported);
  }
  function onWifi() {
    var c = navigator.connection;
    return !!(c && c.type === 'wifi');
  }

  // Resolves to patchCheck's answer, or null when no check was made.
  function checkPatch(force) {
    if (!patchSupported() || S.patchBusy || window.__noStateGate || !S.config) return Promise.resolve(null);
    if (S.patch && (S.patch.phase === 'downloading' || S.patch.phase === 'ready')) return Promise.resolve(null);
    var last = Number(S.config.patchCheckedAt || 0);
    if (!force && Date.now() - last < PATCH_EVERY) return Promise.resolve(null);
    S.patchBusy = true;
    S.config.patchCheckedAt = Date.now();
    window.api.setConfig({ patchCheckedAt: S.config.patchCheckedAt });
    return window.api.patchCheck().then(function (r) {
      S.patchBusy = false;
      if (!r || !r.ok) {
        if (S.config.patchPending) { S.config.patchPending = ''; window.api.setConfig({ patchPending: '' }); }
        return r;
      }
      S.patch = { phase: 'available', m: r.patch, pct: 0 };
      // Remembered so the row comes back after a restart, before the next 4-hour check.
      S.config.patchPending = r.patch.version;
      window.api.setConfig({ patchPending: r.patch.version });
      if (onWifi()) downloadPatch();
      else drawPatchRow();
      return r;
    }, function () { S.patchBusy = false; return null; });
  }

  function downloadPatch() {
    var p = S.patch;
    if (!p || p.phase === 'downloading' || p.phase === 'ready') return;
    p.phase = 'downloading';
    p.pct = 0;
    drawPatchRow();
    window.api.patchDownload(p.m, function (pct) { p.pct = pct; drawPatchRow(); }).then(function (r) {
      if (r && r.ok) {
        p.phase = 'ready';
        S.config.patchPending = '';
        window.api.setConfig({ patchPending: '' });
        notifyUpdateReady(p.m.version);
      } else {
        p.phase = 'failed';
        p.error = (r && r.error) || 'download';
      }
      drawPatchRow();
    });
  }

  function patchAction(what) {
    if (what === 'download' || what === 'retry') {
      if (S.patch && what === 'retry') S.patch.phase = 'available';
      downloadPatch();
      return;
    }
    if (what === 'restart') {
      if (testRunning()) { toast('Finish this test first; the update waits.'); return; }
      if (!S.patch || S.patch.phase !== 'ready' || !window.api.patchApply) return;
      toast('Restarting to finish the update…');
      window.api.patchApply().then(function (r) {
        if (r && r.ok) return;
        S.patch.phase = 'failed';
        S.patch.error = 'apply';
        drawPatchRow();
      });
    }
  }

  function patchRowHtml() {
    var p = S.patch;
    if (!p || !p.m) return '';
    var v = esc(p.m.version);
    var notes = (p.m.notes || []).map(String).join('; ');
    var text;
    var btn = '';
    if (p.phase === 'downloading') {
      text = 'Downloading update ' + v + '… ' + Math.round(p.pct || 0) + '%' +
        '<span class="nb-progress" aria-hidden="true"><i style="width:' + Math.round(p.pct || 0) + '%"></i></span>';
    } else if (p.phase === 'ready') {
      text = 'Update ' + v + ' is downloaded. Restart to finish the update.';
      btn = '<button class="btn sm primary" data-patch="restart">Restart</button>';
    } else if (p.phase === 'failed') {
      text = 'Update ' + v + ' could not be ' + (p.error === 'apply' ? 'applied' : 'downloaded') + '.';
      btn = '<button class="btn sm" data-patch="retry">Try again</button>';
    } else {
      text = 'Update ' + v + ' is ready: ' + esc(notes || 'improvements');
      btn = '<button class="btn sm primary" data-patch="download">Download</button>';
    }
    return '<div class="nb-pin nb-update" id="nbUpdate"><span class="nb-tag">Update</span><span class="nb-text">' + text + '</span>' + btn + '</div>';
  }

  function boardPinnedHtml() {
    var c = watCycleNow();
    var line = c && c.lines[c.i];
    if (c && !WAT_CYCLE) WAT_CYCLE = setInterval(watCycleTick, 1000);
    var wat = line
      ? '<div class="nb-pin nb-wat"><span class="nb-tag">WAT of the hour</span><span class="nb-text">' + watLineHtml(line, c.word) + '</span></div>'
      : '';
    var self = '<div class="nb-pin nb-self"><span class="nb-tag">Do you know about yourself?</span>' +
      '<span class="nb-text">' + selfLineHtml() + '</span></div>';
    if (!WAT_CYCLE) WAT_CYCLE = setInterval(watCycleTick, 1000);
    return patchRowHtml() + wat + self;
  }

  // Progress and state changes redraw only the pinned rows, so the rolling
  // headlines do not jump.
  function drawPatchRow() {
    var el = document.getElementById('nbPinned');
    if (el) el.innerHTML = boardPinnedHtml();
  }
  // Notices and the donation QR arrive with the content pack; fetch it quietly
  // at most every six hours when online, so a phone sees new notices without
  // anyone pressing Refresh content.
  function autoRefreshContent() {
    if (S.isMaster || !window.api.contentFetch || !S.config.onlineEnabled) return;
    var last = Number(S.config.contentCheckedAt || 0);
    if (Date.now() - last < 6 * 3600 * 1000) return;
    S.config.contentCheckedAt = Date.now();
    window.api.setConfig({ contentCheckedAt: S.config.contentCheckedAt });
    window.api.contentFetch().then(function (r) {
      if (!r || !r.ok || !r.pack) return;
      var old = S.config.sharedContent;
      if (old && old.version === r.pack.version) return;
      S.config.sharedContent = r.pack;
      // The pack's lecture topics join the list, as Refresh content does.
      S.lectures = lectWithWritten(S.lecturesBase || []);
      window.api.setConfig({ sharedContent: r.pack }).then(function () {
        if (S.view === 'home') render();
        scanMeanings();
      });
    }).catch(function () {});
  }

  /* ------------------------------------- suggestion box (every screen) */
  // A red neon box at the foot of every screen. Sending opens a GitHub issue
  // form in the browser, filled in with the section and the text; the person
  // attaches a screenshot or a file there. Nothing is sent from the app itself,
  // and no personal data of the phone is read.
  var INBOX_REPO_DEFAULT = 'yoggi1234/SSB-Prep-Trainer';
  function inboxRepo() {
    var pack = S.config && S.config.sharedContent;
    return (S.isMaster && S.config.inboxRepo) || (pack && pack.inboxRepo) || INBOX_REPO_DEFAULT;
  }
  function sectionName(view) {
    var v = String(view || S.view || 'home');
    if (v === 'setup' && S.pending && S.pending.test) v = S.pending.test;
    var t = TILES.filter(function (x) { return x.id === v; })[0];
    return t ? t.label : v === 'home' ? 'Home' : v === 'owner' ? 'Owner desk' : v.charAt(0).toUpperCase() + v.slice(1);
  }
  function suggestBoxHtml() {
    return '<div class="suggest-neon" id="suggestBox">' +
      '<span class="sn-ico">' + (icon('suggest') || '💡') + '</span>' +
      '<span class="sn-text"><b>Suggestion box</b><span>Something to improve in ' + esc(sectionName()) + '? Share it with a screenshot.</span></span>' +
      '<button class="btn sm sn-btn" id="suggestGo">Suggest</button>' +
      '</div>';
  }
  function wireSuggestBox() {
    var b = document.getElementById('suggestGo');
    if (!b) return;
    b.addEventListener('click', function () {
      S.suggestFrom = sectionName();
      goto('suggest');
    });
  }
  function issueUrl(kind, section, text) {
    var title = '[' + kind + '] ' + section + ': ' + String(text || '').replace(/\s+/g, ' ').trim().slice(0, 70);
    var bodyText = String(text || '').trim().slice(0, 1500) +
      '\n\n---\nSection: ' + section + '\nType: ' + kind + '\nApp: SSB Prep Trainer ' + ((S.update && (S.update.current || S.update.version)) || '') + ' (' + (onPhone() ? 'Android' : 'Windows') + ')' +
      '\n\nAttach your screenshot or file below (drag it in, or tap the paper-clip).';
    var url = 'https://github.com/' + inboxRepo() + '/issues/new?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(bodyText);
    // Keep well under the length GitHub accepts (Hindi text grows a lot when encoded).
    while (url.length > 3800 && bodyText.length > 100) {
      bodyText = bodyText.slice(0, Math.floor(bodyText.length * 0.8));
      url = 'https://github.com/' + inboxRepo() + '/issues/new?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(bodyText);
    }
    return url;
  }
  function renderSuggest() {
    var from = S.suggestFrom || 'Home';
    var mine = (S.config.mySuggestions || []).slice(0, 10);
    body(
      '<h1>Suggestions</h1>' +
      '<p class="lead">Tell the owner what to improve, or send your own WAT, SRT, TAT or PPDT sets. It opens a short form on GitHub (a free account is needed once). ' +
      'Attach a screenshot or your file there.</p>' +
      '<div class="note">Whatever you send on GitHub is <b>public</b>. Do not include your phone number, address or other personal details.</div>' +
      '<div class="card">' +
      '<div class="field"><label>About</label><div class="ctl"><select id="sgSection">' +
      ['Home'].concat(TILES.map(function (t) { return t.label; })).map(function (n) {
        return '<option' + (n === from ? ' selected' : '') + '>' + esc(n) + '</option>';
      }).join('') + '</select></div></div>' +
      '<div class="field"><label>Type</label><div class="ctl"><select id="sgKind">' +
      ['Suggestion', 'Material', 'Problem'].map(function (k) { return '<option>' + k + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="field"><label>Your message</label><div class="ctl"><textarea id="sgText" rows="5" class="textinput" placeholder="What should change, or what set are you sending?"></textarea></div></div>' +
      '<div class="field"><label>Screenshot or file<br><span class="small muted">Up to 3, 8 MB each: pictures, PDF, Excel, text</span></label>' +
      '<div class="ctl"><input type="file" id="sgFiles" multiple accept="image/*,.pdf,.xlsx,.xls,.csv,.txt" /></div></div>' +
      '<div class="row">' +
      (onPhone() ? '' : '<button class="btn" id="sgShot">Take a screenshot of the app</button>') +
      '<button class="btn primary" id="sgSend">Send</button></div>' +
      '<div class="note import-out" id="sgOut" hidden></div>' +
      '<p class="small muted">' + (onPhone()
        ? 'Screenshot: press Power + Volume down on the screen you mean, then attach it above.'
        : 'A screenshot is saved in Pictures\\SSB Prep Screenshots and attached for you.') +
      ' No account is needed. Do not send personal details.</p>' +
      '</div>' +
      (mine.length ? '<h2>Sent from this device</h2><div class="card">' + mine.map(function (m) {
        return '<div class="small"><b>' + esc(m.kind) + '</b> · ' + esc(m.section) + ' · ' + esc(m.at) + ' — ' + esc(m.text.slice(0, 120)) + '</div>';
      }).join('') + '</div>' : '')
    );
    var out = document.getElementById('sgOut');
    var say = function (t) { out.textContent = t; out.hidden = false; };
    var shots = [];
    var shot = document.getElementById('sgShot');
    if (shot) shot.addEventListener('click', function () {
      if (!window.api.screenCapture) return;
      window.api.screenCapture().then(function (r) {
        if (!r || !r.ok) { toast('Could not take a screenshot.'); return; }
        shots.push({ name: r.name, base64: r.base64 });
        toast('Screenshot taken; it goes with your message.');
      });
    });
    var readFile = function (f) {
      return new Promise(function (resolve) {
        if (f.size > 8 * 1024 * 1024) { toast(f.name + ' is over 8 MB and was left out.'); return resolve(null); }
        var r = new FileReader();
        r.onload = function () { resolve({ name: f.name, base64: String(r.result).split(',')[1] || '' }); };
        r.onerror = function () { resolve(null); };
        r.readAsDataURL(f);
      });
    };
    document.getElementById('sgSend').addEventListener('click', function () {
      var btn = document.getElementById('sgSend');
      var text = document.getElementById('sgText').value.trim();
      if (!text) { toast('Write a line first.'); return; }
      var kind = document.getElementById('sgKind').value;
      var section = document.getElementById('sgSection').value;
      var today = new Date().toISOString().slice(0, 10);
      var sentToday = (S.config.mySuggestions || []).filter(function (m) { return m.at === today && m.direct; }).length;
      if (sentToday >= 5) { say('You can send 5 messages a day. Please try again tomorrow.'); return; }
      var remember = function (direct) {
        var list = [{ kind: kind, section: section, text: text, at: today, direct: direct }].concat(S.config.mySuggestions || []).slice(0, 30);
        S.config.mySuggestions = list;
        window.api.setConfig({ mySuggestions: list });
      };
      var picked = Array.prototype.slice.call((document.getElementById('sgFiles').files) || []).slice(0, 3);
      var ready = window.api.inboxReady ? window.api.inboxReady() : Promise.resolve({ ok: false });
      ready.then(function (st) {
        if (!st || !st.ok) {
          // The owner has not set up the inbox yet: fall back to the GitHub form.
          remember(false);
          window.api.openExternal(issueUrl(kind, section, text));
          say('Direct sending is not set up yet, so GitHub opens in your browser: attach your file there and press Submit.');
          return;
        }
        btn.disabled = true;
        say('Sending…');
        return Promise.all(picked.map(readFile).concat(shots)).then(function (files) {
          return window.api.inboxSend({ kind: kind, section: section, text: text, files: files.filter(Boolean).slice(0, 3) });
        }).then(function (r) {
          btn.disabled = false;
          if (r && r.ok) {
            remember(true);
            shots = [];
            document.getElementById('sgText').value = '';
            say('Sent. Thank you! The owner will read it' + (r.files ? ' with your ' + r.files + ' file' + (r.files > 1 ? 's' : '') : '') + '.');
          } else {
            say(r && r.error === 'offline' ? 'Turn on Online lookup in Settings, then send again.'
              : r && r.error === 'bad-key' ? 'The inbox is closed right now (the owner\'s key changed). Please try again after the next content update.'
              : 'Could not send just now. Check the internet and try again.');
          }
        });
      });
    });
  }

  /* -------------------------------------------------------------- donate */
  function donateInfo() {
    if (S.isMaster) return S.config.masterDonate || {};
    var pack = S.config && S.config.sharedContent;
    return (pack && pack.donate) || {};
  }
  /* ---- Share the app (everyone, PC and phone) ----
   * Download for PC, Download for Android and Share. The links are the newest
   * GitHub release, which holds only the user copies: the owner's MASTER marker
   * is a separate file on his PC and never part of a release, so whoever opens
   * these gets the user version. Offline, the release page link is used. */
  var APP_REPO = 'https://github.com/yoggi1234/SSB-Prep-Trainer';
  var APP_PAGE = APP_REPO + '/releases/latest';
  function appLinks() {
    var u = S.update;
    var tag = u && u.ok && /^v?\d+(\.\d+){2,3}$/.test(String(u.latest || '')) ? String(u.latest) : '';
    if (!tag) return { tag: '', pc: APP_PAGE, android: APP_PAGE, page: APP_PAGE };
    var v = tag.replace(/^v/, '');
    var base = APP_REPO + '/releases/download/' + encodeURIComponent(tag) + '/SSB-Prep-Trainer-' + v;
    return { tag: tag, pc: base + '-win-x64.zip', android: base + '-android.apk', page: APP_PAGE };
  }
  function shareAppText() {
    return 'SSB Prep Trainer: free SSB practice app (WAT, TAT, SRT, PPDT, lecturette, news). ' +
      'Download for PC or Android: ' + APP_PAGE;
  }
  function renderShareApp() {
    if (S.update === undefined && window.api.updateCheck && S.config.onlineEnabled && !window.__noStateGate) {
      checkUpdate().then(function () { if (S.view === 'shareapp') render(); });
    }
    var L = appLinks();
    var phone = onPhone();
    body(
      '<h1>Share the app</h1>' +
      '<p class="lead">Free for every SSB aspirant. Download it for a PC or a phone, or send it to a friend.' +
      (L.tag ? ' Newest version: <b>' + esc(L.tag) + '</b>.' : '') + '</p>' +
      '<div class="card share-app" id="shareApp">' +
      '<div class="sa-row"><div><b>Download for PC</b><br><span class="small muted">Windows 10/11, 64-bit. Unzip and open <b>SSB Prep Trainer.exe</b>.</span></div>' +
      '<button class="btn primary" data-sa="pc">Download for PC</button></div>' +
      '<div class="sa-row"><div><b>Download for Android</b><br><span class="small muted">Open the APK and allow "Install unknown apps" once. Your data stays when you update.</span></div>' +
      '<button class="btn primary" data-sa="android">Download for Android</button></div>' +
      '<div class="sa-row"><div><b>Share</b><br><span class="small muted">' + (phone ? 'Send the download link on WhatsApp, Telegram or any app.' : 'Copy the download link, or send it on WhatsApp.') + '</span></div>' +
      '<span class="row"><button class="btn" data-sa="share">' + (phone ? 'Share' : 'Copy link') + '</button>' +
      (phone ? '' : '<button class="btn ghost" data-sa="wa">WhatsApp</button>') + '</span></div>' +
      '</div>' +
      '<p class="small muted">Downloads come from the app\'s GitHub release page. The Windows files are not code-signed, so Windows may ask once ("More info → Run anyway").</p>'
    );
    var card = document.getElementById('shareApp');
    card.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-sa]') : null;
      if (!b) return;
      var k = b.getAttribute('data-sa');
      var links = appLinks();
      if (k === 'pc' || k === 'android') { window.api.openExternal(links[k]); return; }
      if (k === 'wa') { window.api.openExternal('https://wa.me/?text=' + encodeURIComponent(shareAppText())); return; }
      var P = window.Capacitor && window.Capacitor.Plugins;
      if (phone && P && P.Share) {
        P.Share.share({ title: 'SSB Prep Trainer', text: shareAppText(), url: APP_PAGE, dialogTitle: 'Share the app' }).catch(function () {});
        return;
      }
      var txt = shareAppText();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () { toast('Link copied. Paste it in any chat.'); }, function () { toast(APP_PAGE); });
      } else toast(APP_PAGE);
    });
  }

  function renderDonate() {
    var d = donateInfo();
    var qr = typeof d.qr === 'string' && /^data:image\/(png|jpe?g|webp);base64,/i.test(d.qr) ? d.qr : '';
    body(
      '<h1>Donate</h1>' +
      '<p class="lead">This app is free, offline and has no ads, and it will stay that way. If it has helped your preparation, ' +
      'your support can help it reach the <b>Google Play Store</b>: one-tap installs, automatic updates and an app every phone trusts, ' +
      'so thousands more candidates can practise for their SSB. Every donation, big or small, brings that day closer, and I will be happy ' +
      'to publish it there as soon as we get there together.</p>' +
      // On the very first start this screen comes before the profile builder.
      (S.donateIntro ? '<div class="row"><button class="btn primary" id="dnSkip">Skip</button></div>' : '') +
      '<div class="card donate-card">' +
      (qr
        ? '<img class="donate-qr" src="' + esc(qr) + '" alt="Payment QR code" />' +
          (d.upi ? '<p><b>UPI:</b> ' + esc(d.upi) + '</p>' : '') +
          (d.note ? '<p class="small muted">' + esc(d.note) + '</p>' : '') +
          '<p class="small muted">Scan with any UPI app. Pay only what you are happy to give.</p>'
        : '<p class="muted">Donations are not open yet. The payment QR will appear here when the owner adds it.</p>') +
      '</div>'
    );
    var skip = document.getElementById('dnSkip');
    if (skip) skip.addEventListener('click', function () {
      S.donateIntro = false;
      S.config.donateIntroSeen = true;
      window.api.setConfig({ donateIntroSeen: true });
      goto('profile');
    });
  }

  /* ---------------------------------------------------- owner desk (master) */
  // Only on the master PC: write the bulletin, set the donation QR (both sent
  // with Publish), and read the GitHub inbox of suggestions and material.
  /* ---- Share the app (master PC): the latest user zip and APK, kept ready ---- */
  function shareSize(n) {
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }
  function shareCardHtml() {
    if (!window.api.shareStatus) return '';
    if (S.shareSt === undefined) {
      S.shareSt = null;
      window.api.shareStatus().then(function (st) {
        S.shareSt = st || {};
        // Kept current by itself: a check every six hours while online (never
        // in the test run, which must not download a 180 MB release).
        var testRun = window.__noStateGate || /[?&]smoke=1/.test(location.search);
        if (!testRun && S.config.onlineEnabled && Date.now() - Number(S.shareSt.checkedAt || 0) > 6 * 3600 * 1000) shareRefresh(true);
        if (S.view === 'owner') render();
      });
    }
    var st = S.shareSt || {};
    var files = st.files || [];
    var label = function (n) { return /\.apk$/i.test(n) ? 'Phone app (APK)' : 'PC user copy (zip)'; };
    return '<h2>Share the app</h2><div class="card" id="shareCard">' +
      '<p class="small muted" style="margin-top:0">The latest user copy for PCs and the phone app, downloaded from the newest release and kept on this PC' +
      (st.dir ? ' in <b>' + esc(st.dir) + '</b>' : '') + '. Save a copy to a pen drive, send it on WhatsApp or LocalSend, or copy the download link.</p>' +
      (S.shareBusy ? '<p class="small">Getting the latest files… (the zip is about 180 MB)</p>' : '') +
      (files.length ? files.map(function (f) {
        return '<div class="att-row"><span><b>' + esc(label(f.name)) + '</b><br><span class="small muted">' + esc(f.name) + ' · ' + esc(shareSize(f.size)) + '</span></span>' +
          '<span class="row"><button class="btn sm primary" data-share-save="' + esc(f.name) + '">Save a copy…</button>' +
          '<button class="btn sm" data-share-show="' + esc(f.name) + '">Show in folder</button>' +
          (f.url ? '<button class="btn sm" data-share-link="' + esc(f.url) + '">Copy link</button>' : '') + '</span></div>';
      }).join('') : '<p class="small muted">' + (S.shareBusy ? '' : 'No files yet: press Get latest.') + '</p>') +
      '<div class="row"><button class="btn" id="shareRefresh"' + (S.shareBusy ? ' disabled' : '') + '>Get latest</button>' +
      (st.version ? '<span class="chip">' + esc(st.version) + '</span>' : '') +
      (st.page ? '<button class="btn sm ghost" data-share-link="' + esc(st.page) + '">Copy release page link</button>' : '') + '</div>' +
      '<div class="note import-out" id="shareOut"' + (S.shareMsg ? '' : ' hidden') + '>' + esc(S.shareMsg || '') + '</div></div>';
  }
  function shareRefresh(quiet) {
    if (S.shareBusy) return;
    S.shareBusy = true;
    if (!quiet) S.shareMsg = '';
    if (S.view === 'owner') render();
    Promise.resolve(window.api.shareRefresh()).then(function (st) {
      S.shareBusy = false;
      S.shareSt = st || S.shareSt;
      if (st && st.ok) S.shareMsg = st.fetched ? 'Updated to ' + st.version + '.' : 'Already the latest (' + (st.version || '?') + ').';
      else S.shareMsg = st && st.error === 'offline' ? 'Turn on online lookup in Settings to get the latest files.' : 'Could not reach GitHub just now; the files you have stay ready.';
      if (S.view === 'owner') render();
    }, function () {
      S.shareBusy = false;
      if (S.view === 'owner') render();
    });
  }
  function wireShareCard() {
    var card = document.getElementById('shareCard');
    if (!card) return;
    var r = document.getElementById('shareRefresh');
    if (r) r.addEventListener('click', function () { shareRefresh(false); });
    card.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-share-save], [data-share-show], [data-share-link]') : null;
      if (!b) return;
      if (b.hasAttribute('data-share-save')) {
        window.api.shareSaveAs(b.getAttribute('data-share-save')).then(function (res) {
          if (res && res.ok) toast('Saved: ' + res.file);
        });
      } else if (b.hasAttribute('data-share-show')) {
        window.api.shareShow(b.getAttribute('data-share-show'));
      } else {
        var url = b.getAttribute('data-share-link');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () { toast('Link copied.'); }, function () { toast(url); });
        } else toast(url);
      }
    });
  }

  function renderOwner() {
    if (!S.isMaster) return goto('home');
    if (S.ownerSt === undefined) {
      S.ownerSt = null;
      window.api.ownerStatus().then(function (st) { S.ownerSt = st || {}; if (S.view === 'owner') render(); });
    }
    var st = S.ownerSt || {};
    var bl = S.config.masterBulletin || [];
    var d = S.config.masterDonate || {};
    var inbox = S.ownerInbox;
    var lockCard = '<h2>Owner lock and keys</h2><div class="card" id="owLock">' +
      (st.locked && !st.open
        ? '<p class="small">Your keys are locked. Enter your password to use Publish and the inbox.</p>' +
          '<div class="row"><input type="password" id="owPw" class="textinput" placeholder="Owner password" autocomplete="off" /><button class="btn primary" id="owUnlock">Unlock</button></div>'
        : '<div class="field"><label>Publishing key<br><span class="small muted">Contents: Read and write on SSB-Prep-Trainer · ' + (st.hasMaster ? 'saved' : 'not set') + '</span></label>' +
          '<div class="ctl"><input type="password" id="owMasterKey" class="textinput" autocomplete="off" placeholder="' + (st.hasMaster ? '•••••••• (saved)' : 'github_pat_…') + '" /> <button class="btn sm" data-savekey="masterToken">Save</button></div></div>' +
          '<div class="field"><label>Inbox key<br><span class="small muted">Issues and Contents: Read and write on the inbox repo ONLY · ' + (st.hasInbox ? 'saved' : 'not set') + '</span></label>' +
          '<div class="ctl"><input type="password" id="owInboxKey" class="textinput" autocomplete="off" placeholder="' + (st.hasInbox ? '•••••••• (saved)' : 'github_pat_…') + '" /> <button class="btn sm" data-savekey="inboxKey">Save</button></div></div>' +
          (st.locked
            ? '<div class="row"><button class="btn" id="owRelock">Lock now</button><input type="password" id="owPwOff" class="textinput" placeholder="Password, to remove the lock" autocomplete="off" /><button class="btn ghost" id="owLockOff">Remove the lock</button></div>' +
              '<p class="small muted">Locked: your keys are stored only encrypted with your password. They stay unlocked until you close the app or press Lock now.</p>'
            : '<div class="row"><input type="password" id="owPw1" class="textinput" placeholder="New owner password (6+ letters)" autocomplete="off" /><input type="password" id="owPw2" class="textinput" placeholder="Again" autocomplete="off" /><button class="btn primary" id="owLockOn">Lock my keys with this password</button></div>' +
              '<p class="small muted">Once locked, anyone who copies this PC\'s files or the source code gets no usable key. Forget the password and you simply make new keys on GitHub.</p>')) +
      '<details class="small"><summary><b>Set up the inbox once (no account needed by users)</b></summary><ol>' +
      '<li>On github.com: New repository → name <b>SSB-Prep-Inbox</b> → <b>Private</b> → Create.</li>' +
      '<li>Settings → Developer settings → Fine-grained tokens → Generate new token: Repository access <b>Only select repositories → SSB-Prep-Inbox</b>; Permissions: <b>Issues: Read and write</b>, <b>Contents: Read and write</b>; expiry 1 year.</li>' +
      '<li>Paste it above as the <b>Inbox key</b>, write <b>yoggi1234/SSB-Prep-Inbox</b> as the inbox repo below, Save.</li>' +
      '<li>The key stays on this PC: <b>Publish never sends it</b>. A key inside the app could be dug out and would let anyone read and delete every suggestion and file. Phones can send suggestions again once a small write-only relay holds the key.</li></ol></details>' +
      '</div>';
    body(
      '<h1>Owner desk</h1>' +
      '<p class="lead">Notices and the donation QR go to every phone with <b>Publish</b> (Add material → Master copy). Phones pick them up on their own within six hours.</p>' +
      shareCardHtml() +
      lockCard +
      '<h2>Bulletin</h2><div class="card">' +
      '<div class="field"><label>New notice<br><span class="small muted">Up to 280 letters</span></label><div class="ctl"><textarea id="owBul" rows="3" maxlength="280" class="textinput" placeholder="New WAT sets uploaded! If you have sets, send them from Suggestions."></textarea></div></div>' +
      '<div class="row"><button class="btn" id="owBulAdd">Add notice</button><button class="btn" id="owPreview">Preview as phones see it</button><button class="btn primary" id="owPublish">Publish now</button></div>' +
      (bl.length ? bl.map(function (b, i) {
        return '<div class="att-row"><span class="small">' + esc(b.at) + '</span><span>' + esc(b.text) + '</span><button class="btn sm ghost" data-bul-del="' + i + '">Remove</button></div>';
      }).join('') : '<p class="small muted">No notices yet.</p>') +
      '<div class="note import-out" id="owOut" hidden></div></div>' +
      '<h2>Donation QR</h2><div class="card">' +
      (d.qr ? '<img class="donate-qr" src="' + esc(d.qr) + '" alt="Donation QR" />' : '<p class="small muted">No QR set: phones show "Donations are not open yet".</p>') +
      '<div class="field"><label>UPI id (optional)</label><div class="ctl"><input id="owUpi" class="textinput" value="' + esc(d.upi || '') + '" /></div></div>' +
      '<div class="field"><label>Note (optional)</label><div class="ctl"><input id="owNote" class="textinput" maxlength="160" value="' + esc(d.note || '') + '" /></div></div>' +
      '<div class="row"><button class="btn" id="owQr">' + (d.qr ? 'Replace QR picture' : 'Choose QR picture') + '</button>' +
      '<button class="btn" id="owDonSave">Save</button>' + (d.qr ? '<button class="btn ghost" id="owQrDel">Remove QR</button>' : '') + '</div></div>' +
      '<h2>Practice links</h2><div class="card" id="owLinks">' +
      '<p class="small muted" style="margin-top:0">Links to practice material on other sites, shown under “Practice from the web” in Discover on every phone after <b>Publish</b>. ' +
      'They open in the person\'s browser; nothing from those sites is copied into the app. Up to 40.</p>' +
      '<div class="row"><input id="owLinkTitle" class="textinput" maxlength="80" placeholder="Title, e.g. 50 PPDT pictures" />' +
      '<input id="owLinkUrl" class="textinput" maxlength="500" placeholder="https://…" />' +
      '<select id="owLinkKind" class="textinput">' + DISC_LINK_KINDS.map(function (k) { return '<option value="' + k + '">' + k + '</option>'; }).join('') + '</select>' +
      '<button class="btn" id="owLinkAdd">Add link</button></div>' +
      (discCleanLinks(S.config.masterLinks).length ? discCleanLinks(S.config.masterLinks).map(function (l, i) {
        return '<div class="att-row"><span class="chip">' + esc(l.kind) + '</span><span>' + esc(l.title) + ' <span class="small muted">' + esc(l.host) + '</span></span>' +
          '<button class="btn sm ghost" data-link-del="' + i + '">Remove</button></div>';
      }).join('') : '<p class="small muted">No links yet.</p>') +
      '</div>' +
      '<h2>Inbox: suggestions and material</h2><div class="card">' +
      '<div class="field"><label>GitHub repo for the inbox</label><div class="ctl"><input id="owRepo" class="textinput" value="' + esc(inboxRepo()) + '" /> <button class="btn sm" id="owRepoSave">Save</button></div></div>' +
      '<div class="row"><button class="btn primary" id="owInbox">Check the inbox</button></div>' +
      (inbox === 'loading' ? '<p class="muted">Reading…</p>'
        : inbox && inbox.error ? '<div class="note">' + esc(inbox.error) + '</div>'
        : inbox && inbox.items ? (inbox.items.length ? inbox.items.map(function (it) {
          return '<div class="inbox-item"><div><b>' + esc(it.title) + '</b> <span class="small muted">#' + it.number + ' · ' + esc(it.at) + ' · ' + esc(it.user) + '</span></div>' +
            '<div class="small">' + esc(it.text.slice(0, 400)) + '</div>' +
            (it.files.length ? '<div class="row">' + it.files.map(function (f) {
              return /^inbox\//.test(f)
                ? '<button class="btn sm" data-infile="' + esc(f) + '" data-num="' + it.number + '">Download ' + esc(f.split('/').pop().replace(/^[a-z0-9]+-\d-/, '')) + '</button>'
                : '<button class="btn sm ghost" data-external="' + esc(f) + '">Open attachment</button>';
            }).join('') + '</div>' : '') +
            '<div class="small sug-act"><b>Suggested action:</b> ' + esc(it.action) + '</div>' +
            '<div class="row"><button class="btn sm" data-external="' + esc(it.url) + '">Open on GitHub</button>' +
            '<button class="btn sm ghost" data-close="' + it.number + '">Mark done (close)</button></div></div>';
        }).join('') : '<p class="small muted">The inbox is empty.</p>') : '') +
      '</div>'
    );
    var out = document.getElementById('owOut');
    var say = function (t) { out.textContent = t; out.hidden = false; };
    document.getElementById('owBulAdd').addEventListener('click', function () {
      var t = document.getElementById('owBul').value.trim();
      if (!t) return;
      var list = [{ text: t.slice(0, 280), at: new Date().toISOString().slice(0, 10) }].concat(S.config.masterBulletin || []).slice(0, 20);
      S.config.masterBulletin = list;
      window.api.setConfig({ masterBulletin: list }).then(render);
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-bul-del]'), function (b) {
      b.addEventListener('click', function () {
        var list = (S.config.masterBulletin || []).slice();
        list.splice(parseInt(b.getAttribute('data-bul-del'), 10), 1);
        S.config.masterBulletin = list;
        window.api.setConfig({ masterBulletin: list }).then(render);
      });
    });
    document.getElementById('owPreview').addEventListener('click', function () { openNotices(true); });
    var ownerDo = function (p, okMsg) {
      return p.then(function (r) {
        if (r && r.ok) { S.ownerSt = r; if (okMsg) toast(okMsg); render(); }
        else toast(r && r.error === 'wrong' ? 'Wrong password.' : r && r.error === 'short' ? 'Use at least 6 letters.' : r && r.error === 'locked' ? 'Unlock first.' : 'Could not do that.');
      });
    };
    var unl = document.getElementById('owUnlock');
    if (unl) unl.addEventListener('click', function () { ownerDo(window.api.ownerUnlock(document.getElementById('owPw').value), 'Unlocked for this session.'); });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-savekey]'), function (b) {
      b.addEventListener('click', function () {
        var name = b.getAttribute('data-savekey');
        var v = document.getElementById(name === 'inboxKey' ? 'owInboxKey' : 'owMasterKey').value.trim();
        if (v && !/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(v)) { toast('That does not look like a GitHub key (it starts with github_pat_).'); return; }
        ownerDo(window.api.ownerSetSecret(name, v), v ? 'Key saved on this PC.' : 'Key removed.');
      });
    });
    var on1 = document.getElementById('owLockOn');
    if (on1) on1.addEventListener('click', function () {
      var a = document.getElementById('owPw1').value;
      if (a !== document.getElementById('owPw2').value) { toast('The two passwords differ.'); return; }
      ownerDo(window.api.ownerLock(a), 'Keys locked with your password.');
    });
    var rel = document.getElementById('owRelock');
    if (rel) rel.addEventListener('click', function () { ownerDo(window.api.ownerRelock(), 'Locked.'); });
    var off = document.getElementById('owLockOff');
    if (off) off.addEventListener('click', function () {
      if (!window.confirm('Remove the password lock? Your keys will be stored without it.')) return;
      ownerDo(window.api.ownerUnlockForGood(document.getElementById('owPwOff').value), 'Lock removed.');
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-infile]'), function (b) {
      b.addEventListener('click', function () {
        b.disabled = true;
        window.api.inboxFile(inboxRepo(), b.getAttribute('data-infile'), b.getAttribute('data-num')).then(function (r) {
          b.disabled = false;
          toast(r && r.ok ? 'Saved: ' + r.path : 'Could not download it' + (r && r.error ? ' (' + r.error + ')' : '') + '.');
        });
      });
    });
    wireShareCard();
    document.getElementById('owPublish').addEventListener('click', function () {
      if (st.locked && !st.open) { say('Unlock your keys first (Owner lock, above).'); return; }
      if (st.hasMaster === false) { say('Save the publishing key first (Owner lock and keys, above).'); return; }
      say('Publishing…');
      window.api.contentPublish(masterPack()).then(function (r) {
        if (r && r.ok) {
          S.config.masterPublished = { version: r.version, published: r.published };
          window.api.setConfig({ masterPublished: S.config.masterPublished });
          say('Published v' + r.version + '. Phones pick it up within six hours, or at once with Refresh content.');
        } else say('Could not publish: ' + ((r && (r.detail || r.error)) || 'unknown') + '.');
      });
    });
    var saveDonate = function (patch) {
      var next = Object.assign({}, S.config.masterDonate || {}, patch);
      next.upi = (document.getElementById('owUpi').value || '').trim().slice(0, 80);
      next.note = (document.getElementById('owNote').value || '').trim().slice(0, 160);
      S.config.masterDonate = next;
      return window.api.setConfig({ masterDonate: next }).then(render);
    };
    document.getElementById('owQr').addEventListener('click', function () {
      pickPhoto().then(function (dataUrl) {
        if (!dataUrl) return;
        shrinkImage(dataUrl, 700).then(function (small) { saveDonate({ qr: small }); toast('QR saved. Publish to send it to every phone.'); });
      });
    });
    document.getElementById('owDonSave').addEventListener('click', function () { saveDonate({}); toast('Saved. Publish to send it.'); });
    // Practice links: kept cleaned (discCleanLink), sent with Publish.
    var saveLinks = function (list) {
      S.config.masterLinks = list.map(function (l) { return { title: l.title, url: l.url, kind: l.kind }; });
      return window.api.setConfig({ masterLinks: S.config.masterLinks }).then(render);
    };
    document.getElementById('owLinkAdd').addEventListener('click', function () {
      var l = discCleanLink({
        title: document.getElementById('owLinkTitle').value,
        url: document.getElementById('owLinkUrl').value,
        kind: document.getElementById('owLinkKind').value
      });
      if (!l) { toast('Give it a title and a web address that starts with http:// or https://.'); return; }
      var list = discCleanLinks(S.config.masterLinks);
      if (list.length >= 40) { toast('40 links at most: remove one first.'); return; }
      saveLinks(list.concat([l])).then(function () { toast('Link added. Publish to send it to every phone.'); });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-link-del]'), function (b) {
      b.addEventListener('click', function () {
        var list = discCleanLinks(S.config.masterLinks);
        list.splice(parseInt(b.getAttribute('data-link-del'), 10), 1);
        saveLinks(list);
      });
    });
    var del = document.getElementById('owQrDel');
    if (del) del.addEventListener('click', function () { saveDonate({ qr: '' }); });
    document.getElementById('owRepoSave').addEventListener('click', function () {
      var v = document.getElementById('owRepo').value.trim();
      if (!/^[\w.-]+\/[\w.-]+$/.test(v)) { toast('Write it as owner/repo.'); return; }
      S.config.inboxRepo = v;
      window.api.setConfig({ inboxRepo: v }).then(function () { toast('Inbox repo saved; it is sent to phones with the next Publish.'); });
    });
    document.getElementById('owInbox').addEventListener('click', function () {
      S.ownerInbox = 'loading';
      render();
      window.api.inboxList(inboxRepo()).then(function (r) {
        S.ownerInbox = r && r.ok ? { items: r.items.map(function (it) { it.action = suggestAction(it); return it; }) } : { error: (r && r.error) || 'Could not read the inbox.' };
        if (S.view === 'owner') render();
      });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-close]'), function (b) {
      b.addEventListener('click', function () {
        window.api.inboxClose(inboxRepo(), parseInt(b.getAttribute('data-close'), 10)).then(function (r) {
          if (r && r.ok) {
            if (S.ownerInbox && S.ownerInbox.items) {
              S.ownerInbox.items = S.ownerInbox.items.filter(function (it) { return String(it.number) !== b.getAttribute('data-close'); });
            }
            render();
          } else toast(r && r.error === 'bad-token' ? 'The GitHub key cannot close issues: give it Issues: Read and write.' : 'Could not close it.');
        });
      });
    });
  }
  // A first guess at what to do with each message, from its type and files.
  function suggestAction(it) {
    var t = (it.title + ' ' + it.text).toLowerCase();
    var files = it.files.join(' ').toLowerCase();
    if (/\[material\]/.test(t) || /\.(xlsx|xls|csv)\b/.test(files)) return 'Download the file and import it in Add material, then Publish it as a set.';
    if (/\.(pdf)\b/.test(files)) return 'Download the PDF; turn its list into Excel (Add material shows how) and import it.';
    if (/\[problem\]/.test(t) || /crash|error|not working|bug/.test(t)) return 'Try it in ' + (t.match(/\]\s*([^:]+):/) || [0, 'that section'])[1] + ', fix it, and reply on GitHub when it is in a new version.';
    if (/\.(png|jpe?g|webp)\b/.test(files) || /user-attachments/.test(files)) return 'Look at the screenshot, decide, and reply on GitHub.';
    return 'Read it, reply on GitHub, and close it when done.';
  }

  /* ----------------------------------------------------------- setup view */

  // Practice themes. WAT: the bundled words, sorted by hand (a word may be in more
  // than one). TAT: the pictures that have a written description (data/ppdt-stories.json),
  // sorted by what the description says. Made by from-claude\work (Freebuff 2027-01-01: moved from
  // D:\Claude\work): regenerate when those files change.
  var WAT_THEMES = {"positive": ["ability", "abundant", "accomplish", "achieve", "adaptability", "admire", "advantage", "adventure", "adventurous", "affection", "affluent", "agree", "ahead", "alert", "ambition", "ample", "appreciate", "assist", "award", "awesome", "beauty", "best", "bold", "brave", "bravery", "bright", "candid", "care", "chance", "character", "charity", "cheerful", "clever", "co-operation", "comfort", "confidence", "conquest", "courage", "curiosity", "decent", "determination", "develop", "discipline", "discover", "duty", "earn", "education", "encourage", "encouragement", "enjoy", "faith", "favour", "fit", "fortune", "freedom", "friend", "friendship", "glow", "goal", "good", "grace", "greatness", "growth", "guts", "happiness", "happy", "hard work", "hardwork", "help", "heritage", "hero", "honest", "honesty", "honour", "hope", "humanity", "humble", "imagination", "improve", "improvement", "initiative", "innovation", "inspiration", "integrity", "intelligence", "joy", "judicious", "justice", "kind", "knowledge", "laughing", "laughter", "leader", "leadership", "learning", "literacy", "love", "loyal", "luck", "mature", "mercy", "merit", "motivation", "noble", "opportunity", "optimist", "organise", "overcome", "patience", "patriotism", "peace", "politeness", "popular", "power", "praise", "precious", "pride", "progress", "prosperity", "protect", "punctuality", "purpose", "quality", "quick", "recognition", "regular", "respect", "responsible", "reward", "sacrifice", "satisfaction", "save", "secure", "self control", "self respect", "service", "shine", "solution", "solve", "spirit", "stable", "stamina", "strength", "success", "sympathy", "systematic", "tact", "team", "thank", "thrill", "together", "trust", "truth", "understanding", "unity", "valour", "value", "victory", "virtue", "win", "zeal", "zenith"], "negative": ["abstain", "accident", "accuse", "afraid", "aggression", "aggressive", "alcohol", "alone", "aloof", "anger", "angry", "annoy", "anxious", "apathy", "argument", "avenge", "bad", "bitter", "blind", "blow", "bluff", "blunder", "boast", "bomb", "bribe", "burn", "calamity", "cancel", "careless", "compel", "complaint", "conflict", "confusion", "corruption", "coward", "craze", "criticise", "criticism", "crook", "cry", "curse", "danger", "dark", "death", "defeat", "delay", "dengue", "deny", "depression", "destroy", "deteriorate", "die", "difficult", "disaster", "dislike", "dismiss", "disobey", "dispute", "doubt", "empty", "enemy", "error", "escape", "evil", "exaggerate", "excuse", "exploit", "failure", "fake", "fault", "fear", "fool", "foul", "ghost", "hangry", "hate", "helpless", "hesitate", "hide", "hijack", "hindrance", "hungry", "hurdle", "hurry", "idle", "illegal", "impossible", "injustice", "interference", "irresponsible", "irritate", "jealous", "kill", "lazy", "lie", "lies", "lone", "lonely", "lose", "lost", "mad", "mischief", "mistakes", "misunderstanding", "mutation", "naughty", "neglect", "nervous", "pain", "peep", "poor", "pressure", "problem", "punishment", "revenge", "rigid", "riot", "rogue", "sad", "selfish", "shy", "sick", "sorry", "steal", "stress", "struggle", "stupid", "suspend", "tear", "tension", "thief", "threat", "timid", "tired", "tiredness", "tragedy", "ugly", "unable", "vice", "war", "waste", "weak", "weakness", "weep", "withdraw", "worry"], "social": ["adults", "affection", "ambassador", "assist", "baby", "behave", "behaviour", "bribe", "business", "care", "charity", "co-education", "co-operation", "college", "communication", "company", "complaint", "concern", "conference", "corruption", "country", "crowd", "democracy", "discussion", "dispute", "doctor", "education", "election", "employment", "family", "father", "fellow", "freedom", "friend", "friends", "friendship", "government", "governor", "group", "help", "heritage", "home", "humanity", "identity", "india", "injustice", "interference", "invite", "judge", "junior", "justice", "kind", "language", "law", "literacy", "meet", "meeting", "minister", "money", "mother", "movement", "nation", "newspaper", "organization", "party", "patriotism", "person", "politeness", "poor", "property", "respect", "responsibility", "revolution", "rights", "riot", "sacrifice", "senior", "service", "share", "sister", "social", "stranger", "sympathy", "teacher", "team", "together", "trust", "understanding", "union", "unity", "women", "world", "youth"], "olq": ["ability", "accomplish", "achieve", "adaptability", "adventure", "adventurous", "afraid", "aim", "alert", "bold", "brave", "bravery", "careless", "challenge", "cheerful", "co-operation", "command", "communication", "confidence", "convince", "courage", "coward", "curiosity", "decide", "decision", "defeat", "determination", "difficult", "discipline", "discover", "duties", "duty", "encourage", "failure", "fear", "goal", "guts", "hard work", "hardwork", "help", "hero", "hesitate", "honest", "honesty", "imagination", "improve", "influence", "initiative", "innovation", "integrity", "intelligence", "irresponsible", "judicious", "lazy", "lead", "leader", "leadership", "loyal", "mature", "motivation", "nervous", "organise", "organization", "overcome", "patience", "persuade", "plan", "planning", "pressure", "punctuality", "quick", "responsibility", "responsible", "risk", "sacrifice", "self control", "self respect", "solution", "solve", "speed", "spirit", "stamina", "strength", "stress", "struggle", "systematic", "tackle", "tact", "team", "trust", "understanding", "unity", "valour", "weakness", "zeal"], "forces": ["aggression", "air force", "army", "atom", "battle", "battlefield", "blood", "bomb", "border", "brave", "bravery", "chief", "command", "conflict", "conquest", "courage", "danger", "death", "defeat", "defend", "discipline", "disobey", "duty", "enemy", "escape", "fight", "fire", "flying", "gun", "hero", "hijack", "honour", "india", "junior", "kill", "leader", "leadership", "nation", "navy", "obey", "officer", "operation", "patriotism", "peace", "protect", "rank", "revolution", "riot", "risk", "sacrifice", "secure", "senior", "soldier", "team", "threat", "uniform", "unit", "valour", "victory", "war", "weapon"]};
  var WAT_THEME_LABELS = { all: 'All words', positive: 'Positive words', negative: 'Negative words', social: 'Social words', olq: 'OLQ words (officer-like qualities)', forces: 'Armed forces words' };
  var TAT_THEMES = {"ppdt-003": ["uniform"], "ppdt-004": ["social"], "ppdt-002": ["social"], "ppdt-006": ["social"], "ppdt-007": ["social", "family"], "ppdt-008": ["family"], "ppdt-009": ["social"], "ppdt-010": ["family"], "ppdt-011": ["outdoor", "social"], "ppdt-012": ["outdoor", "family"], "ppdt-013": ["outdoor"], "ppdt-014": ["social"], "ppdt-015": ["social", "family"], "ppdt-016": ["family"], "ppdt-017": ["social", "family", "study"], "ppdt-018": ["social", "family", "study"], "ppdt-020": ["social", "study"], "ppdt-021": ["family"], "ppdt-022": ["family"], "ppdt-023": ["uniform", "outdoor", "social"], "ppdt-024": ["outdoor", "social"], "ppdt-025": ["family", "study"], "ppdt-029": ["uniform", "study"], "ppdt-030": ["social"], "ppdt-031": ["family", "study"], "ppdt-033": ["outdoor", "family"], "ppdt-035": ["social"], "ppdt-036": ["family", "study"], "ppdt-037": ["outdoor"], "ppdt-038": ["social"], "ppdt-039": ["social"], "ppdt-040": ["outdoor"], "ppdt-041": ["outdoor", "social"], "ppdt-042": ["family"], "ppdt-043": ["outdoor", "social"], "ppdt-044": ["family", "study"], "ppdt-045": ["family"], "ppdt-046": ["outdoor"], "ppdt-049": ["uniform", "outdoor"], "ppdt-051": ["uniform", "outdoor", "social", "study"], "ppdt-052": ["social", "family", "study"], "ppdt-053": ["outdoor"], "ppdt-054": ["outdoor", "social"], "ppdt-055": ["outdoor", "social"], "ppdt-056": ["uniform"], "ppdt-057": ["study"]};
  var TAT_THEME_LABELS = { all: 'All pictures', uniform: 'Uniform and duty', outdoor: 'Outdoors and adventure', social: 'Society and people', family: 'Home and family', study: 'Study and work' };

  // Custom practice: words (or pictures) drawn from every set at once, as many
  // as you choose, optionally from one theme. The per-word (per-picture) clock
  // is unchanged, so 20 words take 20 x the word time.
  function customOpts(test) {
    var key = test === 'wat' ? 'customWat' : 'customTat';
    var c = (S.config && S.config[key]) || {};
    return { count: c.count || (test === 'wat' ? 20 : 6), theme: c.theme || 'all' };
  }

  function watPool(theme) {
    var seen = {};
    var out = [];
    allSets('wat').forEach(function (s) {
      (s.items || []).forEach(function (w) {
        var k = String(w).trim().toLowerCase();
        if (!k || seen[k] || isWatDone(k)) return;
        seen[k] = 1;
        if (theme === 'all' || (WAT_THEMES[theme] || []).indexOf(k) >= 0) out.push(String(w).trim());
      });
    });
    return out;
  }

  function tatThemePool(theme) {
    return picturePool('tat').filter(function (p) {
      return theme === 'all' || (TAT_THEMES[p.id] || []).indexOf(theme) >= 0;
    });
  }

  function customCardHtml(test) {
    var o = customOpts(test);
    var isWat = test === 'wat';
    var labels = isWat ? WAT_THEME_LABELS : TAT_THEME_LABELS;
    var counts = isWat ? [10, 15, 20, 30, 40, 60] : [3, 4, 6, 8, 11];
    var avail = isWat ? watPool(o.theme).length : tatThemePool(o.theme).length;
    var n = Math.min(o.count, avail);
    var secs = isWat ? n * S.config.watPerWordSec : n * (S.config.tatViewSec + S.config.tatWriteSec);
    var mins = Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
    return '<h2>Custom practice</h2>' +
      '<div class="card" id="customCard">' +
      '<p class="small muted" style="margin-top:0">' + (isWat
        ? 'Words are mixed from every set (yours and the updates too). Pick how many and a theme.'
        : 'Pictures are mixed from every picture you have. Pick how many and a theme.') + '</p>' +
      '<div class="field"><label>' + (isWat ? 'Number of words' : 'Number of pictures') + '</label><div class="ctl"><select id="customCount">' +
      counts.map(function (c) { return '<option value="' + c + '"' + (c === o.count ? ' selected' : '') + '>' + c + '</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="field"><label>Theme</label><div class="ctl"><select id="customTheme">' +
      Object.keys(labels).map(function (k) {
        var have = isWat ? watPool(k).length : tatThemePool(k).length;
        return '<option value="' + k + '"' + (k === o.theme ? ' selected' : '') + (have ? '' : ' disabled') + '>' + esc(labels[k]) + ' (' + have + ')</option>';
      }).join('') + '</select></div></div>' +
      '<div class="row" style="align-items:center"><button class="btn primary" id="customGo"' + (n ? '' : ' disabled') + '>Start custom ' + test.toUpperCase() + '</button>' +
      '<span class="small muted" id="customInfo">' + (n
        ? n + (isWat ? ' words' : ' pictures') + (n < o.count ? ' (only ' + avail + ' in this theme)' : '') + ' · about ' + mins + ' in all'
        : 'No ' + (isWat ? 'words' : 'pictures') + ' in this theme yet.') + '</span></div>' +
      '</div>';
  }

  function wireCustomCard(test) {
    var key = test === 'wat' ? 'customWat' : 'customTat';
    var cs = document.getElementById('customCount');
    if (!cs) return;
    var save = function () {
      var c = {
        count: parseInt(cs.value, 10) || 20,
        theme: document.getElementById('customTheme').value || 'all'
      };
      S.config[key] = c;
      window.api.setConfig({ [key]: c });
      render();
    };
    cs.addEventListener('change', save);
    document.getElementById('customTheme').addEventListener('change', save);
    document.getElementById('customGo').addEventListener('click', function () { startCustom(test); });
  }

  function startCustom(test) {
    var o = customOpts(test);
    var label = (test === 'wat' ? WAT_THEME_LABELS : TAT_THEME_LABELS)[o.theme] || 'All';
    if (test === 'wat') {
      var words = shuffle(watPool(o.theme)).slice(0, o.count);
      if (!words.length) { toast('No words in this theme yet.'); return; }
      startWithSet('wat', { name: 'Custom: ' + label + ' · ' + words.length + ' words', items: words, custom: true });
      return;
    }
    var pics = shuffle(tatThemePool(o.theme)).slice(0, o.count);
    if (!pics.length) { toast('No pictures in this theme yet.'); return; }
    var slides = pics.map(function (p, i) {
      return { kind: 'image', src: fileUrl(p.file), prompt: p.title || ('Picture ' + (i + 1)), response: '', picId: picKey(p) };
    });
    slides.push({ kind: 'blank', prompt: 'Blank slide — write your own story', response: '' });
    startWithSet('tat', { name: 'Custom: ' + label + ' · ' + pics.length + ' pictures', items: [], custom: true }, slides);
  }

  function renderSetup() {
    var test = S.pending.test;
    var m = META[test];
    var sets = allSets(test);
    var images = S.tatImages;

    var anyPictures = test === 'tat' && picturePool().length >= 11;
    var canShare = test !== 'tat' && !!window.api.contentFetch;
    var shareCard = canShare
      ? '<div class="card content-card" style="margin-top:14px"><div class="row" style="align-items:center;justify-content:space-between">' +
        '<span class="small"><b>Content updates</b><br><span class="muted">' + esc(sharedLabel()) + '</span></span>' +
        '<button class="btn sm" id="refreshContent">Refresh content</button></div></div>'
      : '';
    var wireShare = function () {
      var rb = document.getElementById('refreshContent');
      if (rb) rb.addEventListener('click', function () { refreshContent(rb, test); });
    };
    if (test === 'tat' ? !anyPictures : !sets.length) {
      body(
        '<h1>' + esc(m.code || test.toUpperCase()) + '</h1>' +
        '<div class="empty">Nothing is loaded for this test yet. Open <b>Add material</b> and import your Excel sheet.</div>' +
        '<div class="row"><button class="btn primary" id="setupAdd">Add material</button><button class="btn ghost" id="setupHome">Dashboard</button></div>' +
        shareCard
      );
      wireShare();
      document.getElementById('setupAdd').addEventListener('click', function () { goto('add'); });
      document.getElementById('setupHome').addEventListener('click', function () { goto('home'); });
      return;
    }

    var opts = sets
      .map(function (s, i) {
        // A built-in TAT set draws its pictures fresh each time, so it has no fixed list to count.
        var fresh = test === 'wat' ? freshWords(s.items).length : s.items.length;
        var count = test === 'tat' && !s.items.length ? '11 pictures + 1 blank'
          : test === 'wat' && fresh < s.items.length ? (fresh ? fresh + ' new of ' + s.items.length + ' words' : 'all ' + s.items.length + ' attempted')
          : s.items.length + ' items';
        return '<option value="' + i + '"' + (i === S.pending.setIndex ? ' selected' : '') + '>' + esc(s.name) + ' — ' + count + '</option>';
      })
      .join('');

    var extra = '';
    if (test === 'tat') {
      extra =
        '<div class="note" style="margin-top:12px">Every set draws eleven pictures at random from ' + picturePool().length +
        ', the same pictures PPDT uses, and recent ones are held back. Upload more in <b>Add material</b>.</div>';
    }

    body(
      '<button class="btn ghost sm" id="back">← Back</button>' +
        (test === 'wat' ? watTipsHtml() : '') +
        '<h1 style="margin-top:14px">' + m.code + ' — ' + m.name + '</h1>' +
        '<p class="lead">' + esc(m.blurb) + '</p>' +
        '<h2>Choose a practice set</h2>' +
        '<div class="card">' +
        '<div class="field"><label>Practice set</label><div class="ctl">' +
        (sets.length ? '<select id="setSel">' + opts + '</select>' : '<span class="muted">No sets available</span>') +
        '</div></div>' +
        // TAT draws fresh pictures for every set, so it has no order to shuffle.
        (test === 'tat'
          ? ''
          : '<div class="field"><label>Shuffle the order<br><span class="small muted">' +
            (test === 'wat' ? 'Word' : 'Situation') + ' order varies each time</span></label>' +
            '<div class="ctl"><button class="toggle' +
            (test === 'wat' ? (S.config.shuffleWAT ? ' on' : '') : S.config.shuffleSRT ? ' on' : '') +
            '" id="shuffleT"></button></div></div>') +
        '<div class="field"><label>Timings<br><span class="small muted">Change these in Settings</span></label><div class="ctl muted small">' +
        timingSummary(test) +
        '</div></div>' +
        '</div>' +
        extra +
        '<div class="row" style="margin-top:22px">' +
        '<button class="btn primary" id="go">Start ' + m.code + '</button>' +
        '<button class="btn" id="goSettings">Edit timings</button>' +
        '</div>' +
        (test === 'srt' ? '' : customCardHtml(test)) +
        (test === 'wat' ? attemptedWatCardHtml() + myWordsCardHtml() : '') +
        (test === 'tat' ? myPicturesCardHtml('tat') + attemptedPicturesCardHtml('tat') : '') +
        shareCard
    );
    wireShare();
    if (test !== 'srt') wireCustomCard(test);
    if (test === 'wat') { wireAttemptedWat(); wireMyWords(); wireWatTips(); setTimeout(scanMeanings, 500); }
    if (test === 'tat') { wireMyPictures('tat'); wireAttemptedPictures('tat'); }

    var back = document.getElementById('back');
    if (back) back.addEventListener('click', function () { goto('home'); });

    var sel = document.getElementById('setSel');
    if (sel) {
      sel.addEventListener('change', function () {
        S.pending.setIndex = parseInt(sel.value, 10) || 0;
      });
    }

    var sh = document.getElementById('shuffleT');
    if (sh) {
      sh.addEventListener('click', function () {
        var key = test === 'wat' ? 'shuffleWAT' : 'shuffleSRT';
        S.config[key] = !S.config[key];
        window.api.setConfig({ [key]: S.config[key] });
        sh.classList.toggle('on', S.config[key]);
      });
    }

    var pick = document.getElementById('pickImgs');
    if (pick) {
      pick.addEventListener('click', function () {
        window.api.pickTatImages().then(function (list) {
          S.tatImages = list || [];
          // Eleven pictures are enough to practise with; switch to them at once.
          if (S.tatImages.length >= 11) {
            S.config.tatSource = 'mine';
            window.api.setConfig({ tatSource: 'mine' });
          }
          toast(S.tatImages.length + ' picture(s) available');
          render();
        });
      });
    }

    var manage = document.getElementById('manageImgs');
    if (manage) {
      manage.addEventListener('click', function () { goto('add'); });
    }

    var srcSel = document.getElementById('tatSource');
    if (srcSel) {
      srcSel.addEventListener('change', function () {
        S.config.tatSource = srcSel.value;
        window.api.setConfig({ tatSource: srcSel.value });
        render();
      });
    }

    var clr = document.getElementById('clearImgs');
    if (clr) {
      clr.addEventListener('click', function () {
        window.api.clearTatImages().then(function () {
          S.tatImages = [];
          if (S.config.tatSource === 'mine') {
            S.config.tatSource = 'classic';
            window.api.setConfig({ tatSource: 'classic' });
          }
          render();
        });
      });
    }

    var fetchOnline = document.getElementById('fetchOnlineImgs');
    if (fetchOnline) {
      fetchOnline.addEventListener('click', function () {
        fetchOnline.disabled = true;
        toast('Fetching public-domain pictures — a few seconds, the museum is asked politely…');
        window.api
          .tatOnline({ count: 20 })
          .then(function (res) {
            fetchOnline.disabled = false;
            if (res && res.ok) {
              toast(res.added + ' new picture(s) added — library now ' + res.total);
              return window.api.tatLibrary().then(function (lib) {
                S.tatLibrary = lib || [];
                render();
              });
            }
            if (res && res.error === 'offline') toast('Turn on Online lookup in Settings first.');
            else if (res && res.error === 'blocked') toast('The museum refused the request just now — try again in a minute.');
            else toast('No new pictures were available just now.');
          })
          .catch(function (err) {
            fetchOnline.disabled = false;
            toast('Picture fetch failed: ' + (err && err.message ? err.message : String(err)));
          });
      });
    }

    var gs = document.getElementById('goSettings');
    if (gs) gs.addEventListener('click', function () { goto('settings'); });

    var go = document.getElementById('go');
    if (go) {
      go.disabled = !sets.length;
      go.addEventListener('click', function () { start(test, S.pending.setIndex); });
    }
  }

  function timingSummary(test) {
    if (test === 'wat') return S.config.watPerWordSec + 's per word × 60';
    if (test === 'srt') return S.config.srtTotalMin + ' minutes total';
    return S.config.tatViewSec + 's picture + ' + (S.config.tatWriteSec / 60) + ' min write × 12 slides';
  }

  /* ------------------------------------------------------------ run start */

  // WAT words come in a new order every time (owner's decision, 2026-12-02: set 1
  // always opened with the same word). Copies from before saved the old default,
  // off, so it is turned on once; a person who turns it off later keeps it off.
  function watShuffleOnce() {
    if (!S.config || S.config.watShuffleOn) return;
    S.config.watShuffleOn = true;
    S.config.shuffleWAT = true;
    window.api.setConfig({ watShuffleOn: true, shuffleWAT: true });
  }

  function start(test, setIndex) {
    var sets = allSets(test);
    var set = sets[setIndex];
    if (!set) {
      toast('That practice set is unavailable');
      return;
    }
    startWithSet(test, set);
  }

  // slides: ready-made TAT slides (custom practice); otherwise they are drawn here.
  function startWithSet(test, set, slides) {
    var items;

    if (test === 'wat') {
      // Attempted words are left out, so a set never repeats a word you have done.
      var words = set.attempted ? set.items : freshWords(set.items);
      if (!words.length) {
        toast('Every word in this set is already attempted. Practise them from Attempted WAT below.');
        return;
      }
      items = words.map(function (w) { return { prompt: w, response: '' }; });
      if (S.config.shuffleWAT) items = shuffle(items);
    } else if (test === 'srt') {
      items = set.items.map(function (s) { return { prompt: s, response: '' }; });
      if (S.config.shuffleSRT) items = shuffle(items);
    } else {
      items = slides || buildTatSlides(set);
    }

    S.session = {
      test: test,
      setName: set.name,
      items: items,
      index: 0,
      phase: test === 'tat' ? 'view' : 'run',
      deadline: 0,
      remaining: 0,
      paused: false,
      pausedRemaining: 0,
      startedAt: Date.now(),
      endedAt: null,
      stopwatch: 0,
      attemptedRun: !!set.attempted
    };

    window.api.keepAwake(true);
    // A cue at the start, and one at the end, so the test can be run with your
    // eyes on the paper rather than the screen.
    cue('start');
    S.view = 'run:' + test;
    if (test === 'wat') mountWat();
    else if (test === 'srt') mountSrt();
    else mountTat();
    startTick();
  }

  // Picks the pictures for one TAT set. Every file in a set is different, and
  // pictures used in the last few sets are held back, so the same scene does
  // not come round again and again. The ids remembered are the library ids,
  // not the paths, so nothing depends on where a file happens to sit.
  // The picture source picks the pool: the classic TAT set by default, the
  // big museum library, or your own folder once it holds at least eleven.
  // TAT and PPDT draw on the same pictures: the bundled set plus any you upload.
  // test: 'tat' or 'ppdt' leaves out your own pictures that were added for the
  // other test; with no test every picture is in.
  function picturePool(test) {
    return (S.ppdt || []).concat((S.tatImages || []).filter(Boolean).map(function (p, i) {
      return { id: 'mine-' + i, file: p, title: 'My picture ' + (i + 1) };
    }).filter(function (p) {
      var f = picFor(p.file);
      return !test || !f || f === test;
    }));
  }

  function tatPool() {
    return picturePool('tat');
  }

  /* ---------------------------- your own pictures and words, per section */
  // Pictures uploaded from the TAT screen are TAT-only, from the PPDT screen
  // PPDT-only; those added in Add material serve both. Tags are keyed by a short
  // hash of the picture's lasting name (ownPicKey: the full path on the PC, the
  // stored key on the phone, whose object URLs change every launch).
  function strKey(s) {
    s = ownPicKey(s);
    var h = 5381;
    var step = Math.max(1, Math.floor(s.length / 4000));
    for (var i = 0; i < s.length; i += step) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return 'p' + (h >>> 0).toString(36) + '-' + s.length;
  }
  function picFor(file) {
    return ((S.config && S.config.picFor) || {})[strKey(file)] || '';
  }
  function myPictures(test) {
    return picturePool(test).filter(function (p) { return /^mine-/.test(String(p.id)); });
  }
  // Both lists come from listTatImages (binned pictures left out): the PC's
  // tat:pick answers with every stored picture, binned ones included, which
  // made those look newly added and re-tagged them.
  function uploadPicturesFor(test) {
    var before = {};
    return Promise.resolve(window.api.listTatImages()).then(function (list) {
      (list || []).forEach(function (f) { before[strKey(f)] = 1; });
      return window.api.pickTatImages();
    }).then(function () {
      return window.api.listTatImages();
    }).then(function (list) {
      S.tatImages = list || [];
      var tags = Object.assign({}, (S.config && S.config.picFor) || {});
      var added = 0;
      S.tatImages.forEach(function (f) {
        var k = strKey(f);
        if (!before[k]) { tags[k] = test; added++; }
      });
      S.config.picFor = tags;
      return Promise.resolve(window.api.setConfig({ picFor: tags })).then(function () { return added; });
    }).then(function (added) {
      toast(added ? added + ' picture(s) added to ' + test.toUpperCase() + ' only.' : 'No new pictures were added.');
      render();
    });
  }
  function myPicturesCardHtml(test) {
    var mine = myPictures(test);
    var label = test.toUpperCase();
    return '<h2>My ' + label + ' pictures</h2><div class="card" id="myPics-' + test + '">' +
      '<p class="small muted" style="margin-top:0">Pictures you add here are used for ' + label + ' only and make a set of their own. ' +
      '(Pictures added in Add material serve both TAT and PPDT.)</p>' +
      '<div class="row" style="align-items:center"><button class="btn" data-mypics-add="' + test + '">Add ' + label + ' pictures…</button>' +
      '<span class="chip">' + mine.length + ' yours</span>' +
      (test === 'tat'
        ? '<button class="btn primary" data-mypics-go="tat"' + (mine.length ? '' : ' disabled') + '>Start with my pictures</button>'
        : '<label class="small"><input type="checkbox" id="ppdtMineOnly"' + (S.config.ppdtMineOnly ? ' checked' : '') + (mine.length ? '' : ' disabled') + ' /> Use only my pictures</label>') +
      '</div></div>';
  }
  function wireMyPictures(test) {
    var card = document.getElementById('myPics-' + test);
    if (!card) return;
    var add = card.querySelector('[data-mypics-add]');
    if (add) add.addEventListener('click', function () { uploadPicturesFor(test); });
    var go = card.querySelector('[data-mypics-go]');
    if (go) go.addEventListener('click', function () {
      var pics = shuffle(myPictures('tat')).slice(0, 11);
      if (!pics.length) return;
      var slides = pics.map(function (p, i) {
        return { kind: 'image', src: fileUrl(p.file), prompt: p.title || ('Picture ' + (i + 1)), response: '', picId: picKey(p) };
      });
      slides.push({ kind: 'blank', prompt: 'Blank slide — write your own story', response: '' });
      startWithSet('tat', { name: 'My TAT pictures · ' + pics.length, items: [], custom: true }, slides);
    });
    var only = document.getElementById('ppdtMineOnly');
    if (only) only.addEventListener('change', function () {
      S.config.ppdtMineOnly = only.checked;
      window.api.setConfig({ ppdtMineOnly: only.checked });
    });
  }
  function myWordsCardHtml() {
    var n = customSets('wat').length;
    return '<h2>My WAT words</h2><div class="card" id="myWords">' +
      '<p class="small muted" style="margin-top:0">Add your own list: an Excel sheet with a column headed <b>Word</b>, or a .txt file with one word per line. ' +
      'Each file becomes a set of its own, marked <b>mine</b>, and every word gets its English and Hindi meaning.</p>' +
      '<div class="row" style="align-items:center"><input type="file" id="myWordsFile"' + (onPhone() ? '' : ' accept=".xlsx,.txt"') + ' aria-label="My WAT words file" />' +
      '<span class="chip">' + n + ' set' + (n === 1 ? '' : 's') + ' of yours</span></div>' +
      '<div class="note import-out" id="myWordsOut" hidden></div></div>';
  }
  function wireMyWords() {
    var input = document.getElementById('myWordsFile');
    if (!input) return;
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      importFile(file, 'wat').then(function (msg) {
        toast(String(msg || 'Added.'));
        render();
        setTimeout(scanMeanings, 300);
      }, function (err) {
        var out = document.getElementById('myWordsOut');
        out.textContent = 'Could not load that file: ' + ((err && err.message) || 'unknown error');
        out.hidden = false;
      });
    });
  }

  function pickTatPictures(count) {
    var pool = tatPool();
    if (pool.length < count) return [];

    var seen = {};
    var unique = [];
    pool.forEach(function (p) {
      var id = String(p.id || p.file);
      var file = String(p.file);
      if (seen[id] || seen[file]) return;
      seen[id] = 1;
      seen[file] = 1;
      unique.push(p);
    });
    if (unique.length < count) return [];

    var recent = {};
    (S.config.tatRecent || []).forEach(function (id) {
      recent[String(id)] = 1;
    });
    var fresh = [];
    var used = [];
    unique.forEach(function (p) {
      (recent[String(p.id)] ? used : fresh).push(p);
    });

    // Hold back as many recent pictures as the pool allows (220 at most), so
    // a small set still comes round only after every other picture has been used.
    var hold = Math.min(220, Math.max(0, unique.length - count));
    var pick = shuffle(fresh).concat(shuffle(used)).slice(0, count);
    S.config.tatRecent = pick
      .map(function (p) { return String(p.id); })
      .concat(S.config.tatRecent || [])
      .slice(0, hold);
    window.api.setConfig({ tatRecent: S.config.tatRecent });
    return pick;
  }

  function buildTatSlides(set) {
    var picked = pickTatPictures(11);
    var slides = [];
    if (picked.length >= 11) {
      slides = picked.slice(0, 11).map(function (p, i) {
        return { kind: 'image', src: fileUrl(p.file), prompt: p.title || ('Picture ' + (i + 1)), response: '', picId: picKey(p) };
      });
    } else {
      var raw = builtinRaw('tat');
      var byId = raw.filter(function (s) { return s.id === set.id; })[0];
      var scenes = (byId && byId.scenes) || set.items || [];
      for (var j = 0; j < 11; j++) {
        slides.push({ kind: 'scene', prompt: scenes[j] || 'Blank slide', response: '' });
      }
    }
    slides.push({ kind: 'blank', prompt: 'Blank slide — write your own story', response: '' });
    return slides;
  }

  /* --------------------------------------------------------------- ticking */

  function startTick() {
    stopTick();
    TICK = setInterval(tick, 100);
  }

  function stopTick() {
    if (TICK) clearInterval(TICK);
    TICK = null;
  }

  function durationFor(session) {
    if (session.test === 'wat') return S.config.watPerWordSec * 1000;
    if (session.test === 'srt') return S.config.srtTotalMin * 60 * 1000;
    return session.phase === 'view' ? S.config.tatViewSec * 1000 : S.config.tatWriteSec * 1000;
  }

  function tick() {
    var s = S.session;
    if (!s || !S.refs) return;
    s.stopwatch = Date.now() - s.startedAt;
    if (s.paused) return;

    s.remaining = s.deadline - Date.now();
    var dur = durationFor(s);

    if (s.test === 'wat') {
      if (s.remaining <= 0) {
        advanceWat();
        return;
      }
      updateBar(S.refs.bar, s.remaining / dur);
      S.refs.clock.textContent = Math.ceil(s.remaining / 1000);
      S.refs.clock.classList.toggle('urgent', s.remaining <= 5000);
    } else if (s.test === 'srt') {
      if (s.remaining <= 0) {
        finish('time');
        return;
      }
      S.refs.clock.textContent = clock(s.remaining);
      S.refs.clock.classList.remove('low', 'critical');
      if (s.remaining <= 60000) S.refs.clock.classList.add('critical');
      else if (s.remaining <= 300000) S.refs.clock.classList.add('low');
    } else {
      if (s.remaining <= 0) {
        if (s.phase === 'view') toWritePhase();
        else advanceTat();
        return;
      }
      updateBar(S.refs.bar, s.remaining / dur);
      S.refs.clock.textContent = clock(s.remaining);
      // The warning is a share of the phase, not a fixed minute: a 30-second
      // practice write would otherwise be "one minute left" from the start.
      var warn =
        s.phase !== 'write'
          ? Math.min(10000, Math.max(3000, S.config.tatViewSec * 1000 * 0.34))
          : Math.min(60000, Math.max(5000, S.config.tatWriteSec * 1000 * 0.25));
      S.refs.clock.classList.toggle('urgent', s.remaining <= warn);
      if (S.refs.writeClockNum && S.refs.writeStage && !S.refs.writeStage.hidden) {
        S.refs.writeClockNum.textContent = clock(s.remaining);
        S.refs.writeClockNum.classList.toggle('urgent', s.remaining <= warn);
        // The warning sits a little above the digits, where the eye already
        // is, so it does not need the clock itself to change colour.
        var wn = document.getElementById('wsWarn');
        if (wn) {
          wn.hidden = s.remaining > warn;
          wn.textContent =
            s.remaining <= 10000 ? 'Ten seconds left' : warn <= 30000 ? 'Almost time' : 'One minute left';
        }
      }
    }
  }

  function updateBar(bar, frac) {
    if (!bar) return;
    var pct = Math.max(0, Math.min(1, frac)) * 100;
    bar.style.width = pct.toFixed(2) + '%';
    var prog = bar.parentNode;
    if (prog) prog.classList.toggle('warn', pct < 25);
  }

  function pauseResume() {
    var s = S.session;
    if (!s) return;
    if (s.paused) {
      s.paused = false;
      s.deadline = Date.now() + s.pausedRemaining;
    } else {
      s.paused = true;
      s.pausedRemaining = Math.max(0, s.deadline - Date.now());
      s.remaining = s.pausedRemaining;
    }
    var btn = document.getElementById('pauseBtn');
    if (btn) btn.textContent = s.paused ? 'Resume' : 'Pause';
    if (S.refs && S.refs.clock) S.refs.clock.textContent = s.paused ? 'PAUSED' : S.refs.clock.textContent;
    if (s.test === 'tat') applyTatPhase();
    else {
      var ta = document.querySelector('textarea.answer');
      if (ta) ta.disabled = s.paused;
    }
    return s.paused;
  }

  /* --------------------------------------------------------------- WAT run */

  // The WAT screen is deliberately answer-free: you write in a practice copy,
  // so the app shows the word, its plain meaning and one large clock. Nothing
  // here can be typed into, which keeps the practice true to the real test.
  function mountWat() {
    var s = S.session;
    var dur = S.config.watPerWordSec;
    shell(
      '<div class="run">' +
        '<div class="runbar">' +
        '<span class="chip ok">WAT</span>' +
        '<span class="chip">' + esc(s.setName) + '</span>' +
        '<span class="chip" id="counter"></span>' +
        '<span class="spacer"></span>' +
        '<button class="btn ghost sm" id="pauseBtn">Pause</button>' +
        '<button class="btn danger sm" data-end="1">End &amp; review</button>' +
        '</div>' +
        '<div class="runbody">' +
        '<div class="progress"><i id="bar"></i></div>' +
        '<div class="wat-stage solo">' +
        '<div class="wat-clock" id="clock">' + dur + '</div>' +
        '<div class="word" id="word"></div>' +
        '<div class="wat-meaning" id="meaning"></div>' +
        '<div class="wat-copy">Write your sentence in your practice copy. Nothing is typed here — ' +
        'the next word appears on its own.</div>' +
        '</div>' +
        '<div class="footbar">' +
        '<span class="hint">The word changes automatically after <b>' + dur + ' seconds</b>, exactly as in the real test. ' +
        'Never leave a word blank — even a short, positive sentence counts.</span>' +
        '<span class="right">' +
        '<button class="btn primary sm" id="nextBtn">Next word →</button></span>' +
        '</div>' +
        '</div>' +
        '</div>'
    );

    S.refs = {
      bar: document.getElementById('bar'),
      clock: document.getElementById('clock'),
      word: document.getElementById('word'),
      meaning: document.getElementById('meaning'),
      counter: document.getElementById('counter')
    };

    document.getElementById('nextBtn').addEventListener('click', function () { advanceWat(); });
    document.getElementById('pauseBtn').addEventListener('click', pauseResume);
    document.querySelector('[data-end]').addEventListener('click', function () { finish('manual'); });

    S.session.deadline = Date.now() + dur * 1000;
    paintWat();
  }

  function paintWat() {
    var s = S.session;
    if (!s) return;
    S.refs.word.textContent = s.items[s.index].prompt;
    S.refs.counter.textContent = 'Word ' + (s.index + 1) + ' / ' + s.items.length;
    S.refs.clock.classList.remove('urgent');
    if (!s.paused) {
      S.refs.clock.textContent = Math.ceil(Math.max(0, s.deadline - Date.now()) / 1000);
    }
    updateBar(S.refs.bar, 1);
    showMeaning(s.items[s.index].prompt);
  }

  // A plain-language meaning for the current word. The built-in sets ship a
  // hand-written line; any other word (a custom set, or an online set) falls
  // back to the shortest definition in the offline dictionary.
  function showMeaning(word) {
    if (!S.refs || !S.refs.meaning) return;
    var key = String(word || '').toLowerCase().trim();
    var both = meaningOf(key);
    if (both.en || both.hi) {
      S.refs.meaning.innerHTML = (both.en ? '<span class="m-en">' + esc(both.en) + '</span>' : '') +
        (both.hi ? '<span class="m-hi" lang="hi">' + esc(both.hi) + '</span>' : '');
      if (!both.en || !both.hi) queueMeanings([key]);
      return;
    }
    queueMeanings([key]);
    S.refs.meaning.textContent = '';
    var token = ++S.meaningToken;
    window.api
      .dictGet(key)
      .then(function (res) {
        if (token !== S.meaningToken || !S.refs || !S.refs.meaning) return;
        if (!res || !res.ok || !res.entry || !res.entry.senses.length) return;
        var best = res.entry.senses[0].def;
        res.entry.senses.forEach(function (s) {
          if (s.def && s.def.length < best.length) best = s.def;
        });
        S.refs.meaning.textContent = best;
      })
      .catch(function () {});
  }

  function advanceWat() {
    var s = S.session;
    if (!s) return;
    s.index++;
    if (s.index >= s.items.length) {
      finish('complete');
      return;
    }
    if (!s.paused) s.deadline = Date.now() + S.config.watPerWordSec * 1000;
    else s.pausedRemaining = S.config.watPerWordSec * 1000;
    paintWat();
    cue('next');
  }

  /* --------------------------------------------------------------- SRT run */

  // The SRT has no typing box, like the WAT and the TAT: the reaction is
  // written in the practice copy. The run therefore tracks how many
  // situations you have been through rather than what you typed - a
  // situation counts as answered the moment you move away from it. Older
  // attempts still carry the answers that were typed before this changed.
  function itemDone(it) {
    return !!it.done || !!String(it.response || '').trim();
  }

  function mountSrt() {
    var s = S.session;
    shell(
      '<div class="run">' +
        '<div class="runbar">' +
        '<span class="chip ok">SRT</span>' +
        '<span class="chip">' + esc(s.setName) + '</span>' +
        '<span class="chip" id="counter"></span>' +
        '<span class="spacer"></span>' +
        '<span class="countdown-big" id="clock"></span>' +
        '<button class="btn ghost sm" id="pauseBtn">Pause</button>' +
        '<button class="btn danger sm" data-end="1">End &amp; review</button>' +
        '</div>' +
        '<div class="runbody srtpage">' +
        '<div class="srt-grid">' +
        '<div class="srt-main">' +
        // The real test gives you a booklet and a pen, not a text box: the run
        // screen points at the practice copy instead of collecting typing.
        '<div class="situation" id="situation"></div>' +
        '<div class="srt-copy"><b>Write your reaction in your practice copy</b>' +
        '<span>One line per situation, in the same order as the numbers.</span></div>' +
        '<div class="footbar">' +
        '<button class="btn sm" id="prevBtn">← Previous</button>' +
        '<button class="btn sm" id="nextBtn">Next →</button>' +
        '<span class="right small muted">There is no per-situation clock in the real test — only the total.</span>' +
        '</div>' +
        '</div>' +
        '<div class="nav-panel">' +
        '<h3>Situations</h3>' +
        '<span class="small muted" id="answered"></span>' +
        '<div class="nav-grid" id="navGrid"></div>' +
        '</div>' +
        '</div>' +
        '</div>' +
        '</div>'
    );

    var grid = document.getElementById('navGrid');
    for (var i = 0; i < s.items.length; i++) {
      var b = document.createElement('button');
      b.className = 'qbtn';
      b.textContent = String(i + 1);
      b.setAttribute('data-i', String(i));
      b.addEventListener('click', function (e) {
        gotoItem(parseInt(e.currentTarget.getAttribute('data-i'), 10));
      });
      grid.appendChild(b);
    }

    S.refs = {
      clock: document.getElementById('clock'),
      situation: document.getElementById('situation'),
      counter: document.getElementById('counter'),
      answered: document.getElementById('answered'),
      grid: grid
    };

    document.getElementById('prevBtn').addEventListener('click', function () { gotoItem(S.session.index - 1); });
    document.getElementById('nextBtn').addEventListener('click', function () { gotoItem(S.session.index + 1); });
    document.getElementById('pauseBtn').addEventListener('click', pauseResume);
    document.querySelector('[data-end]').addEventListener('click', function () { finish('manual'); });

    s.deadline = Date.now() + S.config.srtTotalMin * 60 * 1000;
    paintSrt();
  }

  function gotoItem(i) {
    var s = S.session;
    if (!s) return;
    if (i < 0 || i >= s.items.length) return;
    // Leaving a situation marks it answered: the answer itself is in the
    // practice copy, so the count can only be "how many you have passed".
    s.items[s.index].done = true;
    s.index = i;
    paintSrt();
  }

  function paintSrt() {
    var s = S.session;
    if (!s) return;
    S.refs.situation.textContent = s.items[s.index].prompt;
    S.refs.counter.textContent = 'Situation ' + (s.index + 1) + ' of ' + s.items.length;
    paintSrtNav();
  }

  function paintSrtNav() {
    var s = S.session;
    if (!s || !S.refs || !S.refs.grid) return;
    var kids = S.refs.grid.children;
    var done = 0;
    for (var i = 0; i < kids.length; i++) {
      var answered = !!(s.items[i] && itemDone(s.items[i]));
      if (answered) done++;
      kids[i].classList.toggle('answered', answered);
      kids[i].classList.toggle('current', i === s.index);
    }
    S.refs.answered.textContent = done + ' of ' + s.items.length + ' answered';
  }

  /* --------------------------------------------------------------- TAT run */

  function mountTat() {
    var s = S.session;
    shell(
      '<div class="run">' +
        '<div class="runbar">' +
        '<span class="chip ok">TAT</span>' +
        '<span class="chip">' + esc(s.setName) + '</span>' +
        '<span class="chip" id="counter"></span>' +
        '<span class="spacer"></span>' +
        '<button class="btn ghost sm" id="peekBtn">Re-show prompt</button>' +
        '<button class="btn ghost sm" id="pauseBtn">Pause</button>' +
        '<button class="btn danger sm" data-end="1">End &amp; review</button>' +
        '</div>' +
        '<div class="runbody">' +
        '<div class="progress"><i id="bar"></i></div>' +
        '<div class="tat-stage">' +
        '<div class="slidebox" id="slidebox">' +
        '<div class="phase" id="phase">Viewing</div>' +
        '<div class="clocknum" id="clock">30</div>' +
        '<div id="slideContent"></div>' +
        '</div>' +
        '<div class="tat-copy"><span>' + S.config.tatViewSec + ' seconds with the picture, then ' +
        (S.config.tatWriteSec / 60) + ' minutes to write in your practice copy.</span></div>' +
        '</div>' +
        '<div class="footbar">' +
        '<span class="hint" id="hint"></span>' +
        '<span class="right"><button class="btn primary sm btn-next" id="nextBtn">Next slide →</button></span>' +
        '</div>' +
        '</div>' +
        // Writing gets a sheet of its own over the whole window: no picture, no
        // run bar, no slide counter - just the time, the slide number and the
        // one button that moves on, exactly as the board works.
        '<div class="write-stage" id="writeStage" hidden>' +
        '<div class="ws-top"><span class="ws-phase">Writing</span><span class="ws-slide" id="wsSlide"></span></div>' +
        '<div class="ws-main">' +
        '<div class="ws-warn" id="wsWarn" hidden>One minute left</div>' +
        '<div class="ws-num" id="writeClockNum">4:00</div>' +
        '<div class="ws-sub" id="wsSub">Write the story in your practice copy</div>' +
        '</div>' +
        '<div class="ws-actions">' +
        '<button class="btn ghost" id="peekBtn2">Show prompt</button>' +
        '<button class="btn ghost" data-end="2">End &amp; review</button>' +
        '<button class="btn primary btn-next" id="nextBtn2">Next slide →</button>' +
        '</div>' +
        '</div>' +
        '<button class="btn primary peek-back" id="peekBack" hidden>Back to the clock</button>' +
        '</div>'
    );

    S.refs = {
      bar: document.getElementById('bar'),
      clock: document.getElementById('clock'),
      phase: document.getElementById('phase'),
      slideContent: document.getElementById('slideContent'),
      slidebox: document.getElementById('slidebox'),
      writeStage: document.getElementById('writeStage'),
      writeClockNum: document.getElementById('writeClockNum'),
      counter: document.getElementById('counter'),
      hint: document.getElementById('hint')
    };

    function nextSlide() {
      if (!S.session) return;
      if (S.session.phase === 'view') toWritePhase();
      else advanceTat();
    }
    document.getElementById('nextBtn').addEventListener('click', nextSlide);
    document.getElementById('nextBtn2').addEventListener('click', nextSlide);
    // The one deliberate exception: you asked to see the picture again. The
    // clock steps aside, and a single button brings it back.
    function togglePeek() {
      var live = S.session;
      if (!live || live.phase !== 'write') return;
      live.peeking = !live.peeking;
      applyTatPhase();
      toast(live.peeking
        ? 'Prompt shown again — in the real test it stays out of sight.'
        : 'Back to the writing clock.');
    }
    document.getElementById('peekBtn').addEventListener('click', togglePeek);
    document.getElementById('peekBtn2').addEventListener('click', togglePeek);
    document.getElementById('peekBack').addEventListener('click', togglePeek);
    document.getElementById('pauseBtn').addEventListener('click', pauseResume);
    Array.prototype.forEach.call(document.querySelectorAll('[data-end]'), function (b) {
      b.addEventListener('click', function () { finish('manual'); });
    });

    s.phase = 'view';
    s.deadline = Date.now() + S.config.tatViewSec * 1000;
    paintTat();
  }

  function paintTat() {
    var s = S.session;
    if (!s) return;
    var item = s.items[s.index];
    var content = '';
    if (item.kind === 'image') content = '<img class="slide-img" src="' + esc(item.src) + '" alt="TAT practice picture" />';
    else if (item.kind === 'blank') content = '<div class="slide-blank">Blank slide — the twelfth slide is always blank. Write your own story here.</div>';
    else content = '<div class="slide-text">' + esc(item.prompt) + '</div>';
    S.refs.slideContent.innerHTML = content;
    S.refs.counter.textContent = 'Slide ' + (s.index + 1) + ' / ' + s.items.length;
    s.peeking = false;
    applyTatPhase();
  }

  function applyTatPhase() {
    var s = S.session;
    if (!s || !S.refs || s.test !== 'tat') return;
    var viewing = s.phase === 'view';
    var peeking = !viewing && !!s.peeking;
    S.refs.phase.textContent = viewing ? 'Viewing' : 'Writing';
    S.refs.clock.textContent = viewing ? S.config.tatViewSec : clock(S.config.tatWriteSec * 1000);
    // The picture is never on screen while the story is being written: the
    // clock covers the whole window instead, which is what the board does.
    S.refs.slideContent.hidden = !viewing && !peeking;
    if (S.refs.writeStage) S.refs.writeStage.hidden = viewing || peeking;
    if (S.refs.writeClockNum && !viewing) {
      S.refs.writeClockNum.textContent = clock(Math.max(0, s.deadline - Date.now()));
    }
    var slideLabel = document.getElementById('wsSlide');
    if (slideLabel) slideLabel.textContent = 'Slide ' + (s.index + 1) + ' of ' + s.items.length;
    var sub = document.getElementById('wsSub');
    if (sub) sub.textContent = 'Write the story in your practice copy · ' + (S.config.tatWriteSec / 60) + ' minutes';
    var back = document.getElementById('peekBack');
    if (back) back.hidden = !peeking;
    S.refs.hint.textContent = viewing ? '' : 'Aim for a clear beginning, a practical action and a settled ending.';
    document.getElementById('peekBtn').style.display = 'none';
    if (!s.paused) updateBar(S.refs.bar, 1);
  }

  function toWritePhase() {
    var s = S.session;
    s.phase = 'write';
    s.peeking = false;
    s.deadline = Date.now() + S.config.tatWriteSec * 1000;
    applyTatPhase();
    cue('write');
  }

  function advanceTat() {
    var s = S.session;
    if (!s) return;
    s.index++;
    if (s.index >= s.items.length) {
      finish('complete');
      return;
    }
    s.phase = 'view';
    s.deadline = Date.now() + S.config.tatViewSec * 1000;
    paintTat();
    cue('next');
  }

  /* ----------------------------------------------------------- finishing */

  function finish(reason) {
    var s = S.session;
    if (!s) return;
    if (S.refs && S.refs.input) s.items[s.index].response = S.refs.input.value;
    // The situation you are looking at when you stop has been worked on too.
    if (s.test === 'srt') s.items[s.index].done = true;
    stopTick();
    cue('end');
    window.api.keepAwake(false);
    s.endedAt = Date.now();

    var answered = s.items.filter(function (i) { return itemDone(i); }).length;
    var record = {
      test: s.test,
      setName: s.setName,
      startedAt: new Date(s.startedAt).toISOString(),
      endedAt: new Date(s.endedAt).toISOString(),
      durationMs: s.endedAt - s.startedAt,
      reason: reason,
      total: s.items.length,
      answered: answered,
      // WAT and TAT only move forward, so the slide on screen is how far you got.
      reached: Math.min(s.items.length, s.index + 1),
      items: s.items.map(function (i) {
        return { prompt: i.prompt, kind: i.kind || 'text', src: i.src || '', response: i.response || '', picId: i.picId || '' };
      })
    };

    S.lastResult = record;
    // Every word that came on screen is attempted now and leaves the normal sets.
    if (s.test === 'wat' && !s.attemptedRun) {
      markWatDone(s.items.slice(0, record.reached).map(function (i) { return i.prompt; }));
    }
    if (s.test === 'tat') {
      markPicDone('tat', s.items.slice(0, record.reached).filter(function (i) { return i.kind === 'image' && i.picId; }));
    }
    window.api.addAttempt(record).then(function (saved) {
      S.attempts.unshift(saved);
      S.session = null;
      S.refs = null;
      S.view = 'result';
      render();
    });
  }

  /* -------------------------------------------------------- result view */

  // Five model sentences per word, rewritten (2026-12-15) to the rules the
  // WAT coaching videos repeat most: 4-7 words, the word itself in the line,
  // no should/must/can, no I/We start, no forced Army or Leader lines, and a
  // solution for negative words. The storage keys stay as they were so saved
  // sentences keep their place; only the labels changed.
  var SENTENCE_STYLES = [
    { key: 'natural', label: 'Observation' },
    { key: 'positive', label: 'Positive' },
    { key: 'leadership', label: 'Solution' },
    { key: 'factual', label: 'Knowledge' },
    { key: 'general', label: 'Feeling' }
  ];

  // WAT tips that roll upwards at the top of the WAT tab, like the news board.
  // Points repeated across the coaching videos, in the app's own words.
  var WAT_TIPS = [
    'Write the first healthy thought. There is no time to craft a line.',
    'Keep it short and simple: a few plain words, done in about 10 seconds.',
    'Never preach. Drop should, must, could and would.',
    'Do not start with I, We, They or You. Talk about the world.',
    'Sound certain: "Running improves fitness", not "can improve".',
    'Observation lines score best: write what you have seen in real life.',
    'Negative word? Give the solution: what reduces, removes or prevents it.',
    'Vary the solution verbs: reduce, eradicate, lower, prevent, overcome.',
    'Do not just write the opposite of a negative word. Show how it is handled.',
    'Long-term fixes (education, counselling, values) beat punishment.',
    'No forced Army, Leader or OLQ words unless the word calls for them.',
    'Skip obvious facts like "Blood is red". They say nothing about you.',
    'Skip proverbs, slogans and dictionary definitions. Write your own line.',
    'Use the word or a form of it: team to team spirit, learn to learning.',
    'Attempt all 60. Leave a blank only if you do not know the meaning.',
    'Same word twice? Write a fresh sentence the second time.',
    'Do not repeat one sentence pattern again and again.',
    'No support for strikes or protests. Be the bridge that opens dialogue.',
    'Avoid needless gloom like "King died in war".',
    'Simple English, neat writing, no cutting or spelling slips.',
    'Be yourself: your WAT must match your TAT, SRT, PIQ and interview.',
    'Good books and news feed the mind, so positive lines come naturally.',
    'Three sources of good lines: observation, knowledge and feeling.'
  ];

  function watTipsHtml() {
    var li = WAT_TIPS.map(function (t, i) {
      return '<li><span class="wt-n">' + (i + 1) + '</span><span class="wt-t">' + esc(t) + '</span></li>';
    }).join('');
    return (
      '<div class="wat-tips" id="watTips" title="Tap to pause or resume">' +
      '<div class="wt-head"><span class="wt-badge">WAT tips</span><span class="small muted">Tap to pause</span></div>' +
      '<div class="wt-win"><ul class="wt-roll" style="--n:' + WAT_TIPS.length + '">' + li + li + '</ul></div>' +
      '</div>'
    );
  }

  function wireWatTips() {
    var box = document.getElementById('watTips');
    if (!box) return;
    box.addEventListener('click', function () { box.classList.toggle('wt-paused'); });
  }

  function hintFor(word) {
    return (S.hints || {})[String(word || '').toLowerCase().trim()] || null;
  }

  // Your own five sentences for a word, saved on this machine. Kept beside the
  // built-in models so you can compare what you wrote with what the app offers.
  function savedSentencesFor(word) {
    var all = (S.config && S.config.watSentences) || {};
    return all[String(word || '').toLowerCase().trim()] || null;
  }

  function mySentencesHtml(word) {
    var key = String(word || '').toLowerCase().trim();
    var saved = savedSentencesFor(word) || {};
    var mine = SENTENCE_STYLES.map(function (st) {
      var v = saved[st.key];
      if (!v) return '';
      return (
        '<div class="mine-row">' +
        '<span class="mine-tag">My ' + st.label.toLowerCase() + '</span>' +
        '<span class="mine-text">' + esc(v) + '</span>' +
        '</div>'
      );
    }).join('');

    var fields = SENTENCE_STYLES.map(function (st) {
      return (
        '<label class="mine-field"><span>' + st.label + '</span>' +
        '<input type="text" data-wsent="' + esc(key) + '" data-wstyle="' + st.key + '" value="' + esc(saved[st.key] || '') + '" spellcheck="false" placeholder="' + st.label + ' sentence" />' +
        '</label>'
      );
    }).join('');

    return (
      '<div class="mine">' +
      mine +
      '<details class="mine-edit">' +
      '<summary>' + (mine ? 'Edit my sentences' : 'Write my own five sentences') + '</summary>' +
      '<div class="mine-fields">' + fields + '</div>' +
      '<div class="row" style="margin-top:10px">' +
      '<button class="btn sm" data-wsave="' + esc(key) + '">Save my sentences</button>' +
      '</div>' +
      '</details>' +
      '</div>'
    );
  }

  // Saves are wired after each render, on the buttons that are on screen.
  function wireMySentences() {
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-wsave]'), function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-wsave');
        var set = {};
        Array.prototype.forEach.call(appEl.querySelectorAll('[data-wsent]'), function (f) {
          if (f.getAttribute('data-wsent') !== key) return;
          set[f.getAttribute('data-wstyle')] = String(f.value || '').trim();
        });
        S.config.watSentences = S.config.watSentences || {};
        S.config.watSentences[key] = set;
        window.api.setConfig({ watSentences: S.config.watSentences }).then(function () {
          toast('Saved your sentences for \u201c' + key + '\u201d');
          render();
        });
      });
    });
  }

  function modelSentencesHtml(word) {
    var h = hintFor(word);
    if (!h) return '';
    // Numbered, not labelled by style (owner, 2026-12-12): since then all five
    // follow the same rules (an action, present tense, no pronouns, no modals).
    var n = 0;
    var lines = SENTENCE_STYLES.map(function (st) {
      var text = h[st.key];
      if (!text) return '';
      n++;
      return (
        '<div class="model-row">' +
        '<span class="model-tag num">' + n + '</span>' +
        '<span class="model-text">' + esc(text) + '</span>' +
        '</div>'
      );
    }).join('');

    // Sixth line: the word as it actually appeared in today's news. Only shown
    // when a headline really contains the word, and attributed, never invented.
    var news = newsExampleFor(word);
    if (news) {
      lines +=
        '<div class="model-row">' +
        '<span class="model-tag news">News</span>' +
        '<span class="model-text">“' + esc(news.text) + '”' +
        (news.source || news.date
          ? ' <span class="muted small">— ' + esc([news.source, news.date].filter(Boolean).join(', ')) + '</span>'
          : '') +
        '</span>' +
        '</div>';
    }
    return (
      '<div class="model-word">' +
      '<div class="model-head"><b>' + esc(word) + '</b>' +
      (h.simple ? '<span class="small muted">' + esc(h.simple) + '</span>' : '') +
      '</div>' +
      lines +
      mySentencesHtml(word) +
      '</div>'
    );
  }

  function tatGalleryHtml(items) {
    return (items || []).map(function (it, i) {
      return (
        '<figure class="tat-thumb">' +
        (it.src
          ? '<img src="' + esc(it.src) + '" alt="Slide ' + (i + 1) + '" />'
          : '<div class="tat-thumb-ph">' + esc(it.prompt) + '</div>') +
        '<figcaption>' + (i + 1) + '. ' + esc(it.prompt) + '</figcaption>' +
        '</figure>'
      );
    }).join('');
  }

  // Five model TAT stories per picture (data/tat-stories.json), written for the
  // app: a hero of about the candidate's age, past -> present -> future, a
  // realistic good ending, one theme each. Loaded once, on first need.
  function tatStoryId(it) {
    if (it.picId) return it.picId;
    var f = String(it.src || '').split(/[\\/]/).pop().replace(/\?.*$/, '');
    return f.replace(/\.(jpe?g|png|webp)$/i, '');
  }
  function loadTatStories() {
    if (S.tatStories || S.tatStoriesLoading || !window.api.tatStories) return;
    S.tatStoriesLoading = true;
    window.api.tatStories().then(function (d) {
      S.tatStories = d || {};
      S.tatStoriesLoading = false;
      if (S.view === 'result') render();
    }, function () { S.tatStories = {}; S.tatStoriesLoading = false; });
  }
  function tatModelsHtml(items) {
    if (!S.tatStories) return '<div class="muted">Opening the model stories…</div>';
    S.tatTab = S.tatTab || {};
    var cards = (items || []).filter(function (it) { return it.kind === 'image'; }).map(function (it, i) {
      var id = tatStoryId(it);
      var m = S.tatStories[id];
      if (!m || !m.stories || !m.stories.length) return '';
      var tab = Math.min(S.tatTab[id] || 0, m.stories.length - 1);
      var st = m.stories[tab];
      return '<div class="card tat-model">' +
        '<div class="tat-model-head"><img src="' + esc(it.src) + '" alt="" /><div><b>Picture ' + (i + 1) + '</b>' +
        (m.scene ? '<div class="small muted">' + esc(m.scene) + '</div>' : '') + '</div></div>' +
        '<div class="tabs ppdt-tabs">' + m.stories.map(function (s, k) {
          return '<button class="navlink' + (k === tab ? ' active' : '') + '" data-tattab="' + esc(id) + '" data-k="' + k + '">' + esc(s.type || 'Story ' + (k + 1)) + '</button>';
        }).join('') + '</div>' +
        '<h3>' + esc(st.title || st.type) + '</h3><p>' + esc(st.story) + '</p>' +
        (st.olqs && st.olqs.length ? '<div class="words">' + st.olqs.map(function (q) { return '<span class="chip">' + esc(q) + '</span>'; }).join('') + '</div>' : '') +
        '</div>';
    }).join('');
    return cards || '<div class="muted">No model stories for these pictures (your own pictures have none).</div>';
  }

  // Attempts saved before `reached` existed only know the set size.
  function practised(r) {
    return r.reached && r.reached < r.total ? r.reached + ' / ' + r.total : String(r.total);
  }

  function renderResult() {
    var r = S.lastResult;
    if (r && r.test === 'tat') loadTatStories();
    // The news line for a WAT word needs the headline index; ask once, off the
    // clock, and the screen simply renders without it if nothing comes back.
    if (r && r.test === 'wat' && !S.newsIndex && !S.newsLoading) loadNewsIndex(false);
    if (!r) {
      goto('home');
      return;
    }
    var m = META[r.test];
    // WAT and TAT were never typed into; an SRT attempt from before this
    // change can still carry its typed answers, which are shown as they are.
    var blankText = r.test === 'srt' ? 'written in your practice copy' : 'left blank';
    var rows = r.items
      .map(function (it, i) {
        var ans = String(it.response || '').trim();
        return (
          '<div class="qa">' +
          '<div class="n">' + (i + 1) + '</div>' +
          '<div class="q">' + esc(it.prompt) + '</div>' +
          '<div class="a' + (ans ? '' : ' blank') + '">' + (ans ? esc(ans) : blankText) + '</div>' +
          '</div>'
        );
      })
      .join('');

    var isWat = r.test === 'wat';
    var isTat = r.test === 'tat';
    var stats = isWat
      ? '<div class="stat">' +
        '<div class="box"><div class="num">' + practised(r) + '</div><div class="lbl">words practised</div></div>' +
        '<div class="box"><div class="num">' + clock(r.durationMs) + '</div><div class="lbl">time on task</div></div>' +
        '<div class="box"><div class="num">' + r.items.filter(function (i) { return !!hintFor(i.prompt); }).length + '</div><div class="lbl">with model sentences</div></div>' +
        '</div>'
      : isTat
        ? '<div class="stat">' +
          '<div class="box"><div class="num">' + practised(r) + '</div><div class="lbl">slides practised</div></div>' +
          '<div class="box"><div class="num">' + clock(r.durationMs) + '</div><div class="lbl">time on task</div></div>' +
          '<div class="box"><div class="num">' + (r.reason === 'manual' ? 'ended early' : 'completed') + '</div><div class="lbl">session</div></div>' +
          '</div>'
        : '<div class="stat">' +
          '<div class="box"><div class="num">' + r.answered + ' / ' + r.total + '</div><div class="lbl">answered in copy</div></div>' +
          '<div class="box"><div class="num">' + (r.total - r.answered) + '</div><div class="lbl">not reached</div></div>' +
          '<div class="box"><div class="num">' + clock(r.durationMs) + '</div><div class="lbl">time on task</div></div>' +
          '</div>';

    var models = isWat
      ? r.items.map(function (it) { return modelSentencesHtml(it.prompt); }).join('')
      : '';
    var answerSection = isWat
      ? '<h2>Model sentences — five ways to answer each word</h2>' +
        '<p class="lead small">Read them against what you wrote in your copy. Each word has an observation, a positive line, ' +
        'a solution, a piece of knowledge and a feeling: short, certain, and free of should or must.</p>' +
        '<div class="card model-list">' +
        (models || '<div class="muted">No model sentences for this set — it was not one of the built-in sets.</div>') +
        '</div>'
      : isTat
        ? '<h2>Slides you practised</h2>' +
          '<p class="lead small">You wrote these in your practice copy. The pictures are listed in the order they came, ' +
          'including the blank twelfth slide.</p>' +
          '<div class="card tat-gallery">' + tatGalleryHtml(r.items) + '</div>' +
          '<h2>Model TAT stories — five for each picture</h2>' +
          '<p class="lead small">Compare your hero, your actions and your ending with these. Each picture has five themes: ' +
          'leadership, helping society, hard work, courage in a crisis, and family and values. A guide to the shape, not answers to copy.</p>' +
          tatModelsHtml(r.items)
        : r.test === 'srt'
          ? '<h2>Situations you practised</h2>' +
            '<p class="lead small">Your reactions are in your practice copy. The situations are listed in the order they came, ' +
            'and an answer typed on an older version of this screen is still shown.</p>' +
            '<div class="card">' + rows + '</div>'
          : '<h2>Your answers</h2>' +
            '<div class="card">' + rows + '</div>';

    body(
      '<h1>' + m.code + ' attempt saved</h1>' +
        '<p class="lead">' + esc(r.setName) + ' · ' + fmtDate(r.startedAt) + ' · ' + clock(r.durationMs) + ' spent' +
        (r.reason === 'manual' ? ' (ended early)' : r.reason === 'time' ? ' (time up)' : ' (set completed)') + '</p>' +
        stats +
        '<div class="row" style="margin:20px 0">' +
        '<button class="btn primary" id="again">Practise this set again</button>' +
        '<button class="btn" id="export">' + (onPhone() ? 'Copy this attempt' : 'Export this attempt (.txt)') + '</button>' +
        '<button class="btn ghost" id="home">Home</button>' +
        '</div>' +
        answerSection
    );

    Array.prototype.forEach.call(appEl.querySelectorAll('[data-tattab]'), function (b) {
      b.addEventListener('click', function () {
        S.tatTab = S.tatTab || {};
        S.tatTab[b.getAttribute('data-tattab')] = parseInt(b.getAttribute('data-k'), 10) || 0;
        var y = (document.querySelector('.scroll') || {}).scrollTop;
        render();
        var sc = document.querySelector('.scroll');
        if (sc && y != null) sc.scrollTop = y;
      });
    });
    document.getElementById('again').addEventListener('click', function () {
      // WAT: the words of this very result, run as attempted words. Restarting
      // the set by name would leave out every word just done (nothing left
      // after a full set) and cannot find an Attempted WAT run at all; an
      // attempted run always starts and leaves the attempted list as it is.
      var words = r.test === 'wat' ? (r.items || []).map(function (i) { return i.prompt; }).filter(Boolean) : [];
      if (words.length) {
        startWithSet('wat', { name: r.setName, items: words, attempted: true });
        return;
      }
      var idx = allSets(r.test).map(function (s) { return s.name; }).indexOf(r.setName);
      start(r.test, idx < 0 ? 0 : idx);
    });
    document.getElementById('export').addEventListener('click', function () {
      window.api
        .exportText({ defaultName: 'SSB-' + r.test.toUpperCase() + '-' + r.setName.replace(/\s+/g, '-') + '.txt', text: attemptToText(r) })
        .then(function (res) {
          if (res && res.saved) toast(res.path === 'clipboard' ? 'Copied — paste it into any app' : 'Saved to ' + res.path);
        });
    });
    document.getElementById('home').addEventListener('click', function () { goto('home'); });
    wireMySentences();
  }

  function attemptToText(r) {
    var lines = [];
    lines.push('SSB Prep Trainer — ' + META[r.test].code + ' practice attempt');
    lines.push('Set: ' + r.setName);
    lines.push('Started: ' + fmtDate(r.startedAt) + '   Duration: ' + clock(r.durationMs));
    lines.push('Answered: ' + r.answered + ' of ' + r.total);
    lines.push('');
    r.items.forEach(function (it, i) {
      lines.push((i + 1) + '. ' + it.prompt);
      if (r.test === 'wat') {
        var h = hintFor(it.prompt);
        if (h && h.simple) lines.push('   Meaning: ' + h.simple);
        SENTENCE_STYLES.forEach(function (st) {
          if (h && h[st.key]) lines.push('   - ' + h[st.key]);
        });
      } else if (r.test === 'tat') {
        lines.push('   (written in your practice copy)');
      } else if (r.test === 'srt') {
        var typed = String(it.response || '').trim();
        lines.push('   ' + (typed || '(written in your practice copy)').replace(/\n/g, '\n   '));
      } else {
        lines.push('   ' + (String(it.response || '').trim() || '(left blank)').replace(/\n/g, '\n   '));
      }
      lines.push('');
    });
    return lines.join('\r\n');
  }

  /* -------------------------------------------------------------- PPDT */

  // Picture Perception and Description Test: a hazy picture for a short look,
  // a moment to note the characters (number, age, sex, mood, action), then the
  // story in your practice copy. Afterwards the picture is shown clearly with
  // five model stories (Problem -> Action -> Outcome, one per officer-like
  // quality angle), written ahead for some pictures and on request for any.
  var PPDT_TYPES = ['Leadership', 'Social responsibility', 'Courage in a crisis', 'Initiative and achievement', 'Teamwork'];

  function ppdtState() {
    if (!S.pp) S.pp = { mode: 'setup', pic: null, phase: 'view', deadline: 0, remaining: 0, paused: false, timer: null,
      model: null, tab: 0, gen: null };
    return S.pp;
  }

  function ppdtCfg(key, dflt) {
    var v = S.config[key];
    return v == null || v === '' ? dflt : Number(v);
  }

  function ppdtPhases() {
    return [
      // No separate think step: 30 s with the picture, then 4 min to write.
      { id: 'view', label: 'Look', secs: ppdtCfg('ppdtViewSec', 30) },
      { id: 'write', label: 'Write', secs: ppdtCfg('ppdtWriteSec', 240) }
    ].filter(function (p) { return p.secs > 0; });
  }

  // A PPDT picture, and now and then a classic TAT plate (as boards do),
  // never one seen in the last 150 rounds while others remain.
  function ppdtPick() {
    var own = myPictures('ppdt');
    var pool = S.config.ppdtMineOnly && own.length ? own : picturePool('ppdt');
    if (!pool.length) return null;
    var recent = S.config.ppdtRecent || [];
    var fresh = pool.filter(function (p) { return recent.indexOf(String(p.id)) < 0; });
    var pick = (fresh.length ? fresh : pool)[Math.floor(Math.random() * (fresh.length ? fresh : pool).length)];
    S.config.ppdtRecent = [String(pick.id)].concat(recent).slice(0, 150);
    window.api.setConfig({ ppdtRecent: S.config.ppdtRecent });
    return pick;
  }

  function stopPpdtTimer() {
    var P = ppdtState();
    if (P.timer) clearInterval(P.timer);
    P.timer = null;
  }

  function renderPpdt() {
    var P = ppdtState();
    if (P.mode === 'run' && P.pic) return mountPpdt();
    if (P.mode === 'review' && P.pic) return renderPpdtReview();
    var phases = ppdtPhases();
    body(
      '<button class="btn ghost sm" id="back">← Back</button>' +
        '<h1 style="margin-top:14px">PPDT — Picture Perception and Description Test</h1>' +
        '<p class="lead">At the board a hazy picture is shown for a short time. You note the characters — how many, their age, ' +
        'sex and mood (positive, negative or neutral) and what they are doing — then write a story: what led to the scene, ' +
        'what the hero does, and how it ends. Afterwards you narrate it and the group discusses.</p>' +
        '<p class="small muted">Pick the hero in the first seconds; give them a name and age.</p>' +
        '<div class="card">' +
        '<div class="field"><label>This round<br><span class="small muted">Change the times and the blur in Settings</span></label>' +
        '<div class="ctl muted small">' + phases.map(function (p) { return p.label + ' ' + (p.secs >= 120 ? Math.round(p.secs / 60) + ' min' : p.secs + 's'); }).join(' · ') +
        ' · blur ' + ppdtCfg('ppdtBlur', 40) + '%</div></div>' +
        '<div class="field"><label>Pictures<br><span class="small muted">' + (S.ppdt || []).length + ' PPDT pictures' +
        '</span></label>' +
        '<div class="ctl"><button class="btn primary" id="ppdtGo">Start PPDT</button></div></div>' +
        '</div>' +
        '<div class="note" style="margin-top:12px"><b>A story that scores:</b> ' +
        'about 2 lines on what led to the scene, 4–5 on what the hero does step by step, 2 on a realistic outcome. ' +
        'Stay with what the picture shows — no invented disasters — and write in the past tense.</div>' +
        myPicturesCardHtml('ppdt') +
        attemptedPicturesCardHtml('ppdt')
    );
    document.getElementById('back').addEventListener('click', function () { goto('home'); });
    document.getElementById('ppdtGo').addEventListener('click', startPpdt);
    wireMyPictures('ppdt');
    wireAttemptedPictures('ppdt');
  }

  function startPpdt() {
    var P = ppdtState();
    var pic = ppdtPick();
    if (!pic) return toast('No PPDT pictures are loaded in this copy of the app yet.');
    P.pic = pic;
    P.mode = 'run';
    P.model = null;
    P.gen = null;
    P.tab = 0;
    P.paused = false;
    P.phaseIdx = 0;
    P.remaining = ppdtPhases()[0].secs;
    P.deadline = Date.now() + P.remaining * 1000;
    window.api.keepAwake(true);
    cue('start');
    render();
  }

  function mountPpdt() {
    var P = ppdtState();
    var blurPx = (ppdtCfg('ppdtBlur', 40) / 100) * 8;
    shell(
      '<div class="run">' +
        '<div class="runbar">' +
        '<span class="chip ok">PPDT</span>' +
        '<span class="chip" id="ppdtPhase"></span>' +
        '<span class="spacer"></span>' +
        '<span class="countdown-big" id="ppdtClock"></span>' +
        '<button class="btn ghost sm" id="ppdtPause">Pause</button>' +
        '<button class="btn sm" id="ppdtNext">Next →</button>' +
        '<button class="btn danger sm" id="ppdtEnd">End &amp; review</button>' +
        '</div>' +
        '<div class="runbody">' +
        '<div class="progress"><i id="ppdtBar"></i></div>' +
        '<div class="ppdt-stage" id="ppdtStage">' +
        '<img class="ppdt-img" id="ppdtImg" alt="PPDT picture" src="' + esc(fileUrl(P.pic.file)) + '" style="filter:blur(' + blurPx.toFixed(1) + 'px) contrast(0.85) grayscale(0.25)" />' +
        '<div class="ppdt-note" id="ppdtNote" hidden></div>' +
        '</div>' +
        '</div>' +
        '</div>'
    );
    document.getElementById('ppdtPause').addEventListener('click', function () {
      P.paused = !P.paused;
      if (!P.paused) P.deadline = Date.now() + P.remaining * 1000;
      paintPpdt();
    });
    document.getElementById('ppdtNext').addEventListener('click', function () { ppdtNextPhase(); });
    document.getElementById('ppdtEnd').addEventListener('click', function () { finishPpdt(); });
    paintPpdt();
    stopPpdtTimer();
    P.timer = setInterval(ppdtTick, 250);
  }

  function paintPpdt() {
    var P = ppdtState();
    var phases = ppdtPhases();
    var ph = phases[P.phaseIdx];
    var clockEl = document.getElementById('ppdtClock');
    if (!clockEl || !ph) return;
    clockEl.textContent = clock(P.remaining * 1000);
    clockEl.classList.toggle('low', P.remaining <= 10);
    document.getElementById('ppdtPhase').textContent = ph.label + ' · ' + (P.phaseIdx + 1) + ' of ' + phases.length;
    document.getElementById('ppdtPause').textContent = P.paused ? 'Resume' : 'Pause';
    document.getElementById('ppdtBar').style.width = (Math.max(0, Math.min(1, P.remaining / ph.secs)) * 100).toFixed(1) + '%';
    var img = document.getElementById('ppdtImg');
    var note = document.getElementById('ppdtNote');
    img.hidden = ph.id !== 'view';
    note.hidden = ph.id === 'view';
    if (ph.id === 'think') {
      note.innerHTML = '<h2>Note it in your copy</h2><p>How many characters · age · sex · mood (+ / − / neutral) · what each is doing.</p>' +
        '<p>Then decide your hero and what they will do.</p>';
    } else if (ph.id === 'write') {
      note.innerHTML = '<div class="ws-num">' + clock(P.remaining * 1000) + '</div>' +
        '<p>Write the story in your practice copy: what led to it, what the hero does, how it ends.</p>';
    }
  }

  function ppdtNextPhase() {
    var P = ppdtState();
    var phases = ppdtPhases();
    if (P.phaseIdx >= phases.length - 1) return finishPpdt();
    P.phaseIdx += 1;
    P.remaining = phases[P.phaseIdx].secs;
    P.deadline = Date.now() + P.remaining * 1000;
    cue(phases[P.phaseIdx].id === 'write' ? 'write' : 'next');
    paintPpdt();
  }

  function ppdtTick() {
    var P = ppdtState();
    if (S.view !== 'ppdt' || P.mode !== 'run') return stopPpdtTimer();
    if (P.paused) return;
    P.remaining = Math.max(0, Math.ceil((P.deadline - Date.now()) / 1000));
    if (P.remaining === 0) return ppdtNextPhase();
    paintPpdt();
  }

  function finishPpdt() {
    var P = ppdtState();
    stopPpdtTimer();
    cue('end');
    window.api.keepAwake(false);
    P.mode = 'review';
    P.model = null;
    markPicDone('ppdt', [P.pic]);
    render();
    window.api.ppdtStories(P.pic.id).then(function (res) {
      P.model = res || false;
      if (S.view === 'ppdt' && P.mode === 'review') render();
    });
  }

  function ppdtGenError(r) {
    if (!r) return 'Nothing came back.';
    if (r.error === 'offline') return 'Turn online lookup on in Settings to write stories.';
    return aiErrorText(r);
  }

  function renderPpdtReview() {
    var P = ppdtState();
    var m = P.model;
    var perc = m && m.perception;
    var stories = (m && m.stories) || [];
    var tab = Math.min(P.tab || 0, Math.max(0, stories.length - 1));
    var s = stories[tab];
    var chars = perc && perc.characters ? perc.characters.map(function (c) {
      return '<li><b>' + esc(c.who || 'person') + '</b> — ' + esc([c.age ? c.age + ' yrs' : '', c.gender, c.mood].filter(Boolean).join(', ')) +
        (c.action ? ': ' + esc(c.action) : '') + '</li>';
    }).join('') : '';
    var model = m === null
      ? '<div class="empty">Opening the model stories…</div>'
      : stories.length
        ? (perc ? '<div class="card"><h3>What the picture shows</h3><ul class="ppdt-chars">' + chars + '</ul>' +
            (perc.setting ? '<p class="small muted">' + esc(perc.setting) + (perc.theme ? ' — ' + esc(perc.theme) : '') + '</p>' : '') + '</div>' : '') +
          '<div class="tabs ppdt-tabs">' + stories.map(function (st, i) {
            return '<button class="navlink' + (i === tab ? ' active' : '') + '" data-pptab="' + i + '">' + esc(st.type || PPDT_TYPES[i] || 'Story ' + (i + 1)) + '</button>';
          }).join('') + '</div>' +
          '<div class="card ppdt-story"><h3>' + esc(s.title || s.type) + '</h3><p>' + esc(s.story) + '</p>' +
          (s.olqs && s.olqs.length ? '<div class="words">' + s.olqs.map(function (q) { return '<span class="chip">' + esc(q) + '</span>'; }).join('') + '</div>' : '') +
          '</div>'
        : '<div class="note">No model stories for this picture yet. Press <b>Write 5 stories</b> to have them written now.</div>';
    body(
      '<h1>PPDT — compare your story</h1>' +
        '<div class="ppdt-review"><img class="ppdt-img clear" alt="PPDT picture" src="' + esc(fileUrl(P.pic.file)) + '" /></div>' +
        '<div class="row" style="margin:14px 0">' +
        '<button class="btn primary" id="ppdtAgain">Next picture</button>' +
        '<button class="btn" id="ppdtGen"' + (P.gen && P.gen.busy ? ' disabled' : '') + '>' +
        (P.gen && P.gen.busy ? 'Writing stories…' : !aiChain(true).length ? 'Ask Gemini for stories' : stories.length ? 'Write 5 new stories' : 'Write 5 stories') + '</button>' +
        '<button class="btn danger" id="ppdtDrop">Take this picture out</button>' +
        '<button class="btn ghost" id="ppdtHome">Dashboard</button></div>' +
        (P.gen && P.gen.error ? '<div class="note">' + esc(P.gen.error) + '</div>' : '') +
        '<div class="card" id="ppdtMine"><h3>My response</h3><p class="small muted">Take a photo of the story you wrote. It is kept on this device under this picture (PPDT → Attempted pictures).</p>' +
        photoStripHtml('ppdt:' + picKey(P.pic)) + '</div>' +
        model +
        '<p class="small muted" style="margin-top:12px">Model stories are a guide to the shape, not answers to copy: ' +
        'compare your hero, your actions and your ending with them.' + (m && m.model ? ' Written by ' + esc(m.model) + '.' : '') + '</p>'
    );
    document.getElementById('ppdtAgain').addEventListener('click', startPpdt);
    wirePhotoStrips(document.getElementById('ppdtMine'));
    document.getElementById('ppdtHome').addEventListener('click', function () { P.mode = 'setup'; goto('home'); });
    document.getElementById('ppdtDrop').addEventListener('click', function () {
      var gone = P.pic;
      P.mode = 'setup';
      dropPicture({ id: gone.id, kind: 'library', file: gone.file, title: gone.title, source: gone.source });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-pptab]'), function (b) {
      b.addEventListener('click', function () { P.tab = parseInt(b.getAttribute('data-pptab'), 10); render(); });
    });
    document.getElementById('ppdtGen').addEventListener('click', function () {
      if (P.gen && P.gen.busy) return;
      // No Gemini key: hand the question to the Gemini app/website instead.
      if (!aiChain(true).length) { askGemini(PPDT_ASK, 'Attach this picture there too.'); return; }
      var pic = P.pic;
      P.gen = { busy: true };
      render();
      aiFirstWorking(aiChain(true), function (ai) { return window.api.ppdtGenerate(pic.id, pic.file, ai); }).then(function (r) {
        if (P.pic !== pic) return;
        P.gen = { busy: false, error: r && r.ok ? '' : ppdtGenError(r) };
        if (r && r.ok) {
          P.model = { perception: r.perception, stories: r.stories, model: r.model };
          P.tab = 0;
          toast('Five stories written');
        }
        if (S.view === 'ppdt') render();
      });
    });
  }

  /* ------------------------------------------------------- free AI writing */

  // All of these answer the same chat API, so a provider is only an address and
  // a model name. They are tried in this order until one answers, so one being
  // down or out of free quota never stops the writing.
  // Only the person's own free Gemini key (owner's decision, 1.0.28): the app
  // works fully without AI; with a key Gemini writes extra stories and notes.
  // Without one, "Ask Gemini" hands the question to the Gemini app or website.
  var AI_PROVIDERS = {
    gemini: { label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.6-flash', url: 'https://aistudio.google.com/apikey', vision: true }
  };

  // Copy the question and open Gemini (the share sheet on the phone, so the
  // Gemini app can be picked; the website on the PC). Free, no key needed.
  function askGemini(prompt, hint) {
    var copy = function () {
      if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(prompt).catch(function () {});
      var ta = document.createElement('textarea');
      ta.value = prompt;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (_) {}
      document.body.removeChild(ta);
      return Promise.resolve();
    };
    copy().then(function () {
      var share = onPhone() && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share;
      if (share) {
        share.share({ title: 'Ask Gemini', text: prompt, dialogTitle: 'Open in Gemini' }).catch(function () {});
        toast('Pick Gemini in the list.' + (hint ? ' ' + hint : ''));
      } else {
        window.api.openExternal('https://gemini.google.com/app');
        toast('Question copied: paste it in Gemini (Ctrl+V).' + (hint ? ' ' + hint : ''));
      }
    });
  }
  var PPDT_ASK = 'I am preparing for the SSB PPDT (Picture Perception and Description Test). Look at the picture I attach. ' +
    'First list the characters (how many, age, sex, mood, what each is doing). Then write 5 short stories in simple English, ' +
    '110 to 140 words each, past tense, types: Leadership, Social responsibility, Courage in a crisis, Initiative and achievement, Teamwork. ' +
    'Each story: what led to the scene, what the hero (an Indian, aged 18 to 28, visible in the picture) does step by step, and a realistic positive ending.';

  // Keys built into this copy of the app (data/ai-keys.json), so a person it is
  // shared with has working AI with no setup. A key they paste themselves goes first.
  var AI_BUILT_IN = {};
  Promise.resolve(window.api.aiBuiltIn && window.api.aiBuiltIn()).then(function (k) { AI_BUILT_IN = k || {}; }, function () {});

  function aiSettings(id) {
    var c = S.config || {};
    var p = AI_PROVIDERS[id];
    var mine = (c.aiKeys || {})[id] || (id === 'ollama' ? c.ollamaKey : '') || '';
    return { id: id, label: p.label, base: p.base, extra: p.extra, model: (c.aiModels || {})[id] || p.model, key: mine || AI_BUILT_IN[id] || '' };
  }

  function aiChain(needPicture) {
    return Object.keys(AI_PROVIDERS).filter(function (id) {
      var p = AI_PROVIDERS[id];
      if (needPicture && !p.vision) return false;
      return p.pc ? !onPhone() : p.noLogin || !!aiSettings(id).key;
    }).map(aiSettings);
  }

  function aiReady() {
    return !!(S.config && S.config.onlineEnabled) && aiChain().length > 0;
  }

  // ask(settings) -> a result; moves down the chain until one succeeds.
  function aiFirstWorking(chain, ask) {
    var at = 0;
    var last = { ok: false, error: 'no-key' };
    var next = function () {
      if (at >= chain.length) return Promise.resolve(last);
      return Promise.resolve(ask(chain[at++])).then(function (r) {
        if (r && r.ok) return r;
        last = r || last;
        if (last.error === 'offline') return last;
        return next();
      }, function (err) {
        last = { ok: false, error: 'failed', detail: err && err.message };
        return next();
      });
    };
    return next();
  }

  function aiAsk(prompt) {
    return aiFirstWorking(aiChain(), function (ai) { return window.api.aiChat({ ai: ai, prompt: prompt }); });
  }

  function aiErrorText(r) {
    if (!r) return 'Nothing came back.';
    if (r.error === 'offline') return 'Turn Online lookup on first.';
    if (r.error === 'no-key') return 'This needs an AI that can read pictures. In Settings → AI writing, press Log in / Sign up next to Google Gemini and paste the free key.';
    if (r.error === 'no-ai') return 'The Ollama app is not running on this PC, and no other provider has a key. Open it or add a key in Settings.';
    if (r.error === 'bad-key') return 'The provider refused this key. Copy it again with no spaces (' + (r.detail || '') + ').';
    if (r.error === 'busy') return 'Every free limit is used up for now. Wait a minute, or add another provider in Settings.';
    return 'The AI did not answer (' + (r.detail || r.error || 'unknown') + ').';
  }

  var LECT_PROMPT =
    'Act as an SSB (Services Selection Board) lecturette coach. Write a confident, well-structured 3-minute lecturette in simple English.\n' +
    'TOPIC: {{topic}}\n\n' +
    'Structure:\n' +
    '1. Introduction, 30 seconds: a natural greeting, introduce the topic, its meaning and definition, a brief history or background.\n' +
    '2. Body, 2 minutes: cover what fits the topic: present situation, major causes, advantages and disadvantages or both sides, comparison with a related issue, ' +
    'impact on India, society, the economy, national security or the world. Include at least one fact, figure or recent news example from the FACTS below. ' +
    'Discuss government initiatives, achievements, shortcomings or practical solutions where relevant.\n' +
    '3. Conclusion, 30 seconds: summarise the message, future possibilities and key challenges, practical steps, a clear balanced personal opinion, a strong closing sentence ending with "Thank you."\n\n' +
    'Rules:\n' +
    '- Simple, natural, everyday English that an SSB candidate would speak aloud. Short sentences and smooth transitions. No difficult words.\n' +
    '- At least 370 words and at most 420: an answer under 350 words is a failure. Use four to six body paragraphs. Full sentences only, never bullet points.\n' +
    '- Sound like a real candidate speaking to assessors, not an academic essay.\n' +
    '- Adapt the structure to the topic; do not force history or advantages where they do not fit. Focus on India where appropriate.\n' +
    '- Every number, date, name of a report and quotation must come from the FACTS below. Never invent one. If the FACTS have no quote, use no quote.\n\n' +
    'Answer with JSON only, in this shape:\n' +
    '{"intro":["paragraph"],"body":[{"head":"short heading","text":"paragraph"}],"conclusion":["paragraph"],"keywords":["5 to 7 memory cues"],"line":"one strong line to remember"}\n\n' +
    'FACTS:\n{{facts}}';

  // A sentence with a figure the sources do not hold is taken out: a model's
  // made-up statistic must never reach a candidate who will repeat it to a board.
  //
  // The same goes for names: a person, company, place, scheme or event the
  // sources never mention ("Adani Defence won an award…") is taken out with its
  // sentence, and so is a quotation the sources do not hold. Everyday words in
  // capitals (India, Army, Prime Minister, the months…) and the topic's own
  // words are allowed.
  var LECT_COMMON = ('india indian indians bharat government govt centre union state states nation national country prime minister ministry ' +
    'chief president parliament supreme court high army navy air force forces armed defence defense security police people citizens ' +
    'today good morning thank you respected assessors members board sir madam ladies gentlemen my our we i first second third finally ' +
    'however moreover also this that these those the a an in on at for and but so yet it its there here when while as if because although ' +
    'january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday ' +
    'north south east west eastern western northern southern world global asia asian europe european africa african america american ' +
    'introduction conclusion body current situation major causes advantages disadvantages impact way forward future challenges ' +
    'one two three four five six seven eight nine ten hindi english god').split(' ');
  var LECT_ACRONYMS = /^(UN|UNSC|US|USA|UK|EU|GDP|SSB|NDA|IT|AI|PM|CM|MP|MLA|IAS|IPS|NGO|NGOs|COVID|II|III|IV)$/;

  function lectSupported(s, factsLower, topicLower) {
    var known = function (w) {
      var l = w.toLowerCase().replace(/['’]s$/, '');
      return l.length < 3 || LECT_COMMON.indexOf(l) >= 0 || topicLower.indexOf(l) >= 0 || factsLower.indexOf(l) >= 0;
    };
    // Quotations: the words inside must be in the sources.
    var q = s.match(/[“"‘']([^“”"‘’']{12,})[”"’']/g) || [];
    for (var i = 0; i < q.length; i++) {
      var inner = q[i].slice(1, -1).toLowerCase().replace(/\s+/g, ' ').trim();
      if (inner.split(' ').length >= 3 && factsLower.indexOf(inner) < 0) return false;
    }
    // Names: capitalised words that are not the first word of the sentence,
    // and short forms anywhere.
    var words = s.replace(/[“”"‘’()\[\],;:!?]/g, ' ').split(/\s+/).filter(Boolean);
    for (var j = 0; j < words.length; j++) {
      var w = words[j].replace(/[.'’-]+$/, '');
      if (/^[A-Z]{2,}s?$/.test(w)) {
        if (!LECT_ACRONYMS.test(w) && factsLower.indexOf(w.toLowerCase()) < 0 && topicLower.indexOf(w.toLowerCase()) < 0) return false;
        continue;
      }
      if (!/^[A-Z][a-z]/.test(w)) continue;
      // The first word is capitalised anyway; it counts as a name only when the
      // next word is capitalised too ("Adani Defence won…", "Lockheed Martin is…").
      if (j === 0 && !(words[1] && /^[A-Z][a-z]/.test(words[1]))) continue;
      if (!w.split(/[-‑]/).every(known)) return false;
    }
    return true;
  }

  function lectVerified(text, facts, topic) {
    var have = String(facts).replace(/,/g, '');
    var factsLower = String(facts).toLowerCase().replace(/[‑–—]/g, '-');
    var topicLower = String(topic || '').toLowerCase();
    return String(text).replace(/([.!?])\s+(?=[A-Z"“])/g, '$1\n').split('\n').filter(function (s) {
      return (s.replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []).every(function (n) {
        return n.length < 2 || have.indexOf(n) >= 0;
      }) && lectSupported(s, factsLower, topicLower);
    }).join(' ');
  }

  // The model's answer -> the same shape lectCompose() gives, or null if it is not a lecture.
  function lectFromAi(text, facts, sources, model, topic) {
    var out;
    try {
      out = JSON.parse(String(text).slice(String(text).indexOf('{'), String(text).lastIndexOf('}') + 1));
    } catch (_) {
      return null;
    }
    var clean = function (list) {
      return (Array.isArray(list) ? list : [list]).map(function (p) { return lectVerified(p, facts, topic); }).filter(Boolean);
    };
    var bodyParts = (Array.isArray(out.body) ? out.body : []).map(function (b) {
      return typeof b === 'string' ? { head: '', text: b } : b;
    }).filter(function (b) { return b && b.text; });
    var speech = {
      intro: clean(out.intro),
      body: bodyParts.map(function (b) { return lectVerified(b.text, facts, topic); }),
      conclusion: clean(out.conclusion),
      heads: bodyParts.map(function (b) { return b.head || ''; })
    };
    var countAll = function () { return lectWordCount(speech.intro.concat(speech.body, speech.conclusion)); };
    // Three minutes is three minutes: a long answer loses the last sentence of its longest paragraph.
    for (var guard = 0; countAll() > 420 && guard < 60; guard++) {
      var at = 0;
      speech.body.forEach(function (p, i) { if (p.length > speech.body[at].length) at = i; });
      var parts = String(speech.body[at]).replace(/([.!?])\s+(?=[A-Z"])/g, '$1\n').split('\n');
      if (parts.length < 2) {
        if (speech.body.length < 3) break;
        speech.body.pop();
        speech.heads.pop();
        continue;
      }
      parts.pop();
      speech.body[at] = parts.join(' ');
    }
    var words = countAll();
    // What the check did to this answer, kept for Diagnostics and the self-test.
    var raw = [].concat(out.intro || [], bodyParts.map(function (b) { return b.text; }), out.conclusion || []);
    lectState().lastAi = {
      at: new Date().toISOString(), model: model || '', wordsBefore: lectWordCount(raw), wordsAfter: words,
      dropped: raw.join(' ').replace(/([.!?])\s+(?=[A-Z"“])/g, '$1\n').split('\n').filter(function (s) {
        return s.trim() && !lectVerified(s, facts, topic);
      }).slice(0, 12),
      used: !(words < 220 || !speech.intro.length || !speech.conclusion.length)
    };
    if (words < 220 || !speech.intro.length || !speech.conclusion.length) return null;
    return {
      speech: speech, words: words, keywords: (out.keywords || []).slice(0, 7), line: out.line || '',
      sources: sources, model: model, writtenAt: new Date().toISOString()
    };
  }

  // Timeline threads that speak to this topic: most of its telling words in one headline.
  function timelineFor(topic) {
    var want = (String(topic).toLowerCase().match(/[a-z]{4,}/g) || []).filter(function (w) { return LECT_STOP.indexOf(w) < 0 && w !== 'india'; });
    if (!want.length) return [];
    return (S.timeline || []).map(function (t) {
      var text = t.events.map(function (e) { return e.headline; }).join(' ').toLowerCase();
      return { t: t, n: want.filter(function (w) { return text.indexOf(w) >= 0; }).length };
    }).filter(function (x) { return x.n >= Math.ceil(want.length * 0.6); })
      .sort(function (a, b) { return b.n - a.n || timelineLast(b.t).localeCompare(timelineLast(a.t)); })
      .slice(0, 5).map(function (x) { return x.t; });
  }

  function timelineLast(t) {
    return t.events[t.events.length - 1].date;
  }

  function timelineEventsHtml(t) {
    return '<ol class="tl-events">' + t.events.map(function (e) {
      return '<li><div class="small muted">' + esc(e.date) + (e.sources && e.sources.length ? ' · ' + esc(e.sources.slice(0, 3).join(', ')) : '') + '</div>' +
        '<b>' + esc(e.headline) + '</b>' + (e.text ? '<p>' + esc(e.text) + '</p>' : '') +
        (/^https?:\/\//.test(e.link || '') ? '<button class="btn sm ghost" data-external="' + esc(e.link) + '">Open the source</button>' : '') +
        (e.paperArt ? '<button class="btn sm ghost" data-tlcut="' + esc(e.paperArt) + '">Show the cut-out</button><div class="paper-cut" hidden></div>' : '') + '</li>';
    }).join('') + '</ol>';
  }

  function timelineCard(t) {
    var n = t.events.length - 1;
    return '<details class="card tl-thread"><summary><b>' + esc(t.events[n].headline) + '</b>' +
      (n ? ' <span class="chip ok">' + n + ' follow-up' + (n > 1 ? 's' : '') + '</span>' : '') +
      '<div class="small muted">' + esc(t.section) + ' · ' + esc(t.events[0].date) + (n ? ' to ' + esc(timelineLast(t)) : '') + '</div></summary>' +
      timelineEventsHtml(t) + '</details>';
  }

  function loadTimeline() {
    return Promise.resolve(window.api.timelineLoad ? window.api.timelineLoad() : []).then(function (list) {
      return paperIntoTimeline(list || []).catch(function () { return list || []; });
    }).then(function (list) {
      S.timeline = list;
    }).catch(function () { S.timeline = []; });
  }

  // The saved newspapers add their stories to the timeline: a story that
  // matches an existing thread (most of its headline words are shared) joins it
  // as a follow-up, the rest start their own thread under the paper's section.
  // Each such event keeps its article id, so the timeline can show the cut-out.
  // The newspaper's sections, filed under the timeline's own tabs (the ones
  // the News Digest uses), so the tabs do not split in two.
  var TL_SECTION = { policy: 'National', polity: 'Politics', natsec: 'National', border: 'Defence', defence: 'Defence',
    intsec: 'WAR SECTION', ir: 'International', economy: 'Economic', editorial: 'Miscellaneous', other: 'National' };
  var TL_STOP = ['with', 'from', 'that', 'this', 'will', 'after', 'over', 'into', 'says', 'said', 'amid', 'more', 'than', 'have', 'been', 'their', 'about', 'india'];
  function tlWords(s) {
    var seen = {};
    return (String(s || '').toLowerCase().match(/[a-z]{4,}/g) || []).filter(function (w) {
      if (TL_STOP.indexOf(w) >= 0 || seen[w]) return false;
      seen[w] = 1;
      return true;
    });
  }
  function tlSame(a, b) {
    if (a.length < 2 || b.length < 2) return false;
    var shared = a.filter(function (w) { return b.indexOf(w) >= 0; }).length;
    return shared >= 2 && shared / Math.min(a.length, b.length) >= 0.6;
  }

  function paperIntoTimeline(list) {
    var SP = window.SSBPaper;
    if (!SP || !SP.db || !SP.db.all) return Promise.resolve(list);
    return SP.db.all().then(function (papers) {
      var threads = list.map(function (t) {
        return { section: t.section, title: t.title, id: t.id, events: t.events.slice(), words: tlWords(t.events.map(function (e) { return e.headline; }).join(' ')) };
      });
      S.tlArts = {};
      (papers || []).sort(function (a, b) { return a.addedAt - b.addedAt; }).forEach(function (p) {
        var date = new Date(p.addedAt).toISOString().slice(0, 10);
        var name = String(p.name || 'Newspaper').replace(/\.pdf$/i, '');
        (p.articles || []).forEach(function (a) {
          if (!a || a.brief || !a.headline || (a.words || 0) < 120 || (a.priority || 0) < 45) return;
          S.tlArts[a.id] = a;
          var ev = { date: date, headline: a.headline, text: (a.points && a.points[0]) || '', sources: [name + ', page ' + a.page], paperArt: a.id };
          var w = tlWords(a.headline);
          var hit = threads.filter(function (t) { return tlSame(w, t.words); })[0];
          if (hit) {
            if (hit.events.some(function (e) { return e.headline === ev.headline; })) return;
            hit.events.push(ev);
            hit.events.sort(function (x, y) { return String(x.date).localeCompare(String(y.date)); });
            hit.words = hit.words.concat(w.filter(function (x) { return hit.words.indexOf(x) < 0; }));
          } else {
            threads.push({ section: TL_SECTION[a.sectionKey] || 'National', title: a.headline, id: 'paper-' + a.id, events: [ev], words: w });
          }
        });
      });
      return threads.map(function (t) { return { section: t.section, title: t.title, id: t.id, events: t.events }; });
    });
  }

  // Opens the newspaper cut-out of one timeline event in place.
  function wireTimelineCuts(root) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-tlcut]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-tlcut');
        var a = S.tlArts && S.tlArts[id];
        var holder = b.nextElementSibling;
        if (!a || !holder) return;
        if (!holder.hidden) { holder.hidden = true; b.textContent = 'Show the cut-out'; return; }
        holder.hidden = false;
        b.textContent = 'Hide the cut-out';
        if (holder.getAttribute('data-done')) return;
        holder.setAttribute('data-done', '1');
        holder.innerHTML = '<span class="small muted">Loading the cut-out…</span>';
        window.SSBPaper.db.cut(id).then(function (c) {
          if (!c || !c.blob) {
            holder.innerHTML = '<span class="small muted">No cut-out kept for this story (pictures are kept for the newest 5 papers only).</span>';
            return;
          }
          var url = URL.createObjectURL(c.blob);
          holder.innerHTML = paperCutHtml(a, url, c.w);
          var wrap = holder.querySelector('.cut-wrap');
          holder.querySelector('[data-cutmarks]').addEventListener('click', function (e) {
            var off = wrap.classList.toggle('nomarks');
            e.target.textContent = off ? 'Show marks' : 'Hide marks';
          });
          holder.querySelector('[data-cutzoom]').addEventListener('click', function (e) {
            var on = wrap.classList.toggle('zoomed');
            e.target.textContent = on ? 'Zoom out' : 'Zoom in';
          });
        }, function () {
          holder.innerHTML = '<span class="small muted">The cut-out could not be opened.</span>';
        });
      });
    });
  }

  function renderTimeline() {
    if (!S.timeline) {
      body('<h1>News Timeline</h1><div class="empty">Opening your timeline…</div>');
      loadTimeline().then(function () { if (S.view === 'timeline') renderTimeline(); });
      return;
    }
    var V = S.tlView || (S.tlView = { section: 'All', q: '', only: false });
    var counts = { All: S.timeline.length };
    S.timeline.forEach(function (t) { counts[t.section] = (counts[t.section] || 0) + 1; });
    var q = V.q.toLowerCase();
    var list = S.timeline.filter(function (t) {
      return (V.section === 'All' || t.section === V.section) && (!V.only || t.events.length > 1) &&
        (!q || JSON.stringify(t.events).toLowerCase().indexOf(q) >= 0);
    }).sort(function (a, b) { return timelineLast(b).localeCompare(timelineLast(a)) || b.events.length - a.events.length; });
    body(
      '<h1>News Timeline</h1>' +
      '<p class="lead">Every story from your digests and your newspapers (high and medium priority), section by section. A later report on the same story is added under it as a follow-up; a newspaper story has its cut-out one tap away.</p>' +
      '<div class="tabs">' + Object.keys(counts).map(function (s) {
        return '<button class="navlink' + (s === V.section ? ' active' : '') + '" data-tlsec="' + esc(s) + '">' + esc(s) + ' (' + counts[s] + ')</button>';
      }).join('') + '</div>' +
      '<div class="row" style="margin:12px 0"><input id="tlSearch" type="search" class="textinput" placeholder="Search a topic" value="' + esc(V.q) + '" />' +
      '<label class="small"><input id="tlOnly" type="checkbox"' + (V.only ? ' checked' : '') + ' /> Only with follow-ups</label></div>' +
      '<div class="small muted">' + list.length + ' stories' + (list.length > 200 ? ', newest 200 shown' : '') + '</div>' +
      (list.length ? list.slice(0, 200).map(timelineCard).join('') : '<div class="empty">Nothing here yet. Each digest you make adds to this screen.</div>')
    );
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-tlsec]'), function (b) {
      b.addEventListener('click', function () { V.section = b.getAttribute('data-tlsec'); renderTimeline(); });
    });
    var box = document.getElementById('tlSearch');
    box.addEventListener('change', function () { V.q = box.value; renderTimeline(); });
    document.getElementById('tlOnly').addEventListener('change', function (e) { V.only = e.target.checked; renderTimeline(); });
    wireExternal(appEl);
    wireTimelineCuts(appEl);
  }

  /* ------------------------------------------- Important Topics Database */
  // The list and the PDFs live on the repo's `topics-db` branch; window.api
  // fetches them (main process on Windows, mobile/topics.js on the phone).

  // "INDL PSN" and "Coaching" show as one section (owner, 2026-12-12). The
  // names come from the online list (topics-db), so they are mapped here.
  var TOPIC_MUST = 'IMP Topics Should Know';
  var TOPIC_CATS = ['All', TOPIC_MUST, 'Additional', 'Know Your Armed Forces', 'GD Guide'];
  function topicCat(t) {
    var c = String((t && t.category) || '');
    return c === 'INDL PSN' || c === 'Coaching' ? TOPIC_MUST : c;
  }

  function topicsState() {
    return S.topicsDb || (S.topicsDb = { data: null, loading: false, q: '', cat: 'All', mine: false, busy: {} });
  }

  function loadTopics(force) {
    var T = topicsState();
    T.loading = true;
    var ask = function () { return Promise.resolve(window.api.topicsIndex({ force: !!force })); };
    return ask()
      // A phone that has just woken up can take a few seconds to get its
      // network back, so a failed first fetch is tried once more on its own.
      .then(function (r) {
        if (r && !r.index && r.enabled) {
          return new Promise(function (res) { setTimeout(res, 3000); }).then(ask);
        }
        return r;
      })
      .then(function (r) { T.data = r || { ok: false }; })
      .catch(function (e) { T.data = { ok: false, error: (e && e.message) || 'unknown' }; })
      .then(function () {
        T.loading = false;
        if (S.view === 'topics') renderTopics();
      });
  }

  function topicSize(n) {
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((n || 0) / 1024)) + ' KB';
  }

  function topicError(e) {
    if (e === 'online-off') return 'Turn on Online in Settings to download topics.';
    if (e === 'not-in-list') return 'That topic is no longer in the list. Tap "Check for new topics".';
    if (e === 'not-downloaded') return 'Download the topic first.';
    return 'Could not do that (' + (e || 'unknown') + ').';
  }

  function topicRow(t) {
    var T = topicsState();
    var mine = (T.data.local || {})[t.file];
    var st = T.busy[t.file] ? 'busy' : !mine ? 'none' : mine === t.sha256 ? 'have' : 'old';
    var f = esc(t.file);
    var btns =
      st === 'busy'
        ? '<button class="btn sm" disabled>Downloading…</button>'
        : st === 'none'
          ? '<button class="btn primary sm" data-tpget="' + f + '">Download</button>'
          : (st === 'old' ? '<button class="btn primary sm" data-tpget="' + f + '">Update</button>' : '') +
            '<button class="btn' + (st === 'have' ? ' primary' : '') + ' sm" data-tpopen="' + f + '">Open</button>' +
            '<button class="btn ghost sm" data-tpdel="' + f + '" title="Remove the copy on this device">×</button>';
    return (
      '<div class="card lectcard"><div class="lechead"><div>' +
      '<div class="lectitle"><span class="chip">' + esc(t.id) + '</span> ' + esc(t.title) + '</div>' +
      '<div class="small muted">' + esc(topicCat(t)) +
      (t.remarks ? ' · Remarks ' + esc(t.remarks) : '') +
      (t.see ? ' · same notes as topic ' + esc(t.see) : '') +
      ' · ' + esc(String(t.pages)) + ' pages · ' + topicSize(t.size) +
      (st === 'have' ? ' · <b>on this device</b>' : '') +
      (st === 'old' ? ' · <b>new version available</b>' : '') +
      '</div></div><div class="row">' + btns + '</div></div></div>'
    );
  }

  function renderTopics() {
    var T = topicsState();
    var head =
      '<h1>Important Topics</h1>' +
      '<p class="lead">Lecturette and GD notes, one PDF per topic. Download a topic once; after that it opens even without internet.</p>';
    if (!T.data) {
      body(head + '<div class="empty">Opening the topic list…</div>');
      if (!T.loading) loadTopics(false);
      return;
    }
    var d = T.data;
    var ix = d.index;
    if (!ix) {
      body(
        head +
          '<div class="empty">' +
          (d.enabled
            ? 'Could not fetch the topic list' + (d.error ? ' (' + esc(d.error) + ')' : '') + '. Check the internet connection and try again.'
            : 'Turn on <b>Online</b> in Settings to fetch the topic list.') +
          '</div><div class="row"><button class="btn primary" id="tpRetry">Try again</button></div>'
      );
      document.getElementById('tpRetry').addEventListener('click', function () {
        T.data = null;
        renderTopics();
        loadTopics(true);
      });
      return;
    }
    var local = d.local || {};
    var q = T.q.toLowerCase();
    var counts = { All: ix.topics.length };
    ix.topics.forEach(function (t) { counts[topicCat(t)] = (counts[topicCat(t)] || 0) + 1; });
    var list = ix.topics.filter(function (t) {
      return (T.cat === 'All' || topicCat(t) === T.cat) && (!T.mine || local[t.file]) &&
        (!q || (t.id + ' ' + t.title + ' ' + (t.remarks || '')).toLowerCase().indexOf(q) >= 0);
    });
    var note = d.source === 'live'
      ? 'list checked just now'
      : 'saved list from ' + (ix.fetchedAt ? new Date(ix.fetchedAt).toLocaleDateString() : ix.updated);
    if (!d.enabled) note += ' · Online is off, so downloads are paused';
    else if (d.error && d.source !== 'live') note += ' · could not refresh (' + d.error + ')';
    body(
      head +
        '<div class="tabs">' +
        TOPIC_CATS.filter(function (c) { return counts[c]; }).map(function (c) {
          return '<button class="navlink' + (c === T.cat ? ' active' : '') + '" data-tpcat="' + esc(c) + '">' + esc(c) + ' (' + counts[c] + ')</button>';
        }).join('') +
        '</div>' +
        '<div class="row" style="margin:12px 0">' +
        '<input id="tpSearch" type="search" class="textinput" placeholder="Search topics" value="' + esc(T.q) + '" />' +
        '<label class="small"><input id="tpMine" type="checkbox"' + (T.mine ? ' checked' : '') + ' /> Downloaded only</label>' +
        '<button class="btn sm" id="tpRefresh">Check for new topics</button>' +
        (onPhone() ? '' : '<button class="btn sm ghost" id="tpFolder">Open folder</button>') +
        '</div>' +
        '<div class="small muted" id="tpStatus">' + list.length + ' shown · ' + Object.keys(local).length + ' of ' + esc(String(ix.files)) +
        ' PDFs on this ' + (onPhone() ? 'phone' : 'computer') + ' · ' + esc(note) + '</div>' +
        (list.length ? list.map(topicRow).join('') : '<div class="empty">No topic matches.</div>')
    );

    Array.prototype.forEach.call(appEl.querySelectorAll('[data-tpcat]'), function (b) {
      b.addEventListener('click', function () { T.cat = b.getAttribute('data-tpcat'); renderTopics(); });
    });
    var box = document.getElementById('tpSearch');
    box.addEventListener('change', function () { T.q = box.value; renderTopics(); });
    document.getElementById('tpMine').addEventListener('change', function (e) { T.mine = e.target.checked; renderTopics(); });
    document.getElementById('tpRefresh').addEventListener('click', function () {
      document.getElementById('tpStatus').textContent = 'Checking for new topics…';
      loadTopics(true);
    });
    var folder = document.getElementById('tpFolder');
    if (folder) folder.addEventListener('click', function () { window.api.topicsFolder(); });

    Array.prototype.forEach.call(appEl.querySelectorAll('[data-tpget]'), function (b) {
      b.addEventListener('click', function () {
        var file = b.getAttribute('data-tpget');
        T.busy[file] = true;
        renderTopics();
        Promise.resolve(window.api.topicsDownload(file)).then(function (r) {
          delete T.busy[file];
          if (r && r.ok) {
            T.data.local = Object.assign({}, T.data.local, (function (o) { o[file] = r.sha; return o; })({}));
            toast('Downloaded. Tap Open to read it.');
          } else {
            toast(topicError(r && r.error));
          }
          if (S.view === 'topics') renderTopics();
        });
      });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-tpopen]'), function (b) {
      b.addEventListener('click', function () {
        Promise.resolve(window.api.topicsOpen(b.getAttribute('data-tpopen'))).then(function (r) {
          if (!r || !r.ok) toast(topicError(r && r.error));
        });
      });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-tpdel]'), function (b) {
      b.addEventListener('click', function () {
        var file = b.getAttribute('data-tpdel');
        Promise.resolve(window.api.topicsRemove(file)).then(function () {
          var next = Object.assign({}, T.data.local);
          delete next[file];
          T.data.local = next;
          toast('Removed from this ' + (onPhone() ? 'phone' : 'computer') + '. You can download it again any time.');
          if (S.view === 'topics') renderTopics();
        });
      });
    });
  }

  /* ------------------------------------------------- Newspaper analyser */
  // The engine is src/renderer/paper.js (window.SSBPaper), shared with the
  // phone. A PDF is read on the device; only the extracted text is kept.

  function paperState() {
    return S.paperUi || (S.paperUi = { list: null, cur: null, tab: 'plan', busy: '', hist: null });
  }

  function paperPriority(p) {
    return p >= 70 ? 'High' : p >= 45 ? 'Medium' : 'Low';
  }

  // Notes from the free AI chain are a study aid only, so the prompt holds the
  // model to the story's own facts.
  var PAPER_AI_PROMPT =
    'You are an SSB interview and group discussion coach. Read this newspaper story and write short study notes in simple English (class 10 level).\n' +
    'Use ONLY facts that are in the story. Do not add any number, name or date that is not in it. If the story does not say something, leave it out.\n\n' +
    'Give, with these headings:\n' +
    'Summary: 3 short lines.\n' +
    'Key facts: up to 5 bullet points, each with its number, name or place.\n' +
    'Why it matters for India: 2 lines.\n' +
    'GD points: one point for and one against.\n' +
    'Interview questions: two questions an SSB interviewer might ask on this.\n' +
    'Think about it: answer each of these questions in 2 short lines, using the story (say plainly if the story does not tell): {{think}}\n' +
    'Since the paper: only if LATEST HEADLINES below are given and are about the same event, up to 3 bullet points on what happened after, ' +
    'each ending with the source and date in brackets. Use only those headlines for this part. If none fit, write "No newer report found."\n\n' +
    'HEADLINE: {{head}}\n\nSTORY:\n{{text}}\n\nLATEST HEADLINES (from Google News, may be newer than the paper):\n{{latest}}';

  function paperLatestText(a) {
    return (a.latest || []).map(function (n) { return '- ' + n.title + ' (' + (n.source || 'news') + ', ' + (n.date || 'recent') + ')'; }).join('\n') || '(none)';
  }

  function paperPrompt(a) {
    var text = a.text.length > 6000 ? a.text.slice(0, 6000) : a.text;
    var think = (a.prompts || []).map(function (q, i) { return (i + 1) + ') ' + q; }).join(' ');
    return PAPER_AI_PROMPT.replace('{{head}}', a.headline).replace('{{text}}', text).replace('{{latest}}', paperLatestText(a)).replace('{{think}}', think);
  }

  // The words to search Google News with: the headline, cut to its key words.
  function paperQuery(a) {
    var words = String(a.headline || '').replace(/[“”"‘’]/g, ' ').replace(/[^A-Za-z0-9&\- ]/g, ' ').split(/\s+/).filter(function (w) {
      return w.length > 2 && !/^(the|and|for|with|from|after|over|into|amid|says|said|will|has|have|was|are|its|new)$/i.test(w);
    });
    return words.slice(0, 7).join(' ');
  }

  // Figures in a fact sentence are shown in bold, so the number is what the eye lands on.
  function paperFactHtml(sv) {
    return esc(sv).replace(/((?:₹|Rs\.?|\$)\s?[\d,.]+(?:\s?(?:crore|lakh|billion|million|trillion))?|\b[\d,.]*\d\s?(?:%|per cent|crore|lakh|billion|million|km|tonnes|MW|GW)|\b(?:19|20)\d\d(?:-\d\d)?\b)/gi, '<b>$1</b>');
  }

  function paperLatestHtml(a) {
    if (a.latest && a.latest.length) {
      return '<ul class="small">' + a.latest.map(function (n) {
        return '<li><a href="#" data-extlink="' + esc(n.link) + '">' + esc(n.title) + '</a> <span class="muted">(' + esc(n.source || 'news') + (n.date ? ', ' + esc(n.date) : '') + ')</span></li>';
      }).join('') + '</ul><div class="small muted">From Google News. Headlines only: open one to read it in the browser.</div>';
    }
    if (a.latest) return '<span class="small muted">No newer report found on the internet.</span>';
    return '<button class="btn ghost sm" data-latestbtn>Find the latest on this</button> <span class="small muted">Needs the internet (no AI key needed).</span>';
  }

  function paperAiHtml(text) {
    return '<div class="paper-ai-text">' + esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(–-])\*([^*\s][^*\n]*?[^*\s]|[^*\s])\*(?=[\s).,;:]|$)/gm, '$1<i>$2</i>').replace(/\n/g, '<br>') + '</div>' +
      '<div class="small muted">Written by an AI from the story\'s text and the latest headlines. Check any fact against the cut-out above before you use it.</div>';
  }

  // The story's cut-out with the key points (yellow) and the facts (green)
  // marked where they are printed. Marks are placed in % of the story's area.
  function paperCutHtml(a, url, px) {
    var b = a.box;
    var W = b[2] - b[0] || 1;
    var H = b[1] - b[3] || 1;
    var pc = function (v) { return Math.max(0, Math.min(100, v)).toFixed(2) + '%'; };
    var marks = (a.marks || []).map(function (m) {
      return '<i class="mk mk-' + m[0] + '" style="left:' + pc(((m[1] - b[0]) / W) * 100) + ';top:' + pc(((b[1] - m[2]) / H) * 100) +
        ';width:' + pc(((m[3] - m[1]) / W) * 100) + ';height:' + pc(((m[2] - m[4]) / H) * 100) + '"></i>';
    }).join('');
    return '<div class="cut-tools small"><span><i class="mk-key mk-k"></i>key points</span><span><i class="mk-key mk-f"></i>numbers and facts</span>' +
      '<button class="btn ghost sm" data-cutmarks>Hide marks</button><button class="btn ghost sm" data-cutzoom>Zoom in</button></div>' +
      // Never wider than the picture itself, so a one-column story stays sharp.
      '<div class="cut-scroll"><div class="cut-wrap" style="--cw:' + (px ? Math.round(px) + 'px' : '100%') + '"><img src="' + url + '" alt="This story as printed in the paper" />' + marks + '</div></div>';
  }

  function paperStory(a, i) {
    var meta = [esc(a.sectionLabel), 'page ' + a.page, paperPriority(a.priority) + ' priority']
      .concat(a.frontPage ? ['front page'] : [])
      .concat(a.countries.length ? [esc(a.countries.join(', '))] : []);
    return (
      '<details class="card paper-story" data-story="' + i + '">' +
      '<summary><b>' + esc(a.headline) + '</b>' +
      (a.deck ? '<div class="small">' + esc(a.deck) + '</div>' : '') +
      '<div class="small muted">' + meta.join(' · ') + '</div></summary>' +
      '<div class="paper-body">' +
      (a.cut ? '<h4>From the page</h4><div class="paper-cut" data-cut="' + i + '"><span class="small muted">Loading the cut-out…</span></div>' : '') +
      // The cut-out is a picture; its words are here as text you can select and copy.
      '<details class="cut-text"><summary class="small">Text of this story (select or copy)</summary>' +
      '<p class="small selectable">' + esc(a.text) + '</p><button class="btn ghost sm" data-copytext>Copy text</button></details>' +
      '<div class="row paper-save" data-save="' + i + '">' +
      '<button class="btn sm" data-svlike>♡ Like</button><button class="btn sm" data-svsave>🔖 Save</button>' +
      '<button class="btn sm" data-svnote>📝 Note</button><span class="small muted" data-svout></span></div>' +
      '<h4>Key points</h4><ul>' + a.points.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' +
      '<h4>Micro-notes</h4><ul class="small">' +
      (a.facts.length ? a.facts.map(function (sv) { return '<li>' + paperFactHtml(sv) + '</li>'; }).join('') : '') +
      (a.terms.length ? '<li><b>Key terms:</b> ' + esc(a.terms.join(', ')) + '</li>' : '') +
      (a.names.length ? '<li><b>Names:</b> ' + esc(a.names.join(', ')) + '</li>' : '') +
      ((a.places || []).length ? '<li><b>Places in India:</b> ' + esc(a.places.join(', ')) + '</li>' : '') +
      '<li><b>Reading time:</b> about ' + a.minutes + ' min for the full story</li>' +
      '</ul>' +
      ((a.glossary || []).length ? '<h4>Short forms</h4><ul class="small">' + a.glossary.map(function (g) { return '<li><b>' + esc(g.abbr) + '</b>: ' + esc(g.full) + '</li>'; }).join('') + '</ul>' : '') +
      ((a.quotes || []).length ? '<h4>Who said what</h4><ul class="small">' + a.quotes.map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ul>' : '') +
      (a.other ? '<h4>The other side <span class="muted small">(from the story, for a balanced GD point)</span></h4><p class="small">' + esc(a.other) + '</p>' : '') +
      '<h4>Think about it <span class="muted small">(answers from the story)</span></h4><ol class="small think">' + a.prompts.map(function (s, qi) {
        var ans = (a.think && a.think[qi]) || [];
        return '<li><b>' + esc(s) + '</b>' +
          (ans.length ? '<div class="think-a">' + ans.map(esc).join(' ') + '</div>'
            : '<div class="think-a muted">The story does not answer this; think it through yourself' + (a.ai ? ' (or see the AI answer below).' : '.') + '</div>') + '</li>';
      }).join('') + '</ol>' +
      '<h4>Line: earlier stories</h4><div class="small paper-line" data-line="' + i + '">Looking for earlier stories…</div>' +
      '<h4>Latest on this <span class="muted">(internet)</span></h4><div class="paper-latest" data-latest="' + i + '">' + paperLatestHtml(a) + '</div>' +
      '<h4>AI notes <span class="muted">(optional)</span></h4><div class="paper-ai" data-ai="' + i + '">' +
      (a.ai ? paperAiHtml(a.ai) : '<button class="btn ghost sm" data-aibtn="' + i + '">Ask the free AI for notes</button>' +
        ' <span class="small muted">Needs the internet. Everything above is made on this ' + (onPhone() ? 'phone' : 'computer') + ' without AI.</span>') +
      '</div>' +
      '<details class="paper-full"><summary class="small">Full text</summary><p class="small">' + esc(a.text) + '</p></details>' +
      '</div></details>'
    );
  }

  function showPaperCut(d, a) {
    var box = d.querySelector('[data-cut]');
    if (!box || box.getAttribute('data-done')) return;
    box.setAttribute('data-done', '1');
    var P = paperState();
    window.SSBPaper.db.cut(a.id).then(function (c) {
      if (!c || !c.blob) {
        if (P.cutting && P.cur && P.cutting.id === P.cur.id) {
          // Still being made in the background: look again in a moment.
          box.innerHTML = '<span class="small muted">Being cut out of the page… it appears here in a moment.</span>';
          setTimeout(function () {
            if (!document.body.contains(box)) return;
            box.removeAttribute('data-done');
            showPaperCut(d, a);
          }, 3000);
          return;
        }
        box.innerHTML = '<span class="small muted">No cut-out for this story (pictures are kept for the newest 5 papers only). The notes are still here.</span>';
        return;
      }
      var url = URL.createObjectURL(c.blob);
      (P.urls = P.urls || []).push(url);
      box.innerHTML = paperCutHtml(a, url, c.w);
      var wrap = box.querySelector('.cut-wrap');
      box.querySelector('[data-cutmarks]').addEventListener('click', function (e) {
        var off = wrap.classList.toggle('nomarks');
        e.target.textContent = off ? 'Show marks' : 'Hide marks';
      });
      box.querySelector('[data-cutzoom]').addEventListener('click', function (e) {
        var big = wrap.classList.toggle('zoom');
        e.target.textContent = big ? 'Zoom out' : 'Zoom in';
      });
    }, function () {
      box.innerHTML = '<span class="small muted">The cut-out could not be opened.</span>';
    });
  }

  function askPaperAi(btn, a) {
    var box = btn.closest('[data-ai]');
    if (!aiReady()) {
      toast('Turn on Online lookup in Settings (AI writing) to use this. The notes above need no AI.');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Writing notes…';
    paperFillLatest(a).then(function () { return aiAsk(paperPrompt(a)); }).then(function (r) {
      if (!r || !r.ok || !r.text) {
        btn.disabled = false;
        btn.textContent = 'Ask the free AI for notes';
        toast(aiErrorText(r));
        return;
      }
      a.ai = String(r.text).trim();
      box.innerHTML = paperAiHtml(a.ai);
      paperRefreshStory(a);
      var P = paperState();
      if (P.cur) window.SSBPaper.db.save(P.cur).catch(function () {});
    });
  }

  // Latest coverage of one story; kept on the story, so it shows offline later too.
  function paperFillLatest(a) {
    if (a.latest || !window.api.paperNews || !(S.config && S.config.onlineEnabled)) return Promise.resolve(a.latest || null);
    var q = paperQuery(a);
    if (!q) return Promise.resolve(null);
    return Promise.resolve(window.api.paperNews(q)).then(function (r) {
      if (r && r.ok) a.latest = r.items || [];
      return a.latest || null;
    }, function () { return null; });
  }

  // Redraw one story's internet parts if it is on screen right now.
  function paperRefreshStory(a) {
    var P = paperState();
    if (S.view !== 'paper' || !P.shown) return;
    var i = P.shown.indexOf(a);
    if (i < 0) return;
    var lb = appEl.querySelector('[data-latest="' + i + '"]');
    if (lb) { lb.innerHTML = paperLatestHtml(a); wireLatest(lb, a); }
    var ab = appEl.querySelector('[data-ai="' + i + '"]');
    if (ab && a.ai) ab.innerHTML = paperAiHtml(a.ai);
  }

  // The online helper: with Online lookup on, the most important stories get
  // their latest coverage (Google News, no key) and, when an AI key is set,
  // AI notes, one story at a time in the background. Off with the switch on the
  // paper's screen; nothing here is needed for the offline notes.
  var PAPER_AUTO_MAX = 8;

  function paperAutoOn() {
    return !!(S.config && S.config.onlineEnabled) && S.config.paperAuto !== false;
  }

  function paperAutoStatus() {
    var P = paperState();
    var j = P.auto;
    if (!(S.config && S.config.onlineEnabled)) return 'Online helper: off (turn on Online lookup in Settings to add the latest news and AI notes to the top stories).';
    if (S.config.paperAuto === false) return 'Online helper: paused.';
    if (j && j.id === (P.cur && P.cur.id)) {
      if (!j.total) return 'Online helper: the top stories are already filled in.';
      return j.done >= j.total ? 'Online helper: the top ' + j.total + ' stories have their latest news' + (aiReady() ? ' and AI notes.' : '. Add an AI key in Settings for AI notes too.')
        : 'Online helper: working on story ' + (j.done + 1) + ' of ' + j.total + ' (latest news' + (aiReady() ? ' + AI notes' : '') + ')…';
    }
    return 'Online helper: ready.';
  }

  function paperAutoStart(paper) {
    var P = paperState();
    if (!paper || !paperAutoOn() || (P.auto && P.auto.id === paper.id && P.auto.running)) return;
    var todo = paper.articles.filter(function (a) { return !a.brief && a.words >= 120 && (!a.latest || (aiReady() && !a.ai)); }).slice(0, PAPER_AUTO_MAX);
    if (!todo.length) {
      if (!P.auto || P.auto.id !== paper.id) P.auto = { id: paper.id, total: 0, done: 0 };
      return;
    }
    var job = P.auto = { id: paper.id, total: todo.length, done: 0, running: true };
    var say = function () { var el = document.getElementById('paperAuto'); if (el) el.textContent = paperAutoStatus(); };
    var step = function () {
      if (P.auto !== job || !paperAutoOn() || job.done >= todo.length) { job.running = false; say(); return; }
      var a = todo[job.done];
      paperFillLatest(a).then(function () {
        if (!aiReady() || a.ai) return null;
        return aiAsk(paperPrompt(a)).then(function (r) { if (r && r.ok && r.text) a.ai = String(r.text).trim(); }, function () {});
      }).then(function () {
        job.done++;
        window.SSBPaper.db.save(paper).catch(function () {});
        paperRefreshStory(a);
        say();
        // A short pause between stories keeps inside the free AI limits.
        setTimeout(step, aiReady() ? 2500 : 600);
      });
    };
    say();
    step();
  }

  function wireLatest(box, a) {
    var lbtn = box.querySelector('[data-latestbtn]');
    if (lbtn) lbtn.addEventListener('click', function () {
      if (!(S.config && S.config.onlineEnabled)) { toast('Turn on Online lookup in Settings first.'); return; }
      lbtn.disabled = true;
      lbtn.textContent = 'Searching…';
      a.latest = null;
      paperFillLatest(a).then(function (got) {
        if (!got) { lbtn.disabled = false; lbtn.textContent = 'Find the latest on this'; toast('Could not reach Google News. Try again.'); return; }
        var P = paperState();
        if (P.cur) window.SSBPaper.db.save(P.cur).catch(function () {});
        box.innerHTML = paperLatestHtml(a);
        wireLatest(box, a);
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-extlink]'), function (l) {
      l.addEventListener('click', function (e) {
        e.preventDefault();
        var u = l.getAttribute('data-extlink');
        if (/^https:\/\//.test(u) && window.api.openExternal) window.api.openExternal(u);
      });
    });
  }

  function paperHistory() {
    var P = paperState();
    if (P.hist) return Promise.resolve(P.hist);
    var mine = window.SSBPaper.db.history(P.cur && P.cur.id).catch(function () { return []; });
    var tl = Promise.resolve(window.api.timelineLoad ? window.api.timelineLoad() : []).catch(function () { return []; });
    return Promise.all([mine, tl]).then(function (r) {
      var fromTimeline = [];
      (r[1] || []).forEach(function (t) {
        (t.events || []).forEach(function (e) {
          fromTimeline.push({ headline: e.headline, points: [], date: e.date || '', paper: 'News Timeline', sectionLabel: t.section });
        });
      });
      P.hist = (r[0] || []).concat(fromTimeline);
      return P.hist;
    });
  }

  /* ---- Saved NEWS: liked, saved and noted cut-outs, kept apart from the papers ---- */
  // Its own IndexedDB store, so a saved story (with its cut-out picture and
  // note) stays after its newspaper is deleted or loses its pictures (owner,
  // 2026-12-12: "like Instagram's save").
  var SAVED = (function () {
    var dbp = null;
    function open() {
      if (dbp) return dbp;
      dbp = new Promise(function (res, rej) {
        if (!window.indexedDB) return rej(new Error('no IndexedDB'));
        var r = indexedDB.open('ssb-saved-news', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('items', { keyPath: 'id' }); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
      });
      return dbp;
    }
    function run(mode, fn) {
      return open().then(function (db) {
        return new Promise(function (res, rej) {
          var t = db.transaction('items', mode);
          var out = fn(t.objectStore('items'));
          t.oncomplete = function () { res(out && 'result' in out ? out.result : out); };
          t.onerror = function () { rej(t.error); };
        });
      });
    }
    return {
      get: function (id) { return run('readonly', function (s) { return s.get(id); }); },
      put: function (it) { return run('readwrite', function (s) { s.put(it); }); },
      all: function () { return run('readonly', function (s) { return s.getAll(); }); },
      remove: function (id) { return run('readwrite', function (s) { s.delete(id); }); }
    };
  })();

  function savedIdOf(a) { return 'sv-' + String(a.id || a.headline || '').slice(0, 120); }

  // Like, Save or Note on a story: one record per story, holding a copy of its
  // cut-out picture (if any), its text and key points, and the paper's date.
  function saveStory(a, change) {
    var P = paperState();
    var id = savedIdOf(a);
    return SAVED.get(id).catch(function () { return null; }).then(function (old) {
      var it = old || {
        id: id, savedAt: Date.now(), day: new Date().toISOString().slice(0, 10),
        paper: P.cur ? String(P.cur.name || '').replace(/\.pdf$/i, '') : '', paperDay: P.cur ? new Date(P.cur.addedAt).toISOString().slice(0, 10) : '',
        headline: a.headline, deck: a.deck || '', sectionLabel: a.sectionLabel || '', page: a.page || 0,
        text: a.text || '', points: (a.points || []).slice(0, 8), liked: false, saved: false, note: ''
      };
      Object.assign(it, change);
      if (it.blob || !a.id || !window.SSBPaper) return it;
      return window.SSBPaper.db.cut(a.id).then(function (c) {
        if (c && c.blob) { it.blob = c.blob; it.w = c.w || 0; }
        return it;
      }, function () { return it; });
    }).then(function (it) {
      // Nothing left to keep: unliked, unsaved and no note.
      if (!it.liked && !it.saved && !it.note) return SAVED.remove(id).then(function () { return null; });
      return SAVED.put(it).then(function () { return it; });
    });
  }

  function wireSaveRow(row, a) {
    if (!row) return;
    var out = row.querySelector('[data-svout]');
    var paint = function (it) {
      row.querySelector('[data-svlike]').textContent = it && it.liked ? '♥ Liked' : '♡ Like';
      row.querySelector('[data-svsave]').textContent = it && it.saved ? '🔖 Saved' : '🔖 Save';
      row.querySelector('[data-svnote]').textContent = it && it.note ? '📝 Edit note' : '📝 Note';
      out.textContent = it ? 'In Saved NEWS' : '';
    };
    SAVED.get(savedIdOf(a)).then(paint, function () {});
    row.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      SAVED.get(savedIdOf(a)).catch(function () { return null; }).then(function (it) {
        if (b.hasAttribute('data-svlike')) return saveStory(a, { liked: !(it && it.liked) });
        if (b.hasAttribute('data-svsave')) return saveStory(a, { saved: !(it && it.saved) });
        var n = window.prompt('Your note on this story:', (it && it.note) || '');
        if (n === null) return it;
        return saveStory(a, { note: String(n).trim().slice(0, 2000) });
      }).then(paint, function () { out.textContent = 'Could not save on this device.'; });
    });
  }

  function wireCopyText(d) {
    var b = d.querySelector('[data-copytext]');
    if (!b) return;
    b.addEventListener('click', function () {
      var t = (d.querySelector('.cut-text .selectable') || {}).textContent || '';
      var done = function () { toast('Text copied.'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () { toast('Select the text and copy it.'); });
      else toast('Select the text and copy it.');
    });
  }

  // The Saved NEWS section: newest day first; each story with its cut-out,
  // note and selectable text, and its timeline (earlier and later stories on
  // the same subject from your papers and the News Timeline).
  function renderSavedNews() {
    var P = paperState();
    body('<h1>Saved NEWS</h1><div class="empty">Opening your saved stories…</div>');
    SAVED.all().catch(function () { return []; }).then(function (items) {
      if (S.view !== 'paper' || !P.savedOpen) return;
      (P.savedUrls || []).forEach(function (u) { URL.revokeObjectURL(u); });
      P.savedUrls = [];
      items.sort(function (a, b) { return b.savedAt - a.savedAt; });
      var days = {};
      items.forEach(function (it) { (days[it.day] = days[it.day] || []).push(it); });
      body(
        '<h1>Saved NEWS</h1>' +
        '<p class="lead">Stories you liked, saved or wrote a note on, by the day you saved them. They stay here even after the newspaper is deleted.</p>' +
        '<div class="row"><button class="btn" id="svBack">← Newspapers</button></div>' +
        (items.length ? Object.keys(days).sort().reverse().map(function (day) {
          return '<h2>' + esc(new Date(day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })) + '</h2>' +
            days[day].map(function (it) {
              var url = '';
              if (it.blob) { url = URL.createObjectURL(it.blob); P.savedUrls.push(url); }
              return '<details class="card paper-story saved-story" data-svid="' + esc(it.id) + '"><summary><b>' + esc(it.headline) + '</b>' +
                '<div class="small muted">' + [it.liked ? '♥' : '', it.saved ? '🔖' : '', it.note ? '📝' : ''].filter(Boolean).join(' ') + ' ' +
                esc([it.paper, it.paperDay, it.sectionLabel, it.page ? 'page ' + it.page : ''].filter(Boolean).join(' · ')) + '</div></summary>' +
                '<div class="paper-body">' +
                (url ? '<div class="cut-scroll"><div class="cut-wrap" style="--cw:' + (it.w ? Math.round(it.w) + 'px' : '100%') + '"><img src="' + url + '" alt="The saved story as printed" /></div></div>' : '') +
                (it.note ? '<h4>My note</h4><p class="selectable">' + esc(it.note) + '</p>' : '') +
                ((it.points || []).length ? '<h4>Key points</h4><ul class="selectable">' + it.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>' : '') +
                '<details class="cut-text"><summary class="small">Text of this story (select or copy)</summary><p class="small selectable">' + esc(it.text) + '</p>' +
                '<button class="btn ghost sm" data-copytext>Copy text</button></details>' +
                '<h4>Timeline</h4><div class="small paper-line" data-svline>Looking for the story\'s history…</div>' +
                '<div class="row"><button class="btn sm" data-svnote2>📝 ' + (it.note ? 'Edit note' : 'Add a note') + '</button>' +
                '<button class="btn ghost sm" data-svdel>Remove from Saved NEWS</button></div>' +
                '</div></details>';
            }).join('');
        }).join('') : '<div class="empty">Nothing saved yet. Open a story in a newspaper and press ♡ Like, 🔖 Save or 📝 Note.</div>')
      );
      document.getElementById('svBack').addEventListener('click', function () { P.savedOpen = false; renderPaper(); });
      var byId = {};
      items.forEach(function (it) { byId[it.id] = it; });
      Array.prototype.forEach.call(appEl.querySelectorAll('[data-svid]'), function (d) {
        var it = byId[d.getAttribute('data-svid')];
        wireCopyText(d);
        d.addEventListener('toggle', function () {
          if (!d.open) return;
          var box = d.querySelector('[data-svline]');
          if (box.getAttribute('data-done')) return;
          P.hist = null;
          paperHistory().then(function (hist) {
            var rel = window.SSBPaper ? window.SSBPaper.related({ headline: it.headline, points: it.points || [], text: it.text || '' }, hist) : [];
            rel = rel.filter(function (h) { return h.headline !== it.headline; }).sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
            box.setAttribute('data-done', '1');
            box.innerHTML = rel.length
              ? '<ul>' + rel.map(function (h) { return '<li><b>' + esc(h.date) + '</b> · ' + esc(h.headline) + ' <span class="muted">(' + esc(h.paper) + ')</span></li>'; }).join('') + '</ul>'
              : '<span class="muted">No other story on this yet in your papers or the News Timeline.</span>';
          }, function () { box.textContent = 'The timeline could not be read.'; });
        });
        d.querySelector('[data-svnote2]').addEventListener('click', function () {
          var n = window.prompt('Your note on this story:', it.note || '');
          if (n === null) return;
          it.note = String(n).trim().slice(0, 2000);
          var keep = it.liked || it.saved || it.note;
          (keep ? SAVED.put(it) : SAVED.remove(it.id)).then(renderSavedNews);
        });
        d.querySelector('[data-svdel]').addEventListener('click', function () {
          if (!window.confirm('Remove this story from Saved NEWS?')) return;
          SAVED.remove(it.id).then(renderSavedNews);
        });
      });
    });
  }

  function wirePaperStories(list) {
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-story]'), function (d) {
      wireSaveRow(d.querySelector('[data-save]'), list[+d.getAttribute('data-story')]);
      wireCopyText(d);
      var ai = d.querySelector('[data-aibtn]');
      if (ai) ai.addEventListener('click', function () { askPaperAi(ai, list[+d.getAttribute('data-story')]); });
      var lb = d.querySelector('[data-latest]');
      if (lb) wireLatest(lb, list[+d.getAttribute('data-story')]);
      d.addEventListener('toggle', function () {
        if (!d.open) return;
        var a = list[+d.getAttribute('data-story')];
        if (a.cut) showPaperCut(d, a);
        var box = d.querySelector('[data-line]');
        if (!box || box.getAttribute('data-done')) return;
        paperHistory().then(function (hist) {
          var rel = window.SSBPaper.related(a, hist);
          box.setAttribute('data-done', '1');
          box.innerHTML = rel.length
            ? '<ul>' + rel.map(function (h) {
                return '<li><b>' + esc(h.date) + '</b> · ' + esc(h.headline) + ' <span class="muted">(' + esc(h.paper) + ')</span></li>';
              }).join('') + '</ul>'
            : '<span class="muted">No earlier story on this yet. Each paper you load builds the Line.</span>';
        });
      });
    });
  }

  function paperCutStatus() {
    var c = paperState().cutting;
    return 'Cutting the main stories out of the page in the background' + (c && c.total ? ' (page ' + c.n + ' of ' + c.total + ')' : '') +
      '. You can read meanwhile; each picture appears when it is ready.';
  }

  function loadPaperFile(file) {
    var P = paperState();
    if (P.cutting) {
      toast('The last paper is still being cut out. Load the next one when it finishes.');
      return;
    }
    P.busy = 'Opening ' + file.name + '…';
    renderPaper();
    var say = function (t) {
      P.busy = t;
      var el = document.getElementById('paperBusy');
      if (el) el.textContent = t;
    };
    Promise.all([import('./lib/pdf.min.js'), file.arrayBuffer()])
      .then(function (r) {
        var lib = r[0];
        lib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
        return window.SSBPaper.analyze(lib, r[1], file.name, function (n, total, phase) {
          if (phase !== 'cut') return say('Reading page ' + n + ' of ' + total + '…');
          if (!P.cutting) return;
          P.cutting.n = n;
          P.cutting.total = total;
          var el = document.getElementById('paperCutStatus');
          if (el) el.textContent = paperCutStatus();
        }, { background: true });
      })
      .then(function (res) {
        if (!res.ok) throw new Error(res.detail || res.error);
        if (!res.paper.articles.length) throw new Error('no stories could be found in this PDF');
        say('Saving…');
        return window.SSBPaper.db.save(res.paper).then(function () {
          S.timeline = null; // the new paper's stories join the timeline next time it opens
          if (res.cutting) {
            P.cutting = { id: res.paper.id, n: 0, total: 0 };
            res.cutting.then(function (made) {
              P.cutting = null;
              var el = document.getElementById('paperCutStatus');
              if (el) el.textContent = made + ' stories cut out of the page. Open a story to see it with its key lines marked.';
            });
          }
          return res.paper;
        });
      })
      .then(function (paper) {
        P.busy = '';
        P.list = null;
        P.cur = paper;
        P.tab = 'plan';
        P.hist = null;
        toast(paper.articles.length + ' stories found and sorted' + (paper.adsSkipped ? ', ' + paper.adsSkipped + ' adverts skipped.' : '.'));
        // Only redraw if the Newspaper screen is still showing (the person may
        // have moved on, or be in the guided tour, while the paper was read).
        if (S.view === 'paper') renderPaper();
      })
      .catch(function (err) {
        P.busy = '';
        toast('Could not read that PDF: ' + ((err && err.message) || 'unknown error'));
        if (S.view === 'paper') renderPaper();
      });
  }

  // A paper saved by an older version has no short forms, quotes, "other side"
  // or the fuller fact lines. They come from the story's own text, so they are
  // made again here when the paper is opened (in memory; nothing is lost).
  function paperUpgrade(p) {
    var x = window.SSBPaper && window.SSBPaper._x;
    if (!x || !p || !Array.isArray(p.articles)) return;
    p.articles.forEach(function (a) {
      if (!a || typeof a.text !== 'string') return;
      if (!a.think && x.thinkAnswers) {
        try { a.think = x.thinkAnswers(a.text, a.prompts || []); } catch (_) { /* no answers then */ }
      }
      if (a.quotes !== undefined) return;
      try {
        a.points = a.points || [];
        a.facts = x.facts(a.text, a.points);
        a.glossary = x.glossary(a.text);
        a.quotes = x.quotes(a.text);
        a.other = x.otherSide(a.text, a.points.concat(a.facts));
        a.places = a.places || x.placesIn((a.headline || '') + ' ' + a.text);
      } catch (_) { /* keep the saved notes as they were */ }
    });
  }

  function renderPaper() {
    var P = paperState();
    var SP = window.SSBPaper;
    if (!SP) {
      body('<h1>Newspaper</h1><div class="empty">The newspaper reader did not load. Please restart the app.</div>');
      return;
    }
    if (P.cur) return renderPaperView();
    if (P.savedOpen) return renderSavedNews();
    if (!P.list) {
      body('<h1>Newspaper</h1><div class="empty">Opening your newspapers…</div>');
      SP.db.list().then(function (l) { P.list = l; }, function () { P.list = []; }).then(function () { if (S.view === 'paper') renderPaper(); });
      return;
    }
    body(
      '<h1>Newspaper</h1>' +
      '<p class="lead">Load today\'s newspaper PDF. The app cuts it into stories, skips the adverts, ranks the stories, sorts them into your sections and writes notes. ' +
      'The main stories are also cut out of the page with the key lines marked. ' +
      'Everything happens on this ' + (onPhone() ? 'phone' : 'computer') + ': the PDF is not uploaded or kept, only the text and the cut-outs of the newest ' +
      '5 papers.</p>' +
      '<div class="row" style="margin:12px 0">' +
      '<label class="btn primary" id="paperLoadBtn">Load a newspaper PDF<input id="paperFile" type="file" accept="application/pdf,.pdf" hidden /></label>' +
      '<button class="btn" id="paperSaved">🔖 Saved NEWS</button></div>' +
      (P.busy ? '<div class="note" id="paperBusy">' + esc(P.busy) + '</div>' : '') +
      '<h2>Your newspapers</h2>' +
      (P.list.length
        ? P.list.map(function (p) {
            return '<div class="card lectcard"><div class="lechead"><div>' +
              '<div class="lectitle">' + esc(p.name.replace(/\.pdf$/i, '')) + '</div>' +
              '<div class="small muted">' + new Date(p.addedAt).toLocaleDateString() + ' · ' + p.count + ' stories · ' + p.pagesRead + ' pages read</div></div>' +
              '<div class="row"><button class="btn primary sm" data-popen="' + esc(p.id) + '">Open</button>' +
              '<button class="btn ghost sm" data-pdel="' + esc(p.id) + '" title="Delete this paper">×</button></div></div></div>';
          }).join('')
        : '<div class="empty">No newspaper yet. Load one above; text-based e-paper PDFs work best (a scanned image PDF has no text to read).</div>')
    );
    var input = document.getElementById('paperFile');
    input.addEventListener('change', function () { if (input.files && input.files[0]) loadPaperFile(input.files[0]); });
    document.getElementById('paperSaved').addEventListener('click', function () { P.savedOpen = true; renderPaper(); });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-popen]'), function (b) {
      b.addEventListener('click', function () {
        SP.db.get(b.getAttribute('data-popen')).then(function (p) {
          if (!p) return;
          paperUpgrade(p);
          P.cur = p;
          P.tab = 'plan';
          P.hist = null;
          renderPaper();
        });
      });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-pdel]'), function (b) {
      b.addEventListener('click', function () {
        if (!window.confirm('Delete this newspaper and its notes from this ' + (onPhone() ? 'phone' : 'computer') + '?')) return;
        SP.db.remove(b.getAttribute('data-pdel')).then(function () { P.list = null; renderPaper(); });
      });
    });
  }

  function renderPaperView() {
    var P = paperState();
    var SP = window.SSBPaper;
    (P.urls || []).forEach(function (u) { URL.revokeObjectURL(u); });
    P.urls = [];
    var paper = P.cur;
    var arts = paper.articles;
    var tabs = [['plan', '30-min plan'], ['sections', 'By section'], ['editorial', 'Editorials'], ['all', 'All stories']];
    var list = [];
    var html = '';
    if (P.tab === 'plan') {
      SP.plan(paper).forEach(function (b) {
        html += '<h2>' + esc(b.label) + ' <span class="small muted">· about ' + b.minutes + ' min</span></h2>';
        b.items.forEach(function (a) { html += paperStory(a, list.length); list.push(a); });
      });
      if (!list.length) html = '<div class="empty">No stories to plan.</div>';
    } else if (P.tab === 'sections') {
      SP.SECTIONS.forEach(function (s) {
        var group = arts.filter(function (a) { return a.sectionKey === s.key; });
        if (!group.length) return;
        html += '<h2>' + esc(s.label) + ' <span class="small muted">· ' + group.length + '</span></h2>';
        group.forEach(function (a) { html += paperStory(a, list.length); list.push(a); });
      });
    } else {
      list = arts.filter(function (a) { return P.tab === 'all' || a.sectionKey === 'editorial'; });
      html = list.length ? list.map(paperStory).join('') : '<div class="empty">No editorial page was found in this paper.</div>';
    }
    body(
      '<div class="row"><button class="btn sm" id="paperBack">← Newspapers</button></div>' +
      '<h1>' + esc(paper.name.replace(/\.pdf$/i, '')) + '</h1>' +
      '<div class="small muted">' + new Date(paper.addedAt).toLocaleDateString() + ' · ' + arts.length + ' stories · ' +
      paper.pagesRead + ' of ' + paper.numPages + ' pages read · tap a story to see its notes</div>' +
      (P.cutting && P.cutting.id === paper.id ? '<div class="note small" id="paperCutStatus" style="margin-top:8px">' + esc(paperCutStatus()) + '</div>' : '') +
      (window.api.paperNews ? '<div class="row small" style="margin-top:8px;align-items:center"><span class="muted" id="paperAuto">' + esc(paperAutoStatus()) + '</span>' +
        (S.config && S.config.onlineEnabled ? '<button class="btn ghost sm" id="paperAutoT">' + (S.config.paperAuto === false ? 'Turn on' : 'Pause') + '</button>' : '') + '</div>' : '') +
      '<div class="tabs" style="margin:12px 0">' + tabs.map(function (t) {
        return '<button class="navlink' + (t[0] === P.tab ? ' active' : '') + '" data-ptab="' + t[0] + '">' + esc(t[1]) + '</button>';
      }).join('') + '</div>' +
      html
    );
    document.getElementById('paperBack').addEventListener('click', function () { P.cur = null; P.list = null; renderPaper(); });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-ptab]'), function (b) {
      b.addEventListener('click', function () { P.tab = b.getAttribute('data-ptab'); renderPaper(); });
    });
    P.shown = list;
    wirePaperStories(list);
    var at = document.getElementById('paperAutoT');
    if (at) at.addEventListener('click', function () {
      S.config.paperAuto = S.config.paperAuto === false;
      window.api.setConfig({ paperAuto: S.config.paperAuto });
      if (S.config.paperAuto) paperAutoStart(paper); else P.auto = null;
      renderPaper();
    });
    paperAutoStart(paper);
  }

  /* --------------------------------------------- How to use this app */
  // Two ways to learn the app, both in Hindi + English: the guided tour
  // (tour.js; offline, it lights up the real screens one step at a time with a
  // voice clip per step) and the full video. The video lives on the repo's
  // topics-db branch, so it can be replaced without a new app version and does
  // not make the app bigger; it streams full screen only when asked.
  var TUTORIAL_URL = 'https://raw.githubusercontent.com/yoggi1234/SSB-Prep-Trainer/topics-db/video/tutorial.mp4';
  var TUTORIAL_PAGE = 'https://github.com/yoggi1234/SSB-Prep-Trainer/blob/topics-db/video/tutorial.mp4';
  // [seconds, title] for the chapter buttons on the video (13 min 10 s).
  var TUTORIAL_CHAPTERS = [
    [0, 'Intro'], [33, 'Dashboard'], [84, 'TAT · WAT · SRT'], [221, 'PPDT'], [305, 'Lecturette'],
    [358, 'Important Topics'], [397, 'News Digest · Timeline'], [457, 'Newspaper'], [559, 'Add material'],
    [603, 'Bin'], [623, 'Settings · AI keys'], [760, 'Outro']
  ];

  // Each step: the screen to open, the part to light up (a selector; '' for a
  // card in the middle) and what the card says, in Roman Hindi-English. The
  // voice clip tour/<id>.mp3 says the same in Hindi script with English terms
  // (tools/tour-voice.json, made by tools/make-tour-voice.py). Screens that
  // load over the internet or start a program (Important Topics, News Digest)
  // are shown by their dashboard row, so the tour never waits on a network.
  // The smoke suite walks every step on the PC, so a renamed button fails it.
  // only: 'desktop' | 'phone' for a step that differs between the two.
  var TOUR_STEPS = [
    { id: 'welcome', view: 'home', target: '', title: 'Welcome! Chalo app dekhte hain',
      text: 'Yeh chhota sa tour aapko app ka har section dikhayega, Hindi aur English mein. Aage badhne ke liye Next dabao. Kabhi bhi band karna ho to "Skip tour" dabao.' },
    { id: 'dashboard', view: 'home', target: '[data-tile="tutorial"]', title: 'Dashboard: app ka main menu',
      text: 'Har row ek section hai; tour ke baad row dabao aur woh section khul jaayega. Yeh roshan row "How to use this app" hai: yahan yeh tour dobara chala sakte ho, aur internet ho to poora video bhi dekh sakte ho.' },
    { id: 'netchip', view: 'home', target: '#netChip', title: 'Internet ka chip',
      text: 'Yeh chip batata hai: "online", "offline" ya "online off". "Online off" ka matlab hai Settings mein Online lookup band hai. Practice tests bina internet ke chalte hain; sirf online extras ko internet chahiye, jaise live news aur AI.' },
    { id: 'tat', view: 'setup:tat', target: '#go, #setupAdd', title: 'TAT: Thematic Apperception Test',
      text: '12 slides: 11 pictures aur ek blank. Shuru ki timing: har picture 30 second dekho, 30 second socho, phir 4 minute mein story apni copy mein likho (Settings mein badal sakte ho). Tour ke baad "Start TAT" dabaoge to test turant shuru ho jaayega.' },
    { id: 'wat', view: 'setup:wat', target: '#setSel', title: 'WAT: Word Association Test',
      text: 'Poore set mein 60 shabd hote hain, aur shuru mein har shabd 15 second ke liye aata hai. Shabd dekhte hi jo pehla meaningful sentence mann mein aaye, copy mein likho. Yahan se practice set chunte hain.' },
    { id: 'srt', view: 'setup:srt', target: '#shuffleT', title: 'SRT: Situation Reaction Test',
      text: 'Poore set mein 60 situations hoti hain, aur shuru mein poore set ke liye 30 minute. Har situation par apna practical reaction copy mein likho. Yeh Shuffle switch on ho to har baar order badal jaata hai.' },
    { id: 'ppdt', view: 'ppdt', target: '#ppdtGo', title: 'PPDT',
      text: 'Ek dhundhli picture 30 second dikhti hai, phir 30 second socho, phir 4 minute mein story apni copy mein likho. Round ke baad saaf picture dikhti hai. Kai pictures ki model stories pehle se hain; baaki ke liye review screen par "Write 5 stories" se AI likh deta hai (AI chahiye: Settings mein key, ya PC par Ollama app).' },
    { id: 'lecturette', view: 'lecturette', target: '[data-lectwrite]:not([disabled])', title: 'Lecturette',
      text: 'List ke kisi bhi topic par "Generate lecture" dabao: Wikipedia aur latest news se 3 minute ka speech banta hai, 30 second intro, 2 minute body, 30 second conclusion. Likhte hi lecture khulta hai aur ghadi chal padti hai; baad mein "Open lecture" se dobara khol sakte ho. Iske liye Online lookup on hona chahiye.' },
    { id: 'topics', view: 'home', target: '[data-tile="topics"]', title: 'Important Topics',
      text: 'Lecturette aur GD ke study notes, har topic ka ek PDF. Pehli baar internet se Download karo (Online lookup on ho); phir woh bina internet ke bhi khul jaata hai.' },
    { id: 'digest-pc', only: 'desktop', view: 'home', target: '[data-tile="digest"]', title: 'News Digest',
      text: 'Current affairs ka PDF: National, International, Defence, Economy samet 12 sections, aur state chuno to uske page bhi. Khabrein internet se aati hain. PC par iske liye Python aur uski libraries chahiye; steps screen par likhe hain.' },
    { id: 'digest-phone', only: 'phone', view: 'home', target: '[data-tile="digest"]', title: 'News Digest',
      text: 'Aaj ki khabrein 12 sections mein, aur state chuno to ek aur; bina internet ke pichhla saved edition khulta hai. "Make the PDF" se digest PDF banta hai, aur "Add newspaper PDF" se apna akhbaar bhi usmein jod sakte ho.' },
    { id: 'timeline', view: 'timeline', target: '#tlSearch', title: 'News Timeline',
      text: 'Digest ki har khabar apne section mein, aur baad ki follow-up reports usi ke neeche judti jaati hain. Kisi topic ko search karo aur uski poori kahani shuru se dekho. Har naya digest ise aur bharta hai.' },
    { id: 'paper', view: 'paper', target: '#paperLoadBtn', title: 'Newspaper',
      text: 'Yahan apna e-paper PDF load karo (text wala PDF; scan ki hui photo-PDF nahi chalegi). App ads hata deta hai, khabron ko sections mein lagata hai, key points aur notes banata hai, aur 30 minute ka reading plan deta hai. Sab kuch isi device par hota hai.' },
    { id: 'add', view: 'add', target: '#addTatPics', title: 'Add material',
      text: 'Apne phone ya PC ki pictures add karo (internet nahi chahiye); woh PPDT aur TAT dono mein aa jaati hain. Excel sheet se apne WAT words, SRT situations aur lecture topics bhi jod sakte ho.' },
    { id: 'bin', view: 'bin', target: '#app .lead', title: 'Bin',
      text: 'PPDT review par "Take this picture out" se hatayi gayi pictures yahan aati hain; woh PPDT aur TAT dono se bahar rehti hain. "Restore" se wapas la sakte ho. "Delete forever" ya "Empty the bin" se picture hamesha ke liye nikal jaati hai, phir bhi neeche "Undo" se laut sakti hai.' },
    { id: 'online', view: 'settings', target: '[data-toggle="onlineEnabled"]', title: 'Settings: Online lookup',
      text: 'Yeh switch on ho to live news, lecture writer, AI, video, Important Topics ka download aur update check chalte hain. Off ho to bhi saare tests bina internet ke chalte rahenge.' },
    { id: 'aikey', view: 'settings', target: '#aiRow-gemini', title: 'Free AI key: behtar answers',
      text: 'Tour ke baad: Google Gemini wale hisse mein "Log in / Sign up (free)" dabao, Google se sign in karke "Create API key" dabao, aur key is box mein paste karo. Key sirf isi device par rehti hai, aur Online lookup on hona chahiye. Bina key ke bhi lecture ban jaata hai; key se answers behtar hote hain aur PPDT stories bhi milti hain.' },
    { id: 'timings', view: 'settings', target: '[data-num="watPerWordSec"]', title: 'Timings badlo',
      text: 'TAT, WAT, SRT aur PPDT ki timing yahin badal sakte ho, jaise WAT mein har shabd ke seconds. WAT aur SRT ki shuru ki timing asli test jaisi hai; TAT aur PPDT ki apni practice ke hisaab se set kar lo.' },
    { id: 'finish', view: 'home', target: '', title: 'Bas, tour khatam!',
      text: 'Ab practice shuru karo. Yeh tour "How to use this app" mein kabhi bhi dobara chala sakte ho; poora video bhi wahin hai (internet chahiye). All the best!' }
  ];
  TOUR_STEPS.forEach(function (s) { s.audio = s.id + '.mp3'; });

  function tourSteps() {
    return TOUR_STEPS.filter(function (s) {
      return !s.only || (s.only === 'phone') === onPhone();
    });
  }

  // The voice clips run about 19 seconds a step.
  function tourMinutes() {
    return Math.max(1, Math.round((tourSteps().length * 19) / 60));
  }

  // The tour's own names for screens that share one S.view: each test's setup
  // ('setup:tat'), and the start pages of PPDT, Newspaper and Lecturette,
  // which are opened fresh so a leftover round or an open paper never shows.
  function tourView() {
    if (S.view === 'setup' && S.pending) return 'setup:' + S.pending.test;
    return S.view;
  }

  function tourOpen(view) {
    if (view.indexOf('setup:') === 0) return openTile(view.slice(6));
    if (view === 'ppdt') {
      stopPpdtTimer();
      ppdtState().mode = 'setup';
    }
    if (view === 'paper') paperState().cur = null;
    if (view === 'lecturette') {
      var L = lectState();
      L.cat = 'all';
      L.q = '';
    }
    goto(view);
  }

  // Starts the tour from the dashboard. When it ends (finished or skipped) it
  // is marked as seen, so the first-time invitation does not come back.
  function startTour(from) {
    if (!window.SSBTour) {
      toast('The guided tour did not load. Please restart the app.');
      return;
    }
    if (S.session) return; // never over a running test
    tourRunning = true; // keeps the "New here?" card off the dashboard meanwhile
    goto('home');
    // The tour opens fresh start pages (Newspaper, PPDT, Lecturette, a test's
    // setup); what was open before comes back when it ends. A PPDT round that
    // was still ticking is not resumed: it comes back as its start page.
    var openPaper = paperState().cur;
    var pp = ppdtState();
    var keepPpdt = { mode: pp.mode === 'run' ? 'setup' : pp.mode, pic: pp.pic };
    var lex = lectState();
    var keepLect = { cat: lex.cat, q: lex.q };
    var keepPending = S.pending ? { test: S.pending.test, setIndex: S.pending.setIndex, source: S.pending.source } : null;
    window.SSBTour.start(tourSteps(), {
      go: tourOpen,
      view: tourView,
      audioBase: 'tour/',
      voice: !(S.config && S.config.tourVoice === false),
      onVoice: function (on) {
        S.config.tourVoice = on;
        window.api.setConfig({ tourVoice: on });
      },
      onEnd: function (r) {
        tourRunning = false;
        if (openPaper && !paperState().cur) paperState().cur = openPaper;
        stopPpdtTimer();
        ppdtState().mode = keepPpdt.mode;
        ppdtState().pic = keepPpdt.pic;
        lectState().cat = keepLect.cat;
        lectState().q = keepLect.q;
        if (keepPending) Object.assign(S.pending, keepPending);
        S.config.tourSeen = true;
        window.api.setConfig({ tourSeen: true });
        if (r.done) toast('Tour finished. Open "How to use this app" any time to see it again.');
        goto(from === 'tutorial' ? 'tutorial' : 'home');
        // Keyboard focus lands somewhere sensible, not on the page itself.
        var f = from === 'tutorial' ? document.getElementById('tourStart') : appEl.querySelector('.grid-tile');
        if (f) f.focus();
      }
    });
  }

  // A one-time invitation on the dashboard for someone who has not seen the tour.
  var tourRunning = false;
  function tourInvite() {
    var c = S.config || {};
    if (c.tourSeen || c.tourInviteClosed || tourRunning) return '';
    return '<div class="card tour-invite" id="tourInvite"><div class="tut-grow"><b>New here?</b> ' +
      '<span class="small">Take the guided tour: the app shows you every section in Hindi + English, with voice. About ' + tourMinutes() + ' minutes.</span></div>' +
      '<button class="btn primary sm" id="tourInviteStart">Start the tour</button>' +
      '<button class="btn ghost sm" id="tourInviteLater">Not now</button></div>';
  }

  function wireTourInvite() {
    var go = document.getElementById('tourInviteStart');
    var later = document.getElementById('tourInviteLater');
    if (go) go.addEventListener('click', function () { startTour('home'); });
    if (later) {
      later.addEventListener('click', function () {
        S.config.tourInviteClosed = true;
        window.api.setConfig({ tourInviteClosed: true });
        var box = document.getElementById('tourInvite');
        if (box) box.parentNode.removeChild(box);
        toast('You can start the tour any time from "How to use this app".');
      });
    }
  }

  // The full video, over the whole app (not a box on the page), with a close
  // button; it tries true full screen, sideways on a phone.
  var tutPlayerClose = null; // set while the video is open
  function playTutorialVideo() {
    if (tutPlayerClose) return;
    if (!(S.config && S.config.onlineEnabled)) {
      toast('Turn on Online lookup in Settings to watch the video. The guided tour works without the internet.');
      return;
    }
    var ov = document.createElement('div');
    ov.className = 'tut-player';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-label', 'Tutorial video');
    ov.innerHTML =
      '<video controls autoplay playsinline poster="tutorial-poster.jpg" src="' + TUTORIAL_URL + '"></video>' +
      (TUTORIAL_CHAPTERS.length
        ? '<div class="tut-chaps">' + TUTORIAL_CHAPTERS.map(function (c) {
            return '<button type="button" data-seek="' + c[0] + '">' + Math.floor(c[0] / 60) + ':' + ('0' + (c[0] % 60)).slice(-2) + ' ' + esc(c[1]) + '</button>';
          }).join('') + '</div>'
        : '') +
      '<div class="tut-msg" hidden></div>' +
      '<button type="button" class="tut-close" aria-label="Close the video" title="Close">&times;</button>';
    document.body.appendChild(ov);
    var v = ov.querySelector('video');
    var msg = ov.querySelector('.tut-msg');
    var onKey = function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    // Leaving the app pauses the video; the phone's Back button closes it.
    var onHidden = function () { if (document.hidden) v.pause(); };
    var close = function () {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onHidden);
      tutPlayerClose = null;
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch (_) {}
      try {
        if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
        if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
      } catch (_) {}
      if (ov.parentNode) ov.parentNode.removeChild(ov);
    };
    tutPlayerClose = close;
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onHidden);
    ov.querySelector('.tut-close').addEventListener('click', close);
    v.addEventListener('error', function () {
      msg.hidden = false;
      msg.innerHTML = 'The video could not be loaded. Check the internet and try again.<br>' +
        '<button type="button" class="btn sm" data-external="' + TUTORIAL_PAGE + '">Open it on GitHub</button>';
      wireExternal(msg);
    });
    Array.prototype.forEach.call(ov.querySelectorAll('[data-seek]'), function (b) {
      b.addEventListener('click', function () {
        v.currentTime = +b.getAttribute('data-seek');
        v.play().catch(function () {});
      });
    });
    try {
      if (ov.requestFullscreen) {
        ov.requestFullscreen().then(function () {
          if (onPhone() && screen.orientation && screen.orientation.lock) return screen.orientation.lock('landscape');
        }).catch(function () {});
      }
    } catch (_) {}
    var p = v.play();
    if (p && p.catch) p.catch(function () {});
  }

  function renderTutorial() {
    // Open works like the dashboard row: a test opens its setup screen.
    var guide = TILES.filter(function (t) { return t.id !== 'tutorial'; }).map(function (t) {
      var m = dashMeta(t);
      return '<div class="card tut-row"><div><b>' + esc(t.label) + '</b><div class="small">' + esc(m.blurb || '') + '</div></div>' +
        '<button class="btn sm" data-tileopen="' + t.id + '">Open</button></div>';
    }).join('');
    body(
      '<h1>How to use this app</h1>' +
      '<p class="lead">Two ways to learn the app, both in Hindi + English. The same app runs on the phone and on the PC.</p>' +
      '<div class="card tut-card"><div class="tut-grow"><b>Guided tour</b>' +
      '<div class="small">The app lights up each section, one step at a time, and explains it, with voice. ' +
      'About ' + tourMinutes() + ' minutes. Works without the internet. Skip any time.</div></div>' +
      '<button class="btn primary" id="tourStart">Start the guided tour</button></div>' +
      '<div class="card tut-card"><img class="tut-thumb" src="tutorial-poster.jpg" alt="" />' +
      '<div class="tut-grow"><b>Full video</b><div class="small">Every feature, step by step, and how to add free AI keys. ' +
      'Plays full screen; needs the internet.</div></div>' +
      '<button class="btn" id="tutPlay">Play the video</button></div>' +
      '<h2>AI is optional: your own free Gemini key</h2>' +
      '<div class="card"><ol class="tut-steps">' +
      '<li>The app works fully without AI: model sentences, TAT and PPDT stories and meanings are built in.</li>' +
      '<li>For extra stories and notes, open <b>Settings</b>, turn on <b>Online lookup</b>, and in <b>AI writing</b> press <b>Log in / Sign up</b> next to <b>Google Gemini</b> (free). Sign in with Google and press <b>Create API key</b>.</li>' +
      '<li>Copy the key and paste it in the box next to Google Gemini. It is kept only on this ' + (onPhone() ? 'phone' : 'computer') + '.</li>' +
      '<li>No key? Buttons like <b>Ask Gemini for stories</b> copy the question and open Gemini for you.</li>' +
      '<li>Press <b>Test my Gemini key</b> to check it works. You can remove the key any time; the free limit is your own.</li>' +
      '</ol><button class="btn primary sm" data-goto="settings">Open Settings</button></div>' +
      '<h2>Every section in one line</h2>' + guide
    );
    document.getElementById('tourStart').addEventListener('click', function () { startTour('tutorial'); });
    document.getElementById('tutPlay').addEventListener('click', playTutorialVideo);
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-tileopen]'), function (b) {
      b.addEventListener('click', function () { openTile(b.getAttribute('data-tileopen')); });
    });
  }

  function wireExternal(root) {
    // Screens add links after the shell has wired its own; each link must open once, not twice.
    Array.prototype.forEach.call(root.querySelectorAll('[data-external]:not([data-wired])'), function (b) {
      b.setAttribute('data-wired', '1');
      b.addEventListener('click', function (e) {
        e.preventDefault();
        window.api.openExternal(b.getAttribute('data-external'));
      });
    });
  }

  /* ------------------------------------------- news saved under each topic */

  var TOPIC_NEWS_EVERY = 6 * 3600 * 1000;
  var TOPIC_NEWS_KEEP = 20;
  var topicSweeping = false;

  function mergeTopicNews(old, fresh) {
    var seen = {};
    return fresh.map(function (p) { return { text: p.text, source: p.source || '', date: p.date || '', link: p.link || '' }; }).concat(old || [])
      .filter(function (p) {
        var k = String(p.text).toLowerCase();
        if (!p.text || seen[k]) return false;
        seen[k] = 1;
        return true;
      })
      .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); })
      .slice(0, TOPIC_NEWS_KEEP);
  }

  // One topic at a time with a pause, so the news service is never hammered. The
  // clock is saved too, so a restart carries on where the last sweep stopped.
  function sweepTopicNews() {
    if (topicSweeping || !S.config || !S.config.onlineEnabled || window.__noStateGate) return;
    var due = (S.lectures || []).filter(function (t) { return Date.now() - ((S.config.topicNewsAt || {})[t.id] || 0) > TOPIC_NEWS_EVERY; });
    if (!due.length) return;
    topicSweeping = true;
    var i = 0;
    var next = function () {
      if (i >= due.length || !S.config.onlineEnabled) { topicSweeping = false; return; }
      var t = due[i++];
      window.api.lecturesLive({ id: t.id, query: t.query || t.topic, force: true }).then(function (r) {
        var news = Object.assign({}, S.config.topicNews);
        var at = Object.assign({}, S.config.topicNewsAt);
        if (r && r.ok && !r.offline) {
          news[t.id] = mergeTopicNews(news[t.id], r.points || []);
          at[t.id] = Date.now();
          S.config.topicNews = news;
          S.config.topicNewsAt = at;
          return window.api.setConfig({ topicNews: news, topicNewsAt: at });
        }
      }).catch(function () {}).then(function () { setTimeout(next, 2500); });
    };
    next();
  }

  /* --------------------------------------------------- import from Excel */

  // An .xlsx file is a zip of XML. The browser engine already inflates zip data
  // and parses XML, so reading column A needs no library on either platform.
  function zipEntries(buf) {
    var view = new DataView(buf);
    var end = buf.byteLength - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('This is not an Excel .xlsx file.');
    var count = view.getUint16(end + 10, true);
    var at = view.getUint32(end + 16, true);
    var out = {};
    for (var i = 0; i < count; i++) {
      var nameLen = view.getUint16(at + 28, true);
      var name = new TextDecoder().decode(new Uint8Array(buf, at + 46, nameLen));
      out[name] = { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), local: view.getUint32(at + 42, true) };
      at += 46 + nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    return out;
  }

  function zipText(buf, entry) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This phone\'s Android System WebView is too old to read Excel. Update it from the Play Store.');
    var start = entry.local + 30 + new DataView(buf).getUint16(entry.local + 26, true) + new DataView(buf).getUint16(entry.local + 28, true);
    var raw = new Blob([new Uint8Array(buf, start, entry.size)]);
    if (entry.method === 0) return raw.text();
    return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }

  function cellText(node) {
    return Array.prototype.map.call(node.getElementsByTagName('t'), function (t) { return t.textContent; }).join('');
  }

  // Every row of the first sheet, as a list of cell texts by column.
  function readXlsxRows(buf) {
    var files = zipEntries(buf);
    var sheet = Object.keys(files).filter(function (n) { return /^xl\/worksheets\/sheet\d*\.xml$/.test(n); }).sort(function (a, b) {
      return parseInt(a.replace(/\D/g, ''), 10) - parseInt(b.replace(/\D/g, ''), 10);
    })[0];
    if (!sheet) return Promise.reject(new Error('No sheet found in this file.'));
    return Promise.all([zipText(buf, files[sheet]), files['xl/sharedStrings.xml'] ? zipText(buf, files['xl/sharedStrings.xml']) : '<a/>']).then(function (r) {
      var parse = function (x) { return new DOMParser().parseFromString(x, 'application/xml'); };
      var shared = Array.prototype.map.call(parse(r[1]).getElementsByTagName('si'), cellText);
      return Array.prototype.map.call(parse(r[0]).getElementsByTagName('row'), function (row) {
        var cols = [];
        Array.prototype.forEach.call(row.getElementsByTagName('c'), function (c) {
          var ref = /^([A-Z])\d/.exec(c.getAttribute('r') || '');
          if (!ref) return;
          var v = c.getElementsByTagName('v')[0];
          cols[ref[1].charCodeAt(0) - 65] = String(c.getAttribute('t') === 's' ? shared[+v.textContent] || '' : c.getAttribute('t') === 'inlineStr' ? cellText(c) : v ? v.textContent : '').trim();
        });
        return cols;
      }).filter(function (c) { return c.some(Boolean); });
    });
  }

  var IMPORT_HEADS = { srt: /situation|\bsrt\b|question/i, lect: /\btopics?\b|lectur/i, wat: /\bwords?\b|\bwat\b/i };

  // The headings say which column holds what. A section's own kind is tried first; a sheet
  // that plainly holds another kind is refused rather than loaded into the wrong test.
  function importKind(headings, fileName, want) {
    var find = function (re) {
      for (var i = 0; i < headings.length; i++) if (re.test(String(headings[i] || ''))) return i;
      return -1;
    };
    var names = { srt: 'SRT', wat: 'WAT', lect: 'lecture topic' };
    var order = want ? [want] : ['srt', 'lect', 'wat'];
    for (var t = 0; t < order.length; t++) {
      var col = find(IMPORT_HEADS[order[t]]);
      if (col >= 0) return { kind: order[t], col: col, cat: find(/categor|theme/i), header: true };
    }
    if (want) {
      Object.keys(IMPORT_HEADS).forEach(function (other) {
        if (find(IMPORT_HEADS[other]) >= 0) throw new Error('This sheet holds ' + names[other] + ' data. Use the ' + names[other] + ' section instead.');
      });
      return { kind: want, col: 0, cat: 1 };
    }
    var n = String(fileName).toLowerCase();
    var kind = /wat|word/.test(n) ? 'wat' : /srt|situation/.test(n) ? 'srt' : /lect|topic/.test(n) ? 'lect' : '';
    return kind ? { kind: kind, col: 0, cat: 1 } : null;
  }

  // Same text whatever its capitals, spacing or punctuation.
  function textKey(text) {
    return (String(text).toLowerCase().match(/[a-z0-9]+/g) || []).join(' ');
  }

  function uniqueTexts(list) {
    var seen = {};
    return list.filter(function (x) {
      var k = textKey(x);
      if (!k || seen[k]) return false;
      seen[k] = 1;
      return true;
    });
  }

  var FP_SPELLING = { defense: 'defence', programme: 'program', organisation: 'organization', indigenization: 'indigenisation', labour: 'labor', centre: 'center' };
  var FP_SKIP = ['the', 'of', 'in', 'and', 'on', 'a', 'an', 'for', 'to', 'its', 'by', 'with', 'india', 'indian', 'role', 'impact'];

  // A topic's fingerprint: "E-Commerce", "E commerce" and "Ecommerce in India" must meet.
  // Brackets go ("Artificial Intelligence (AI)"), spelling and plurals are evened out,
  // and the words are sorted so their order cannot hide a repeat.
  function topicWords(text) {
    var bare = String(text).replace(/\([^)]*\)/g, ' ').toLowerCase().replace(/\be[\s-]+(commerce|governance|learning|waste|vehicles?)\b/g, 'e$1');
    var words = (bare.match(/[a-z0-9]+/g) || []).map(function (w) {
      w = FP_SPELLING[w] || w;
      return w.length > 3 && /s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w;
    }).filter(function (w) { return FP_SKIP.indexOf(w) < 0; });
    return words.length ? words : [textKey(text)];
  }

  function lectKey(text) {
    return topicWords(text).slice().sort().join(' ');
  }

  // Exact fingerprints are found in one step; this catches a word or so of difference.
  function nearlySameTopic(a, b) {
    if (a.length < 3 || b.length < 3) return false;
    var shared = a.filter(function (w) { return b.indexOf(w) >= 0; }).length;
    return shared / (a.length + b.length - shared) >= 0.75;
  }

  // Each row is new, or names the existing topic it repeats.
  function checkTopics(rows, existing) {
    var byKey = {};
    var known = [];
    var remember = function (topic) {
      byKey[lectKey(topic)] = topic;
      known.push({ topic: topic, words: topicWords(topic) });
    };
    existing.forEach(remember);
    var fresh = [];
    var repeats = [];
    rows.forEach(function (r) {
      var words = topicWords(r[0]);
      var same = byKey[lectKey(r[0])] || (known.filter(function (k) { return nearlySameTopic(words, k.words); })[0] || {}).topic;
      if (same) {
        repeats.push({ topic: r[0], same: same });
        return;
      }
      remember(r[0]);
      fresh.push(r);
    });
    return { fresh: fresh, repeats: repeats };
  }

  // Each WAT/SRT file becomes sets of its own (named after the file when it is
  // known) beside every earlier one; nothing already there is removed.
  function importRows(kind, rows, fileName) {
    var cfg = S.config;
    if (kind === 'lect') {
      var check = checkTopics(rows, (S.lecturesBase || []).concat(cfg.lectOwn || []).map(function (t) { return t.topic; }));
      var dup = check.repeats;
      var added = check.fresh.map(function (r) {
        return { id: lectSlug(r[0]), topic: r[0], category: r[1] || 'Your topics' };
      });
      var own = (cfg.lectOwn || []).concat(added).sort(function (a, b) {
        return String(a.category || '').localeCompare(String(b.category || '')) || a.topic.localeCompare(b.topic);
      });
      cfg.lectOwn = own;
      return window.api.setConfig({ lectOwn: own }).then(function () {
        S.lectures = lectWithWritten(S.lecturesBase || []);
        return rows.length + ' rows read.\n' + added.length + ' new topics added and sorted.\n' + dup.length + ' duplicates skipped' +
          (dup.length ? ':\n' + dup.map(function (d) { return d.topic === d.same ? d.topic : d.topic + '  =  ' + d.same; }).join('\n') : '.');
      });
    }
    // A sheet's own numbering ("41. He was...") would clash with the app's
    // "Situation 1 of 60" once the order is shuffled, so it is dropped.
    var cleaned = uniqueTexts(rows.map(function (r) { return String(r[0]).replace(/^\s*\d{1,3}\s*[.)]\s+/, ''); }));
    var builtIn = {};
    builtinSets(kind).forEach(function (s) { s.items.forEach(function (x) { builtIn[textKey(x)] = 1; }); });
    var items = cleaned.filter(function (x) { return !builtIn[textKey(x)]; });
    cfg.custom = cfg.custom || { tat: [], wat: [], srt: [] };
    var mine = cfg.custom[kind] || [];
    var label = kind.toUpperCase();
    var size = 60;
    var count = Math.ceil(items.length / size);
    var base = String(fileName || '').split(/[\\/]/).pop().replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    var sheetNo = mine.filter(function (s) { return String(s.id).indexOf('excel-') === 0; }).length;
    // Ids are unique to this import, so a second file never overwrites the first.
    var stamp = Date.now().toString(36);
    var sameAs = {};
    var taken = {};
    mine.forEach(function (s) { sameAs[(s.items || []).map(textKey).join('|')] = s.name; taken[s.name] = 1; });
    // Two files of the same name still give two names you can tell apart.
    var freeName = function (nm) {
      var k = nm;
      for (var j = 2; taken[k]; j++) k = nm + ' (' + j + ')';
      taken[k] = 1;
      return k;
    };
    var sets = [];
    var again = [];
    for (var i = 0, n = 1; i < items.length; i += size, n++) {
      var part = items.slice(i, i + size);
      var name = base ? base + (count > 1 ? ' · part ' + n : '') : label + ' sheet ' + (sheetNo + n);
      // The very same list imported again is not made into a second copy.
      var twin = sameAs[part.map(textKey).join('|')];
      if (twin) { again.push(twin); continue; }
      sets.push({ id: 'excel-' + kind + '-' + stamp + '-' + n, name: freeName(name), items: part });
    }
    cfg.custom[kind] = mine.concat(sets);
    var added = sets.reduce(function (a, s) { return a + s.items.length; }, 0);
    return window.api.setConfig({ custom: cfg.custom }).then(function () {
      var where = sets.length === 1 ? ' as the set "' + sets[0].name + '"' : ' in ' + sets.length + ' new sets';
      return rows.length + ' rows read.\n' +
        (added ? added + ' new ' + label + ' items added' + where + '; your earlier sets are kept.\n' : 'No new set was made.\n') +
        (again.length ? 'Already imported as "' + again.join('", "') + '", so not added twice.\n' : '') +
        (rows.length - cleaned.length) + ' repeats inside the sheet and ' + (cleaned.length - items.length) + ' already in the app were skipped.';
    });
  }

  function importFile(file, want) {
    return file.arrayBuffer().then(function (buf) {
      if (/\.txt$/i.test(file.name)) {
        return new TextDecoder().decode(buf).split(/\r?\n/).map(function (l) { return [l.trim(), '']; }).filter(function (c) { return c[0]; });
      }
      return readXlsxRows(buf);
    }).then(function (rows) {
      if (!rows.length) throw new Error('This sheet is empty.');
      var k = importKind(rows[0], file.name, want);
      if (!k) throw new Error('Head a column Word, Situation or Topic, or use one of those words in the file name.');
      var body = (k.header ? rows.slice(1) : rows).map(function (r) { return [r[k.col] || '', k.cat >= 0 ? r[k.cat] || '' : '']; }).filter(function (r) { return r[0]; });
      return importRows(k.kind, body, file.name);
    });
  }

  /* ------------------------------------------- lecturette — 3-minute pattern */

  // The SSB lecturette is a three-minute talk: 30 seconds intro, two minutes
  // body, 30 seconds conclusion. The clock moves through the phases on its own
  // and the whole pattern is laid out for you. Nothing is typed here — the
  // candidate speaks aloud and keeps notes on paper.
  var LECT_PHASES = [
    {
      id: 'intro',
      label: 'Intro',
      secs: 30,
      cue: 'Meaning · brief history · original background · why it came about'
    },
    {
      id: 'body',
      label: 'Body',
      secs: 120,
      cue: 'Present state · explanation · a parallel · pros and cons · quote, fact or figure · impact'
    },
    {
      id: 'conclusion',
      label: 'Conclusion',
      secs: 30,
      cue: 'Future possibilities · challenges · precautions to exercise · your own opinion'
    }
  ];

  // Lecturette timings come from Settings (defaults 30 / 120 / 30 seconds).
  var LECT_TIMING_KEYS = { intro: ['lectIntroSec', 30], body: ['lectBodySec', 120], conclusion: ['lectEndSec', 30] };
  function applyLectTimings() {
    LECT_PHASES.forEach(function (p) {
      var k = LECT_TIMING_KEYS[p.id];
      var v = k && S.config ? Number(S.config[k[0]]) : NaN;
      p.secs = v > 0 ? v : k ? k[1] : p.secs;
    });
  }

  function lectState() {
    if (!S.lect) {
      S.lect = {
        mode: 'list',
        board: 'all',
        cat: 'all',
        q: '',
        open: {},
        run: null,
        hot: null,
        hotBusy: false,
        timer: null,
        summary: null,
        // Current points per topic, cached on disk for three months.
        live: null,
        liveStatus: null
      };
    }
    return S.lect;
  }

  function lectTopics() {
    return Array.isArray(S.lectures) ? S.lectures : [];
  }

  function asList(v) {
    if (Array.isArray(v)) return v.slice();
    if (v === null || v === undefined || v === '') return [];
    return [String(v)];
  }

  function lectBoards() {
    var seen = {};
    lectTopics().forEach(function (t) {
      asList(t.boards).forEach(function (b) {
        seen[b] = 1;
      });
    });
    return Object.keys(seen).sort();
  }

  function stopLectTimer() {
    var L = lectState();
    if (L.timer) clearInterval(L.timer);
    L.timer = null;
  }

  function lectBullets(items) {
    return asList(items)
      .map(function (x) {
        return '<li>' + esc(x) + '</li>';
      })
      .join('');
  }

  // Where this topic's material came from. The app ships three kinds, and the
  // screen says which one you are looking at instead of pretending they match.
  function lectSourceLabel(t) {
    if (t.written) return 'Written for you';
    if (t.source === 'own') return 'Your topic';
    if (t.source === 'curated') return 'Hand-written';
    if (t.source === 'draft') return 'Draft script';
    if (t.outline) return 'Outline';
    return 'Topic';
  }

  function lectSourceNote(t) {
    if (t.written) return 'Written for you from the dated sources listed above. Read them once before you speak — facts change.';
    if (t.source === 'curated') return 'Hand-written for this app: it carries a figure and a quote.';
    if (t.source === 'draft') return 'A full drafted script. No figures were supplied with it, so quote only what you have checked yourself.';
    return 'A speaking outline, not a script. Fill it with the current points below and your own examples.';
  }

  function lectKeywordsHtml(t) {
    var words = asList(t.keywords);
    if (!words.length) return '';
    return (
      '<div class="lectblock"><div class="lectlabel">Quick revision — your memory cues</div>' +
      '<div class="words">' +
      words.map(function (w) { return '<span class="chip">' + esc(w) + '</span>'; }).join('') +
      '</div></div>'
    );
  }

  // Only fields that actually hold something are shown. A row reading "Figure
  // —" would suggest a checked figure that does not exist.
  function lectFactsHtml(t) {
    var rows = [];
    if (t.fact) rows.push('<div class="fact"><b>Fact</b><span>' + esc(t.fact) + '</span></div>');
    if (t.statistic) rows.push('<div class="fact"><b>Figure</b><span>' + esc(t.statistic) + '</span></div>');
    if (t.quote && t.quote.text) {
      rows.push(
        '<div class="fact"><b>Quote</b><span>“' + esc(t.quote.text) + '”' +
        (t.quote.who ? ' <span class="muted">— ' + esc(t.quote.who) + '</span>' : '') +
        '</span></div>'
      );
    }
    asList(t.facts).forEach(function (f) {
      if (!f || (!f.label && !f.value)) return;
      rows.push('<div class="fact"><b>' + esc(f.label || '') + '</b><span>' + esc(f.value || '') + '</span></div>');
    });

    if (t.line) rows.push('<div class="fact"><b>Closing line</b><span>' + esc(t.line) + '</span></div>');
    // A written script names every source it quotes, with the date, so each
    // fact can be checked before it is spoken.
    asList(t.sources).forEach(function (s) {
      rows.push(
        '<div class="fact"><b>Source</b><span>' + esc(s.label || '') +
        (s.date ? ' <span class="muted">· ' + esc(s.date) + '</span>' : '') +
        (s.link ? ' <button class="btn sm ghost" data-external="' + esc(s.link) + '">Check</button>' : '') +
        '</span></div>'
      );
    });

    var words = asList(t.keywords);
    return (
      '<div class="lectfacts">' +
      '<h3>' + (t.written ? 'Facts and sources' : 'Facts to quote') + '</h3>' +
      (rows.length ? rows.join('') : '<div class="small muted">No figures come bundled with this topic. Use the current points below, and quote only what you have read yourself.</div>') +
      (words.length
        ? '<div class="fact"><b>Cues</b><span>' + esc(words.join(' · ')) + '</span></div>'
        : '') +
      '<div class="small muted" style="margin-top:10px">' + esc(lectSourceNote(t)) + '</div>' +
      '</div>'
    );
  }

  function lectHotError(r) {
    if (!r) return 'Nothing came back.';
    if (r.error === 'offline') return 'Online lookup is off — turn it on in Settings first.';
    if (r.error === 'network') return 'Could not reach the news feed.' + (r.detail ? ' (' + r.detail + ')' : '');
    if (r.error === 'empty') return 'The feed had no headlines just now.';
    return 'Fetch failed (' + (r.error || 'unknown') + ').';
  }

  function lectHotHtml() {
    var L = lectState();
    var inner;
    if (!S.config.onlineEnabled) {
      inner =
        '<div class="small muted">Online lookup is off, so only the bundled topics are available. Turn it on under ' +
        '<b>Word library → Extra words from the internet</b> to pull today\'s headlines.</div>' +
        '<div class="row" style="margin-top:10px"><button class="btn sm" id="lectToLibrary">Open Word library</button></div>';
    } else if (L.hotBusy) {
      inner = '<div class="small muted">Fetching today\'s SSB and defence headlines…</div>';
    } else if (L.hot) {
      inner = L.hot.ok
        ? '<div class="words">' +
          L.hot.items
            .map(function (h, i) {
              return '<button class="wchip hotitem" data-hot="' + i + '">' + esc(h.title) + '</button>';
            })
            .join('') +
          '</div>' +
          '<div class="row" style="margin-top:12px">' +
          '<button class="btn sm" id="lectHotAgain">Refresh</button>' +
          '<span class="chip">' + L.hot.items.length + ' headlines · ' + esc(L.hot.source || 'news') + '</span>' +
          '</div>' +
          '<div class="small muted" style="margin-top:8px">Press a headline to practise it as a topic — the same three-minute pattern applies.</div>'
        : '<div class="small muted">' + esc(lectHotError(L.hot)) + '</div>' +
          '<div class="row" style="margin-top:10px"><button class="btn sm" id="lectHotAgain">Try again</button></div>';
    } else {
      inner = '<div class="row" style="margin-top:10px"><button class="btn primary sm" id="lectHot">Fetch hot topics</button></div>';
    }
    return (
      '<h2>Hot topics from the internet</h2>' +
      '<div class="card onlinecard">' +
      '<div class="small muted">Recent SSB and Armed Forces headlines, so your lecturette sounds current. ' +
      'They are fetched only when you ask, and need online lookup turned on.</div>' +
      inner +
      '</div>'
    );
  }

  function lectRunTopic(topic, extra) {
    var t = {
      id: topic.id || '',
      query: topic.query || topic.topic || '',
      source: topic.source || '',
      outline: !!topic.outline,
      speech: topic.speech || null,
      words: topic.words || 0,
      line: topic.line || '',
      written: !!topic.written,
      sources: topic.sources || [],
      keywords: topic.keywords || [],
      topic: topic.topic || 'Untitled topic',
      theme: topic.theme || '',
      intro: topic.intro || {},
      body: topic.body || {},
      conclusion: topic.conclusion || {},
      fact: topic.fact || '',
      statistic: topic.statistic || '',
      quote: topic.quote || { text: '', who: '' },
      facts: topic.facts || [],
      hot: !!extra && !!extra.hot,
      link: (extra && extra.link) || ''
    };
    return t;
  }

  /* ---------------------------------------------- lecturette writer */

  // Writes a three-minute script from two dated sources: the closest Wikipedia
  // article for the background and the latest news points for "where it stands
  // today". Facts are quoted, never invented, and the script lists its sources
  // with their dates. About 380 words: 30 s intro, 2 min body, 30 s conclusion.
  var LECT_PLAIN = [
    [/\bapproximately\b/gi, 'about'], [/\butili[sz]e[sd]?\b/gi, 'use'], [/\bcommenced\b/gi, 'began'],
    [/\bsubsequently\b/gi, 'later'], [/\bin order to\b/gi, 'to'], [/\bnumerous\b/gi, 'many'],
    [/\bprior to\b/gi, 'before'], [/\bpurchase[sd]?\b/gi, 'buy'], [/\bdemonstrate[sd]?\b/gi, 'show']
  ];

  function lectSentences(text) {
    var main = String(text || '').split(/\n==\s*(See also|References|Notes|External links|Further reading)\s*==/)[0];
    var out = [];
    main.split('\n').forEach(function (line) {
      if (/^\s*==/.test(line)) return;
      var clean = line;
      // Nested brackets come off from the inside out.
      for (var k = 0; k < 3; k++) clean = clean.replace(/\s*\([^()]*\)/g, '');
      clean = clean.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
      // A sentence ends at . ! ? followed by a capital, so "4.9%" stays whole.
      clean.replace(/([.!?])\s+(?=[A-Z"])/g, '$1\n').split('\n').forEach(function (s) {
        s = s.trim();
        var words = s.split(' ').length;
        // The opening sentence is the definition, so it is kept even when long.
        var limit = out.length ? 32 : 60;
        if (words < 6 || words > limit || !/^[A-Z0-9"]/.test(s) || !/[.!?]$/.test(s) || /may refer to|;|:$/.test(s)) return;
        // "They…", "This…" and the like mean nothing once lifted out of their paragraph.
        if (out.length && /^(They|These|This|It|Its|He|She|His|Her|Such|Those|Their|However|But|And|Also)\b/.test(s)) return;
        LECT_PLAIN.forEach(function (r) {
          s = s.replace(r[0], function (m) { return /^[A-Z]/.test(m) ? r[1].charAt(0).toUpperCase() + r[1].slice(1) : r[1]; });
        });
        if (out.indexOf(s) < 0) out.push(s);
      });
    });
    return out;
  }

  function lectWordCount(paras) {
    return paras.join(' ').split(/\s+/).filter(Boolean).length;
  }

  // Takes sentences off the front of the list until roughly `words` are used.
  function lectTake(list, words) {
    var out = [];
    while (list.length && lectWordCount(out) < words) out.push(list.shift());
    return out.join(' ');
  }

  // Sentences that carry one kind of point, taken out of the pool so no fact is
  // said twice. Nothing is forced: a kind with no matching sentence is skipped.
  function lectPick(pool, re, n) {
    var out = [];
    for (var i = 0; i < pool.length && out.length < n; i++) {
      if (re.test(pool[i])) out.push(pool.splice(i--, 1)[0]);
    }
    return out.join(' ');
  }

  var LECT_STOP = ('about after again also among been before being between both but could during each from have into ' +
    'its many more most much only other over said same such than that their them then there these they this those ' +
    'through under until very were what when where which while will with would your first second third known called ' +
    'including became since later used made part well within based however people years year world').split(' ');

  // Five to seven memory cues: the words the facts lean on most.
  function lectCues(topic, text) {
    var count = {};
    var own = String(topic).toLowerCase();
    (String(text).toLowerCase().match(/[a-z][a-z-]{4,}/g) || []).forEach(function (w) {
      if (LECT_STOP.indexOf(w) < 0 && own.indexOf(w) < 0) count[w] = (count[w] || 0) + 1;
    });
    return Object.keys(count)
      .sort(function (a, b) { return count[b] - count[a]; })
      .slice(0, 6)
      .concat([topic]);
  }

  // The SSB pattern: intro 30 s (greeting, meaning, history), body 2 min
  // (present status, causes, both sides, India, a dated fact or news example,
  // government steps, a quote only if a real one is bundled), conclusion 30 s
  // (summary, future and challenges, precautions, opinion, closing line).
  // 350–420 words. Every fact comes from a dated source; nothing is invented.
  function lectCompose(base, facts, live) {
    var topic = base.topic;
    var pool = lectSentences(facts.text);
    var points = ((live && live.ok && live.points) || []).slice(0, 3);
    var sources = [{ label: 'Wikipedia — ' + facts.title, date: String(facts.updated || '').slice(0, 10), link: facts.url || '' }];

    var meaning = pool.shift() || '';
    var history = lectPick(pool, /\b(1[89]\d\d|20\d\d|founded|established|began|introduced|launched|origin|history)\b/i, 2);
    var intro = [
      'Good morning, respected members of the board. My topic today is ' + topic + '. ' + meaning,
      (history ? 'A little background. ' + history + ' ' : '') +
        'In the next three minutes, I will talk about where it stands today, its two sides, what it means for India, and the way ahead.'
    ];

    var news = points
      .map(function (p) {
        sources.push({ label: p.source || 'News', date: p.date || '', link: p.link || '' });
        var t = String(p.text || '').replace(/\s+[-–—]\s+[^-–—]+$/, '').replace(/[.!?]*$/, '');
        return t + (p.source ? ', as reported by ' + p.source : '') + '.';
      })
      .join(' ');
    // A "positive" that says "not successful" is not one.
    var plus = lectPick(pool, /^(?!.*\b(not|never|no|fail\w*|unsuccessful|lack\w*)\b).*\b(benefit|improv|growth|success|strength|boost|achiev|increase)/i, 1);
    var minus = lectPick(pool, /\b(critici|concern|challenge|problem|risk|oppos|controvers|threat|shortage|delay|declin|unsuccessful|failed)/i, 1);
    var govt = lectPick(pool, /\b(government|ministry|scheme|policy|programme|mission|parliament)\b/i, 1);
    var india = lectPick(pool, /\bIndia/, 2);
    var quote = base.quote && base.quote.text ? '"' + base.quote.text + '"' + (base.quote.who ? ' — ' + base.quote.who + '.' : '') : '';

    // Body paragraphs carry a short heading each, so the script reads like a
    // prepared talk; a paragraph with nothing true to say is left out.
    var body = [];
    var heads = [];
    var add = function (head, text) {
      if (!text) return;
      heads.push(head);
      body.push(text);
    };
    add('Present situation', (news ? 'In recent news, ' + news + ' ' : '') + lectTake(pool, news ? 25 : 55));
    add('Background and causes', lectTake(pool, 40));
    add('Advantages', plus);
    add('Challenges and concerns', minus);
    add('What it means for India', india);
    add('Government initiatives and the way forward', govt);
    if (quote) add('In the words of others', quote);

    var closing = 'Handled with vision and discipline, ' + topic + ' can become a source of strength for India.';
    var conclusion = [
      'To sum up, ' + topic + ' matters to every citizen, and to every future officer. ' +
        'In the years ahead, the chances are real, but so are the challenges, and both need careful planning. ' +
        'We must stay well informed, check facts before we act, and take practical steps at every level. ' +
        'In my opinion, India should build on its strengths here, learn from others, and move with both speed and care. ' +
        closing + ' Thank you.'
    ];

    // Fill to about three minutes with background the pool still holds, never past 420 words.
    var speech = { intro: intro, body: body, conclusion: conclusion, heads: heads };
    var all = function () { return speech.intro.concat(speech.body, speech.conclusion); };
    while (lectWordCount(all()) < 350 && pool.length && lectWordCount(all()) + pool[0].split(' ').length <= 420) {
      speech.body[0] += ' ' + pool.shift();
    }
    // Over 420 words: drop the last sentence of the longest body paragraph,
    // never a paragraph's opening line.
    for (var guard = 0; lectWordCount(all()) > 420 && guard < 20; guard++) {
      var at = 0;
      speech.body.forEach(function (p, i) { if (p.length > speech.body[at].length) at = i; });
      var parts = speech.body[at].replace(/([.!?])\s+(?=[A-Z"])/g, '$1\n').split('\n');
      if (parts.length < 3) break;
      parts.pop();
      speech.body[at] = parts.join(' ');
    }
    return {
      speech: speech,
      words: lectWordCount(all()),
      keywords: lectCues(topic, facts.text),
      line: closing,
      sources: sources,
      writtenAt: new Date().toISOString()
    };
  }

  function lectSlug(text) {
    return 'own-' + String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  }

  // The bundled catalogue plus your own topics, with any script written for you
  // laid over the topic it belongs to. Kept in Settings, so it survives restarts.
  function lectWithWritten(base) {
    var cfg = S.config || {};
    var written = cfg.lectWritten || {};
    var inBase = {};
    base.forEach(function (t) { inBase[lectKey(t.topic)] = 1; });
    var own = (cfg.lectOwn || []).filter(function (o) { return !inBase[lectKey(o.topic)]; }).map(function (o) {
      return { id: o.id, topic: o.topic, query: o.topic, theme: 'Your topic', category: o.category || 'Your topics', boards: [], source: 'own' };
    });
    own.forEach(function (o) { inBase[lectKey(o.topic)] = 1; });
    // Topics the master copy published (Refresh content); kept offline with the rest of the update.
    var shared = ((cfg.sharedContent && cfg.sharedContent.lect) || []).filter(function (o) {
      return o && o.topic && !inBase[lectKey(o.topic)];
    }).map(function (o) {
      return { id: 'shared-' + o.id, topic: o.topic, query: o.topic, theme: 'Update', category: o.category || 'New topics', boards: [], source: 'shared' };
    });
    return own.concat(shared, base).map(function (t) {
      var w = written[t.id];
      return w
        ? Object.assign({}, t, {
            speech: w.speech, words: w.words, sources: w.sources, line: w.line || '',
            keywords: w.keywords || t.keywords, written: true
          })
        : t;
    });
  }

  function lectWriteError(r) {
    if (!r) return 'Nothing came back.';
    if (r.error === 'offline') return 'Turn online lookup on in Settings to write a lecture — it needs the latest facts.';
    if (r.error === 'not-found') return 'No reliable article was found for that topic. Try a shorter or more common name.';
    if (r.error === 'network') return 'Could not reach Wikipedia just now. Try again in a minute.';
    if (r.error === 'busy') return 'Wikipedia is busy and asked us to slow down. Try again in a minute or two.';
    return 'Could not write it (' + (r.error || 'unknown') + ').';
  }

  function writeLecture(topic) {
    var L = lectState();
    var text = String(topic.topic || '').trim();
    if (!text || L.writing) return;
    var id = topic.id || lectSlug(text);
    L.writing = id;
    render();
    Promise.all([
      window.api.lectureFacts(topic.query || text),
      window.api.lecturesLive({ id: id, query: topic.query || text, force: true }).catch(function () { return null; })
    ])
      .then(function (r) {
        var saved = ((S.config.topicNews || {})[id] || []).slice(0, 8);
        var usable = (r[1] && r[1].ok && r[1].points && r[1].points.length) || saved.length;
        // A broad topic may have no one article; recent news is enough for the AI to work from.
        if ((!r[0] || !r[0].ok) && aiReady() && usable) r[0] = { ok: true, title: text, text: '', url: '', updated: '' };
        if (!r[0] || !r[0].ok) {
          L.writing = null;
          toast(lectWriteError(r[0]));
          render();
          return;
        }
        var cfg = S.config || {};
        var written = Object.assign({}, cfg.lectWritten || {});
        var points = ((r[1] && r[1].ok && r[1].points) || []).slice(0, 6);
        var factText = (topic.about ? 'What this topic covers: ' + topic.about + '\n' : '') +
          points.concat(saved).map(function (p) { return (p.date || '') + ': ' + p.text + ' (' + (p.source || 'news') + ')'; }).join('\n') + '\n' + String(r[0].text).slice(0, 7000);
        var sources = [{ label: 'Wikipedia — ' + r[0].title, date: String(r[0].updated || '').slice(0, 10), link: r[0].url || '' }]
          .concat(points.slice(0, 3).map(function (p) { return { label: p.source || 'News', date: p.date || '', link: p.link || '' }; }));
        var write = aiReady()
          ? aiAsk(LECT_PROMPT.replace('{{topic}}', text).replace('{{facts}}', factText))
          : Promise.resolve(null);
        return write.then(function (ans) {
        if (!ans || !ans.ok) lectState().lastAi = { at: new Date().toISOString(), used: false, error: ans ? (ans.error || 'failed') : 'no AI set up' };
        var fromAi = ans && ans.ok ? lectFromAi(ans.text, factText, sources, ans.model, text) : null;
        if (ans && !fromAi) toast(ans.ok ? 'The AI answer was not a usable lecture, so this one is built from the sources.' : aiErrorText(ans));
        written[id] = fromAi || lectCompose(Object.assign({}, topic, { topic: text }), r[0], r[1]);
        var patch = { lectWritten: written };
        if (!topic.id) {
          var own = (cfg.lectOwn || []).filter(function (o) { return o.id !== id; });
          own.unshift({ id: id, topic: text });
          patch.lectOwn = own;
        }
        return window.api.setConfig(patch).then(function (next) {
          S.config = next;
          S.lectures = lectWithWritten(S.lecturesBase || []);
          L.writing = null;
          toast('Lecture written — ' + written[id].words + ' words');
          var done = S.lectures.filter(function (t) { return t.id === id; })[0];
          // Only if the person is still waiting here; they may have moved on while it was written.
          if (done && S.view === 'lecturette') startLecture(done, null);
          else render();
        });
        });
      })
      .catch(function (err) {
        L.writing = null;
        toast('Could not write it: ' + ((err && err.message) || 'error'));
        render();
      });
  }

  function randomLecture(shown) {
    var pool = shown && shown.length ? shown : lectTopics();
    if (!pool.length) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function lectCats() {
    var seen = {};
    lectTopics().forEach(function (t) {
      if (t.category) seen[t.category] = 1;
    });
    return Object.keys(seen).sort();
  }

  function lectFiltered() {
    var L = lectState();
    var q = (L.q || '').trim().toLowerCase();
    return lectTopics().filter(function (t) {
      if (L.board !== 'all' && asList(t.boards).indexOf(L.board) < 0) return false;
      if (L.cat !== 'all' && (t.category || '') !== L.cat) return false;
      if (!q) return true;
      var hay = (t.topic + ' ' + (t.category || '') + ' ' + asList(t.keywords).join(' ')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function lectLiveId(t) {
    if (t.id) return t.id;
    return 'hot-' + String(t.topic || 'topic').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);
  }

  // Current points for the open topic. The main process keeps a copy on disk and
  // refreshes it every three months, so this never has to fail: with no network
  // it returns the saved points and says they are saved.
  function loadLive(force) {
    var L = lectState();
    var R = L.run;
    if (!R) return;
    var t = R.topic;
    var id = lectLiveId(t);
    var previous = L.live && L.live.id === id ? L.live.res : null;
    L.live = { id: id, busy: true, res: previous, force: !!force };
    paintLive();
    window.api
      .lecturesLive({ id: id, query: t.query || t.topic, force: !!force })
      .then(function (res) {
        L.live = { id: id, busy: false, res: res || { ok: false, error: 'empty' } };
        paintLive();
      })
      .catch(function (err) {
        L.live = {
          id: id,
          busy: false,
          res: previous || { ok: false, error: 'network', detail: err && err.message }
        };
        paintLive();
      });
  }

  function lectLiveErrorText(res) {
    if (res.error === 'offline') {
      return 'Online lookup is off and no points are saved for this topic yet. Turn it on in Settings to fill this panel.';
    }
    if (res.error === 'network') {
      return 'Could not reach the news feed just now' + (res.detail ? ' (' + res.detail + ')' : '') + '. Try again later — anything already saved stays.';
    }
    if (res.error === 'empty') return 'The feed had nothing for this topic just now. Try again in a while.';
    if (res.error === 'no-query') return 'No search terms are set for this topic.';
    return 'No current points yet (' + (res.error || 'unknown') + ').';
  }

  function newsPointLi(p) {
    var meta = [p.source, p.date].filter(Boolean).join(' · ');
    return (
      '<li><span>' + esc(p.text) + '</span>' +
      (meta ? ' <span class="small muted">' + esc(meta) + '</span>' : '') +
      (p.link ? ' <button class="btn sm ghost" data-external="' + esc(p.link) + '">Open</button>' : '') +
      '</li>'
    );
  }

  // The points are grouped the way a lecturette is asked for them: what is
  // happening, how India is affected, what India gains, and the outside view.
  // Sorting is by keyword on the published headline; nothing is summarised or
  // added, and the paper is named so the full story can be checked.
  function lectNewsGroupsHtml(res) {
    var groups = res.groups;
    var order = [
      ['now', 'How it is going'],
      ['india', 'How India is affected'],
      ['gain', 'What India gains'],
      ['world', 'From the world']
    ];
    var out = '';
    if (groups) {
      order.forEach(function (g) {
        var arr = groups[g[0]] || [];
        if (!arr.length) return;
        out +=
          '<div class="newsgroup"><h4>' +
          esc(g[1]) +
          ' · ' +
          arr.length +
          '</h4><ul>' +
          arr.slice(0, 4).map(newsPointLi).join('') +
          '</ul></div>';
      });
    }
    if (!out) out = '<ol class="livepoints">' + (res.points || []).map(newsPointLi).join('') + '</ol>';
    return (
      out +
      '<div class="small muted" style="margin-top:8px">Read a point aloud as it is, then add your own line on why it matters. ' +
      'Open a headline to check the full story before quoting it.</div>'
    );
  }

  function lectLiveHtml() {
    var L = lectState();
    if (!L.run) return '';
    var live = L.live || {};
    var res = live.res;
    var inner = '';

    if (res && res.ok && res.points && res.points.length) {
      if (res.offline) {
        inner +=
          '<div class="note">No connection right now — showing the points saved on ' +
          esc(res.checkedOn || 'an earlier date') + '. They are kept for three months, so the panel still works offline.</div>';
      }
      inner += lectNewsGroupsHtml(res) +
        '<div class="row" style="margin-top:10px">' +
        '<button class="btn sm" id="lectLiveAgain">Refresh now</button>' +
        '<span class="chip">checked ' + esc(res.checkedOn || '—') + '</span>' +
        (res.dueOn ? '<span class="chip">next check ' + esc(res.dueOn) + '</span>' : '') +
        '<span class="chip">' + res.points.length + ' points</span>' +
        '</div>';
    } else if (res && !res.ok && res.error === 'offline') {
      inner =
        '<div class="small muted">' + esc(lectLiveErrorText(res)) + '</div>' +
        '<div class="row" style="margin-top:10px">' +
        '<button class="btn sm" id="lectLiveAgain">Try again</button>' +
        '<button class="btn sm ghost" id="lectLiveSettings">Settings</button>' +
        '</div>';
    } else if (res && !res.ok) {
      inner =
        '<div class="small muted">' + esc(lectLiveErrorText(res)) + '</div>' +
        '<div class="row" style="margin-top:10px"><button class="btn sm" id="lectLiveAgain">Try again</button></div>';
    } else {
      inner = '<div class="small muted">Checking for current points…</div>';
    }

    if (live.busy && res && res.ok) {
      inner = '<div class="small muted" style="margin-bottom:8px">Refreshing…</div>' + inner;
    }

    return (
      '<div class="card lectlive" id="lectLiveCard">' +
      '<div class="lectlivehead">' +
      '<h3>Current points</h3>' +
      '<span class="small muted">In point form, checked every three months. Say two or three of these aloud and the lecturette sounds current.</span>' +
      '</div>' +
      inner +
      '</div>'
    );
  }

  function paintLive() {
    var el = document.getElementById('lectLive');
    if (!el) return;
    var runTopic = (lectState().run && lectState().run.topic) || {};
    var mine = timelineFor(runTopic.topic || '');
    var kept = ((S.config.topicNews || {})[runTopic.id] || (lectSaved()[runTopic.id] || {}).news || []).slice(0, 15);
    el.innerHTML = (kept.length
      ? '<div class="card"><h3>Latest news on this topic</h3><ul class="tl-events">' + kept.map(function (p) {
          return '<li><div class="small muted">' + esc(p.date) + (p.source ? ' · ' + esc(p.source) : '') + '</div>' + esc(p.text) +
            (/^https?:\/\//.test(p.link) ? ' <button class="btn sm ghost" data-external="' + esc(p.link) + '">Open</button>' : '') + '</li>';
        }).join('') + '</ul></div>'
      : '') + (mine.length
      ? '<div class="card"><h3>Follow-ups from your digest timeline</h3>' + mine.map(timelineCard).join('') + '</div>'
      : '') + (kept.length ? '' : lectLiveHtml());
    if (!S.timeline) loadTimeline().then(function () { if (S.view === 'lecturette' && S.timeline.length) paintLive(); });
    var again = document.getElementById('lectLiveAgain');
    if (again) again.addEventListener('click', function () { loadLive(true); });
    var settings = document.getElementById('lectLiveSettings');
    if (settings) settings.addEventListener('click', function () { goto('settings'); });
    wireExternal(el);
  }

  // Which topics already have points on disk. Read once at boot; only a changed
  // set triggers a re-render, so this can never loop.
  function refreshLiveStatus() {
    window.api
      .lecturesLiveStatus()
      .then(function (map) {
        var L = lectState();
        var before = L.liveStatus ? Object.keys(L.liveStatus).length : 0;
        L.liveStatus = map || {};
        var after = Object.keys(L.liveStatus).length;
        if (after !== before && S.view === 'lecturette' && L.mode === 'list') render();
      })
      .catch(function () {});
  }

  function renderLecturette() {
    var L = lectState();
    if (L.mode === 'run' && L.run) return mountLecture();
    if (L.mode === 'done') return renderLectDone();
    return renderLectList();
  }

  function lectSaved() {
    return (S.config && S.config.lectSaved) || {};
  }

  function saveLectureOffline(t) {
    var saved = Object.assign({}, lectSaved());
    saved[t.id] = { at: new Date().toISOString(), news: ((S.config.topicNews || {})[t.id] || []).slice() };
    S.config.lectSaved = saved;
    return window.api.setConfig({ lectSaved: saved }).then(function () { toast('Saved offline. Find it under Saved offline in Lecturette.'); });
  }

  function renderLectList() {
    var L = lectState();
    var topics = lectTopics();
    var q = (L.q || '').trim().toLowerCase();
    var news = (S.config && S.config.topicNews) || {};
    var shown = topics.filter(function (t) {
      if (L.cat === '__saved') return !!lectSaved()[t.id] && (!q || t.topic.toLowerCase().indexOf(q) >= 0);
      return (L.cat === 'all' || !L.cat || t.category === L.cat) && (!q || (t.topic + ' ' + (t.category || '')).toLowerCase().indexOf(q) >= 0);
    });
    var rows = '';
    var lastCat = null;
    shown.forEach(function (t) {
      if (t.category !== lastCat) {
        lastCat = t.category;
        rows += '<h2>' + esc(lastCat || 'Topics') + '</h2>';
      }
      var idx = topics.indexOf(t);
      var saved = (news[t.id] || []).length;
      rows += '<div class="card lectcard"><div class="lechead"><div><div class="lectitle">' + esc(t.topic) + '</div>' +
        (saved ? '<div class="small muted">' + saved + ' news item' + (saved > 1 ? 's' : '') + ' saved</div>' : '') +
        '</div><div class="row" style="margin:0">' +
        // Topics with notes (lecture-notes.json, lectures.json) open straight away.
        (t.written || (t.intro && t.body && t.conclusion) ? '<button class="btn primary sm" data-lectstart="' + idx + '">Open lecture</button>' : '') +
        (t.written && !lectSaved()[t.id] ? '<button class="btn sm" data-lectsave="' + idx + '">Save offline</button>' : '') +
        (lectSaved()[t.id] ? '<span class="chip ok">Saved offline</span>' : '') +
        '<button class="btn' + (t.written ? ' ghost' : ' primary') + ' sm" data-lectwrite="' + idx + '"' + (L.writing ? ' disabled' : '') + '>' +
        (L.writing === t.id ? 'Writing…' : t.written ? 'Generate again' : 'Generate lecture') + '</button></div></div></div>';
    });
    body(
      '<h1>Lecturette</h1>' +
      '<p class="lead"><b>Open lecture</b> shows the notes a topic already has; press <b>Generate lecture</b> for a full three-minute speech. It stays saved here, with the latest news on that topic below it.</p>' +
      '<div class="card lectform"><div class="field"><label for="lectCat">Category</label><div class="ctl"><select id="lectCat"><option value="all">All ' + topics.length + ' topics</option>' +
      '<option value="__saved"' + (L.cat === '__saved' ? ' selected' : '') + '>Saved offline (' + Object.keys(lectSaved()).length + ')</option>' +
      lectCats().map(function (c) { return '<option' + (L.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="field"><label for="lectSearch">Find a topic</label><div class="ctl"><input id="lectSearch" class="textinput" type="search" value="' + esc(L.q || '') + '"></div></div></div>' +
      (rows || '<div class="empty">No topic matches.</div>') +
      (window.api.contentFetch
        ? '<div class="card content-card" style="margin-top:14px"><div class="row" style="align-items:center;justify-content:space-between">' +
          '<span class="small"><b>Content updates</b><br><span class="muted">' + esc(sharedLabel()) + '</span></span>' +
          '<button class="btn sm" id="refreshContent">Refresh content</button></div></div>'
        : '')
    );
    var rcl = document.getElementById('refreshContent');
    if (rcl) rcl.addEventListener('click', function () { refreshContent(rcl, 'lect'); });
    document.getElementById('lectCat').addEventListener('change', function (e) { L.cat = e.target.value; render(); });
    // Filter while typing (short pause), then put the cursor back in the box
    // because render() rebuilds it.
    var ls = document.getElementById('lectSearch');
    if (L.refocus) {
      L.refocus = false;
      ls.focus();
      try { ls.setSelectionRange(ls.value.length, ls.value.length); } catch (e) { /* type=search may refuse */ }
    }
    ls.addEventListener('input', function () {
      clearTimeout(L.qTimer);
      L.qTimer = setTimeout(function () {
        if (ls.value === (L.q || '')) return;
        L.q = ls.value; L.refocus = true; render();
      }, 300);
    });
    ls.addEventListener('change', function () {
      clearTimeout(L.qTimer);
      if (ls.value !== (L.q || '')) { L.q = ls.value; render(); }
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-lectstart]'), function (b) {
      b.addEventListener('click', function () { startLecture(topics[+b.getAttribute('data-lectstart')], null); });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-lectwrite]'), function (b) {
      b.addEventListener('click', function () { writeLecture(topics[+b.getAttribute('data-lectwrite')]); });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-lectsave]'), function (b) {
      b.addEventListener('click', function () { saveLectureOffline(topics[+b.getAttribute('data-lectsave')]).then(render); });
    });
  }

  function fetchHotTopics() {
    var L = lectState();
    L.hotBusy = true;
    L.hot = null;
    render();
    window.api
      .lecturesHot()
      .then(function (res) {
        L.hotBusy = false;
        L.hot = res || { ok: false, error: 'empty' };
        render();
      })
      .catch(function (err) {
        L.hotBusy = false;
        L.hot = { ok: false, error: 'network', detail: err && err.message };
        render();
      });
  }

  function startLecture(topic, extra) {
    var L = lectState();
    // Topics carry no script of their own; there is nothing to show until one is generated.
    if (!extra && !(topic.speech && topic.speech.intro && topic.speech.intro.length)) return writeLecture(topic);
    L.summary = null;
    applyLectTimings();
    L.run = {
      topic: lectRunTopic(topic, extra),
      phase: 0,
      remaining: LECT_PHASES[0].secs,
      // The clock counts down to a deadline, so a phone that slows the page in
      // the background cannot stretch the three minutes.
      deadline: Date.now() + LECT_PHASES[0].secs * 1000,
      paused: false,
      startedAt: Date.now(),
      done: false
    };
    L.mode = 'run';
    S.view = 'lecturette';
    window.api.keepAwake(true);
    cue('start');
    render();
  }

  function mountLecture() {
    var L = lectState();
    var R = L.run;
    if (!R) return renderLectList();
    var t = R.topic;

    if (!document.getElementById('lectClock')) {
      shell(
        '<div class="run">' +
          '<div class="runbar">' +
          '<span class="chip ok">LECTURETTE</span>' +
          '<span class="chip" id="lectPhaseChip"></span>' +
          '<span class="chip">' + esc(t.hot ? 'headline topic' : t.theme || 'topic') + '</span>' +
          '<span class="spacer"></span>' +
          '<span class="countdown-big" id="lectClock"></span>' +
          '<button class="btn ghost sm" id="lectPause">Pause</button>' +
          '<button class="btn sm" id="lectNext">Next phase →</button>' +
          '<button class="btn primary sm" id="lectFinish">Finish</button>' +
          '</div>' +
          '<div class="runbody lectpage">' +
          '<div class="progress"><i id="lectBar"></i></div>' +
          '<div class="lect-cue" id="lectCue"></div>' +
          '<div class="lect-grid">' +
          '<div class="lect-main" id="lectBody"></div>' +
          '<aside class="lect-side">' + lectFactsHtml(t) + '</aside>' +
          '</div>' +
          '<div id="lectLive" class="lectlivedock"></div>' +
          '<div class="footbar">' +
          '<span class="hint">The phase changes by itself. Look up from the screen, speak in points, and keep your notebook open.</span>' +
          '<span class="right"><button class="btn primary sm" id="lectSaveNow">Save offline</button> <button class="btn ghost sm" id="lectList">All topics</button></span>' +
          '</div>' +
          '</div>' +
          '</div>'
      );

      document.getElementById('lectPause').addEventListener('click', function () { lecturePause(); });
      document.getElementById('lectNext').addEventListener('click', function () { lectureNextPhase(); });
      document.getElementById('lectFinish').addEventListener('click', function () { finishLecture('manual'); });
      document.getElementById('lectList').addEventListener('click', function () { leaveLecture(); });
      document.getElementById('lectSaveNow').addEventListener('click', function () {
        var tp = lectState().run && lectState().run.topic;
        if (tp) saveLectureOffline(tp);
      });
    }

    paintLecture(true);
    stopLectTimer();
    L.timer = setInterval(lectTick, 1000);
    // Current points load in the background: the clock starts either way, and
    // a failed fetch only leaves the panel telling you what is saved.
    loadLive(false);
  }

  function paintLecture(buildBody) {
    var R = lectState().run;
    if (!R) return;
    var phase = LECT_PHASES[R.phase];
    var clockEl = document.getElementById('lectClock');
    var chip = document.getElementById('lectPhaseChip');
    var bar = document.getElementById('lectBar');
    var cue = document.getElementById('lectCue');
    var bodyEl = document.getElementById('lectBody');
    var pauseBtn = document.getElementById('lectPause');

    if (clockEl) {
      clockEl.textContent = clock(R.remaining * 1000);
      clockEl.classList.toggle('low', R.remaining <= 10);
    }
    if (chip) chip.textContent = phase.label + ' · ' + phase.secs + 's';
    if (pauseBtn) pauseBtn.textContent = R.paused ? 'Resume' : 'Pause';
    if (bar) {
      var pct = Math.max(0, Math.min(1, R.remaining / phase.secs)) * 100;
      bar.style.width = pct.toFixed(2) + '%';
      var prog = bar.parentNode;
      if (prog) prog.classList.toggle('warn', pct < 25);
    }
    if (buildBody && cue) {
      cue.innerHTML = '<b>' + esc(phase.label) + ' — ' + phase.secs + ' seconds.</b> ' + esc(phase.cue);
    }
    if (buildBody && bodyEl) {
      bodyEl.innerHTML =
        '<h2 class="lecttopic">' + esc(R.topic.topic) + '</h2>' + lectPhaseBodyHtml(R.topic, R.phase);
    }
  }


  function lectPhaseBodyHtml(t, phaseIdx) {
    var id = LECT_PHASES[phaseIdx].id;

    if (t.hot) {
      var guide = {
        intro: [
          'Say what the topic means in one sentence.',
          'Give the background in two lines.',
          'Say why it is in the news right now.'
        ],
        body: [
          'Present the facts as they stand.',
          'Draw one parallel or comparison.',
          'Two advantages and two disadvantages.',
          'One figure, date or line you remember.',
          'Say what it changes for India.'
        ],
        conclusion: [
          'What may happen next.',
          'The biggest challenge.',
          'The precaution that should be taken.',
          'Your own clear opinion.'
        ]
      };
      return (
        '<div class="lectblock"><div class="lectlabel">Headline</div><p>' + esc(t.topic) + '</p></div>' +
        '<div class="lectblock"><div class="lectlabel">Cover in this phase</div><ul>' + lectBullets(guide[id]) + '</ul></div>' +
        (t.link ? '<div class="row"><button class="btn sm ghost" data-external="' + esc(t.link) + '">Open the source</button></div>' : '')
      );
    }

    // A full script reads as one page, like a prepared talk: the three parts
    // with their times, body paragraphs under short headings, and the part
    // being spoken now marked rather than the others hidden.
    if (t.speech && t.speech.intro && t.speech.intro.length) {
      var heads = t.speech.heads || [];
      var part = function (n, key, title) {
        var paras = (t.speech[key] || [])
          .map(function (p, i) {
            return (key === 'body' && heads[i] ? '<h4 class="lecthead">' + esc(heads[i]) + '</h4>' : '') +
              '<p class="lectpara">' + esc(p) + '</p>';
          })
          .join('');
        return (
          '<h3 class="lectpart' + (key === id ? ' now' : '') + '">' + n + '. ' + title +
          (key === id ? ' <span class="chip ok">speaking now</span>' : '') + '</h3>' + paras
        );
      };
      return (
        '<div class="lectessay">' +
        part(1, 'intro', 'Introduction — 30 seconds') +
        part(2, 'body', 'Body — 2 minutes') +
        part(3, 'conclusion', 'Conclusion — 30 seconds') +
        (t.words ? '<p class="small muted">' + t.words + ' words — about three minutes at a calm pace.</p>' : '') +
        '</div>' +
        lectKeywordsHtml(t)
      );
    }

    if (id === 'intro') {
      return (
        '<div class="lectblock"><div class="lectlabel">What it means</div><p>' + esc(t.intro.meaning || '') + '</p></div>' +
        (t.intro.history
          ? '<div class="lectblock"><div class="lectlabel">Brief history</div><p>' + esc(t.intro.history) + '</p></div>'
          : '') +
        '<div class="lectblock"><div class="lectlabel">Why it came about</div><p>' + esc(t.intro.origin || '') + '</p></div>' +
        lectKeywordsHtml(t)
      );
    }

    if (id === 'body') {
      return (
        '<div class="lectblock"><div class="lectlabel">Present state and explanation</div><p>' + esc(t.body.present || '') + '</p></div>' +
        '<div class="lectblock"><div class="lectlabel">Draw this parallel</div><p>' + esc(t.body.parallels || '') + '</p></div>' +
        '<div class="lectcols">' +
        '<div class="lectblock"><div class="lectlabel ok">Advantages</div><ul>' + lectBullets(t.body.advantages) + '</ul></div>' +
        '<div class="lectblock"><div class="lectlabel bad">Disadvantages</div><ul>' + lectBullets(t.body.disadvantages) + '</ul></div>' +
        '</div>' +
        '<div class="lectblock"><div class="lectlabel">Impact</div><p>' + esc(t.body.impact || '') + '</p></div>' +
        '<div class="lectcallout">' + (t.quote && t.quote.text ? '<b>Quote:</b> “' + esc(t.quote.text) + '”' +
        (t.quote.who ? ' <span class="muted">— ' + esc(t.quote.who) + '</span>' : '') + '<br>' : '') +
        (t.fact ? '<b>Fact:</b> ' + esc(t.fact) + '<br>' : '') +
        '<b>Figure:</b> ' + esc(t.statistic || '') + '</div>'
      );
    }

    return (
      '<div class="lectblock"><div class="lectlabel">Future possibilities</div><p>' + esc(t.conclusion.future || '') + '</p></div>' +
      '<div class="lectblock"><div class="lectlabel">Challenges</div><ul>' + lectBullets(t.conclusion.challenges) + '</ul></div>' +
      ((t.conclusion.precautions || []).length ? '<div class="lectblock"><div class="lectlabel">Precautions to exercise</div><ul>' + lectBullets(t.conclusion.precautions) + '</ul></div>' : '') +
      // Who, what, when, where, why, how: quick answers to questions the board may ask.
      ((t.questions || []).length ? '<div class="lectblock"><div class="lectlabel">Key questions</div><ul>' + t.questions.map(function (q) {
        return '<li><b>' + esc(q.q || '') + '</b> ' + esc(q.a || '') + '</li>';
      }).join('') + '</ul></div>' : '') +
      '<div class="lectblock opinion"><div class="lectlabel">Your opinion — end here</div><p>' + esc(t.conclusion.opinion || '') + '</p></div>'
    );
  }

  function lecturePause() {
    var R = lectState().run;
    if (!R || R.done) return false;
    R.paused = !R.paused;
    // Resuming sets a new deadline from what was left when the clock stopped.
    if (!R.paused) R.deadline = Date.now() + R.remaining * 1000;
    paintLecture(false);
    return R.paused;
  }

  function lectEnterPhase(R, phase) {
    R.phase = phase;
    R.remaining = LECT_PHASES[phase].secs;
    R.deadline = Date.now() + R.remaining * 1000;
    paintLecture(true);
    cue('next');
  }

  function lectureNextPhase() {
    var L = lectState();
    var R = L.run;
    if (!R || R.done) return;
    if (R.phase >= LECT_PHASES.length - 1) {
      finishLecture('manual');
      return;
    }
    lectEnterPhase(R, R.phase + 1);
  }

  function lectTick() {
    var L = lectState();
    var R = L.run;
    if (!R || R.done || R.paused) return;
    R.remaining = Math.max(0, Math.ceil((R.deadline - Date.now()) / 1000));
    if (R.remaining === 0) {
      if (R.phase < LECT_PHASES.length - 1) {
        lectEnterPhase(R, R.phase + 1);
        toast('Time — now the ' + LECT_PHASES[R.phase].label.toLowerCase() + ' (' + LECT_PHASES[R.phase].secs + ' seconds)');
      } else {
        finishLecture('time');
      }
      return;
    }
    paintLecture(false);
  }

  function finishLecture(reason) {
    var L = lectState();
    var R = L.run;
    if (!R) return;
    stopLectTimer();
    cue('end');
    window.api.keepAwake(false);
    R.done = true;
    L.summary = {
      topic: R.topic.topic,
      topicRef: R.topic,
      reason: reason,
      spent: Date.now() - R.startedAt
    };
    L.mode = 'done';
    L.run = null;
    render();
  }

  function leaveLecture() {
    stopLectTimer();
    window.api.keepAwake(false);
    var L = lectState();
    L.run = null;
    L.mode = 'list';
    render();
  }

  function renderLectDone() {
    var L = lectState();
    var sm = L.summary || {};
    body(
      '<h1>Lecturette finished</h1>' +
      '<p class="lead">' + esc(sm.topic || 'Topic') + ' · ' + clock(sm.spent || 0) + ' on the clock ' +
      (sm.reason === 'time' ? '(all three phases ran out)' : '(finished early)') + '</p>' +
      '<div class="note">Score yourself honestly against the pattern. Did the <b>intro</b> say what the topic means and where it came from? ' +
      'Did the <b>body</b> give the present state, a parallel, both sides and one figure or quote? ' +
      'Did the <b>conclusion</b> end with a clear opinion?</div>' +
      '<div class="row" style="margin-top:20px">' +
      '<button class="btn primary" id="lectAnother">Back to topics</button>' +
      '<button class="btn" id="lectRepeat">Repeat this topic</button>' +
      '<button class="btn ghost" id="lectHome">Home</button>' +
      '</div>'
    );
    document.getElementById('lectAnother').addEventListener('click', function () { leaveLecture(); });
    document.getElementById('lectRepeat').addEventListener('click', function () {
      if (sm.topicRef) startLecture(sm.topicRef, null);
      else leaveLecture();
    });
    document.getElementById('lectHome').addEventListener('click', function () { goto('home'); });
  }

  /* --------------------------------------------------------------- bin */

  // A picture that came out wrong leaves the test but is not destroyed. The bin
  // shows it with the date it was removed, and offers restore or delete for good.
  function renderBin() {
    var bin = S.tatBin || [];
    var items = bin
      .map(function (b) {
        var src = b.saved || b.file;
        return (
          '<div class="bin-item" data-bin="' + esc(b.id) + '">' +
          (src
            ? '<img src="' + esc(fileUrl(src)) + '" alt="" loading="lazy" />'
            : '<div class="tat-thumb-ph">No preview saved</div>') +
          '<div class="bin-cap" title="' + esc(b.title) + '">' + esc(b.title) + '</div>' +
          '<div class="bin-cap">' +
          esc((b.removedAt || '').slice(0, 10)) +
          ' · ' +
          esc(b.kind === 'mine' ? 'your picture' : b.kind === 'classic' ? 'classic set' : 'library') +
          '</div>' +
          '<div class="bin-actions">' +
          '<button class="btn sm" data-restore="' + esc(b.id) + '">Restore</button>' +
          '<button class="btn sm danger" data-purge="' + esc(b.id) + '">Delete forever</button>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    body(
      '<h1>Bin</h1>' +
        '<p class="lead">Pictures you took out on the PPDT review screen. They stay out of both PPDT and TAT, and nothing is ' +
        'destroyed until you press <b>Delete forever</b> or <b>Empty the bin</b>. Restore puts a picture straight back into its source.</p>' +
        (bin.length
          ? '<div class="row" style="margin-bottom:14px">' +
            '<span class="chip">' + bin.length + ' picture' + (bin.length === 1 ? '' : 's') + '</span>' +
            '<button class="btn sm danger" id="emptyBin">Empty the bin</button>' +
            '<button class="btn sm ghost" id="binAdd">Open PPDT</button>' +
            '</div>' +
            '<div class="bin-grid">' + items + '</div>'
          : '<div class="empty">The bin is empty. A wrong picture can be taken out from the PPDT review screen, and it will wait here.</div>' +
            '<div class="row" style="margin-top:14px"><button class="btn primary" id="binAdd">Open PPDT</button></div>') +
        (S.tatGone
          ? '<h3 style="margin-top:24px">Deleted for good — ' + S.tatGone + '</h3>' +
            '<div class="card"><div class="small muted" style="margin-bottom:10px">Out of every TAT test, and still out after a restart. ' +
            'A bundled picture is never really lost from the app, so any of these can be undone.</div>' +
            '<ul style="list-style:none;margin:0;padding:0">' +
            (S.tatGoneItems || []).map(function (g) {
              return (
                '<li class="diag-row"><span>' + esc(g.title || g.id) + ' · ' + esc((g.at || '').slice(0, 10)) + '</span>' +
                '<button class="btn sm" data-resurrect="' + esc(g.id) + '">Undo</button></li>'
              );
            }).join('') +
            '</ul>' +
            '<div class="row" style="margin-top:12px"><button class="btn sm" id="resetGone">Bring them all back</button></div></div>'
          : '')
    );

    Array.prototype.forEach.call(appEl.querySelectorAll('[data-restore]'), function (b) {
      b.addEventListener('click', function () {
        restorePicture(b.getAttribute('data-restore'));
      });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-purge]'), function (b) {
      b.addEventListener('click', function () {
        purgePicture(b.getAttribute('data-purge'));
      });
    });

    var empty = document.getElementById('emptyBin');
    if (empty) {
      empty.addEventListener('click', function () {
        var n = (S.tatBin || []).length;
        if (!n) return;
        if (!window.confirm('Delete ' + n + ' picture' + (n === 1 ? '' : 's') + ' for good? This cannot be undone.')) return;
        window.api.tatEmptyBin().then(function () {
          S.tatBin = [];
          refreshTatSources();
          toast('Bin emptied');
          render();
        });
      });
    }
    var add = document.getElementById('binAdd');
    if (add) add.addEventListener('click', function () { goto('ppdt'); });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-resurrect]'), function (b) {
      b.addEventListener('click', function () {
        resurrectPicture(b.getAttribute('data-resurrect'));
      });
    });
    var reset = document.getElementById('resetGone');
    if (reset) {
      reset.addEventListener('click', function () {
        window.api.tatResetGone().then(function () {
          S.tatGone = 0;
          S.tatGoneItems = [];
          return refreshTatSources();
        }).then(function () {
          toast('Every deleted picture is back in the test');
          render();
        });
      });
    }
  }

  function resurrectPicture(id) {
    return window.api.tatResurrect(id).then(function () {
      return refreshTatSources();
    }).then(function () {
      toast('Picture back in the test');
      render();
    });
  }

  function refreshTatSources() {
    return Promise.all([
      window.api.tatLibrary(),
      window.api.tatClassic(),
      window.api.listTatImages(),
      window.api.tatBin(),
      window.api.tatGoneList(),
      window.api.ppdtList ? window.api.ppdtList() : []
    ]).then(function (res) {
      S.tatLibrary = res[0] || [];
      S.tatClassic = res[1] || [];
      S.tatImages = res[2] || [];
      S.tatBin = res[3] || [];
      S.tatGoneItems = res[4] || [];
      S.tatGone = S.tatGoneItems.length;
      S.ppdt = res[5] || [];
    });
  }

  function dropPicture(payload) {
    return window.api.tatRemove(payload).then(function (res) {
      if (res && res.bin) S.tatBin = res.bin;
      return refreshTatSources().then(function () {
        toast('Moved to the bin — restore it any time');
        render();
      });
    });
  }

  function restorePicture(id) {
    return window.api.tatRestore(id).then(function (res) {
      if (res && res.bin) S.tatBin = res.bin;
      return refreshTatSources().then(function () {
        toast('Picture restored');
        render();
      });
    });
  }

  function purgePicture(id) {
    return window.api.tatPurge(id).then(function (res) {
      if (res && res.bin) S.tatBin = res.bin;
      return refreshTatSources().then(function () {
        toast('Deleted for good');
        render();
      });
    });
  }

  /* ------------------------------------------------------- add material */

  function pickCard(src, title, payload, sub) {
    return (
      '<div class="pick">' +
      (src ? '<img src="' + esc(fileUrl(src)) + '" alt="" loading="lazy" />' : '<div class="tat-thumb-ph">No picture</div>') +
      '<button class="pick-rm" title="Move to the bin" data-drop="' + esc(JSON.stringify(payload)) + '">×</button>' +
      '<div class="pick-cap" title="' + esc(title) + '">' + esc(title) + '</div>' +
      (sub ? '<div class="pick-cap">' + esc(sub) + '</div>' : '') +
      '</div>'
    );
  }

  function importCard(kind, title, help, count) {
    return '<h2>' + esc(title) + '</h2><div class="card"><p class="small muted" style="margin-top:0">' + help + '</p>' +
      '<div class="row"><input data-import="' + kind + '" type="file"' + (onPhone() ? '' : ' accept=".xlsx,.txt"') + ' aria-label="' + esc(title) + ' Excel file" />' +
      '<span class="chip">' + esc(count) + '</span></div><div class="note import-out" id="importOut-' + kind + '" hidden></div></div>';
  }

  function renderAdd() {
    var mine = (S.tatImages || []).length;
    var sets = function (k) { return customSets(k).reduce(function (n, x) { return n + x.items.length; }, 0); };
    body(
      '<h1>Add material</h1>' +
      '<h2>PPDT and TAT pictures</h2>' +
      '<div class="card"><p class="small muted" style="margin-top:0">Pictures you upload join both tests, alongside the ' + (S.ppdt || []).length + ' built in. A wrong picture can be taken out from the PPDT review screen, and brought back from the Bin.</p>' +
      '<div class="row"><button class="btn primary" id="addTatPics">Upload for both…</button>' +
      '<button class="btn" id="addPicsTat">Upload for TAT only…</button>' +
      '<button class="btn" id="addPicsPpdt">Upload for PPDT only…</button>' +
      '<span class="chip">' + mine + ' uploaded</span>' +
      (mine ? '<button class="btn sm ghost" id="clearPics">Remove uploaded</button>' : '') + '</div><div class="note import-out" id="importOut-pics" hidden></div>' +
      '<p class="small muted">You can also add pictures from inside the TAT and PPDT screens; those make a set of their own.</p></div>' +
      '<h2>How to turn a PDF list into Excel</h2>' +
      '<div class="card pdf-guide"><ol class="small">' +
      '<li><b>Easiest, no Excel needed:</b> open the PDF, select the list of words (or situations, or topics) and copy it. Paste it into Notepad (PC) or any notes app, ' +
      'one item per line, and save it as a <b>.txt</b> file. Import that file below — the app takes .txt files too.</li>' +
      '<li><b>With Microsoft Word (PC):</b> in Word choose File → Open and pick the PDF; Word turns it into text. Copy the list and paste it into Excel, column A.</li>' +
      '<li><b>With Excel 365 (PC):</b> Data → Get Data → From File → From PDF, pick the table, and Load.</li>' +
      '<li><b>On a phone:</b> open the PDF, long-press and copy the list, paste it into the free WPS Office or Microsoft Excel app (column A), and save as .xlsx.</li>' +
      '<li>Put a heading in the first cell: <b>Word</b> for WAT, <b>Situation</b> for SRT, <b>Topic</b> for lecture topics. Remove page numbers and blank lines, then save as <b>.xlsx</b>.</li>' +
      '<li>Import it below (or from the WAT screen). Each file becomes a separate set marked <b>mine</b>; WAT words get their meanings automatically.</li>' +
      '</ol></div>' +
      importCard('wat', 'WAT words', 'A column headed <b>Word</b> or <b>WAT</b>, or a .txt file with one word per line. Other columns are ignored.', sets('wat') + ' added') +
      importCard('srt', 'SRT situations', 'A column headed <b>Situation</b>, <b>SRT</b> or <b>Question</b>.', sets('srt') + ' added') +
      importCard('lect', 'Lecture topics', 'A column headed <b>Topic</b>, and <b>Category</b> if you have one. Repeats are found even when worded a little differently.', (S.config.lectOwn || []).length + ' added') +
      masterCardHtml()
    );
    wireMasterCard();
    document.getElementById('addTatPics').addEventListener('click', function () {
      window.api.pickTatImages().then(function (list) {
        S.tatImages = list || [];
        return window.api.tatLastPick();
      }).then(function (r) {
        S.importMsg = { kind: 'pics', text: r.added + ' new pictures added. ' + r.duplicates + ' duplicates skipped: the same picture is already in the app.' };
        renderAdd();
      });
    });
    document.getElementById('addPicsTat').addEventListener('click', function () { uploadPicturesFor('tat'); });
    document.getElementById('addPicsPpdt').addEventListener('click', function () { uploadPicturesFor('ppdt'); });
    var clearPics = document.getElementById('clearPics');
    if (clearPics) {
      clearPics.addEventListener('click', function () {
        window.api.clearTatImages().then(function () { S.tatImages = []; renderAdd(); });
      });
    }
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-import]'), function (input) {
      var kind = input.getAttribute('data-import');
      input.addEventListener('change', function (e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        var done = function (msg) {
          S.importMsg = { kind: kind, text: msg };
          renderAdd();
        };
        importFile(file, kind).then(done, function (err) {
          done('Could not load that file: ' + ((err && err.message) || 'unknown error'));
        });
      });
    });
    if (S.importMsg) {
      var impOut = document.getElementById('importOut-' + S.importMsg.kind);
      impOut.textContent = S.importMsg.text;
      impOut.hidden = false;
      S.importMsg = null;
    }
  }

  /* ------------------------------------------------- master copy: publish */

  // The PC with a GitHub key is the master: its own WAT and SRT sets (the
  // "(mine)" ones above) go to every phone that presses Refresh content.
  function masterPack() {
    var pick = function (test) {
      return ((S.config.custom && S.config.custom[test]) || []).map(function (c) {
        return {
          id: String(c.id),
          name: String(c.name || 'Set').slice(0, 80),
          items: (c.items || []).map(function (i) { return String(i).trim().slice(0, 600); }).filter(Boolean).slice(0, 500)
        };
      }).filter(function (c) { return c.items.length; });
    };
    var lect = (S.config.lectOwn || []).map(function (o) {
      return { id: String(o.id), topic: String(o.topic || '').trim().slice(0, 200), category: String(o.category || '').slice(0, 60) };
    }).filter(function (o) { return o.topic; }).slice(0, 500);
    var bulletin = (S.config.masterBulletin || []).map(function (b) {
      return { text: String(b.text || '').slice(0, 280), at: String(b.at || '').slice(0, 10) };
    }).filter(function (b) { return b.text; }).slice(0, 20);
    var d = S.config.masterDonate || {};
    var donate = { qr: /^data:image\//.test(d.qr || '') ? d.qr : '', upi: String(d.upi || '').slice(0, 80), note: String(d.note || '').slice(0, 160) };
    // Practice links for Discover (phones check them again before showing).
    var links = discCleanLinks(S.config.masterLinks).map(function (l) { return { title: l.title, url: l.url, kind: l.kind }; });
    return { format: 1, wat: pick('wat'), srt: pick('srt'), lect: lect, bulletin: bulletin, donate: donate, inboxRepo: inboxRepo(), links: links };
  }

  function masterCardHtml() {
    if (onPhone() || !window.api.contentPublish || !S.isMaster) return '';
    var pk = masterPack();
    if (S.ownerSt === undefined) {
      S.ownerSt = null;
      window.api.ownerStatus().then(function (st) { S.ownerSt = st || {}; if (S.view === 'add') renderAdd(); });
    }
    var has = S.ownerSt ? S.ownerSt.hasMaster !== false : !!S.config.masterTokenSet;
    var last = S.config.masterPublished;
    return '<h2>Master copy: send to every phone</h2>' +
      '<div class="card"><p class="small muted" style="margin-top:0">Your own WAT and SRT sets (the ones marked <b>mine</b>) are published from this PC. ' +
      'Every phone gets them when someone presses <b>Refresh content</b> on its WAT or SRT screen. TAT pictures are not sent: the app\'s GitHub is public, and TAT pictures are copyrighted.</p>' +
      '<div class="field"><label>GitHub key<br><span class="small muted">' + (has ? 'Saved on this PC only' : 'Needed once, to publish') + '</span></label>' +
      '<div class="ctl"><input type="password" id="masterTok" autocomplete="off" placeholder="' + (has ? '•••••••• (saved)' : 'github_pat_…') + '" style="min-width:260px">' +
      ' <button class="btn sm" id="masterTokSave">Save key</button>' + (has ? ' <button class="btn sm ghost" id="masterTokClear">Remove key</button>' : '') + '</div></div>' +
      '<div class="row" style="align-items:center">' +
      '<button class="btn primary" id="masterPublish"' + (has ? '' : ' disabled') + '>Publish to all phones</button>' +
      '<span class="small muted">Will send ' + pk.wat.length + ' WAT and ' + pk.srt.length + ' SRT sets.' +
      (last ? ' Last published: v' + esc(last.version) + ', ' + esc(new Date(last.published).toLocaleString('en-IN')) + '.' : '') + '</span></div>' +
      '<div class="note import-out" id="masterOut" hidden></div></div>';
  }

  function wireMasterCard() {
    var save = document.getElementById('masterTokSave');
    if (!save) return;
    var out = document.getElementById('masterOut');
    var say = function (t) { out.textContent = t; out.hidden = false; };
    save.addEventListener('click', function () {
      var v = document.getElementById('masterTok').value.trim();
      if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(v)) { say('That does not look like a GitHub key. It starts with github_pat_ and has no spaces.'); return; }
      window.api.ownerSetSecret('masterToken', v).then(function (r) {
        if (r && r.ok) { S.ownerSt = r; toast('GitHub key saved on this PC.'); } else say(r && r.error === 'locked' ? 'Your keys are locked: unlock them on the Owner desk (☰ menu) first.' : 'Could not save the key.');
        renderAdd();
      });
    });
    var clr = document.getElementById('masterTokClear');
    if (clr) clr.addEventListener('click', function () {
      window.api.ownerSetSecret('masterToken', '').then(function (r) { if (r && r.ok) S.ownerSt = r; renderAdd(); });
    });
    var pub = document.getElementById('masterPublish');
    pub.addEventListener('click', function () {
      if (!S.config.onlineEnabled) { say('Turn on Online lookup in Settings first.'); return; }
      var pk = masterPack();
      if (!pk.wat.length && !pk.srt.length && !pk.bulletin.length && !pk.donate.qr && !pk.links.length) { say('There is nothing to send yet. Import WAT words or SRT situations above, or write a notice on the Owner desk.'); return; }
      pub.disabled = true;
      pub.textContent = 'Publishing…';
      window.api.contentPublish(pk).then(function (r) {
        pub.disabled = false;
        pub.textContent = 'Publish to all phones';
        if (!r || !r.ok) {
          say(r && r.error === 'bad-token' ? 'GitHub refused the key. Make a new one with Contents: Read and write on SSB-Prep-Trainer, and save it again.'
            : r && r.error === 'no-token' ? 'Save the GitHub key first.'
            : r && r.error === 'locked' ? 'Your keys are locked: unlock them on the Owner desk (☰ menu) first.'
            : r && r.error === 'offline' ? 'Turn on Online lookup in Settings first.'
            : 'Could not publish: ' + ((r && (r.detail || r.error)) || 'unknown') + '.');
          return;
        }
        var mark = { version: r.version, published: r.published };
        S.config.masterPublished = mark;
        window.api.setConfig({ masterPublished: mark });
        say('Published v' + r.version + ': ' + pk.wat.length + ' WAT and ' + pk.srt.length + ' SRT sets and ' + pk.lect.length + ' lecture topics. Phones get them with Refresh content (it can take a minute).');
      });
    });
  }

  function validWords(text) {
    var seen = {};
    var out = [];
    String(text || '')
      .split(/\r?\n/)
      .forEach(function (line) {
        var w = line.trim();
        if (!/^[A-Za-z][A-Za-z' -]{0,24}$/.test(w)) return;
        var key = w.toLowerCase();
        if (seen[key]) return;
        seen[key] = 1;
        out.push(w);
      });
    return out;
  }

  /* ------------------------------------------------------- news examples */

  // Headlines used for the sixth WAT example. Loaded once at boot, kept for
  // three months by the main process, and never required: without it WAT simply
  // shows the five hand-written sentences.
  function loadNewsIndex(force) {
    if (S.newsLoading) return;
    S.newsLoading = true;
    window.api
      .newsIndex({ force: !!force })
      .then(function (res) {
        S.newsIndex = res && res.ok ? res : { ok: false };
      })
      .catch(function () {
        S.newsIndex = { ok: false };
      })
      .then(function () {
        S.newsLoading = false;
      });
  }

  function newsExampleFor(word) {
    var items = S.newsIndex && S.newsIndex.items;
    if (!items || !items.length) return null;
    var w = String(word || '').toLowerCase().trim();
    if (w.length < 4) return null;
    var stem = w.replace(/(ing|ed|es|s)$/, '') || w;
    if (stem.length < 3) stem = w;
    var safe = stem.replace(/[^a-z]/g, '');
    if (!safe) return null;
    var re = new RegExp('\\b' + safe, 'i');
    for (var i = 0; i < items.length; i++) {
      if (re.test(items[i].text || '')) return items[i];
    }
    return null;
  }

  /* ------------------------------------------------------- library view */

  function libState() {
    if (!S.lib) {
      S.lib = {
        info: null,
        tab: 'all',
        query: '',
        items: [],
        offset: 0,
        limit: 60,
        hasMore: false,
        busy: false,
        started: false,
        open: {},
        connectors: null,
        online: null,
        theme: 'duty',
        fetching: false,
        fetched: null
      };
    }
    return S.lib;
  }

  function cap(p) {
    var s = String(p || '');
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  }

  function libFetchError(r) {
    if (!r) return 'Nothing came back.';
    if (r.error === 'offline') return 'Turn on online lookup first.';
    if (r.error === 'network') return 'Could not reach the dictionary. Check your connection.' + (r.detail ? ' (' + r.detail + ')' : '');
    if (r.error === 'no-definition') return 'The online dictionary had no meaning for that word.';
    if (r.error === 'bad-word') return 'That word cannot be looked up.';
    return 'Lookup failed (' + (r.error || 'unknown') + ').';
  }

  function libStatHtml(L) {
    var info = L.info;
    if (!info) return '<div class="empty">Reading the word library…</div>';
    return (
      '<div class="stat">' +
      '<div class="box"><div class="num">' + info.words.toLocaleString() + '</div><div class="lbl">words in library</div></div>' +
      '<div class="box"><div class="num">' + info.withDefinitions.toLocaleString() + '</div><div class="lbl">with meanings</div></div>' +
      '<div class="box"><div class="num">' + info.positive.toLocaleString() + '</div><div class="lbl">positive words</div></div>' +
      '<div class="box"><div class="num">' + info.negative.toLocaleString() + '</div><div class="lbl">negative words</div></div>' +
      '</div>'
    );
  }

  function libTabsHtml(L) {
    return [
      ['all', 'All words'],
      ['positive', 'Positive'],
      ['negative', 'Negative'],
      ['connectors', 'Action verbs']
    ]
      .map(function (t) {
        return (
          '<button class="navlink' + (L.tab === t[0] ? ' active' : '') + '" data-libt="' + t[0] + '">' + t[1] + '</button>'
        );
      })
      .join('');
  }

  function libRowHtml(it) {
    var L = libState();
    var open = L.open[it.word];
    var badge;
    if (it.sentiment > 0) badge = '<span class="chip ok">positive +' + it.sentiment + '</span>';
    else if (it.sentiment < 0) badge = '<span class="chip bad">negative ' + it.sentiment + '</span>';
    else if (it.senseCount) badge = '<span class="chip">' + it.senseCount + ' meaning' + (it.senseCount === 1 ? '' : 's') + '</span>';
    else badge = '<span class="chip warn">no offline meaning</span>';

    var defs = '';
    if (open === 'loading') {
      defs = '<div class="defs muted small">Looking up…</div>';
    } else if (Array.isArray(open) && open.length) {
      defs =
        '<div class="defs">' +
        open
          .map(function (s) {
            return '<div class="def"><span class="pos">' + esc(cap(s.pos)) + '</span>' + esc(s.def) + '</div>';
          })
          .join('') +
        (open.remote ? '<div class="muted small" style="margin-top:6px">fetched from the internet</div>' : '') +
        '</div>';
    } else if (open === 'none') {
      defs =
        '<div class="defs muted small">No meaning stored offline for this word.' +
        (L.online && L.online.enabled ? ' The online lookup found nothing for it either.' : ' Turn on <b>online lookup</b> below to fetch one.') +
        '</div>';
    }

    return (
      '<div class="wordrow' + (open ? ' open' : '') + '">' +
      '<div class="whead">' +
      '<div class="wleft">' +
      '<div class="wtop"><b class="w">' + esc(it.word) + '</b>' +
      (it.pos ? '<span class="chip">' + esc(cap(it.pos)) + '</span>' : '') +
      badge +
      '</div>' +
      (it.preview ? '<div class="muted small wprev">' + esc(it.preview) + '</div>' : '') +
      '</div>' +
      '<button class="btn sm' + (open ? ' ghost' : '') + '" data-meaning="' + esc(it.word) + '">' +
      (open ? 'Hide' : 'Meaning') +
      '</button>' +
      '</div>' +
      defs +
      '</div>'
    );
  }

  function onlinePanelHtml(L) {
    var on = !!(L.online && L.online.enabled);
    var extra = '';
    if (on) {
      var result = '';
      if (L.fetching) {
        result = '<div class="muted small">Fetching…</div>';
      } else if (L.fetched) {
        result = L.fetched.ok
          ? '<div class="muted small">' + L.fetched.words.length + ' words fetched for “' + esc(L.fetched.theme) + '”.</div>' +
            '<div class="words">' +
            L.fetched.words
              .map(function (w) {
                return '<span class="wchip">' + esc(w) + '</span>';
              })
              .join('') +
            '</div>' +
            '<div class="row" style="margin-top:12px"><button class="btn primary sm" id="libSaveSet">Save as a new WAT practice set</button></div>'
          : '<div class="muted small">' + esc(libFetchError(L.fetched)) + '</div>';
      }
      extra =
        '<div class="card onlinecard">' +
        '<div class="field"><label>Theme for a new word list<br><span class="small muted">for example: duty, courage, teamwork, discipline, sacrifice</span></label>' +
        '<div class="ctl"><input id="libTheme" type="text" value="' + esc(L.theme) + '" />' +
        '<button class="btn" id="libFetch">Fetch 60 words</button></div></div>' +
        result +
        '<div class="note plain"><b>SRT and TAT:</b> no free public service publishes situation lists or picture sets through an API, ' +
        'and the app will not scrape other people’s practice material. Use <b>TAT → Add pictures…</b> for your own pictures, or paste ' +
        'your own situations in <b>Settings</b>. These buttons open a search so you can find sources yourself:</div>' +
        '<div class="row" style="margin-top:10px">' +
        '<button class="btn sm ghost" data-external="https://www.google.com/search?q=SSB+SRT+situation+reaction+test+practice+60+situations">Find SRT sets</button>' +
        '<button class="btn sm ghost" data-external="https://www.google.com/search?q=SSB+TAT+pictures+practice+set">Find TAT pictures</button>' +
        '</div>' +
        '</div>';
    }

    return (
      '<h2>Extra words from the internet</h2>' +
      '<div class="note">Optional, and off by default — everything above works with no connection. When it is on, the app asks a free ' +
      'public dictionary (Datamuse) for word meanings and new word lists. <b>No account, no key, no subscription.</b> The page itself stays ' +
      'locked to offline; lookups run in the background.</div>' +
      '<div class="row" style="margin:14px 0">' +
      '<button class="btn ' + (on ? '' : 'primary') + '" id="libOnline">' + (on ? 'Turn online lookup off' : 'Turn online lookup on') + '</button>' +
      '<span class="chip ' + (on ? 'ok' : '') + '">' + (on ? 'online lookup on' : 'offline only') + '</span>' +
      '</div>' +
      extra
    );
  }

  function paintList() {
    var host = document.getElementById('libList');
    if (!host) return;
    var L = libState();
    if (L.tab === 'connectors') {
      var C = L.connectors;
      if (!C) {
        host.innerHTML = '<div class="empty">' + (L.busy ? 'Reading the verb list…' : 'No verb list found.') + '</div>';
        return;
      }
      host.innerHTML =
        (C.note ? '<p class="lead small">' + esc(C.note) + '</p>' : '') +
        (C.groups || [])
          .map(function (g) {
            return (
              '<div class="conn-group">' +
              '<h3 class="conn-head">' + esc(g.label) + '</h3>' +
              '<p class="small muted" style="margin:0 0 8px">' + esc(g.hint) + '</p>' +
              (g.items || []).map(libRowHtml).join('') +
              '</div>'
            );
          })
          .join('') +
        (C.source ? '<p class="small muted" style="margin-top:16px">' + esc(C.source) + '</p>' : '');
      Array.prototype.forEach.call(host.querySelectorAll('[data-meaning]'), function (b) {
        b.addEventListener('click', function () {
          toggleMeaning(b.getAttribute('data-meaning'));
        });
      });
      return;
    }
    if (!L.items.length) {
      host.innerHTML = '<div class="empty">' + (L.busy ? 'Reading the library…' : 'No words match that search.') + '</div>';
    } else {
      host.innerHTML =
        L.items.map(libRowHtml).join('') +
        (L.hasMore ? '<div class="row" style="margin:14px 0"><button class="btn" id="libMore">Load more</button></div>' : '');
    }
    Array.prototype.forEach.call(host.querySelectorAll('[data-meaning]'), function (b) {
      b.addEventListener('click', function () {
        toggleMeaning(b.getAttribute('data-meaning'));
      });
    });
    var more = document.getElementById('libMore');
    if (more)
      more.addEventListener('click', function () {
        loadLib(false);
      });
  }

  function loadLib(reset) {
    var L = libState();
    if (L.tab === 'connectors') {
      if (L.connectors) {
        paintList();
        return;
      }
      L.busy = true;
      window.api.connectors().then(function (res) {
        L.connectors = res || { groups: [] };
        L.busy = false;
        paintList();
      });
      return;
    }
    if (L.busy) return;
    L.busy = true;
    if (reset) {
      L.offset = 0;
      L.items = [];
      L.hasMore = false;
    }
    var req =
      L.tab === 'positive' || L.tab === 'negative'
        ? window.api.dictSentiment({ type: L.tab, offset: L.offset, limit: L.limit })
        : window.api.dictSearch({ query: L.query, offset: L.offset, limit: L.limit });

    req
      .then(function (res) {
        var incoming = (res && res.items) || [];
        L.items = reset ? incoming : L.items.concat(incoming);
        L.hasMore = !!(res && res.hasMore);
        L.offset = L.items.length;
        L.busy = false;
        paintList();
      })
      .catch(function () {
        L.busy = false;
        paintList();
        toast('Could not read the word library.');
      });
  }

  function toggleMeaning(word) {
    var L = libState();
    if (L.open[word]) {
      delete L.open[word];
      paintList();
      return;
    }
    L.open[word] = 'loading';
    paintList();

    window.api.dictGet(word).then(function (res) {
      if (res && res.ok && res.entry.senses && res.entry.senses.length) {
        L.open[word] = res.entry.senses;
        paintList();
        return;
      }
      if (L.online && L.online.enabled) {
        return window.api.onlineMeaning(word).then(function (o) {
          if (o && o.ok) {
            var senses = o.senses.map(function (s) {
              return { pos: s.pos, def: s.def };
            });
            senses.remote = true;
            L.open[word] = senses;
          } else {
            L.open[word] = 'none';
            toast(libFetchError(o));
          }
          paintList();
        });
      }
      L.open[word] = 'none';
      paintList();
    });
  }

  function wireLibrary() {
    var L = libState();

    Array.prototype.forEach.call(appEl.querySelectorAll('[data-libt]'), function (b) {
      b.addEventListener('click', function () {
        L.tab = b.getAttribute('data-libt');
        L.open = {};
        L.started = true;
        renderLibrary();
        // Switching tabs has to actually load that tab's words - renderLibrary
        // only fetches on the first visit, so ask for the new list here.
        loadLib(true);
      });
    });

    var q = document.getElementById('libQ');
    if (q) {
      var timer = null;
      q.addEventListener('input', function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () {
          L.query = q.value.trim();
          L.open = {};
          loadLib(true);
        }, 250);
      });
      q.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          if (timer) clearTimeout(timer);
          L.query = q.value.trim();
          L.open = {};
          loadLib(true);
        }
      });
    }

    var rnd = document.getElementById('libRandom');
    if (rnd)
      rnd.addEventListener('click', function () {
        window.api.dictRandom({ count: 10, filter: L.tab === 'all' ? 'all' : L.tab }).then(function (res) {
          L.items = (res && res.items) || [];
          L.hasMore = false;
          L.offset = L.items.length;
          paintList();
          toast('10 random words');
        });
      });

    var onlineBtn = document.getElementById('libOnline');
    if (onlineBtn)
      onlineBtn.addEventListener('click', function () {
        var next = !(L.online && L.online.enabled);
        window.api.setConfig({ onlineEnabled: next }).then(function () {
          L.online = { enabled: next };
          S.config.onlineEnabled = next;
          toast(next ? 'Online lookup is on' : 'Online lookup is off');
          renderLibrary();
        });
      });

    var fetchBtn = document.getElementById('libFetch');
    if (fetchBtn)
      fetchBtn.addEventListener('click', function () {
        var themeEl = document.getElementById('libTheme');
        L.theme = (themeEl && themeEl.value.trim()) || 'duty';
        L.fetching = true;
        L.fetched = null;
        renderLibrary();
        window.api.onlineWords({ theme: L.theme, count: 60 }).then(function (res) {
          L.fetching = false;
          L.fetched =
            res && res.ok
              ? { ok: true, theme: res.theme, words: res.words }
              : { ok: false, error: (res && res.error) || 'network', detail: res && res.detail };
          renderLibrary();
        });
      });

    var saveBtn = document.getElementById('libSaveSet');
    if (saveBtn)
      saveBtn.addEventListener('click', function () {
        if (!L.fetched || !L.fetched.ok || !L.fetched.words.length) return;
        S.config.custom = S.config.custom || { tat: [], wat: [], srt: [] };
        S.config.custom.wat = S.config.custom.wat || [];
        S.config.custom.wat.push({
          id: 'online-wat-' + Date.now(),
          name: 'Online: ' + L.fetched.theme,
          items: L.fetched.words.slice(0, 60)
        });
        window.api.setConfig({ custom: S.config.custom });
        toast('Saved as a WAT set — find it on the Home screen');
      });
  }

  function renderLibrary() {
    var L = libState();
    body(
      '<h1>Word library</h1>' +
        '<p class="lead">A dictionary built into the app for word practice. Search any word and open its meaning, ' +
        'or browse the positive and negative lists.</p>' +
        libStatHtml(L) +
        '<div class="tabs">' + libTabsHtml(L) + '</div>' +
        '<div class="libsearch">' +
        '<input id="libQ" type="text" value="' + esc(L.query) + '" placeholder="Search ' +
        (L.info ? L.info.words.toLocaleString() : '') +
        ' words…" />' +
        '<button class="btn sm" id="libRandom">Random 10</button>' +
        '</div>' +
        '<div id="libList" class="liblist"></div>' +
        onlinePanelHtml(L) +
        '<p class="muted small" style="margin-top:22px">Definitions from <b>WordNet 3.1</b> (Princeton University) · ' +
        'positive / negative ratings from <b>AFINN-165</b> · full notices ship in <b>NOTICE.txt</b>.</p>'
    );

    wireLibrary();
    paintList();

    if (!L.info) {
      window.api.dictInfo().then(function (info) {
        L.info = info;
        if (S.view === 'library') renderLibrary();
      });
    }
    if (!L.online) {
      window.api.onlineStatus().then(function (st) {
        L.online = { enabled: !!(st && st.enabled) };
        if (S.view === 'library') renderLibrary();
      });
    }
    if (!L.started) {
      L.started = true;
      loadLib(true);
    }
  }

  /* ------------------------------------------------------- history view */

  function renderHistory() {
    if (!S.attempts.length) {
      body(
        '<h1>History</h1>' +
          '<div class="empty">No attempts saved yet. Finish a TAT, WAT or SRT set and it will appear here.</div>' +
          '<div class="row" style="margin-top:18px"><button class="btn primary" id="startBtn">Start practising</button></div>'
      );
      document.getElementById('startBtn').addEventListener('click', function () { goto('home'); });
      return;
    }

    var html = S.attempts
      .map(function (a) {
        var open = S.openAttempt === a.id;
        var m = META[a.test] || { code: a.test.toUpperCase() };
        var bodyHtml = '';
        if (open) {
          var detail = a.test === 'wat'
            ? '<div class="model-list" style="margin-top:12px">' + a.items.map(function (it) { return modelSentencesHtml(it.prompt); }).join('') + '</div>'
            : a.test === 'tat'
              ? '<div class="tat-gallery" style="margin-top:12px">' + tatGalleryHtml(a.items) + '</div>'
              : '<div style="margin-top:12px">' +
              a.items
                .map(function (it, i) {
                  var ans = String(it.response || '').trim();
                  var blank = a.test === 'srt' ? 'written in your practice copy' : 'left blank';
                  return (
                    '<div class="qa"><div class="n">' + (i + 1) + '</div>' +
                    '<div class="q">' + esc(it.prompt) + '</div>' +
                    '<div class="a' + (ans ? '' : ' blank') + '">' + (ans ? esc(ans) : blank) + '</div></div>'
                  );
                })
                .join('') +
              '</div>';
          bodyHtml =
            detail +
            '<div class="row" style="margin-top:12px">' +
            '<button class="btn sm" data-export="' + esc(a.id) + '">Export .txt</button>' +
            '<button class="btn sm danger" data-del="' + esc(a.id) + '">Delete</button></div>';
        }
        return (
          '<div class="attempt">' +
          '<div class="head">' +
          '<h3>' + m.code + ' · ' + esc(a.setName) + '</h3>' +
          '<span class="chip">' + fmtDate(a.startedAt) + '</span>' +
          '<span class="chip">' + clock(a.durationMs) + '</span>' +
          '<span class="chip ok">' +
          (a.test === 'wat'
            ? practised(a) + ' words · model sentences'
            : a.test === 'tat'
              ? practised(a) + ' slides · written in copy'
              : a.answered + '/' + a.total + ' answered') +
          '</span>' +
          '<span class="spacer" style="margin-left:auto"></span>' +
          '<button class="btn sm ghost" data-open="' + esc(a.id) + '">' + (open ? 'Hide' : 'View answers') + '</button>' +
          '</div>' +
          bodyHtml +
          '</div>'
        );
      })
      .join('');

    body(
      '<h1>History</h1>' +
        '<p class="lead">Every finished attempt, stored on this ' + (onPhone() ? 'phone' : 'computer') + ' only. ' + S.attempts.length + ' attempt(s).</p>' +
        '<div class="row" style="margin-bottom:16px"><button class="btn danger sm" id="clearAll">Clear all history</button></div>' +
        html
    );

    Array.prototype.forEach.call(appEl.querySelectorAll('[data-open]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-open');
        S.openAttempt = S.openAttempt === id ? null : id;
        renderHistory();
      });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-del]'), function (b) {
      b.addEventListener('click', function () {
        window.api.deleteAttempt(b.getAttribute('data-del')).then(function (list) {
          S.attempts = list || [];
          renderHistory();
        });
      });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-export]'), function (b) {
      b.addEventListener('click', function () {
        var a = S.attempts.filter(function (x) { return x.id === b.getAttribute('data-export'); })[0];
        if (!a) return;
        window.api
          .exportText({ defaultName: 'SSB-' + a.test.toUpperCase() + '-' + a.setName.replace(/\s+/g, '-') + '.txt', text: attemptToText(a) })
          .then(function (res) {
            if (res && res.saved) toast(res.path === 'clipboard' ? 'Copied — paste it into any app' : 'Saved to ' + res.path);
          });
      });
    });
    var clr = document.getElementById('clearAll');
    if (clr) {
      clr.addEventListener('click', function () {
        window.api.clearAttempts().then(function () {
          S.attempts = [];
          renderHistory();
        });
      });
    }
    wireMySentences();
  }

  /* ------------------------------------------------------ settings view */

  function numField(label, sub, key, min, max, suffix) {
    return (
      '<div class="field"><label>' + label + '<br><span class="small muted">' + sub + '</span></label>' +
      '<div class="ctl"><input type="number" data-num="' + key + '" min="' + min + '" max="' + max + '" value="' +
      S.config[key] + '" /><span class="muted small">' + suffix + '</span></div></div>'
    );
  }

  function toggleField(label, sub, key) {
    return (
      '<div class="field"><label>' + label + '<br><span class="small muted">' + sub + '</span></label>' +
      '<div class="ctl"><button class="toggle' + (S.config[key] ? ' on' : '') + '" data-toggle="' + key + '"></button></div></div>'
    );
  }

  function renderSettings() {
    var custom = S.config.custom || { tat: [], wat: [], srt: [] };
    var mine = ['tat', 'wat', 'srt']
      .map(function (t) {
        var list = (custom[t] || []);
        if (!list.length) return '';
        return (
          '<div class="field"><label>' + META[t].code + ' custom sets<br><span class="small muted">' +
          list.map(function (s) { return esc(s.name) + ' (' + s.items.length + ')'; }).join(', ') +
          '</span></label><div class="ctl"><button class="btn sm ghost" data-clearcustom="' + t + '">Remove all</button></div></div>'
        );
      })
      .join('');

    body(        '<h1>Settings</h1>' +
        '<p class="lead">Adjust the timings to match your board or coaching guidance, choose a theme and set up AI writing.</p>' +

        '<h2>Appearance</h2>' +
        '<div class="card">' +
        '<div class="field"><label>Theme<br><span class="small muted">' +
        'Navy and gold match the logo. ' +
        'Same layout, same type, same motion — only the colours change.</span></label>' +
        '<div class="ctl">' +
        '<button class="btn sm' + (S.config.theme !== 'alpine' && (S.config.palette || 'navy') === 'navy' ? ' primary' : '') + '" id="themeMist">Navy and gold</button>' +
        '<button class="btn sm' + (S.config.theme !== 'alpine' && S.config.palette === 'crimson' ? ' primary' : '') + '" id="themeCrimson">Crimson</button>' +
          '<button class="btn sm' + (S.config.theme !== 'alpine' && S.config.palette === 'military' ? ' primary' : '') + '" id="themeMilitary">Military</button>' +
        '<button class="btn sm' + (S.config.theme !== 'alpine' && S.config.palette === 'green' ? ' primary' : '') + '" id="themeGreen">Green</button>' +
        '<button class="btn sm' + (S.config.theme === 'alpine' ? ' primary' : '') + '" id="themeAlpine">Light</button>' +
        '</div></div>' +
        '<div class="field"><label>Text size<br><span class="small muted">Bigger or smaller words everywhere in the app.</span></label>' +
        '<div class="ctl" id="fontScaleCtl">' + sizeButtons('fontScale') + '</div></div>' +
        '<div class="field"><label>Display size<br><span class="small muted">Makes everything bigger or smaller: words, buttons, icons and spacing.</span></label>' +
        '<div class="ctl" id="displayScaleCtl">' + sizeButtons('displayScale') + '</div></div>' +
        toggleField('Reduce motion', 'Skip the tile orbit, lecturette slides and paging transitions. ' +
          (onPhone() ? 'Your phone\'s own "remove animations" setting' : 'Windows\' own "Animation effects" setting') +
          ' is always respected as well.', 'reduceMotion') +
        '</div>' +

        '<h2>Sound and internet</h2>' +
        '<div class="card">' +
        toggleField('Sound cues', 'A short chime when a test starts, when each word, picture or lecturette phase changes, ' +
          'and at the end' + (onPhone() ? '; the phone also buzzes' : '') + '. Taps on buttons click softly.', 'soundOn') +
        toggleField('Online lookup', 'Live news and the lecture writer. ' +
          'Everything else works with no connection.', 'onlineEnabled') +
        '</div>' +

        notifyCardHtml() +
        '<h2>WAT of the hour</h2><div class="card"><div class="field"><label for="watCycle">Seconds per line<br><span class="small muted">The Home row shows every model sentence of the word in turn, then moves on to the next word.</span></label>' +
        '<div class="ctl"><input type="number" id="watCycle" min="2" max="60" value="' + watCycleSec() + '" /><span class="muted small">sec</span></div></div></div>' +

        '<h2>Updates</h2>' +
        '<div class="card"><div class="row"><button class="btn" id="updateNow">Check for updates</button><span class="small muted" id="updateOut"></span></div>' +
        (onPhone() ? '' : '<div class="row" style="margin-top:8px"><button class="btn" id="refreshApp">Refresh app (repair)</button><span class="small muted" id="refreshOut"></span></div>') +
        (patchSupported() ? '<p class="small muted" id="patchOut" style="margin-bottom:0">Running version ' + esc(S.patchState.running || '') +
          (S.patchState.native && S.patchState.native !== S.patchState.running ? ' (app ' + esc(S.patchState.native) + ')' : '') +
          '. Screen and feature updates arrive by themselves and show on the news board.</p>' : '') +
        '</div>' +

        '<h2>AI writing</h2>' +
        '<div class="card">' +
        '<p class="small muted" style="margin-top:0">Lectures work straight away with no login. PPDT stories read a picture, so they need a provider marked for pictures. To add one, press Log in / Sign up, create a key on its page and paste it here. The first that answers does the writing, so one running out never stops you. Keys stay on this device.</p>' +
        Object.keys(AI_PROVIDERS).filter(function (id) { return !AI_PROVIDERS[id].pc && !AI_PROVIDERS[id].noLogin; }).map(function (id) {
          var a = aiSettings(id);
          return '<div class="field" id="aiRow-' + id + '"><label>' + esc(a.label) + (AI_PROVIDERS[id].vision ? '' : ' <span class="small muted">(text only)</span>') +
            '<br><button class="btn sm ghost" data-external="' + esc(AI_PROVIDERS[id].url) + '">Log in / Sign up (free)</button></label>' +
            '<div class="ctl"><input data-aikey="' + id + '" type="password" class="textinput" autocomplete="off" placeholder="' + (AI_BUILT_IN[id] ? 'built in' : 'paste your key') + '" value="' + esc(((S.config.aiKeys || {})[id]) || (id === 'ollama' ? S.config.ollamaKey || '' : '')) + '" />' +
            '<input data-aimodel="' + id + '" class="textinput" autocomplete="off" aria-label="' + esc(a.label) + ' model" value="' + esc(a.model) + '" /></div></div>';
        }).join('') +
        '<div class="row"><button class="btn" id="aiTest">Test my Gemini key</button></div><div class="small muted" id="aiTestOut"></div>' +
        '</div>' +

        '<h2>My profile and news board</h2>' +
        '<div class="card"><p class="small" style="margin-top:0">' +
        (profile().done
          ? 'State: <b>' + esc(profile().state || 'none') + '</b> · News: ' + esc(boardSections().filter(function (s) { return s.key !== 'state'; }).map(function (s) { return s.label; }).join(', ') || 'none')
          : 'Not set up yet.') + '</p>' +
        '<div class="row"><button class="btn" id="pfOpen">Change my profile</button></div></div>' +

        '<h2>WAT timings</h2>' +
        '<div class="card">' +
        numField('Seconds per word', 'Standard is 15 seconds for each of the 60 words.', 'watPerWordSec', 5, 60, 'sec') +
        toggleField('Shuffle word order', 'Otherwise the standard published order is used.', 'shuffleWAT') +
        '</div>' +

        '<h2>SRT timings</h2>' +
        '<div class="card">' +
        numField('Total minutes', 'Standard is 60 situations in 30 minutes.', 'srtTotalMin', 5, 120, 'min') +
        toggleField('Shuffle situation order', 'Keeps you from memorising the list.', 'shuffleSRT') +
        '</div>' +

        '<h2>TAT timings</h2>' +
        '<div class="card">' +
        numField('Seconds to view each slide', 'Standard is 30 seconds.', 'tatViewSec', 5, 120, 'sec') +
        numField('Seconds to write each story', 'Standard is 4 minutes (240 seconds).', 'tatWriteSec', 30, 900, 'sec') +
        '</div>' +

        '<h2>PPDT</h2>' +
        '<div class="card">' +
        numField('Seconds to look', 'The hazy picture is shown this long. Standard is 30 seconds.', 'ppdtViewSec', 5, 120, 'sec') +
        numField('Seconds to write', 'Standard is 4 minutes (240 seconds).', 'ppdtWriteSec', 30, 600, 'sec') +
        numField('Blur', 'How hazy the picture looks; 0 is a clear picture.', 'ppdtBlur', 0, 80, '%') +
        '</div>' +

        '<h2>Lecturette timings</h2>' +
        '<div class="card">' +
        numField('Intro seconds', 'Standard is 30 seconds.', 'lectIntroSec', 10, 300, 'sec') +
        numField('Body seconds', 'Standard is 2 minutes (120 seconds).', 'lectBodySec', 30, 600, 'sec') +
        numField('Conclusion seconds', 'Standard is 30 seconds.', 'lectEndSec', 10, 300, 'sec') +
        '</div>' +

        '<h2>Add your own practice set</h2>' +
        '<div class="card">' +
        '<div class="field"><label>Test</label><div class="ctl">' +
        '<select id="cTest"><option value="wat">WAT</option><option value="srt">SRT</option><option value="tat">TAT</option></select>' +
        '</div></div>' +
        '<div class="field"><label>Set name</label><div class="ctl" style="flex:1 1 auto">' +
        '<input id="cName" type="text" placeholder="e.g. Coaching batch list 4" class="textinput" style="flex:1 1 auto;width:auto" />' +
        '</div></div>' +
        '<div class="field" style="display:block">' +
        '<label>Items — one per line<br><span class="small muted">WAT: single words. SRT: situations. TAT: scene descriptions.</span></label>' +
        '<textarea id="cItems" class="answer" style="height:180px;margin-top:10px" spellcheck="false" placeholder="One item per line"></textarea>' +
        '</div>' +
        '<div class="row" style="margin-top:12px"><button class="btn primary sm" id="addCustom">Add set</button></div>' +
        '</div>' +
        (mine ? '<h2>Your sets</h2><div class="card">' + mine + '</div>' : '') +

        '<h2>Material notes</h2>' +
        '<div class="note">' +
        '<b>Word lists and situations</b> are adapted from publicly published SSB preparation material and rewritten for this app; ' +
        'they are practice prompts, not official board papers.<br><br>' +
        '<b>TAT pictures</b>: the classic set (' + (S.tatClassic || []).length + ' plates) is user-supplied practice material imported from a third-party PDF and your own folder; it is not public domain and is not covered by the project licence. ' +
        (onPhone()
          ? 'Museum pictures fetched online are public domain (CC0). You can also add your own pictures from the phone.<br><br>'
          : 'The default museum library (' + (S.tatLibrary || []).length.toLocaleString() + ' pictures) is public domain (CC0). You can also load any picture folder you already have.<br><br>') +
        'Format and timings reflect what SSB preparation sources consistently report: TAT 12 slides at 30 s view + 4 min write, ' +
        'WAT 60 words at 15 s each, SRT 60 situations in 30 minutes.' +
        '</div>' +

        '<h2>Storage</h2>' +
        '<div class="card">' +
        '<p class="small muted" style="margin:0">' +
        (onPhone()
          ? 'History, settings and your pictures are kept on this phone, inside the app. '
          : 'History and settings live in a single JSON file in this app\'s user-data folder. ') +
        'Nothing is uploaded anywhere.</p>' +
        '</div>' +

        '<h2>Export</h2>' +
        '<div class="card">' +
        '<p class="small muted" style="margin:0">' +
        'Batch-export your last 300 attempts as CSV or JSON. ' +
        'Use this to share your practice history with mentors or for personal records.' +
        '</p>' +
        '<div class="row" style="margin-top:12px">' +
        '<button class="btn sm" id="exportCsv">Export as CSV</button>' +
        '<button class="btn sm ghost" id="exportJson">Export as JSON</button>' +
        '</div>' +
        '</div>' +

        '<h2>Diagnostics</h2>' +
        '<div class="card">' +
        '<p class="small muted">Environment, data counts, the working flow and the live log — for debugging or handing the project to someone else.</p>' +
        '<div class="row"><button class="btn" id="openDiag">Open diagnostics</button></div>' +
        '</div>' +

        '<div class="row" style="margin-top:22px"><button class="btn" id="back">← Back</button></div>'
    );

    var tMist = document.getElementById('themeMist');
    if (tMist) tMist.addEventListener('click', function () { setTheme('mist', 'navy'); });
    document.getElementById('themeCrimson').addEventListener('click', function () { setTheme('mist', 'crimson'); });
    document.getElementById('themeMilitary').addEventListener('click', function () { setTheme('mist', 'military'); });
    document.getElementById('themeGreen').addEventListener('click', function () { setTheme('mist', 'green'); });
    var tAlpine = document.getElementById('themeAlpine');
    if (tAlpine) tAlpine.addEventListener('click', function () { setTheme('alpine'); });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-size-key]'), function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-size-key');
        var patch = {};
        patch[key] = parseFloat(b.getAttribute('data-size-val'));
        S.config[key] = patch[key];
        window.api.setConfig(patch);
        fitScale();
        render();
      });
    });

    // Saved as typed: a key pasted on a phone was lost when the box never lost focus.
    var saveAi = function () {
      var keys = {};
      var models = {};
      Array.prototype.forEach.call(appEl.querySelectorAll('[data-aikey]'), function (el) { keys[el.getAttribute('data-aikey')] = el.value.trim(); });
      Array.prototype.forEach.call(appEl.querySelectorAll('[data-aimodel]'), function (el) { models[el.getAttribute('data-aimodel')] = el.value.trim(); });
      S.config.aiKeys = keys;
      S.config.aiModels = Object.assign({}, S.config.aiModels, models);
      return window.api.setConfig({ aiKeys: keys, aiModels: S.config.aiModels });
    };
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-aikey],[data-aimodel]'), function (el) { el.addEventListener('input', saveAi); });
    document.getElementById('updateNow').addEventListener('click', function () {
      var out = document.getElementById('updateOut');
      out.textContent = 'Checking…';
      checkUpdate().then(function (u) {
        if (!u) out.textContent = 'Could not check just now.';
        else if (!u.ok) out.textContent = 'You have ' + u.current + '. ' + (u.error === 'offline' ? 'Turn Online lookup on to check.' : 'Could not reach GitHub just now.');
        else if (versionIsNewer(u.latest, u.current)) {
          S.updateHidden = '';
          out.innerHTML = 'Version ' + esc(u.latest) + ' is ready. <button class="btn primary sm" data-external="' + esc(u.url) + '">Download</button>';
          wireExternal(out);
        } else out.textContent = 'You have ' + u.current + ', the latest.';
      });
      // On a phone: a screen-and-feature update (signed patch) as well.
      var pout = document.getElementById('patchOut');
      if (pout) {
        checkPatch(true).then(function (r) {
          if (S.patch && S.patch.m && S.patch.phase !== 'failed') pout.textContent = 'Update ' + S.patch.m.version + ' found: it is on the news board on Home.';
          else if (r && !r.ok && (r.error === 'none' || r.error === 'not-newer')) pout.textContent = 'No newer screen update than ' + (S.patchState.running || '') + '.';
          else if (r && !r.ok && r.error === 'needs-apk') pout.textContent = 'Update ' + (r.version || '') + ' needs a newer app: download the new APK above.';
          else if (r && !r.ok) pout.textContent = 'Screen update: ' + (r.error === 'offline' ? 'turn Online lookup on to check.' : 'could not check (' + r.error + ').');
        });
      }
    });
    var refreshAppBtn = document.getElementById('refreshApp');
    if (refreshAppBtn) refreshAppBtn.addEventListener('click', function () {
      var out = document.getElementById('refreshOut');
      if (out) out.textContent = 'Checking…';
      var fn = (window.api && (window.api.refreshApp || window.api.repairApp));
      if (!fn) { if (out) out.textContent = 'Not available.'; return; }
      fn().then(function (r) {
        if (!r) { if (out) out.textContent = 'Could not run.'; return; }
        if (out) out.textContent = (r.ok ? 'OK: ' : 'Problems: ') + (r.details || []).join('; ');
      }).catch(function (e) { if (out) out.textContent = 'Failed: ' + ((e && e.message) || e); });
    });
    wireNotifyCard();
    var wc = document.getElementById('watCycle');
    if (wc) wc.addEventListener('change', function () {
      var v = Math.max(2, Math.min(60, parseInt(wc.value, 10) || 5));
      wc.value = v;
      S.config.watCycleSec = v;
      window.api.setConfig({ watCycleSec: v });
    });
    var pfOpen = document.getElementById('pfOpen');
    if (pfOpen) pfOpen.addEventListener('click', function () { goto('profile'); });
    document.getElementById('aiTest').addEventListener('click', function () {
      var out = document.getElementById('aiTestOut');
      out.textContent = 'Asking…';
      saveAi().then(function () {
        var chain = aiChain();
        return Promise.all(chain.map(function (ai) {
          return window.api.aiChat({ ai: ai, prompt: 'Reply with the single word OK.' }).then(function (r) {
            return ai.label + ': ' + (r && r.ok ? 'working' : aiErrorText(r));
          });
        })).then(function (lines) {
          out.textContent = lines.join('  |  ') || aiErrorText({ error: 'no-key' });
        });
      });
    });
    wireExternal(appEl);

    Array.prototype.forEach.call(appEl.querySelectorAll('[data-num]'), function (inp) {
      inp.addEventListener('change', function () {
        var key = inp.getAttribute('data-num');
        var v = parseInt(inp.value, 10);
        if (isNaN(v)) return;
        var min = parseInt(inp.min, 10);
        var max = parseInt(inp.max, 10);
        v = Math.max(min, Math.min(max, v));
        inp.value = v;
        S.config[key] = v;
        var patch = {};
        patch[key] = v;
        window.api.setConfig(patch);
        toast('Timing updated');
      });
    });

    Array.prototype.forEach.call(appEl.querySelectorAll('[data-toggle]'), function (t) {
      t.addEventListener('click', function () {
        var key = t.getAttribute('data-toggle');
        S.config[key] = !S.config[key];
        t.classList.toggle('on', S.config[key]);
        var patch = {};
        patch[key] = S.config[key];
        var saved = window.api.setConfig(patch);
        if (key === 'reduceMotion') {
          applyMotion();
          toast(S.config.reduceMotion ? 'Motion reduced' : 'Motion restored');
        }
        if (key === 'onlineEnabled') {
          toast(S.config.onlineEnabled ? 'Online lookup is on' : 'Online lookup is off');
          saved.then(function () { refreshNet(false); });
        }
        if (key === 'soundOn' && S.config.soundOn) cue('start');
      });
    });

    Array.prototype.forEach.call(appEl.querySelectorAll('[data-clearcustom]'), function (b) {
      b.addEventListener('click', function () {
        var t = b.getAttribute('data-clearcustom');
        S.config.custom = S.config.custom || {};
        S.config.custom[t] = [];
        window.api.setConfig({ custom: S.config.custom });
        renderSettings();
      });
    });

    var exportCsv = document.getElementById('exportCsv');
    if (exportCsv) {
      exportCsv.addEventListener('click', function () {
        window.api.attemptsExport('csv').then(function (res) {
          if (res && res.saved) toast('Saved ' + res.count + ' attempt(s) to ' + res.path);
          else if (res && res.error) toast('Could not save the export: ' + res.error);
        });
      });
    }

    var exportJson = document.getElementById('exportJson');
    if (exportJson) {
      exportJson.addEventListener('click', function () {
        window.api.attemptsExport('json').then(function (res) {
          if (res && res.saved) toast('Saved ' + res.count + ' attempt(s) to ' + res.path);
          else if (res && res.error) toast('Could not save the export: ' + res.error);
        });
      });
    }

    var add = document.getElementById('addCustom');
    if (add) {
      add.addEventListener('click', function () {
        var t = document.getElementById('cTest').value;
        var name = (document.getElementById('cName').value || '').trim() || 'My ' + t.toUpperCase() + ' set';
        var items = document
          .getElementById('cItems')
          .value.split(/\r?\n/)
          .map(function (x) { return x.trim(); })
          .filter(Boolean);
        if (!items.length) {
          toast('Add at least one item, one per line');
          return;
        }
        S.config.custom = S.config.custom || { tat: [], wat: [], srt: [] };
        S.config.custom[t] = S.config.custom[t] || [];
        S.config.custom[t].push({ id: 'custom-' + t + '-' + Date.now(), name: name, items: items });
        window.api.setConfig({ custom: S.config.custom });
        toast('Added "' + name + '" with ' + items.length + ' items');
        renderSettings();
      });
    }

    var od = document.getElementById('openDiag');
    if (od) od.addEventListener('click', function () { goto('diagnostics'); });

    var back = document.getElementById('back');
    if (back) back.addEventListener('click', function () { goto('home'); });
  }

  /* ---------------------------------------------------------- diagnostics */
  var DIAG_TIMER = null;
  var DIAG_INFO = null;

  function diagRow(k, v) {
    return '<div class="diag-row"><span>' + esc(k) + '</span><b>' + esc(v == null ? '' : String(v)) + '</b></div>';
  }

  function renderDiagnostics() {
    function paint(info, log) {
      var a = (info && info.app) || {};
      var p = (info && info.paths) || {};
      var d = (info && info.data) || {};
      var st = (info && info.store) || {};
      var phone = onPhone();
      var env = phone
        ? diagRow('Version', a.version) +
          diagRow('Build', 'Android app (APK)') +
          diagRow('WebView (Chromium)', a.chrome) +
          diagRow('Platform', a.arch || 'Android')
        : diagRow('Version', a.version) +
          diagRow('Packaged', a.packaged ? 'yes' : 'no (running from source)') +
          diagRow('Electron', a.electron) +
          diagRow('Chromium', a.chrome) +
          diagRow('Node', a.node) +
          diagRow('Platform', (a.platform || '') + ' ' + (a.arch || ''));
      var dataRows =
        diagRow('WAT sets', d.watSets) +
        diagRow('SRT sets', d.srtSets) +
        diagRow('TAT scene sets', d.tatSets) +
        diagRow('Lecturette topics', d.lectures) +
        diagRow('Museum pictures', d.museumPictures) +
        diagRow('Classic TAT plates', d.classicPictures) +
        diagRow('WAT model-sentence entries', d.watHints) +
        diagRow('Dictionary words in memory', d.dictionaryWords || '0 (loads on first library use)');
      var storeRows =
        diagRow('Saved attempts', st.attempts) +
        diagRow('Store size', st.bytes + ' bytes') +
        diagRow('Custom sets (WAT/SRT/TAT)', (st.customWat || 0) + ' / ' + (st.customSrt || 0) + ' / ' + (st.customTat || 0)) +
        diagRow('TAT picture source', st.tatSource) +
        diagRow('Online lookup', st.onlineEnabled ? 'on' : 'off') +
        // The phone builds its digest itself; Python is the desktop engine only.
        (phone
          ? ''
          : diagRow('Python', info && info.python && info.python.ok ? info.python.version : 'not found') +
            diagRow('Digest libraries', info && info.digestDeps && info.digestDeps.ok ? 'ready' : 'missing'));

      body(
        '<div class="dig-head"><div><h1>Diagnostics</h1>' +
          '<p class="lead">Everything needed to debug this build or hand it to another developer: environment, data, paths, the working flow and the live log. All local.</p></div>' +
          '<div class="dig-chips"><span class="chip ok">' + (phone ? 'Android app' : a.packaged ? 'packaged build' : 'source build') + '</span>' +
          '<span class="chip">' + (phone ? 'no log file' : 'log on disk') + '</span></div></div>' +
          '<div class="row" style="margin-bottom:16px">' +
          '<button class="btn primary sm" id="diagSave">' + (phone ? 'Copy report' : 'Save report…') + '</button>' +
          '<button class="btn sm" id="diagRefresh">Refresh</button>' +
          (phone ? '' : '<button class="btn sm" id="diagFolder">Open log folder</button>') +
          '<button class="btn sm ghost" id="diagBack">Back to settings</button></div>' +
          '<div class="diag-grid">' +
          '<div class="card"><h2>Environment</h2>' + env + '</div>' +
          '<div class="card"><h2>Bundled data</h2>' + dataRows + '</div>' +
          '<div class="card"><h2>Your store</h2>' + storeRows + '</div>' +
          '<div class="card diag-paths"><h2>Paths</h2>' +
            (phone
              ? diagRow('Your data', p.userData)
              : diagRow('User data', p.userData) + diagRow('Store file', p.store) +
                diagRow('Log file', p.log) + diagRow('Data folder', p.data) +
                diagRow('Digest engine', p.digest)) +
            '</div>' +
          '</div>' +
          '<h2>How the app works</h2>' +
          '<div class="card diag-flow">' +
          (phone
            ? '<ol>' +
              '<li><b>Boot.</b> The app loads the WAT/SRT/TAT packs, the ' + (d.classicPictures || 0) + ' classic plates, the lecturette topics and the WAT model sentences from inside the APK.</li>' +
              '<li><b>A test run.</b> TAT: view → writing clock. WAT: words advance on their own. SRT: one total clock. Answers go in your practice copy; the attempt is saved on the phone.</li>' +
              '<li><b>Word library.</b> The dictionary ships in the APK and loads on first use.</li>' +
              '<li><b>Lecturette.</b> A 30 s / 2 min / 30 s clock; with online lookup on, scripts are written from Wikipedia and the latest headlines.</li>' +
              '<li><b>News Digest.</b> Built on the phone from Google News; the last edition is saved, and an edition bundled in the APK opens with no connection.</li>' +
              '</ol>'
            : '<ol>' +
              '<li><b>Boot.</b> main.js opens the window, reads the store, and loads the WAT/SRT/TAT packs, the ' + (d.classicPictures || 0) + ' classic plates, the museum manifest, the lecturette topics and the WAT model sentences.</li>' +
              '<li><b>A test run.</b> TAT: 30 s view → 4 min writing clock, no typing. WAT: 60 words, auto-advance, no typing. SRT: one 30-minute clock with typed answers. On finish the attempt is written to the store.</li>' +
              '<li><b>Word library.</b> The 149k dictionary loads in the main process on first use; the page never touches the network (CSP connect-src none).</li>' +
              '<li><b>Lecturette.</b> Bundled topics with a 30 s / 2 min / 30 s clock and a facts panel.</li>' +
              '<li><b>News Digest.</b> A separate Python engine is copied to the user-data folder and driven over IPC; it keeps its own config, drafts and output.</li>' +
              '<li><b>Verification.</b> npm run smoke drives the real window through every feature and fails on any check; tools/verify-package.js compares the packaged app with the source.</li>' +
              '</ol>') +
          '</div>' +
          (phone
            ? ''
            : '<h2>Live log</h2>' +
              '<p class="small muted">Also written to the file above (rotates at 2 MB). Copy this when reporting a problem.</p>' +
              '<pre class="dig-log" id="diagLog" style="height:280px">' + esc((log && log.text) || 'No log yet.') + '</pre>')
      );

      var sv = document.getElementById('diagSave');
      if (sv) sv.addEventListener('click', function () {
        window.api.diagSave().then(function (r) {
          if (r && r.saved) toast('Report saved to ' + r.path);
          else if (r && r.error) toast('Could not save: ' + r.error);
        });
      });
      var rf = document.getElementById('diagRefresh');
      if (rf) rf.addEventListener('click', function () { renderDiagnostics(); });
      var of = document.getElementById('diagFolder');
      if (of) of.addEventListener('click', function () { window.api.logOpenFolder(); });
      var bk = document.getElementById('diagBack');
      if (bk) bk.addEventListener('click', function () { goto('settings'); });

      // Android device tests: exercise native HTTP, gallery save, and back button
      if (window.api && window.api.android) {
        var tests = document.createElement('div');
        tests.innerHTML =
          '<h2>Device tests (Android)</h2>' +
          '<p class="small muted">Exercise native paths on this device.</p>' +
          '<div class="row">' +
          '<button class="btn sm" id="devTestHttp">Test native HTTP</button>' +
          '<button class="btn sm" id="devTestGallery">Test gallery pick</button>' +
          '<button class="btn sm" id="devTestBack">Test back-button handler</button>' +
          '</div>' +
          '<pre class="dig-log" id="devTestLog" style="height:160px; margin-top:10px">Ready.</pre>';
        var logEl = document.querySelector('.wrap');
        if (logEl) {
          var insertAfter = document.querySelector('#diagLog');
          if (insertAfter && insertAfter.parentNode) {
            insertAfter.parentNode.insertBefore(tests, insertAfter.nextSibling);
          } else {
            logEl.appendChild(tests);
          }
        }
        var httpBtn = document.getElementById('devTestHttp');
        var galBtn = document.getElementById('devTestGallery');
        var backBtn = document.getElementById('devTestBack');
        var tlog = document.getElementById('devTestLog');
        function tlogw(s){ if(tlog){ tlog.textContent = String(s); tlog.scrollTop = tlog.scrollHeight; } }
        if (httpBtn) httpBtn.addEventListener('click', function(){
          tlogw('Testing native HTTP...');
          try {
            var net = window.SSB && window.SSB.net;
            var isNat = net && net.nativeHttp ? net.nativeHttp() : false;
            var status = 0;
            fetch('https://httpbin.org/get').then(function(r){ status = r.status; return r.json(); }).then(function(j){
              tlogw('nativeHttp: ' + isNat + '\nGET https://httpbin.org/get: ' + status + '\n' + JSON.stringify(j).slice(0,200));
            }).catch(function(e){ tlogw('nativeHttp: ' + isNat + '\nERR: ' + e); });
          } catch(e){ tlogw('ERR: ' + e); }
        });
        if (galBtn) galBtn.addEventListener('click', function(){
          tlogw('Testing gallery pick...');
          if (window.api && window.api.pickTatImages) {
            window.api.pickTatImages().then(function(res){
              tlogw('pickTatImages returned: ' + (Array.isArray(res)?res.length:typeof res) + ' items');
            }).catch(function(e){ tlogw('ERR: ' + e); });
          } else {
            tlogw('pickTatImages not available');
          }
        });
        if (backBtn) backBtn.addEventListener('click', function(){
          tlogw('Testing back-button handler...');
          try {
            var h = window.__ssbBack ? window.__ssbBack() : false;
            tlogw('window.__ssbBack() returned: ' + h + ' (true if handled by app, false to let Android handle)');
          } catch(e){ tlogw('ERR: ' + e); }
        });
      }

      var lg = document.getElementById('diagLog');
      if (lg) lg.scrollTop = lg.scrollHeight;
    }

    if (DIAG_INFO) {
      paint(DIAG_INFO, null);
    } else {
      body('<div class="scroll"><div class="wrap"><h1>Diagnostics</h1><p class="lead">Reading the environment and the log…</p></div></div>');
    }

    Promise.all([window.api.diagInfo(), window.api.logTail(300)]).then(function (res) {
      DIAG_INFO = res[0];
      if (S.view === 'diagnostics') paint(res[0], res[1]);
    });

    if (DIAG_TIMER) clearInterval(DIAG_TIMER);
    DIAG_TIMER = setInterval(function () {
      if (S.view !== 'diagnostics') {
        clearInterval(DIAG_TIMER);
        DIAG_TIMER = null;
        return;
      }
      window.api.logTail(300).then(function (log) {
        var el = document.getElementById('diagLog');
        if (el && log) el.textContent = log.text || '';
      });
    }, 3000);
  }

  /* ---------------------------------------------------------- news digest */
  // A second, separate tool lives inside this app: the news-digest Python
  // engine. It keeps its own folder, config and output and never shares state
  // with the SSB trainer. The old terminal spinner, monitor and rocket are
  // redrawn here as real animation while the engine streams its log.

  var DIGEST_STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana',
    'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
    'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh',
    'Uttarakhand', 'West Bengal'];

  var DG = {
    loaded: false,
    status: null,
    running: false,
    logs: [],
    date: 'today',
    war: '',
    pdfs: [],
    llm: 'auto',
    noWeb: false,
    openAfter: true,
    alsoText: false,
    files: [],
    lastDone: null,
    wired: false
  };

  var DIGEST_STAGES = [
    'Reading publisher feeds…',
    'Searching Google News…',
    'Reading newspaper PDFs…',
    'Clustering the same story…',
    'Writing the pages…',
    'Checking facts and full forms…',
    'Drawing the PDF…'
  ];

  function digestStage() {
    var n = (DG.logs || []).length;
    return DIGEST_STAGES[Math.min(DIGEST_STAGES.length - 1, Math.floor(n / 5))];
  }

  function wireDigestEvents() {
    if (DG.wired) return;
    DG.wired = true;
    window.api.onDigestLog(function (p) {
      if (!p) return;
      var text = String(p.text || '');
      if (!text) return;
      DG.logs.push(text);
      if (DG.logs.length > 400) DG.logs = DG.logs.slice(-400);
      var el = document.getElementById('digLog');
      if (el) {
        el.textContent += text;
        el.scrollTop = el.scrollHeight;
      }
      var st = document.getElementById('digStage');
      if (st) st.textContent = digestStage();
    });
    window.api.onDigestStarted(function () {
      DG.running = true;
      DG.logs = [];
      DG.lastDone = null;
      if (S.view === 'digest') renderDigest();
    });
    window.api.onDigestDone(function (p) {
      DG.running = false;
      DG.lastDone = p || { code: 0 };
      DG.loaded = false;
      if (S.view === 'digest') {
        renderDigest();
        var ok = p && p.code === 0;
        toast(ok ? 'Digest finished' : 'Digest stopped with code ' + (p && p.code));
      }
    });
  }

  function digestArgs() {
    var args = ['run', DG.date || 'today'];
    if (DG.noWeb) args.push('--no-web');
    if (DG.stateAsked) args.push('--state', DG.state || '');
    if (DG.war) args.push('--war', DG.war);
    if (DG.pdfs.length) args.push('--pdf', DG.pdfs.slice());
    if (DG.llm && DG.llm !== 'auto') args.push('--llm', DG.llm);
    if (DG.alsoText) args.push('--text');
    if (DG.openAfter) args.push('--open');
    args.push('--plain');
    return args;
  }

  function digestBytes(n) {
    if (n > 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n > 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }

  function digestWhen(ms) {
    try {
      return new Date(ms).toLocaleString();
    } catch (_) {
      return '';
    }
  }

  // The phone has no Python, so this builds the same twelve sections from the
  // free Google News feeds through the native HTTP layer, and keeps the last
  // edition. A Generate button that can never succeed is not offered again.
  function renderPdfShelf() {
    if (DG.viewing) {
      body('<div class="row"><button class="btn sm" id="pdfBack">← My news PDFs</button><button class="btn sm ghost" id="pdfShare">Share</button>' +
        '<button class="btn sm ghost" id="pdfOpen">Open in PDF app</button><button class="btn sm ghost" id="pdfSave">Save to phone</button>' +
        '<button class="btn sm" id="pdfOut" aria-label="Zoom out">−</button><button class="btn sm" id="pdfIn" aria-label="Zoom in">+</button></div>' +
        '<h1>' + esc(DG.viewing.replace(/_/g, ' ').replace('.pdf', '')) + '</h1><div class="small muted" id="pdfWait">Opening…</div><div class="pdf-scroll" id="pdfScroll"><div class="pdf-holder" id="pdfHolder"></div></div>');
      var zoom = 1;
      var zoomBox = document.getElementById('pdfHolder');
      var setZoom = function (z) {
        zoom = Math.max(1, Math.min(4, z));
        zoomBox.style.zoom = zoom;
      };
      document.getElementById('pdfIn').addEventListener('click', function () { setZoom(zoom + 0.5); });
      document.getElementById('pdfOut').addEventListener('click', function () { setZoom(zoom - 0.5); });
      var pinch = 0;
      var spread = function (e) { return Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); };
      var scroller = document.getElementById('pdfScroll');
      scroller.addEventListener('touchstart', function (e) { if (e.touches.length === 2) pinch = spread(e) / zoom; }, { passive: true });
      scroller.addEventListener('touchmove', function (e) {
        if (e.touches.length !== 2 || !pinch) return;
        e.preventDefault();
        setZoom(spread(e) / pinch);
      }, { passive: false });
      scroller.addEventListener('touchend', function () { pinch = 0; }, { passive: true });
      document.getElementById('pdfBack').addEventListener('click', function () { DG.viewing = null; renderDigest(); });
      var said = function (r, good) { toast(r && r.ok ? good + (r.where ? r.where : '') : 'Could not do that (' + ((r && r.detail) || 'unknown') + ').'); };
      document.getElementById('pdfShare').addEventListener('click', function () {
        window.api.digestShareSaved(DG.viewing).then(function (r) { if (!r.ok) said(r); });
      });
      document.getElementById('pdfOpen').addEventListener('click', function () {
        window.api.digestOpenSaved(DG.viewing).then(function (r) { if (!r.ok) said(r); });
      });
      document.getElementById('pdfSave').addEventListener('click', function () {
        window.api.digestSaveToPhone(DG.viewing).then(function (r) { said(r, 'Saved to the phone, in '); });
      });
      window.api.digestShowPdf(DG.viewing, document.getElementById('pdfHolder')).then(function (r) {
        var w = document.getElementById('pdfWait');
        if (w) w.textContent = r.ok ? '' : 'Could not open it (' + (r.detail || 'unknown') + ').';
      });
      return;
    }
    window.api.digestLibrary().then(function (list) {
      if (S.view !== 'digest' || !DG.shelf) return;
      body('<div class="row"><button class="btn sm" id="pdfBack">← News Digest</button></div><h1>My news PDFs</h1>' +
        (list.length ? list.map(function (x, i) {
          return '<div class="card lectcard"><div class="lechead"><div><div class="lectitle">' + esc(x.name.replace(/^Daily_News_Digest_|\.pdf$/g, '')) + '</div>' +
            '<div class="small muted">' + esc(String(x.pages)) + ' pages</div></div><button class="btn primary sm" data-openpdf="' + i + '">Open</button></div></div>';
        }).join('') : '<div class="empty">No PDFs yet. Make one on the News Digest screen and it is kept here.</div>'));
      document.getElementById('pdfBack').addEventListener('click', function () { DG.shelf = false; renderDigest(); });
      Array.prototype.forEach.call(appEl.querySelectorAll('[data-openpdf]'), function (b) {
        b.addEventListener('click', function () { DG.viewing = list[+b.getAttribute('data-openpdf')].name; renderDigest(); });
      });
    });
  }

  function renderPhoneDigest() {
    if (DG.viewing || DG.shelf) return renderPdfShelf();
    if (!DG.phoneBusy && !DG.phone) {
      DG.phoneBusy = true;
      // Refresh must skip the 20-minute cache, or it hands back the same saved copy.
      var force = !!DG.phoneForce;
      DG.phoneForce = false;
      Promise.resolve(window.api.digestOnPhone && window.api.digestOnPhone({ force: force, state: DG.state || '' }))
        .then(function (res) {
          DG.phoneBusy = false;
          DG.phone = res || { ok: false, error: 'network' };
          if (S.view === 'digest') renderDigest();
        }, function (err) {
          DG.phoneBusy = false;
          DG.phone = { ok: false, error: 'network', detail: err && err.message };
          if (S.view === 'digest') renderDigest();
        });
    }

    var head =
      '<h1>News Digest</h1>' +
      '<p class="lead">Current affairs for the board, collected here on the phone from free feeds the desktop engine ' +
      'also reads. No Python, no account, no key — and an edition always opens, even with no connection.</p>';
    var d = DG.phone;

    if (!d) {
      body(head + '<div class="empty">Collecting today\'s headlines…</div>');
      return;
    }

    if (!d.ok) {
      var why =
        d.error === 'offline'
          ? 'Online lookup is off and no edition is saved on this phone yet. Turn online lookup on in Settings to collect today\'s headlines.'
          : d.error === 'empty'
            ? 'The feeds had nothing just now. Try again in a minute.'
            : 'Could not reach the news feeds just now' + (d.detail ? ' (' + esc(d.detail) + ')' : '') + '.';
      body(
        head +
          '<div class="note">' + why + '</div>' +
          '<div class="row" style="margin-top:16px">' +
          '<button class="btn primary" id="digBuild">Try again</button>' +
          '<button class="btn ghost" id="digHome">Back to the dashboard</button></div>'
      );
      document.getElementById('digBuild').addEventListener('click', function () {
        DG.phone = null;
        renderDigest();
      });
      document.getElementById('digHome').addEventListener('click', function () { goto('home'); });
      return;
    }

    var when = d.reference
      ? 'Reference edition'
      : d.checkedOn
        ? 'Edition of ' + esc(d.checkedOn)
        : 'Latest edition';
    var count = (d.sections || []).reduce(function (n, s) { return n + (s.items || []).length; }, 0);
    var sections = (d.sections || [])
      .map(function (sec) {
        var items = (sec.items || [])
          .map(function (it) {
            var meta = [it.source, it.date].filter(Boolean).join(' · ');
            return (
              '<li' + (it.link ? ' class="dig-link" data-external="' + esc(it.link) + '"' : '') + '>' + esc(it.title) +
              (meta ? ' <span class="small muted">' + esc(meta) + '</span>' : '') + '</li>'
            );
          })
          .join('');
        return (
          '<section class="dig-sec">' +
          '<h3>' + esc(sec.label) + '</h3>' +
          (items ? '<ul class="dig-list">' + items + '</ul>' : '<p class="small muted">No items in this section just now.</p>') +
          '</section>'
        );
      })
      .join('');

    body(
      head +
        '<div class="row" style="align-items:center;gap:10px;flex-wrap:wrap">' +
        '<span class="chip ok">' + when + '</span>' +
        '<span class="chip">' + count + ' stories</span>' +
        '<span class="chip">' + (d.reference ? 'bundled offline' : d.cached ? 'saved copy' : 'fresh') + '</span>' +
        '<span class="spacer"></span>' +
        '<button class="btn primary sm" id="digBuild">' + (DG.phoneBusy ? 'Building…' : 'Refresh') + '</button>' +
        '<button class="btn sm" id="digPdf"' + (DG.pdfBusy ? ' disabled' : '') + '>' + (DG.pdfBusy ? 'Making PDF…' : 'Make the PDF') + '</button>' +
        '<button class="btn sm" id="digShelf">My news PDFs</button>' +
        '<label class="btn sm ghost">Add newspaper PDF<input id="digPaper" type="file" multiple accept="application/pdf" hidden /></label>' +
        ((DG.papers || []).length ? '<span class="chip">' + DG.papers.length + ' newspaper' + (DG.papers.length > 1 ? 's' : '') + '</span>' : '') +
        '<button class="btn ghost sm" id="digHome">Dashboard</button>' +
        '</div>' +
        '<div class="small muted" id="digPdfStatus" style="margin-top:8px">' + esc(DG.pdfStatus || '') + '</div>' +
        (d.reference
          ? '<div class="note">' + esc(d.note || 'Standing context bundled with the app.') +
            ' Turn online lookup on in Settings for today\'s headlines.</div>'
          : '') +
        '<div class="dig-grid">' + sections + '</div>' +
        '<div class="note" style="margin-top:14px">' +
        (d.reference
          ? 'This is the reference edition that ships with the app, so the tab always has an edition with no connection. ' +
            'It is standing background, not today\'s news.'
          : 'Built from ' + esc(d.source || 'Google News') + ' on this phone. The desktop app adds your own ' +
            'newspaper PDFs and lays the same sections out as a 12-page PDF.') +
        '</div>'
    );
    document.getElementById('digBuild').addEventListener('click', function () {
      DG.phone = null;
      DG.phoneForce = true;
      renderDigest();
    });
    document.getElementById('digHome').addEventListener('click', function () { goto('home'); });
    document.getElementById('digShelf').addEventListener('click', function () { DG.shelf = true; renderDigest(); });
    document.getElementById('digPaper').addEventListener('change', function (e) {
      var files = Array.prototype.slice.call(e.target.files || []);
      if (!files.length) return;
      DG.pdfStatus = 'Reading ' + files.length + ' newspaper PDF(s)…';
      renderDigest();
      window.api.digestReadPapers(files, DG.papers || []).then(function (r) {
        if (r.ok) DG.papers = (DG.papers || []).concat(r.papers);
        DG.pdfStatus = r.ok
          ? r.papers.length + ' newspaper(s) added. ' + r.duplicates.length + ' duplicate(s) skipped. They go into the next PDF.'
          : 'Could not read that PDF (' + (r.detail || 'unknown') + ').';
        renderDigest();
      });
    });
    // The colour PDF the desktop engine makes, built here from the same free feeds.
    document.getElementById('digPdf').addEventListener('click', function () {
      if (DG.pdfBusy || !window.api.digestPdf) return;
      DG.pdfBusy = true;
      DG.pdfStatus = 'Reading today\'s news…';
      renderDigest();
      window.api.digestPdf(function (text, done, total) {
        DG.pdfStatus = text + (total ? ' (' + done + '/' + total + ')' : '');
        var el = document.getElementById('digPdfStatus');
        if (el) el.textContent = DG.pdfStatus;
      }, { state: DG.state || '', pdfs: DG.papers || [],
        ask: aiReady() ? function (prompt) { return aiAsk(prompt).then(function (r) { return r && r.ok ? r.text : ''; }); } : null
      }).then(function (res) {
        DG.pdfBusy = false;
        DG.pdfStatus = res && res.ok
          ? res.name + ' — ' + res.pages + ' pages from ' + res.headlines + ' headlines, saved to ' + res.where + '.' + (res.papers && res.papers.length ? ' ' + res.papers.join(' ') : '')
          : res && res.error === 'offline'
            ? 'Turn online lookup on in Settings to make the PDF — it reads today\'s news.'
            : 'Could not make the PDF' + (res && res.detail ? ' (' + res.detail + ')' : '') + '. Try again in a minute.';
        if (res && res.ok) {
          toast('PDF ready and kept in My news PDFs');
          DG.viewing = res.name;
        }
        if (S.view === 'digest') renderDigest();
      });
    });
  }

  // Asked once each time the tab opens; the last answer is offered first.
  function renderStateQuestion() {
    var last = (S.config && S.config.digestState) || '';
    body(
      '<h1>News Digest</h1>' +
      '<p class="lead">Which state\'s news do you want? It gets its own page after the war page, and a second page when there is more than one page can hold.</p>' +
      '<div class="card"><div class="field"><label for="digState">Your state</label><div class="ctl"><select id="digState" class="textinput">' +
      '<option value="">No state page</option>' + DIGEST_STATES.map(function (s) {
        return '<option' + (s === last ? ' selected' : '') + '>' + esc(s) + '</option>';
      }).join('') + '</select></div></div>' +
      '<div class="row"><button class="btn primary" id="digStateGo">Continue</button></div></div>'
    );
    document.getElementById('digStateGo').addEventListener('click', function () {
      DG.state = document.getElementById('digState').value;
      DG.stateAsked = true;
      S.config.digestState = DG.state;
      window.api.setConfig({ digestState: DG.state });
      renderDigest();
    });
  }

  function renderDigest() {
    if (!DG.stateAsked && !window.__noStateGate) return renderStateQuestion();
    wireDigestEvents();
    var st = DG.status;
    if (!DG.loaded) {
      DG.loaded = true;
      window.api.digestStatus().then(function (s) {
        DG.status = s;
        DG.files = (s && s.files) || [];
        if (S.view === 'digest') renderDigest();
      });
    }

    // The Python engine cannot run inside the Android WebView. Say so plainly
    // instead of showing a form whose Generate button could only fail.
    if (!st) {
      body('<h1>News Digest</h1><div class="empty">Checking the digest engine…</div>');
      return;
    }
    if (st.unsupported) {
      renderPhoneDigest();
      return;
    }

    var pyOk = !!(st && st.python);
    var depsOk = !!(st && st.deps && st.deps.ok);
    var chips =
      '<span class="chip ' + (pyOk ? 'ok' : 'bad') + '">' +
      (pyOk ? 'Python ' + esc((st.pythonVersion || '').replace(/^Python\s*/i, '')) : 'Python not found') +
      '</span>' +
      '<span class="chip ' + (depsOk ? 'ok' : 'bad') + '">' +
      (depsOk ? 'engine ready' : 'engine needs libraries') +
      '</span>' +
      '<span class="chip">separate folder</span>';

    var engineNote = '';
    if (!pyOk) {
      engineNote =
        '<div class="note warn"><b>Python is not on PATH.</b> The digest engine is a separate Python tool. ' +
        'Install Python 3.9+ from python.org, tick “Add python.exe to PATH”, then run ' +
        '<code>python -m pip install -r requirements.txt</code> inside the engine folder ' +
        '(<code>' + esc((st && st.engineDir) || '') + '</code>) and reopen this tab.</div>';
    } else if (!depsOk) {
      engineNote =
        '<div class="note warn"><b>One engine library is missing.</b> ' + esc((st.deps && st.deps.missing) || '') +
        '<br>Open a terminal in <code>' + esc(st.engineDir || '') + '</code> and run ' +
        '<code>python -m pip install -r requirements.txt</code>.</div>';
    }

    var files = (DG.files || [])
      .map(function (f) {
        var pdf = /\.pdf$/i.test(f.name);
        return (
          '<div class="dig-file">' +
          '<span class="dig-fileicon">' + (pdf ? 'PDF' : 'TXT') + '</span>' +
          '<span class="dig-filename">' + esc(f.name) + '</span>' +
          '<span class="small muted">' + digestBytes(f.bytes) + ' · ' + esc(digestWhen(f.mtime)) + '</span>' +
          '<button class="btn sm' + (pdf ? ' primary' : '') + '" data-digopen="' + esc(f.name) + '">' +
          (pdf ? 'Open PDF' : 'Open text') +
          '</button></div>'
        );
      })
      .join('');

    var pdfChips = DG.pdfs.length
      ? DG.pdfs.map(function (p, i) {
          return '<span class="chip">' + esc(p.split(/[\\/]/).pop()) +
            ' <button class="chipx" data-digrmpdf="' + i + '" title="Remove">×</button></span>';
        }).join('')
      : '<span class="small muted">None attached — inbox PDFs are read automatically.</span>';

    var running = DG.running;
    var logText = DG.logs.join('');
    var doneOk = DG.lastDone && DG.lastDone.code === 0;

    body(
      '<div class="dig-head"><div>' +
        '<h1>News Digest</h1>' +
        '<p class="lead">A 12-page current-affairs PDF — National, International, Regional, Defence, Politics, ' +
        'Financial, Economic, Neighbouring, Science, Geopolitical, Miscellaneous and War. Free feeds, no account, ' +
        'no key. This is the separate digest engine: it has its own folder and never touches your SSB data.</p>' +
        '</div><div class="dig-chips">' + chips + '</div></div>' +
        engineNote +
        '<div class="dig-grid">' +
          '<div class="card dig-form">' +
            '<h2>Build a digest</h2>' +
            '<div class="field"><label>Date</label>' +
            '<div class="ctl"><input id="digDate" value="' + esc(DG.date) + '" placeholder="today | yesterday | 2026-10-18" />' +
            '<button class="btn sm" data-digdate="today">Today</button>' +
            '<button class="btn sm" data-digdate="yesterday">Yesterday</button></div></div>' +
            '<div class="field"><label>War section topic<br><span class="small muted">Leave blank to rotate automatically</span></label>' +
            '<div class="ctl"><input id="digWar" value="' + esc(DG.war) + '" placeholder="e.g. Sudan" /></div></div>' +
            '<div class="field"><label>Newspaper PDFs<br><span class="small muted">Optional. The engine also reads every PDF in its inbox folder.</span></label>' +
            '<div class="ctl"><button class="btn sm" id="digPick">Add PDFs…</button></div>' +
            '<div class="dig-pdfs">' + pdfChips + '</div></div>' +
            '<div class="dig-toggles">' +
              '<button class="toggle' + (DG.noWeb ? '' : ' on') + '" id="digWeb" title="Internet"></button>' +
              '<span>Use the internet (free feeds)</span></div>' +
            '<div class="dig-toggles">' +
              '<button class="toggle' + (DG.openAfter ? ' on' : '') + '" id="digOpen"></button>' +
              '<span>Open the PDF when done</span></div>' +
            '<div class="dig-toggles">' +
              '<button class="toggle' + (DG.alsoText ? ' on' : '') + '" id="digText"></button>' +
              '<span>Also save a bullet-point .txt</span></div>' +
            '<div class="field"><label>Rewrite with a free local model<br><span class="small muted">Ollama at localhost:11434, if it is running</span></label>' +
            '<div class="ctl"><select id="digLlm">' +
              ['auto', 'on', 'off'].map(function (v) {
                return '<option value="' + v + '"' + (DG.llm === v ? ' selected' : '') + '>' + v + '</option>';
              }).join('') +
            '</select></div></div>' +
            '<div class="row" style="margin-top:16px">' +
              '<button class="btn primary" id="digRun"' + (running ? ' disabled' : '') + '>' +
              (running ? 'Building…' : 'Generate digest') + '</button>' +
              '<button class="btn danger" id="digStop"' + (running ? '' : ' hidden') + '>Stop</button>' +
            '</div>' +
          '</div>' +
          '<div class="card dig-monitor' + (running ? ' live' : '') + (doneOk && !running ? ' done' : '') + '">' +
            '<div class="dig-anim" id="digAnim">' +
              '<div class="dig-radar"><i></i><b></b></div>' +
              '<div class="dig-bars">' +
                '<i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i>' +
              '</div>' +
              '<div class="dig-rocket" id="digRocket">🚀</div>' +
            '</div>' +
            '<div class="dig-stage" id="digStage">' +
              (running ? digestStage() : doneOk ? 'Finished' : 'Waiting for a run') +
            '</div>' +
            '<div class="dig-progress"><i></i></div>' +
            '<pre class="dig-log" id="digLog">' + esc(logText) + '</pre>' +
          '</div>' +
        '</div>' +
        '<h2>Saved digests</h2>' +
        '<div class="card dig-files">' +
          (files || '<div class="empty">No digests yet. Build one above — the PDF lands in the engine\u2019s output folder.</div>') +
        '</div>' +
        '<details class="card dig-adv"><summary>Advanced commands — every CLI option, in GUI form</summary>' +
          '<p class="small muted">The same commands as the terminal tool. Type arguments after the command; quoted text is kept together.</p>' +
          '<div class="field"><label>Command</label><div class="ctl">' +
          '<select id="digCmd">' +
          ['collect', 'build', 'text', 'show', 'check', 'files', 'history', 'glossary', 'words', 'facts', 'war', 'feeds', 'section', 'config', 'edit', 'correct'].map(function (c) {
            return '<option value="' + c + '">' + c + '</option>';
          }).join('') +
          '</select></div></div>' +
          '<div class="field"><label>Arguments</label><div class="ctl">' +
          '<input id="digArgs" placeholder=\"today --open   |   glossary list   |   show today 4\" /></div></div>' +
          '<button class="btn sm" id="digAdvRun">Run command</button>' +
        '</details>' +
        '<details class="card dig-settings"><summary>Engine settings</summary>' +
          '<div class="field"><label>Title on the PDF</label><div class="ctl"><input id="digTitle" value="' +
          esc((st && st.config && st.config.title) || 'Daily News Digest') + '" /></div></div>' +
          '<div class="field"><label>Days of news to include</label><div class="ctl"><input id="digDays" type="number" min="1" max="7" value="' +
          esc((st && st.config && st.config.days_back) || 1) + '" /></div></div>' +
          '<div class="field"><label>Articles per section</label><div class="ctl"><input id="digPer" type="number" min="1" max="8" value="' +
          esc((st && st.config && st.config.web && st.config.web.articles_per_section) || 3) + '" /></div></div>' +
          '<div class="field"><label>Local model name</label><div class="ctl"><input id="digModel" value="' +
          esc((st && st.config && st.config.llm && st.config.llm.model) || 'llama3.2') + '" /></div></div>' +
          '<button class="btn sm primary" id="digSaveCfg">Save engine settings</button>' +
          '<div class="small muted" style="margin-top:10px">Stored in the digest engine\u2019s own config.json, not in the SSB settings.</div>' +
        '</details>'
    );

    if (running) {
      var logEl = document.getElementById('digLog');
      if (logEl) logEl.scrollTop = logEl.scrollHeight;
    }

    var dateEl = document.getElementById('digDate');
    if (dateEl) dateEl.addEventListener('change', function () { DG.date = dateEl.value.trim() || 'today'; });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-digdate]'), function (b) {
      b.addEventListener('click', function () {
        DG.date = b.getAttribute('data-digdate');
        if (dateEl) dateEl.value = DG.date;
      });
    });
    var warEl = document.getElementById('digWar');
    if (warEl) warEl.addEventListener('input', function () { DG.war = warEl.value.trim(); });
    var llmEl = document.getElementById('digLlm');
    if (llmEl) llmEl.addEventListener('change', function () { DG.llm = llmEl.value; });

    function flip(id, key) {
      var t = document.getElementById(id);
      if (!t) return;
      t.addEventListener('click', function () {
        DG[key] = !DG[key];
        t.classList.toggle('on', DG[key]);
      });
    }
    var webT = document.getElementById('digWeb');
    if (webT) {
      webT.addEventListener('click', function () {
        DG.noWeb = !DG.noWeb;
        webT.classList.toggle('on', !DG.noWeb);
      });
    }
    flip('digOpen', 'openAfter');
    flip('digText', 'alsoText');

    var pick = document.getElementById('digPick');
    if (pick) {
      pick.addEventListener('click', function () {
        window.api.digestPickPdfs().then(function (list) {
          DG.pdfs = (list || []).slice();
          renderDigest();
        });
      });
    }
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-digrmpdf]'), function (b) {
      b.addEventListener('click', function () {
        DG.pdfs.splice(parseInt(b.getAttribute('data-digrmpdf'), 10), 1);
        renderDigest();
      });
    });

    var run = document.getElementById('digRun');
    if (run) {
      run.addEventListener('click', function () {
        if (!depsOk) {
          toast('The digest engine is not ready — see the note above.');
          return;
        }
        DG.running = true;
        DG.logs = [];
        renderDigest();
        window.api.digestRun({ args: digestArgs() }).then(function (res) {
          if (!res || !res.ok) {
            DG.running = false;
            renderDigest();
            toast(
              res && res.error === 'busy'
                ? 'A digest is already running'
                : res && res.error === 'no-python'
                  ? 'Python is not installed'
                  : 'Could not start the digest engine'
            );
          }
        });
      });
    }
    var stop = document.getElementById('digStop');
    if (stop) {
      stop.addEventListener('click', function () {
        window.api.digestCancel();
        toast('Stopping the digest…');
      });
    }

    Array.prototype.forEach.call(appEl.querySelectorAll('[data-digopen]'), function (b) {
      b.addEventListener('click', function () {
        window.api.digestOpen(b.getAttribute('data-digopen')).then(function (r) {
          if (!r || !r.ok) toast('Could not open that file');
        });
      });
    });

    var adv = document.getElementById('digAdvRun');
    if (adv) {
      adv.addEventListener('click', function () {
        var cmd = document.getElementById('digCmd').value;
        var raw = document.getElementById('digArgs').value || '';
        var parts = raw.match(/("[^"]*"|'[^']*'|\S+)/g) || [];
        var args = [cmd].concat(
          parts.map(function (p) {
            return p.replace(/^["']|["']$/g, '');
          })
        ).concat(['--plain']);
        DG.running = true;
        DG.logs = [];
        renderDigest();
        window.api.digestRun({ args: args }).then(function (res) {
          if (!res || !res.ok) {
            DG.running = false;
            renderDigest();
            toast('Could not run that command');
          }
        });
      });
    }

    var saveCfg = document.getElementById('digSaveCfg');
    if (saveCfg) {
      saveCfg.addEventListener('click', function () {
        var title = document.getElementById('digTitle').value.trim();
        var days = parseInt(document.getElementById('digDays').value, 10) || 1;
        var per = parseInt(document.getElementById('digPer').value, 10) || 3;
        var model = document.getElementById('digModel').value.trim() || 'llama3.2';
        var patch = {
          title: title,
          days_back: Math.max(1, Math.min(7, days)),
          web: { articles_per_section: Math.max(1, Math.min(8, per)) },
          llm: { model: model }
        };
        window.api.digestConfigSet(patch).then(function () {
          toast('Digest engine settings saved');
          DG.loaded = false;
          renderDigest();
        });
      });
    }
  }

  setTimeout(sweepTopicNews, 15000);
  setInterval(sweepTopicNews, 3600 * 1000);

  // 1.0.10 is newer than 1.0.9: numbers, compared part by part, not as text.
  function versionIsNewer(latest, current) {
    var a = String(latest).replace(/^v/i, '').split('.').map(Number);
    var b = String(current).replace(/^v/i, '').split('.').map(Number);
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
    }
    return false;
  }

  function updateBanner() {
    var u = S.update;
    if (!u || !u.ok || !u.url || !versionIsNewer(u.latest, u.current) || S.updateHidden === u.latest) return '';
    return '<div class="note update-note"><b>Update available: ' + esc(u.latest) + '</b> You have ' + esc(u.current) + '. Your saved data stays. ' +
      '<button class="btn primary sm" data-external="' + esc(u.url) + '">Download</button> ' +
      '<button class="btn ghost sm" id="updateLater">Later</button></div>';
  }

  function checkUpdate() {
    if (!window.api.updateCheck) return Promise.resolve(null);
    return window.api.updateCheck().then(function (u) {
      S.update = u;
      if (S.view === 'home' && updateBanner() && !document.querySelector('.update-note')) render();
      return u;
    }, function () { return null; });
  }

  setTimeout(function () { if (!window.__noStateGate) checkUpdate(); }, 6000);

  /* ------------------------------------------------------------- Discover */
  // New WAT words, SRT situations and TAT/PPDT pictures, found by a small engine
  // that learns which searches pay off. Every search is a "query" with a record:
  // runs, results, new results, likes (❤️ Add) and dislikes (👎). The next query
  // is mostly the best scorer and sometimes an untried one (epsilon-greedy). A
  // run that brings back 70% or more repeats changes its query - a related word,
  // the next page, a narrower place, another theme - and the change is kept as a
  // query of its own, so its yield is learned too; which kind of change pays off
  // is learned the same way. Words come from Datamuse (window.api.onlineWords, as
  // the word library uses), situations are written here from the template bank
  // below (nothing is copied from coaching books or sites), pictures are public-
  // domain works from the Art Institute of Chicago. Everything shown, added or
  // turned down is fingerprinted so it does not come round again. No AI, no
  // account. State lives in S.config.discover, with every list capped.
  var DISC_KINDS = ['wat', 'srt', 'pic'];
  // The third tab is "Add your image" (owner's decision, 1.0.29): the
  // museum-picture finder brought prints, paintings and objects that are not
  // TAT/PPDT plates, so the tab now adds the person's own pictures instead.
  // The finder's picture code is no longer reachable from the screen.
  var DISC_TABS = { wat: 'WAT words', srt: 'SRT situations', pic: 'Add your image' };
  var DISC_REPEAT = 0.7; // a run with this share of repeats changes its query
  var DISC_EXPLORE = 0.25; // how often an untried query is tried instead of the best
  var DISC_SEEN_CAP = 2000; // fingerprints per kind: 6000 in all
  var DISC_CARD_CAP = 40; // saved cards per kind, shown offline
  var DISC_QUERY_CAP = 300;
  var DISC_TOKEN_CAP = 400;
  var DISC_PER_RUN = { wat: 12, srt: 8, pic: 8 };
  var DISC_PICFOR = { both: 'TAT and PPDT', tat: 'TAT only', ppdt: 'PPDT only' };
  var DISC = { tab: 'wat', busy: {}, note: {}, seenMap: null, saveTimer: null, meanTimer: null, sheetOpen: false, autoTried: {}, thumbs: {}, thumbFail: {}, thumbBusy: false, pause: {}, checkedFor: null };

  var DISC_SEEDS = {
    wat: ['courage', 'duty', 'team', 'village', 'family', 'sports', 'science', 'discipline', 'nation', 'disaster',
      'exam', 'travel', 'hospital', 'school', 'leadership', 'honesty', 'friendship', 'army', 'farmer', 'river',
      'mountain', 'health', 'success', 'failure', 'patience', 'sacrifice', 'honour', 'freedom', 'justice', 'trust',
      'adventure', 'kindness', 'victory', 'effort', 'environment', 'community', 'journey', 'responsibility'],
    // Scenes a TAT or PPDT story needs: people doing something, with the kind
    // of picture wanted (the museum ranks drawings and prints up for those
    // words; for the Library of Congress the words are left out, see
    // discPicPlain). Each runs on both sources: "aic:<seed>", "loc:<seed>".
    pic: ['drawing of workers', 'village people drawing', 'family scene etching', 'soldiers sketch', 'children playing drawing',
      'farmer drawing', 'market scene print', 'street scene lithograph', 'fishermen etching', 'mother and child drawing',
      'students reading sketch', 'doctor and patient drawing', 'harvest workers etching', 'peasants working drawing',
      'men talking drawing', 'women working etching', 'school children print', 'blacksmith workshop print',
      'travellers road drawing', 'sailors boat etching', 'shepherd boy drawing', 'miners at work lithograph',
      'teacher and pupils etching', 'family meal drawing', 'old man and boy sketch', 'farm family print', 'railway workers drawing',
      'workers photograph', 'children photograph', 'family photograph', 'street photograph', 'card players etching',
      'beggar etching', 'musicians street etching']
  };
  var DISC_PIC_SRC = { aic: 'Art Institute of Chicago', loc: 'Library of Congress' };
  var DISC_PIC_MEDIUM = /\b(drawings?|sketch(es)?|etchings?|prints?|lithographs?|charcoal|pencil|graphite|woodcuts?|engravings?|ink|chalk|crayon|photographs?)\b/g;

  // What a TAT/PPDT plate is: a black-and-white drawing, print or photograph
  // of people in an everyday situation. One check for both sources, the PC
  // and the phone, and for the cards kept from before (which carry no medium
  // and so do not pass). Everything matched is the record's own title,
  // classification, medium and subject words.
  var PIC_MEDIUM_OK = /\b(drawings?|prints?|sketch(es)?|etchings?|lithographs?|charcoal|graphite|pencil|crayon|ink|chalk|woodcuts?|engravings?|drypoints?|aquatints?|mezzotints?|photogravures?|photo|photos|photographs?|photographic|gelatin silver|albumen|platinum|negatives?)\b/i;
  // Colour media, read from the classification and the first part of the
  // medium ("Pen and brown ink, heightened with white watercolor" is ink).
  var PIC_MEDIUM_BAD = /\b(oil|oils|paintings?|tempera|gouache|watercolou?rs?|pastels?|acrylics?|enamel|fresco|miniature|sculpture|vessels?|ceramics?|textiles?|furniture)\b/i;
  var PIC_COLOUR = /\b(colou?r|colou?rs|colou?red|polychrome|chromolithograph\w*|photochrom\w*|hand-colou?red|autochrome\w*|transparenc(y|ies))\b/i;
  var PIC_SAT_MAX = 20; // the museum's dominant-colour saturation, when it has one
  var PIC_PEOPLE = new RegExp('\\b(people|persons?|man|men|woman|women|boys?|girls?|child|children|kids?|bab(y|ies)|infants?|family|families|figures?|' +
    'workers?|workm[ae]n|labou?rers?|labou?r|soldiers?|troops|sailors?|farmers?|farmhands?|peasants?|villagers?|crowds?|mothers?|fathers?|' +
    'sons?|daughters?|brothers?|sisters?|couples?|students?|pupils?|teachers?|schoolchildren|doctors?|nurses?|patients?|musicians?|dancers?|' +
    'players?|hunters?|fisherm[ae]n|shepherds?|herdsm[ae]n|blacksmiths?|miners?|weavers?|spinners?|potters?|carpenters?|masons?|cooks?|' +
    'vendors?|peddlers?|pedlars?|merchants?|traders?|shoppers?|travell?ers?|pilgrims?|riders?|horsem[ae]n|beggars?|guards?|officers?|' +
    'policem[ae]n|firem[ae]n|refugees?|migrants?|tenants?|sharecroppers?|pickers?|harvesters?|reapers?|mowers?|plou?ghm[ae]n|wives|wife|' +
    'husbands?|grandmothers?|grandfathers?|youths?|lads?|gentlem[ae]n|ladies|lady|friends?|neighbou?rs?|spectators?|audience|gathering|' +
    'meeting|procession|parade|picnic|everyday life|genre|occupations|group portraits?|playing|working|reading|talking)\\b', 'i');
  // Gatherings that are people even when no person is named, counted only
  // when nothing says "landscape" (a street or a village alone is often empty:
  // Whistler's "Street at Saverne" has one tiny figure).
  var PIC_PLACE = /\b(market|marketplace|bazaar|fair|festival|wedding|dance|feast|celebration|urban life|farm life|rural life)\b/i;
  var PIC_LAND = /\b(landscapes?|seascapes?|cityscapes?|views? of|view from|approach to|panorama|scenery|mountains?|hills?|hillside|valley|rivers?|lakes?|canal|shore|coast|beach|fields?|meadow|trees?|woods|forest|ruins|clouds|sky|bridges?|roads?|path|streets?|buildings?|architecture|cathedral|castle|church|houses?|cottages?|town|city|wilderness)\b/i;
  var PIC_OBJECT = /\b(still lifes?|still-life|vases?|vessels?|pots?|pottery|jars?|jugs?|bowls?|teapots?|cups?|goblets?|bottles?|ewers?|urns?|amphora|krater|kylix|dish(es)?|flowers?|bouquet|fruits?|specimens?|ornaments?|ornamental|designs? for|patterns?|wallpaper|textiles?|furniture|chairs?|maps?|coins?|medals?|abstract(ions?)?|compositions?|alphabets?|letters?|lettering|calligraphy|architectural|elevation|floor plan|trademarks?|posters?|book ?plates?|title pages?|frontispiece|hands|skulls?|skeletons?|anatomy|costume)\b/i;
  // Not for a practice plate: nudes, the dead and violence, and religious or
  // mythological scenes (a TAT story is about everyday people).
  var PIC_UNFIT = /\b(nudes?|naked|nudity|erotic\w*|bathers?|bathing|baths?|corpses?|dead|death|executions?|hang(ing|ed)|lynch\w*|massacre|murder\w*|suicide|torture|brawl|combat|slaves?|slavery|burial|graves?|cemetery|coffins?|crucifixion|christ|jesus|virgin|madonna|manger|nativity|saints?|apostles?|genie|winged|angels?|biblical|bible|holy|passion|gods?|goddess(es)?|venus|cupids?|bacchus|mytholog\w*|allegor\w*|nymphs?|satyrs?|demons?|devils?|monsters?|witch(es)?|caricatures?|calavera|psyche|disasters of war)\b/i;
  // One head or a figure study is not a situation.
  var PIC_SOLO = /^(portrait|self-portrait|head|bust|profile|study of a (man|woman|head|girl|boy))\b|\b(self-portrait|portrait bust|bust of|head of|heads of)\b/i;
  var PIC_STUDY = /\b(studies|study for|study of|figure study|sheet of|half-length|academ\w+|recto|verso|model|anatom\w+)\b/i;
  var PIC_GROUP = /\b(family|group|children|couple|and|with|mother|father|crowd|men|women)\b/i;

  // c: a picture card or candidate ({title, meta: {k kind, c classification,
  // m medium, s saturation or null, t subject words}}). Says why not, for the
  // smoke test and for anyone reading the code.
  function discPicOk(c) {
    var m = c && c.meta;
    if (!m || typeof m !== 'object') return { ok: false, why: 'unchecked' };
    var medium = String(m.m || '');
    var title = String(c.title || '');
    var subj = String(m.t || '');
    if (!PIC_MEDIUM_OK.test(String(m.k || '') + ' ' + medium)) return { ok: false, why: 'medium' };
    if (PIC_MEDIUM_BAD.test(String(m.c || '') + ' ' + medium.split(/[,;(]/)[0]) || PIC_COLOUR.test(medium)) return { ok: false, why: 'colour' };
    if (typeof m.s === 'number' && m.s > PIC_SAT_MAX) return { ok: false, why: 'saturation' };
    if (PIC_UNFIT.test(title + '; ' + subj)) return { ok: false, why: 'unfit' };
    if (PIC_OBJECT.test(title)) return { ok: false, why: 'object' };
    if (PIC_SOLO.test(title) && !PIC_GROUP.test(title)) return { ok: false, why: 'portrait' };
    if (PIC_STUDY.test(title)) return { ok: false, why: 'study' };
    var text = title + '; ' + subj;
    if (PIC_PEOPLE.test(text)) return { ok: true, why: 'people' };
    if (PIC_PLACE.test(text) && !PIC_LAND.test(text)) return { ok: true, why: 'place' };
    return { ok: false, why: 'no-people' };
  }

  // A picture query: "aic:family scene etching@2" = the museum, page 2.
  // Queries kept from 1.0.28 have no source and are dropped (discState).
  function discPicParts(q) {
    var base = discBase('pic', q);
    var m = /^(aic|loc):(.+)$/.exec(base);
    var src = m ? m[1] : 'aic';
    var seed = (m ? m[2] : base).trim();
    return { src: src, seed: seed, words: src === 'loc' ? discPicPlain(seed) || seed : seed, page: discPage(q) };
  }
  // The scene words without the kind of picture: "drawing of workers" → "workers".
  function discPicPlain(seed) {
    return String(seed || '').replace(DISC_PIC_MEDIUM, ' ').replace(/\s+/g, ' ').trim()
      .replace(/^(of|in|a|the) /, '').replace(/ (of|in|a|the)$/, '');
  }
  function discPicMedium(seed) {
    var m = String(seed || '').match(DISC_PIC_MEDIUM);
    return m ? m[0] : 'drawing';
  }
  function discSrcPaused(src) {
    return (DISC.pause[src] || 0) > Date.now();
  }
  function discQOk(kind, q) {
    return kind !== 'pic' || !discSrcPaused(discPicParts(q).src);
  }

  // Words a WAT set must never carry, whatever the word source returns.
  var DISC_BLOCK_STEM = /^(fuck|shit|bitch|whore|slut|porn|cunt|pussy|asshole|retard|nigg|fag)/;
  var DISC_BLOCK_WORD = {};
  ['rape', 'raped', 'rapist', 'dick', 'cock', 'arse', 'damn', 'crap', 'piss', 'pissed', 'nude', 'naked', 'sex', 'sexy',
    'suicide', 'murder', 'murderer', 'cocaine', 'heroin', 'idiot', 'moron', 'tit', 'tits', 'boob', 'boobs', 'bastard',
    'booze', 'slave'].forEach(function (w) { DISC_BLOCK_WORD[w] = 1; });

  // SRT: openings ("He was ... when") and events, each tagged with the places it
  // fits, so a situation always reads as one believable moment. Written for
  // this app in the usual SRT form; the pronouns follow the person.
  var SRT_SETUPS = [
    ['road bus exam', '{He} was going for {his} exam by bus when'],
    ['road', '{He} was riding {his} scooter to the market when'],
    ['road', '{He} was returning home late at night in an auto-rickshaw when'],
    ['road bus', '{He} was on a long bus journey to {his} uncle\'s town when'],
    ['road', '{He} was cycling to the coaching centre early in the morning when'],
    ['road', '{He} was driving {his} father\'s car on the highway when'],
    ['road', '{He} was waiting at a busy traffic signal on {his} way to an interview when'],
    ['rail onboard', '{He} was travelling by train to join {his} new college when'],
    ['rail station', '{He} was waiting at the railway station for a delayed train when'],
    ['rail onboard', '{He} was going home for the festival in a crowded train when'],
    ['rail onboard exam', '{He} was travelling by train to another city for an entrance exam when'],
    ['home', '{He} was alone at home studying for a test when'],
    ['home', '{He} was helping {his} mother in the kitchen when'],
    ['home', '{He} was looking after {his} younger brother while {his} parents were away when'],
    ['home', '{He} had just come home after a long day when'],
    ['home', '{He} was getting the house ready for a family function when'],
    ['home', '{He} was sleeping in {his} room late at night when'],
    ['campus', '{He} was the class monitor on a school trip when'],
    ['campus', '{He} was leading {his} college team at an inter-college fest when'],
    ['campus', '{He} was working on a project in the college library when'],
    ['campus', '{He} was organising the annual day function of {his} school when'],
    ['campus', '{He} was staying in the college hostel during the holidays when'],
    ['hall', '{He} was writing {his} final exam in the hall when'],
    ['hall', '{He} was sitting for an entrance test in a new city when'],
    ['work', '{He} had just joined a new job in a factory when'],
    ['work', '{He} was working late in the office to finish a report when'],
    ['work', '{He} was looking after {his} uncle\'s shop for the day when'],
    ['work', '{He} was supervising labourers at a building site when'],
    ['work', '{He} was on {his} first day as a trainee in a bank when'],
    ['ground', '{He} was captain of the football team in a final match when'],
    ['ground', '{He} was practising for a district athletics meet when'],
    ['ground', '{He} was playing cricket with friends in the colony ground when'],
    ['ground', '{He} was the referee of a local kabaddi match when'],
    ['water', '{He} was swimming with friends in the river when'],
    ['water', '{He} was on a boat ride across a lake with a group of tourists when'],
    ['village', '{He} had gone to {his} native village for the holidays when'],
    ['village', '{He} was helping farmers in the fields at harvest time when'],
    ['village', '{He} was at a village fair with {his} cousins when'],
    ['village', '{He} was the only educated youth in a small village when'],
    ['village', '{He} was teaching children in the village school as a volunteer when'],
    ['outdoor', '{He} was leading a group of friends on a trek in the hills when'],
    ['outdoor', '{He} was at an NCC camp far from the town when'],
    ['outdoor', '{He} was camping with {his} scout troop near a forest when'],
    ['outdoor', '{He} was on a mountain trip with {his} classmates when'],
    ['city', '{He} was shopping in a crowded market when'],
    ['city', '{He} was walking back from the cinema with friends when'],
    ['city', '{He} was attending a wedding in the city when'],
    ['hosp', '{He} was standing in a long queue at the hospital to see a doctor when']
  ];
  var SRT_EVENTS = [
    ['accident', 'a speeding truck hit a motorcyclist just ahead and drove away', 'road city village'],
    ['accident', 'the vehicle in front overturned and its passengers were trapped inside', 'road'],
    ['accident', 'an old man slipped on the steps and fell badly near {him}', 'rail city campus work hosp'],
    ['accident', 'two cars collided at the turning and one driver was bleeding', 'road city'],
    ['accident', 'a child running across the road was knocked down by a bike', 'road city village'],
    ['fire', 'smoke started pouring out of the next building and people began to panic', 'city work home campus hosp'],
    ['fire', 'the gas cylinder in the kitchen caught fire', 'home village'],
    ['fire', 'a fire broke out in a crowded shop nearby', 'city village road'],
    ['fire', 'the dry grass around the camp caught fire in the strong wind', 'outdoor'],
    ['fire', 'a short circuit set the wiring on fire and the lights went out', 'home campus work hall'],
    ['fire', 'smoke started coming out of the next coach and passengers rushed to the doors', 'onboard'],
    ['flood', 'heavy rain flooded the road and the water kept rising', 'road city village'],
    ['flood', 'the river overflowed and the low-lying houses started going under water', 'village outdoor'],
    ['flood', 'a friend slipped into the fast-flowing water and could not swim', 'water outdoor'],
    ['flood', 'word came that the dam upstream had been opened and the area would flood', 'village outdoor water'],
    ['flood', 'rain water entered the ground floor and the elderly could not move out', 'home city'],
    ['theft', '{he} saw a man quietly cutting open a passenger\'s bag', 'bus onboard station city'],
    ['theft', '{he} found that {his} wallet with all {his} money and ID card was gone', 'road rail city campus hall hosp'],
    ['theft', '{he} saw two boys breaking the lock of a neighbour\'s house', 'home city village'],
    ['theft', 'a shopkeeper accused {him} of stealing something {he} had not taken', 'city'],
    ['theft', '{he} noticed that the cash box was open and money was missing', 'work campus'],
    ['injured', 'a friend fell from a height and could not move his leg', 'outdoor campus'],
    ['injured', 'a labourer was badly hurt by a falling iron rod', 'work city'],
    ['injured', 'a co-passenger suddenly fainted and was breathing with difficulty', 'bus onboard water'],
    ['injured', 'a player collapsed on the ground holding his chest', 'ground'],
    ['injured', 'a stray dog bit a small child who started crying loudly', 'village city home'],
    ['injured', 'a candidate sitting next to {him} fainted in the heat', 'hall'],
    ['lost', '{he} found a small child crying alone who could not tell his address', 'city rail village'],
    ['lost', 'one member of the group was missing at the head count', 'outdoor campus water'],
    ['lost', 'an old woman who had lost her way asked {him} for help', 'city rail road hosp'],
    ['lost', 'the child {he} was looking after went missing in the crowd', 'city village'],
    ['lost', 'a confused old man was wandering on the road, not knowing where he lived', 'road village city'],
    ['exam', '{he} realised that {he} had left {his} admit card at home', 'exam'],
    ['exam', '{he} learnt that the exam time had been changed and {he} was already late', 'exam'],
    ['exam', 'a classmate asked {him} to help him cheat', 'hall campus'],
    ['exam', '{he} fell ill the night before an important exam', 'home campus'],
    ['exam', 'the question paper had many questions from topics {he} had not prepared', 'hall'],
    ['exam', '{his} pen stopped working in the middle of the paper', 'hall'],
    ['team', 'two members of {his} team started quarrelling over who would get the credit', 'campus work ground'],
    ['team', 'the best player refused to play because he was not made captain', 'ground'],
    ['team', '{his} team lost badly and everyone started blaming one another', 'ground campus'],
    ['team', 'a team member did not do his share and the deadline was the next day', 'campus work'],
    ['team', 'the group refused to follow {his} plan and wanted to turn back', 'outdoor campus water'],
    ['village', 'two families started fighting over the boundary of a field', 'village'],
    ['village', 'some villagers refused to send their daughters to school', 'village'],
    ['village', 'a quarrel broke out at the hand-pump over who would fill water first', 'village'],
    ['village', 'the village head was misusing money meant for a new road', 'village'],
    ['village', 'people blamed a poor family for a theft without any proof', 'village city'],
    ['snake', 'a snake came out of the bushes and bit a friend on the leg', 'outdoor village ground'],
    ['snake', '{he} saw a cobra entering the room where children were sleeping', 'home village'],
    ['snake', 'a snake was found inside the classroom and the students panicked', 'campus'],
    ['snake', 'a farmer was bitten by a snake and the nearest hospital was far away', 'village'],
    ['snake', 'a big snake was lying across the narrow path ahead of the group', 'outdoor village'],
    ['power', 'the power suddenly went off and the lift stopped between two floors', 'work city hosp'],
    ['power', 'the power went off for the whole night before {his} exam', 'home campus'],
    ['power', 'the lights failed in the middle of the function and the crowd grew restless', 'campus city'],
    ['power', 'the power failed in a ward where a patient needed oxygen', 'hosp'],
    ['power', 'an electric wire snapped in the storm and fell on the wet road', 'road city village'],
    ['missed', '{he} missed the last train and was stranded at the station at night', 'station'],
    ['missed', 'the bus broke down in the middle of nowhere and it was getting dark', 'bus'],
    ['missed', '{his} train was cancelled and {he} had to reach an interview the next morning', 'station'],
    ['missed', '{he} got down at a station to buy water and the train started moving', 'onboard'],
    ['missed', 'a road block meant {he} would not reach on time', 'road city'],
    ['money', '{he} found a purse with a large amount of cash and some documents', 'road rail city campus village'],
    ['money', 'a stranger asked {him} for money saying his wife was in hospital', 'city rail road hosp'],
    ['money', 'a friend asked {him} to lie to {his} parents about borrowed money', 'home campus'],
    ['money', '{he} was offered a bribe to keep quiet about a mistake {he} had seen', 'work'],
    ['money', '{he} learnt that {his} father had lost a lot of money in business', 'home'],
    ['health', '{his} mother suddenly had severe chest pain', 'home'],
    ['health', 'many people in the village fell sick after drinking water from the well', 'village'],
    ['health', 'a friend had a high fever and there was no doctor nearby', 'outdoor village campus'],
    ['health', '{he} saw a man lying unconscious by the roadside while people walked past', 'road city'],
    ['health', '{he} sprained {his} ankle badly but the group still had a long way to go', 'outdoor'],
    ['health', 'the heat was so severe that two players fainted on the field', 'ground'],
    ['storm', 'a sudden storm uprooted trees and blocked the road', 'road village outdoor'],
    ['storm', 'the ground started shaking and cracks appeared in the walls', 'home campus work city hall hosp'],
    ['storm', 'a landslide blocked the path and it began to rain heavily', 'outdoor road'],
    ['storm', 'lightning struck a tree under which people were sheltering', 'village ground outdoor'],
    ['storm', 'a hailstorm destroyed the crop the family depended on', 'village'],
    ['storm', 'strong winds made the boat rock dangerously', 'water']
  ];
  var SRT_CATS = {
    accident: 'accidents', fire: 'fire', flood: 'floods and rain', theft: 'theft', injured: 'someone hurt',
    lost: 'someone lost', exam: 'exam trouble', team: 'team conflict', village: 'village disputes', snake: 'snakes',
    power: 'power cuts', missed: 'missed trains and buses', money: 'money and honesty', health: 'sudden illness',
    storm: 'storms and earthquakes'
  };
  var SRT_PLACES = {
    road: 'on the road', bus: 'on a bus', rail: 'by train', onboard: 'on a train', station: 'at a station',
    exam: 'on the way to an exam', home: 'at home', campus: 'at school or college', hall: 'in the exam hall',
    work: 'at work', ground: 'on the sports ground', water: 'on the water', village: 'in a village',
    outdoor: 'on a trek or camp', city: 'in the city', hosp: 'at a hospital'
  };
  // Which situations are in the news today: headlines only pick the topical
  // categories, they are never turned into situations.
  var SRT_NEWS = {
    accident: /accident|crash|collision|collide|overturn/i, fire: /\bfire|blaze/i, flood: /flood|heavy rain|cloudburst|waterlog/i,
    theft: /theft|thief|robber|stolen|loot|snatch/i, injured: /injur|wounded|hurt/i, lost: /missing|kidnap/i,
    exam: /\bexam|paper leak|admit card|\bneet\b|\bjee\b/i, team: /\bteam\b|captain|squad/i,
    village: /village|panchayat|land dispute|sarpanch/i, snake: /snake|cobra/i, power: /power cut|outage|blackout/i,
    missed: /train|cancelled|delayed|stranded/i, money: /scam|fraud|bribe|cheat/i,
    health: /outbreak|fever|dengue|heat ?stroke|illness/i, storm: /storm|earthquake|landslide|lightning|hailstorm|cyclone/i
  };
  var DISC_STOP = {};
  ('the and was his her him she for who not had one but all are out off new two with when that from into were been have ' +
    'they their there about after before while where which would could some just very your this them then than what over ' +
    'under also will being other only still long more most such many much each ahead near next away back down upon untitled ' +
    'scene view').split(' ').forEach(function (w) { DISC_STOP[w] = 1; });

  function discState() {
    var d = S.config.discover;
    if (!d || typeof d !== 'object' || d.v !== 1) {
      d = { v: 1 };
      S.config.discover = d;
      DISC.seenMap = null;
    }
    ['seen', 'queries', 'strat', 'cards', 'status', 'next', 'tokens', 'last', 'related', 'added'].forEach(function (k) {
      if (!d[k] || typeof d[k] !== 'object' || Array.isArray(d[k])) d[k] = {};
    });
    DISC_KINDS.forEach(function (k) {
      if (!Array.isArray(d.seen[k])) d.seen[k] = [];
      if (!d.queries[k] || typeof d.queries[k] !== 'object') d.queries[k] = {};
      if (!d.strat[k] || typeof d.strat[k] !== 'object') d.strat[k] = {};
      if (!Array.isArray(d.cards[k])) d.cards[k] = [];
    });
    // 1.0.28 searched the museum for any kind of work and brought colour
    // paintings and pots: its picture searches (no source) are forgotten, and
    // kept picture cards that do not pass today's check go, on every load.
    if (d.pv !== 2) {
      Object.keys(d.queries.pic).forEach(function (q) { if (!/^(aic|loc):/.test(q)) delete d.queries.pic[q]; });
      if (d.next.pic && !/^(aic|loc):/.test(d.next.pic)) delete d.next.pic;
      d.strat.pic = {};
      d.pv = 2;
    }
    if (DISC.checkedFor !== d) {
      DISC.checkedFor = d;
      d.cards.pic = d.cards.pic.filter(function (c) { return discPicOk(c).ok; });
    }
    return d;
  }

  // Lists are capped here, so the store never grows without end.
  function discTrim() {
    var d = discState();
    DISC_KINDS.forEach(function (k) {
      var Q = d.queries[k];
      var keys = Object.keys(Q);
      if (keys.length > DISC_QUERY_CAP) {
        keys.sort(function (a, b) { return (Q[a].at || 0) - (Q[b].at || 0); });
        keys.slice(0, keys.length - DISC_QUERY_CAP).forEach(function (x) { delete Q[x]; });
      }
      if (d.cards[k].length > DISC_CARD_CAP) d.cards[k].length = DISC_CARD_CAP;
    });
    var rel = Object.keys(d.related);
    if (rel.length > 60) rel.slice(0, rel.length - 60).forEach(function (x) { delete d.related[x]; });
    var added = Object.keys(d.added);
    if (added.length > 2000) added.slice(0, added.length - 2000).forEach(function (x) { delete d.added[x]; });
  }

  function discSave(now) {
    if (DISC.saveTimer) clearTimeout(DISC.saveTimer);
    var go = function () {
      DISC.saveTimer = null;
      discTrim();
      return window.api.setConfig({ discover: S.config.discover });
    };
    if (now) return go();
    DISC.saveTimer = setTimeout(go, 700);
    return null;
  }

  function discHash(s) {
    var h = 5381;
    s = String(s);
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  function capWord(w) {
    var s = String(w || '');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // Queries: WAT "courage" or "courage@2" (the next 60 related words); pictures
  // "villagers" or "villagers@3" (a page of results); SRT "fire" or
  // "fire|road" (a category, narrowed to one kind of place).
  function discBase(kind, q) {
    return String(q || '').split(kind === 'srt' ? '|' : '@')[0];
  }
  function discPage(q) {
    return Math.max(1, parseInt(String(q || '').split('@')[1], 10) || 1);
  }
  function discQLabel(kind, q) {
    if (kind === 'srt') {
      var p = String(q || '').split('|');
      return (SRT_CATS[p[0]] || p[0]) + (p[1] ? ' ' + (SRT_PLACES[p[1]] || p[1]) : '');
    }
    if (kind === 'pic') {
      var pp = discPicParts(q);
      return '\'' + pp.words + '\' (' + (pp.src === 'loc' ? 'Library of Congress' : 'museum') + ')' + (pp.page > 1 ? ' page ' + pp.page : '');
    }
    var page = discPage(q);
    return '\'' + discBase(kind, q) + '\'' + (page > 1 ? (kind === 'wat' ? ' (more words)' : ' page ' + page) : '');
  }
  function discMutNote(kind, to) {
    return 'Old search gave repeats — trying ' + discQLabel(kind, to) + ' instead';
  }

  function discSeenMap(kind) {
    var d = discState();
    if (!DISC.seenMap) DISC.seenMap = {};
    if (!DISC.seenMap[kind]) {
      var m = Object.create(null);
      d.seen[kind].forEach(function (fp) { m[fp] = 1; });
      DISC.seenMap[kind] = m;
    }
    return DISC.seenMap[kind];
  }
  function discMarkSeen(kind, fps) {
    var d = discState();
    var m = discSeenMap(kind);
    (fps || []).forEach(function (fp) {
      if (fp && !m[fp]) { m[fp] = 1; d.seen[kind].push(fp); }
    });
    if (d.seen[kind].length > DISC_SEEN_CAP) {
      d.seen[kind].splice(0, d.seen[kind].length - DISC_SEEN_CAP).forEach(function (fp) { delete m[fp]; });
    }
  }
  // What the app already holds counts as seen: every WAT word in a set or
  // attempted, every SRT situation in a set, every picture already in a pool.
  function discInApp(kind) {
    var m = Object.create(null);
    if (kind === 'wat') {
      allSets('wat').forEach(function (s) { (s.items || []).forEach(function (w) { m['w:' + wkey(w)] = 1; }); });
      attemptedWords().forEach(function (x) { m['w:' + wkey(x.w)] = 1; });
    } else if (kind === 'srt') {
      allSets('srt').forEach(function (s) { (s.items || []).forEach(function (t) { m['t:' + textKey(t)] = 1; }); });
    } else {
      (S.tatLibrary || []).concat(S.tatClassic || [], S.ppdt || []).forEach(function (p) {
        if (p && p.id) m['p:' + String(p.id).replace(/^aic-/, '')] = 1;
      });
      (S.tatImages || []).forEach(function (f) {
        var x = /(aic|loc)-([a-z0-9]+)\.jpe?g$/i.exec(String(f || ''));
        if (x) m['p:' + (x[1].toLowerCase() === 'loc' ? 'loc-' : '') + x[2].toLowerCase()] = 1;
      });
      Object.keys(discState().added).forEach(function (id) { m['p:' + id] = 1; });
    }
    return m;
  }

  function discWordOk(w) {
    if (!/^[a-z][a-z -]{1,12}[a-z]$/.test(w) || /[ -]{2}/.test(w)) return false;
    return !w.split(/[ -]/).some(function (p) { return DISC_BLOCK_WORD[p] || DISC_BLOCK_STEM.test(p); });
  }

  // Likes and dislikes are kept as word weights (-5..5), so what you add pulls
  // the finder towards queries with those words and what you turn down pushes
  // it away.
  function discTokens(text) {
    var seen = {};
    return (String(text || '').toLowerCase().match(/[a-z]{3,}/g) || []).filter(function (t) {
      if (DISC_STOP[t] || seen[t]) return false;
      seen[t] = 1;
      return true;
    }).slice(0, 12);
  }
  function discNudge(words, delta) {
    var t = discState().tokens;
    words.forEach(function (w) {
      var v = Math.max(-5, Math.min(5, (t[w] || 0) + delta));
      if (v) t[w] = v; else delete t[w];
    });
    var keys = Object.keys(t);
    if (keys.length > DISC_TOKEN_CAP) {
      keys.sort(function (a, b) { return Math.abs(t[a]) - Math.abs(t[b]); });
      keys.slice(0, keys.length - DISC_TOKEN_CAP).forEach(function (k) { delete t[k]; });
    }
  }
  function discBoost(text) {
    var t = discState().tokens;
    var ws = discTokens(text);
    if (!ws.length) return 0;
    var sum = 0;
    ws.forEach(function (w) { sum += t[w] || 0; });
    return Math.max(-1, Math.min(1, sum / ws.length / 5));
  }
  function discQText(kind, q) {
    return String(q || '').replace(/[@|]/g, ' ');
  }
  function discTopical(q) {
    var t = discState().topical;
    var n = t && t.cats ? t.cats[String(q || '').split('|')[0]] || 0 : 0;
    return Math.min(1, n / 3);
  }

  function discQ(kind, q, from, how) {
    var Q = discState().queries[kind];
    if (!Q[q]) Q[q] = { runs: 0, results: 0, fresh: 0, likes: 0, dislikes: 0, y: 0.6, at: Date.now(), from: from || '', how: how || '' };
    return Q[q];
  }
  // A query's worth: the recent share of new results (y, a running average,
  // so a worn-out query falls fast), plus what you liked minus what you turned
  // down, plus the word weights, plus (SRT) whether it is in today's news.
  function discScore(kind, q) {
    var r = discState().queries[kind][q];
    var boost = 0.3 * discBoost(discQText(kind, q)) + (kind === 'srt' ? 0.2 * discTopical(q) : 0);
    if (!r) return 0.6 + boost;
    return r.y + 0.5 * (r.likes - r.dislikes) / (r.likes + r.dislikes + 2) + boost;
  }
  // Picture seeds run on each source that is not resting (see discRun).
  function discSeeds(kind) {
    if (kind === 'srt') return Object.keys(SRT_CATS);
    if (kind === 'pic') {
      var out = [];
      DISC_SEEDS.pic.forEach(function (s) {
        Object.keys(DISC_PIC_SRC).forEach(function (src) { if (!discSrcPaused(src)) out.push(src + ':' + s); });
      });
      return out;
    }
    return DISC_SEEDS[kind];
  }
  function discPick(kind) {
    var d = discState();
    var Q = d.queries[kind];
    if (d.next[kind]) {
      var nx = d.next[kind];
      delete d.next[kind];
      if (discQOk(kind, nx)) return nx;
    }
    var seeds = discSeeds(kind);
    var untried = seeds.filter(function (s) { return !Q[s] || !Q[s].runs; })
      .concat(Object.keys(Q).filter(function (k) { return !Q[k].runs && seeds.indexOf(k) < 0 && discQOk(kind, k); }));
    var good = Object.keys(Q).filter(function (k) { return Q[k].runs > 0 && Q[k].y >= 0.3 && discQOk(kind, k); });
    var best = function (list) {
      var top = null;
      var ts = -1e9;
      list.forEach(function (k) {
        var s = discScore(kind, k) + Math.random() * 0.08;
        if (s > ts) { ts = s; top = k; }
      });
      return top;
    };
    if (untried.length && (!good.length || Math.random() < DISC_EXPLORE)) return best(untried);
    if (good.length) return best(good);
    var known = Object.keys(Q);
    return best(untried.length ? untried : known.length ? known : seeds);
  }

  function discStratY(kind, how) {
    var st = discState().strat[kind][how];
    return st && st.n ? st.y : 0.55;
  }
  function discSrtGroups(cat) {
    var groups = {};
    SRT_EVENTS.forEach(function (e) { if (e[0] === cat) e[2].split(' ').forEach(function (g) { groups[g] = 1; }); });
    return Object.keys(groups);
  }
  function discNextTheme(kind, base) {
    var Q = discState().queries[kind];
    var best = null;
    var bs = -1e9;
    discSeeds(kind).forEach(function (s) {
      var r = Q[s];
      if (s === base || (r && r.runs && r.y < 0.3)) return;
      var sc = -(r ? r.runs : 0) * 0.5 + (r ? r.y : 0.6) + 0.3 * discBoost(s) + (kind === 'srt' ? 0.4 * discTopical(s) : 0) + Math.random() * 0.05;
      if (sc > bs) { bs = sc; best = s; }
    });
    return best;
  }
  function discRelated(kind, base, cands) {
    var Q = discState().queries[kind];
    if (kind === 'pic') {
      // A word related to the scene, on the same source ("aic:labourers drawing").
      var pp = discPicParts(base);
      return (discState().related[discPicPlain(pp.seed)] || []).map(function (w) {
        return pp.src + ':' + (pp.src === 'aic' ? w + ' ' + discPicMedium(pp.seed) : w);
      }).filter(function (k) { return k !== base && !Q[k]; })[0] || null;
    }
    var best = null;
    var bs = -1e9;
    (cands || []).forEach(function (c, i) {
      var w = c && c.text;
      if (!/^[a-z]{4,12}$/.test(w || '') || w === base || Q[w]) return;
      var sc = discBoost(w) - i * 0.01;
      if (sc > bs) { bs = sc; best = w; }
    });
    return best;
  }
  // The self-change: the possible new queries for a worn-out one, and the
  // kind of change that has brought the most new items so far (now and then
  // another one, so a better kind can still be found).
  function discMutate(kind, q, cands, extra) {
    var Q = discState().queries[kind];
    var base = discBase(kind, q);
    var page = discPage(q);
    var opts = {};
    var order = [];
    var put = function (how, to) {
      if (!to || to === q || (Q[to] && Q[to].runs && Q[to].y < 0.3)) return;
      opts[how] = to;
      order.push(how);
    };
    if (kind === 'wat') {
      put('related', discRelated(kind, base, cands));
      put('theme', discNextTheme(kind, base));
      if (page < 2) put('page', base + '@2');
    } else if (kind === 'pic') {
      if (page < 8 && (!extra || !extra.totalPages || extra.totalPages > page)) put('page', base + '@' + (page + 1));
      // The same scene from the other source: which one pays off is learned too.
      var pp = discPicParts(q);
      var other = pp.src === 'aic' ? 'loc' : 'aic';
      if (!discSrcPaused(other)) put('source', other + ':' + pp.seed);
      put('related', discRelated(kind, base, cands));
      put('theme', discNextTheme(kind, base));
    } else {
      var p = String(q).split('|');
      var groups = discSrtGroups(p[0]).filter(function (g) {
        return g !== p[1] && !Q[p[0] + '|' + g] && srtCombos(p[0], g).length >= 3;
      }).sort(function (a, b) { return srtCombos(p[0], b).length - srtCombos(p[0], a).length; });
      if (groups.length) put('place', p[0] + '|' + groups[0]);
      put('theme', discNextTheme(kind, p[0]));
    }
    if (!order.length) return null;
    var how = Math.random() < 0.2
      ? order[Math.floor(Math.random() * order.length)]
      : order.slice().sort(function (a, b) { return discStratY(kind, b) - discStratY(kind, a); })[0];
    return { from: q, to: opts[how], how: how };
  }

  // One finished run of a query: its results are sorted into new and already
  // seen, the query's record is updated, and a run that was mostly repeats
  // changes the query (the change is recorded as a query of its own). No
  // network here, so the smoke test can drive it with made-up results.
  function discRecordRun(kind, q, cands, extra) {
    var d = discState();
    var seen = discSeenMap(kind);
    var inApp = (extra && extra.inApp) || discInApp(kind);
    var fresh = [];
    var inRun = {};
    var total = 0;
    (cands || []).forEach(function (c) {
      if (!c || !c.fp || inRun[c.fp]) return;
      inRun[c.fp] = 1;
      total++;
      // A picture is also known by its title: a museum often holds several
      // impressions of one print.
      if (seen[c.fp] || inApp[c.fp] || (c.tk && (inApp[c.tk] || (kind === 'pic' && seen[c.tk])))) return;
      fresh.push(c);
    });
    var runYield = total ? fresh.length / total : 0;
    // Pictures: the candidates are only those that passed the plate check, so
    // a run that leaves too few of them to fill the screen counts as a poor one.
    if (kind === 'pic') runYield *= Math.min(1, total / DISC_PER_RUN.pic);
    var r = discQ(kind, q);
    r.y = r.runs ? 0.5 * r.y + 0.5 * runYield : runYield;
    r.runs++;
    r.results += total;
    r.fresh += fresh.length;
    r.at = Date.now();
    if (r.how && r.runs === 1) {
      var st = d.strat[kind][r.how] || (d.strat[kind][r.how] = { n: 0, y: 0 });
      st.y = (st.y * st.n + runYield) / (st.n + 1);
      st.n++;
    }
    var out = { query: q, results: total, fresh: fresh, repeats: total - fresh.length, rate: total ? 1 - runYield : 1, mutated: null };
    if (out.rate >= DISC_REPEAT) {
      var m = discMutate(kind, q, cands, extra || {});
      if (m) {
        discQ(kind, m.to, q, m.how);
        out.mutated = m;
      }
    }
    return out;
  }

  // SRT situations, written on the device.
  function srtCombos(cat, group) {
    var out = [];
    SRT_EVENTS.forEach(function (e, ei) {
      if (e[0] !== cat) return;
      var eg = e[2].split(' ');
      SRT_SETUPS.forEach(function (s, si) {
        var sg = s[0].split(' ');
        if (group && sg.indexOf(group) < 0) return;
        if (sg.some(function (g) { return eg.indexOf(g) >= 0; })) out.push([si, ei]);
      });
    });
    return out;
  }
  function srtText(si, ei) {
    var she = (si + ei) % 2 === 1;
    var P = she ? { He: 'She', he: 'she', his: 'her', him: 'her' } : { He: 'He', he: 'he', his: 'his', him: 'him' };
    var fill = function (t) { return t.replace(/\{(He|he|his|him)\}/g, function (_, k) { return P[k]; }); };
    return fill(SRT_SETUPS[si][1]) + ' ' + fill(SRT_EVENTS[ei][1]) + '. ' + P.He + '…';
  }
  function srtCands(q) {
    var p = String(q).split('|');
    return shuffle(srtCombos(p[0], p[1] || '')).slice(0, 12).map(function (c) {
      var text = srtText(c[0], c[1]);
      return {
        fp: 's:' + discHash(SRT_SETUPS[c[0]][1] + '|' + SRT_EVENTS[c[1]][1]),
        tk: 't:' + textKey(text),
        text: text,
        cat: p[0],
        grp: SRT_SETUPS[c[0]][0],
        q: q
      };
    });
  }

  function discFetch(kind, q) {
    var base = discBase(kind, q);
    var page = discPage(q);
    var fail = function () { return { ok: false, error: 'network' }; };
    if (kind === 'srt') return Promise.resolve({ ok: true, cands: srtCands(q) });
    if (kind === 'wat') {
      if (!window.api.onlineWords) return Promise.resolve({ ok: false, error: 'unsupported' });
      return Promise.resolve(window.api.onlineWords({ theme: base, count: page > 1 ? 120 : 60 })).then(function (res) {
        if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'network' };
        var words = (res.words || []).map(function (w) { return String(w).trim().toLowerCase(); });
        if (page > 1) words = words.slice(60);
        var cands = [];
        var dup = {};
        // Only simple words (owner's rule): common in everyday English (at
        // least 5 per million words when the source says how common it is)
        // and of everyday length.
        var freq = res.freq || null;
        var simple = function (w) {
          if (w.replace(/[ -]/g, '').length > 11) return false;
          if (freq && freq[w] !== undefined && freq[w] < 5) return false;
          return true;
        };
        words.forEach(function (w) {
          if (!discWordOk(w) || !simple(w) || w === base || dup[w]) return;
          dup[w] = 1;
          cands.push({ fp: 'w:' + w, text: w, q: q });
        });
        // A WAT prompt is one word: single words first, phrases after (each
        // group keeps the source's order of relevance).
        cands = cands.filter(function (c) { return !/[ -]/.test(c.text); }).concat(cands.filter(function (c) { return /[ -]/.test(c.text); }));
        return { ok: true, cands: cands };
      }, fail);
    }
    if (!window.api.discoverPictures) return Promise.resolve({ ok: false, error: 'unsupported' });
    var pp = discPicParts(q);
    if (discSrcPaused(pp.src)) return Promise.resolve({ ok: false, error: 'blocked', src: pp.src });
    return Promise.resolve(window.api.discoverPictures({ src: pp.src, q: pp.words, page: pp.page })).then(function (res) {
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'network', src: pp.src };
      // Only what passes the plate check is a candidate; one per title.
      var dup = {};
      var cands = [];
      (res.items || []).forEach(function (it) {
        var c = discPicCand(it, q);
        if (!c || dup[c.tk] || !discPicOk(c).ok) return;
        dup[c.tk] = 1;
        cands.push(c);
      });
      return { ok: true, totalPages: res.totalPages, cands: cands, raw: (res.items || []).length };
    }, fail);
  }

  // A found picture as a card candidate. meta keeps what discPicOk reads, so
  // a kept card can be checked again on the next load.
  function discPicCand(it, q) {
    var src = it && it.src === 'loc' ? 'loc' : 'aic';
    var id = src === 'loc' ? String((it && it.id) || '').toLowerCase() : Number(it && it.id);
    if (src === 'loc' ? !/^[a-z0-9]{4,40}$/.test(id) : !(id > 0 && Math.floor(id) === id)) return null;
    var title = String(it.title || 'Untitled').slice(0, 160);
    var c = {
      fp: 'p:' + (src === 'loc' ? 'loc-' : '') + id,
      tk: 'pt:' + discHash(title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()),
      src: src,
      id: id,
      title: title,
      artist: String(it.artist || '').slice(0, 100),
      meta: {
        k: String(it.kind || '').slice(0, 120),
        c: String(it.cls || '').slice(0, 80),
        m: String(it.medium || '').slice(0, 160),
        s: typeof it.sat === 'number' ? it.sat : null,
        t: (Array.isArray(it.subj) ? it.subj : []).map(String).join('; ').slice(0, 600)
      },
      q: q
    };
    if (src === 'aic') c.imageId = String(it.imageId || '');
    else { c.thumb = String(it.thumb || ''); c.img = String(it.img || ''); }
    return c;
  }
  // What the bridge needs to fetch a card's picture (it checks it again).
  function discPicRec(card) {
    return card.src === 'loc'
      ? { src: 'loc', id: card.id, thumb: card.thumb, img: card.img, title: card.title }
      : { src: 'aic', id: card.id, imageId: card.imageId, title: card.title };
  }

  // Related words for a picture scene (Datamuse, as for WAT), fetched once in
  // the background so a worn-out picture search can turn to one of them.
  function discFillRelated(base) {
    var d = discState();
    if (d.related[base] || !window.api.onlineWords || !(S.config && S.config.onlineEnabled)) return;
    d.related[base] = [];
    Promise.resolve(window.api.onlineWords({ theme: base, count: 20 })).then(function (res) {
      d.related[base] = ((res && res.ok && res.words) || []).map(function (w) { return String(w).toLowerCase(); })
        .filter(function (w) { return /^[a-z]{4,14}$/.test(w) && w !== base && discWordOk(w); }).slice(0, 12);
      discSave();
    }, function () { delete d.related[base]; });
  }

  // Which SRT categories are in the news: the Home board's headlines plus two
  // small queries at most every six hours. Never waited for.
  function discTopicalRefresh() {
    var d = discState();
    if (d.topical && Date.now() - (d.topical.at || 0) < 6 * 3600 * 1000) return;
    var heads = ((S.config.newsBoard && S.config.newsBoard.items) || []).map(function (h) { return String(h.title || ''); });
    var tally = function (titles) {
      var cats = {};
      titles.forEach(function (t) {
        Object.keys(SRT_NEWS).forEach(function (c) { if (SRT_NEWS[c].test(t)) cats[c] = (cats[c] || 0) + 1; });
      });
      return cats;
    };
    var online = S.config && S.config.onlineEnabled && window.api.newsBoard && !window.__noStateGate;
    d.topical = { at: online ? Date.now() : 0, cats: tally(heads) };
    if (!online) return;
    window.api.newsBoard({
      sections: [
        { key: 'srt-a', label: 'SRT', q: 'accident OR fire OR flood OR landslide OR storm India' },
        { key: 'srt-b', label: 'SRT', q: 'theft OR scam OR missing OR snake bite OR power cut India' }
      ],
      per: 5
    }).then(function (r) {
      if (!r || !r.ok) return;
      d.topical = { at: Date.now(), cats: tally(heads.concat((r.items || []).map(function (i) { return String(i.title || ''); }))) };
      discSave();
    }, function () {});
  }

  function discErrText(kind, err) {
    if (err === 'offline') return 'Turn on Online lookup in Settings to find more.';
    if (err === 'blocked') return kind === 'pic' ? 'The picture libraries asked for a pause — try again in a few minutes.' : 'The source asked for a pause — try again in a minute.';
    if (err === 'unsupported') return 'This part is not available in this version.';
    return 'Could not reach the ' + (kind === 'pic' ? 'museum' : 'word source') + ' just now — check the internet and try again.';
  }

  // Find more: pick a query, run it, and if it was worn out run its changed
  // form once straight away. Never blocks the screen; the status line says
  // what is happening.
  function discRun(kind) {
    if (DISC.busy[kind]) return Promise.resolve(null);
    var d = discState();
    if (kind !== 'srt' && !(S.config && S.config.onlineEnabled)) {
      d.status[kind] = 'Online lookup is off — showing what was found before. Turn it on in Settings to find more.';
      discPaint();
      return Promise.resolve(null);
    }
    if (kind === 'srt') discTopicalRefresh();
    if (kind === 'pic') DISC.thumbFail = {}; // pictures that failed offline get another try
    DISC.busy[kind] = true;
    var want = DISC_PER_RUN[kind];
    var found = [];
    var foundFp = {};
    var notes = [];
    var ran = [];
    var inApp = discInApp(kind);
    var attempt = function (q, tries) {
      DISC.note[kind] = 'Looking for ' + discQLabel(kind, q) + '…';
      discPaint();
      if (kind === 'pic') discFillRelated(discPicPlain(discPicParts(q).seed));
      return discFetch(kind, q).then(function (res) {
        if (!res.ok) {
          // A picture source that asks for a pause rests for 15 minutes; the
          // same scene is tried on the other one straight away.
          if (kind === 'pic' && res.error === 'blocked' && res.src) {
            DISC.pause[res.src] = Date.now() + 15 * 60 * 1000;
            var pp = discPicParts(q);
            var other = (res.src === 'aic' ? 'loc' : 'aic') + ':' + pp.seed;
            notes.push(DISC_PIC_SRC[res.src] + ' asked for a pause — using the ' + (res.src === 'aic' ? 'Library of Congress' : 'museum'));
            if (tries < 1 && !discSrcPaused(other.slice(0, 3))) return attempt(other, tries + 1);
          }
          return { error: res.error };
        }
        var run = discRecordRun(kind, q, res.cands, { inApp: inApp, totalPages: res.totalPages });
        ran.push(run);
        run.fresh.forEach(function (c) {
          if (found.length < want && !foundFp[c.fp]) { foundFp[c.fp] = 1; found.push(c); }
        });
        if (run.mutated) {
          notes.push(discMutNote(kind, run.mutated.to));
          if (tries < 1 && found.length < want) return attempt(run.mutated.to, tries + 1);
          d.next[kind] = run.mutated.to;
        } else if (kind === 'pic' && tries < 1 && found.length < want) {
          // Few plates passed the check: one more scene straight away.
          var more = discNextTheme(kind, discBase(kind, q));
          if (more) return attempt(more, tries + 1);
        }
        return null;
      });
    };
    return attempt(discPick(kind), 0).catch(function () { return { error: 'network' }; }).then(function (err) {
      DISC.busy[kind] = false;
      DISC.note[kind] = '';
      if (found.length) {
        discMarkSeen(kind, found.map(function (c) { return c.fp; }).concat(kind === 'pic' ? found.map(function (c) { return c.tk; }) : []));
        var now = Date.now();
        var cards = found.map(function (c) {
          var card = { k: kind, fp: c.fp, q: c.q, at: now };
          if (kind === 'pic') {
            ['tk', 'src', 'id', 'imageId', 'thumb', 'img', 'title', 'artist', 'meta'].forEach(function (f) { if (c[f] !== undefined) card[f] = c[f]; });
          } else card.text = c.text;
          if (kind === 'srt') { card.cat = c.cat; card.grp = c.grp; }
          return card;
        });
        d.cards[kind] = cards.concat(d.cards[kind]).slice(0, DISC_CARD_CAP);
        if (kind === 'wat') queueMeanings(found.map(function (c) { return c.text; }));
      }
      var last = ran[ran.length - 1];
      var repeats = ran.reduce(function (a, r) { return a + r.repeats; }, 0);
      d.status[kind] = !ran.length
        ? discErrText(kind, err && err.error)
        : (notes.length ? notes[notes.length - 1] + ' · ' : '') +
          (found.length ? found.length + ' new from ' + discQLabel(kind, last.query) : 'Nothing new from ' + discQLabel(kind, last.query) + ' — press Find more again') +
          (repeats ? ' · ' + repeats + ' already seen or in your sets, skipped' : '');
      discSave();
      discPaint();
      return { found: found.length, runs: ran.length, notes: notes };
    });
  }

  function discCardTokens(card) {
    var base = discQText(card.k, discBase(card.k, card.q));
    if (card.k === 'wat') return discTokens(card.text + ' ' + base);
    if (card.k === 'srt') return discTokens([card.cat, card.grp, card.text].join(' ')).slice(0, 10);
    return discTokens(card.title).slice(0, 6).concat(discTokens(base));
  }
  // ❤️ and 👎 both teach the finder: the query that found the card gets a
  // like or a dislike, and the card's words are weighted up or down.
  function discFeedback(card, like) {
    var d = discState();
    var r = d.queries[card.k][card.q];
    if (r) { if (like) r.likes++; else r.dislikes++; }
    discNudge(discCardTokens(card), like ? 1 : -1);
    discMarkSeen(card.k, [card.fp].concat(card.tk ? [card.tk] : []));
    d.cards[card.k] = d.cards[card.k].filter(function (c) { return c.fp !== card.fp; });
    // A word you liked becomes a search of its own, to be tried later.
    if (like && card.k === 'wat' && /^[a-z]{4,12}$/.test(card.text || '')) discQ('wat', card.text, card.q, 'liked');
    discSave();
  }

  function discDropCardEl(el) {
    var node = el && el.closest ? el.closest('.disc-card') : null;
    if (node && node.parentNode) node.parentNode.removeChild(node);
    if (S.view === 'discover' && !appEl.querySelector('.disc-card')) discPaint();
    else discPaintDest();
  }

  function discMySets(kind) {
    return ((S.config.custom && S.config.custom[kind]) || []).filter(function (s) { return s && Array.isArray(s.items); });
  }

  // ❤️ Add for a word or a situation: into one of your sets, or a new set you
  // name (a set of that name already there is used, like a playlist).
  function discAddToSet(card, dest, el) {
    var kind = card.k;
    var cfg = S.config;
    cfg.custom = cfg.custom || { tat: [], wat: [], srt: [] };
    var mine = cfg.custom[kind] = cfg.custom[kind] || [];
    var set = null;
    if (dest && dest.newName) {
      var name = String(dest.newName).replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!name) return Promise.resolve({ ok: false, error: 'name' });
      set = mine.filter(function (s) { return String(s.name).toLowerCase() === name.toLowerCase(); })[0];
      if (!set) {
        set = { id: 'discover-' + kind + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: name, items: [] };
        mine.push(set);
      }
    } else if (dest && dest.setId) {
      set = mine.filter(function (s) { return s.id === dest.setId; })[0];
    }
    if (!set) return Promise.resolve({ ok: false, error: 'no-set' });
    var item = kind === 'wat' ? capWord(card.text) : String(card.text);
    var had = set.items.some(function (x) { return textKey(x) === textKey(item); });
    if (!had) set.items.push(item);
    discState().last[kind] = set.id;
    discFeedback(card, true);
    discDropCardEl(el);
    return Promise.resolve(window.api.setConfig({ custom: cfg.custom })).then(function () {
      if (kind === 'wat') queueMeanings([item]);
      toast((had ? 'Already in "' : 'Added to "') + set.name + '"' + (kind === 'wat' ? ': ' + item : '') + '.');
      discPaintDest();
      return { ok: true, set: set.name, setId: set.id, item: item, already: had };
    });
  }

  // ❤️ Add for a picture: the full picture is fetched, drawn as a pencil
  // sketch here, and that sketch is saved among your own pictures (on the PC in
  // the app's user folder, on the phone with your other pictures), tagged for
  // TAT, PPDT or both exactly as an uploaded picture is.
  function discAddPicture(card, picFor, el) {
    var btn = el && el.closest ? el.closest('.disc-card') : null;
    btn = btn ? btn.querySelector('[data-disc-add]') : null;
    if (!window.api.discoverPictureSave || !window.api.discoverPicture) { toast('Saving pictures is not available in this version.'); return Promise.resolve({ ok: false }); }
    if (!(S.config && S.config.onlineEnabled)) { toast('Turn on Online lookup in Settings to save this picture.'); return Promise.resolve({ ok: false, error: 'offline' }); }
    if (btn) { btn.disabled = true; btn.textContent = 'Drawing…'; }
    var rec = discPicRec(card);
    return Promise.resolve(window.api.discoverPicture(rec)).then(function (pic) {
      if (!pic || !pic.ok) return pic || { ok: false };
      return discSketch(pic.dataUrl || pic.url, { max: 800 }).then(function (sk) {
        rec.jpeg = sk.dataUrl;
        return window.api.discoverPictureSave(rec);
      }, function () { return { ok: false, error: 'sketch' }; });
    }).then(function (res) {
      if (!res || !res.ok) {
        if (btn) { btn.disabled = false; btn.textContent = '❤️ Add'; }
        toast(res && res.error === 'blocked' ? 'The picture library asked for a pause — try again in a few minutes.'
          : res && res.error === 'sketch' ? 'This picture could not be turned into a sketch here. Try another one.'
            : 'Could not save the picture just now. Check the internet and try again.');
        return res || { ok: false };
      }
      var d = discState();
      d.last.pic = picFor;
      d.added[card.src === 'loc' ? 'loc-' + card.id : card.id] = res.key || res.file || 1;
      if (Array.isArray(res.images)) S.tatImages = res.images;
      else if (res.url && (S.tatImages || []).indexOf(res.url) < 0) S.tatImages = (S.tatImages || []).concat([res.url]);
      var tags = Object.assign({}, S.config.picFor || {});
      [res.file, res.url, res.key].filter(Boolean).forEach(function (f) {
        if (picFor === 'both') delete tags[strKey(f)];
        else tags[strKey(f)] = picFor;
      });
      S.config.picFor = tags;
      discFeedback(card, true);
      discDropCardEl(el);
      return Promise.resolve(window.api.setConfig({ picFor: tags })).then(function () {
        toast(res.already ? 'That picture is already yours.' : 'Saved to your pictures for ' + DISC_PICFOR[picFor] + '.');
        discPaintDest();
        return res;
      });
    });
  }

  // The ❤️ button: one tap when a set was chosen before, else the small sheet.
  function discHeart(card, el) {
    var d = discState();
    if (card.k === 'pic') {
      if (d.last.pic) return discAddPicture(card, d.last.pic, el);
      discOpenSheet(card.k, function (dest) { return discAddPicture(card, dest.picFor, el); });
      return Promise.resolve(null);
    }
    var last = String(d.last[card.k] || '');
    if (/^new:/.test(last)) return discAddToSet(card, { newName: last.slice(4) }, el);
    if (last && discMySets(card.k).some(function (s) { return s.id === last; })) return discAddToSet(card, { setId: last }, el);
    discOpenSheet(card.k, function (dest) { return discAddToSet(card, dest, el); });
    return Promise.resolve(null);
  }

  function discNope(card, el) {
    discFeedback(card, false);
    discDropCardEl(el);
    toast('Hidden. The finder will steer away from things like this.');
  }

  // The "Add to" sheet. With a card it adds; from "change" (no card) it only
  // sets where the next ❤️ goes.
  function discOpenSheet(kind, onDone) {
    var old = document.getElementById('discSheet');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var d = discState();
    var html;
    if (kind === 'pic') {
      var cur = d.last.pic || 'both';
      html = '<h3>Save this picture for</h3>' + ['both', 'tat', 'ppdt'].map(function (v) {
        return '<label class="disc-opt"><input type="radio" name="discPicFor" value="' + v + '"' + (v === cur ? ' checked' : '') + ' /> ' + esc(DISC_PICFOR[v]) + '</label>';
      }).join('');
    } else {
      var sets = discMySets(kind);
      var last = String(d.last[kind] || '');
      var noun = kind === 'wat' ? 'words' : 'situations';
      html = '<h3>Add to a set</h3>' +
        (sets.length
          ? '<label class="small" for="discSetSel">One of your sets</label><select id="discSetSel" class="textinput">' + sets.map(function (s) {
            return '<option value="' + esc(s.id) + '"' + (s.id === last ? ' selected' : '') + '>' + esc(s.name) + ' (' + s.items.length + ')</option>';
          }).join('') + '</select><div class="small muted disc-or">or a new set</div>'
          : '') +
        '<label class="small" for="discNewName">New set name' + (sets.length ? ' (leave empty to use the set above)' : '') + '</label>' +
        '<input id="discNewName" class="textinput" maxlength="60" value="' + (sets.length ? '' : esc(kind === 'wat' ? 'My Discover words' : 'My Discover situations')) + '" placeholder="e.g. Strong ' + noun + '" />';
    }
    var back = document.createElement('div');
    back.className = 'disc-sheet-back';
    back.id = 'discSheet';
    back.innerHTML = '<div class="disc-sheet card" role="dialog" aria-modal="true" aria-label="Add to">' + html +
      '<div class="small disc-sheet-msg" id="discSheetMsg"></div>' +
      '<div class="row disc-sheet-btns"><button class="btn primary" id="discSheetAdd">' + (onDone ? '❤️ Add' : 'Use this') + '</button>' +
      '<button class="btn ghost" id="discSheetCancel">Cancel</button></div></div>';
    appEl.appendChild(back);
    DISC.sheetOpen = true;
    var close = function () {
      DISC.sheetOpen = false;
      if (back.parentNode) back.parentNode.removeChild(back);
    };
    back.addEventListener('click', function (e) { if (e.target === back) close(); });
    document.getElementById('discSheetCancel').addEventListener('click', close);
    document.getElementById('discSheetAdd').addEventListener('click', function () {
      var dest;
      if (kind === 'pic') {
        var pick = back.querySelector('input[name="discPicFor"]:checked');
        dest = { picFor: pick ? pick.value : 'both' };
      } else {
        var nm = (document.getElementById('discNewName').value || '').trim();
        var sel = document.getElementById('discSetSel');
        dest = nm ? { newName: nm } : sel && sel.value ? { setId: sel.value } : null;
        if (!dest) {
          document.getElementById('discSheetMsg').textContent = 'Type a name for the new set.';
          return;
        }
      }
      close();
      if (onDone) { onDone(dest); return; }
      d.last[kind] = kind === 'pic' ? dest.picFor : dest.newName ? 'new:' + dest.newName.slice(0, 60) : dest.setId;
      discSave();
      discPaintDest();
    });
    var first = back.querySelector('input, select');
    if (first && first.focus) first.focus();
  }

  function discDestHtml(kind) {
    var d = discState();
    var change = ' · <button class="disc-link" id="discChange">change</button>';
    if (kind === 'pic') {
      return d.last.pic
        ? '❤️ Add saves the picture for <b>' + esc(DISC_PICFOR[d.last.pic] || d.last.pic) + '</b>' + change
        : '❤️ Add asks once whether a picture is for TAT, PPDT or both.';
    }
    var last = String(d.last[kind] || '');
    if (/^new:/.test(last)) return '❤️ Add goes to a new set <b>' + esc(last.slice(4)) + '</b>' + change;
    var set = discMySets(kind).filter(function (s) { return s.id === last; })[0];
    return set
      ? '❤️ Add goes to <b>' + esc(set.name) + '</b> (' + set.items.length + ')' + change
      : '❤️ Add asks which of your sets to use, or a new one you name.';
  }
  function discPaintDest() {
    var el = document.getElementById('discDest');
    if (!el || S.view !== 'discover') return;
    el.innerHTML = discDestHtml(DISC.tab);
    var ch = document.getElementById('discChange');
    if (ch) ch.addEventListener('click', function () { discOpenSheet(DISC.tab, null); });
    var tab = document.querySelector('[data-disctab="' + DISC.tab + '"] .chip');
    if (tab) tab.textContent = String(discState().cards[DISC.tab].length);
  }
  function discPaint() {
    if (S.view !== 'discover') return;
    if (DISC.sheetOpen && document.getElementById('discSheet')) {
      var st = document.getElementById('discStatus');
      if (st) st.textContent = DISC.busy[DISC.tab] ? DISC.note[DISC.tab] || 'Looking…' : discState().status[DISC.tab] || '';
      return;
    }
    renderDiscover(true);
  }

  function discMeanHtml(word) {
    var m = meaningOf(word);
    if (!m.en && !m.hi) return '<span class="muted">' + (S.config && S.config.onlineEnabled ? 'Meaning on its way…' : 'Meaning shows when online.') + '</span>';
    return (m.en ? esc(m.en) : '') + (m.hi ? (m.en ? '<br>' : '') + '<span class="disc-hi">' + esc(m.hi) + '</span>' : '');
  }
  // The phone's last resort for a card picture: the WebView loads the web
  // address itself (its CSP allows these hosts). Never used on the PC.
  function discImgUrl(card) {
    if (card.src === 'loc') return /^https:\/\/(tile|cdn)\.loc\.gov\//.test(card.thumb || '') ? card.thumb : '';
    return 'https://www.artic.edu/iiif/2/' + encodeURIComponent(String(card.imageId || '')) + '/full/400,/0/default.jpg';
  }

  /* ---- the pencil-sketch look of a TAT/PPDT plate ---- */
  // Drawn on a canvas here, so the PC and the phone make the same picture. The
  // classic pencil-drawing trick: grey (slightly softened) → inverted →
  // blurred → colour-dodged over the grey, which leaves the edges as strokes
  // on white paper. Then a third of the grey shading comes back (faces and dark clothes stay
  // readable, the "hazy" look), a fixed graphite grain is laid on the strokes,
  // and black is lifted to soft pencil grey. Tuned on museum prints and
  // documentary photographs (samples in docs/PROJECT_LOG.md).
  var DISC_SKETCH = { smooth: 1, radius: 0.009, gamma: 1.9, tone: 0.32, black: 50, grain: 0.12 };
  function discBoxBlur(a, w, h, r) {
    var tmp = new Float32Array(a.length);
    var k = 1 / (2 * r + 1);
    var x, y, s, row;
    for (y = 0; y < h; y++) {
      row = y * w;
      s = a[row] * (r + 1);
      for (x = 1; x <= r; x++) s += a[row + Math.min(x, w - 1)];
      for (x = 0; x < w; x++) {
        tmp[row + x] = s * k;
        s += a[row + Math.min(x + r + 1, w - 1)] - a[row + Math.max(x - r, 0)];
      }
    }
    for (x = 0; x < w; x++) {
      s = tmp[x] * (r + 1);
      for (y = 1; y <= r; y++) s += tmp[Math.min(y, h - 1) * w + x];
      for (y = 0; y < h; y++) {
        a[y * w + x] = s * k;
        s += tmp[Math.min(y + r + 1, h - 1) * w + x] - tmp[Math.max(y - r, 0) * w + x];
      }
    }
  }
  // px: RGBA pixels of a w×h picture, changed in place.
  function discSketchPixels(px, w, h) {
    var o = DISC_SKETCH;
    var n = w * h;
    var g = new Float32Array(n);
    var hist = new Uint32Array(256);
    var i;
    for (i = 0; i < n; i++) {
      g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
      hist[g[i] | 0]++;
    }
    // Old paper is yellow-grey: stretch the 1st..99th percentile to full range.
    var lo = 0;
    var hi = 255;
    var acc = 0;
    for (i = 0; i < 256; i++) { acc += hist[i]; if (acc >= n * 0.01) { lo = i; break; } }
    acc = 0;
    for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= n * 0.01) { hi = i; break; } }
    var span = Math.max(24, hi - lo);
    for (i = 0; i < n; i++) g[i] = Math.max(0, Math.min(255, (g[i] - lo) * 255 / span));
    // A slight softening first, so film grain and JPEG speckle do not turn
    // into blotches (and the plate gets its hazy look).
    if (o.smooth) discBoxBlur(g, w, h, o.smooth);
    var inv = new Float32Array(n);
    for (i = 0; i < n; i++) inv[i] = 255 - g[i];
    // Three box blurs come close to a Gaussian.
    var r = Math.max(2, Math.round(Math.max(w, h) * o.radius));
    discBoxBlur(inv, w, h, r);
    discBoxBlur(inv, w, h, r);
    discBoxBlur(inv, w, h, r);
    for (i = 0; i < n; i++) {
      var b = inv[i];
      var dodge = b >= 254.5 ? 255 : Math.min(255, g[i] * 255 / (255 - b));
      var v = 255 * Math.pow(dodge / 255, o.gamma) * (255 - o.tone * (255 - g[i])) / 255;
      var grain = (Math.imul(i, 2654435761) >>> 0) / 4294967296 - 0.5;
      v -= o.grain * (255 - v) * grain * 2;
      v = o.black + Math.max(0, Math.min(255, v)) * (255 - o.black) / 255;
      px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
      px[i * 4 + 3] = 255;
    }
  }
  // Any drawable (picture or canvas) → a new canvas with the sketch, at most
  // max pixels on its long side.
  function discSketchDraw(source, w, h, max) {
    var k = Math.min(1, (max || 800) / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    var g = c.getContext('2d');
    g.fillStyle = '#ffffff'; // a transparent picture sits on white paper
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(source, 0, 0, c.width, c.height);
    var data = g.getImageData(0, 0, c.width, c.height);
    discSketchPixels(data.data, c.width, c.height);
    g.putImageData(data, 0, 0);
    return c;
  }
  // A picture address (data:, blob:, file: or, on the phone, https:) → the
  // sketch as a JPEG data URL. Rejects if the picture cannot be read (a web
  // picture without CORS on the phone).
  function discSketch(src, opts) {
    return new Promise(function (resolve, reject) {
      if (!src) return reject(new Error('no-picture'));
      var img = new Image();
      if (/^https?:/i.test(String(src))) img.crossOrigin = 'anonymous';
      img.onload = function () {
        try {
          var c = discSketchDraw(img, img.naturalWidth, img.naturalHeight, opts && opts.max);
          var url = c.toDataURL('image/jpeg', 0.86);
          if (!/^data:image\/jpeg;base64,./.test(url)) return reject(new Error('encode'));
          resolve({ dataUrl: url, width: c.width, height: c.height });
        } catch (err) { reject(err); }
      };
      img.onerror = function () { reject(new Error('load')); };
      img.src = src;
    });
  }
  function discCardHtml(card) {
    var fp = esc(card.fp);
    var btns = '<div class="disc-actions"><button class="btn primary sm" data-disc-add="' + fp + '">❤️ Add</button>' +
      '<button class="btn ghost sm" data-disc-no="' + fp + '">👎 Not for me</button></div>';
    if (card.k === 'wat') {
      return '<div class="card disc-card" data-fp="' + fp + '"><div class="disc-word">' + esc(capWord(card.text)) + '</div>' +
        '<div class="small disc-mean" data-w="' + esc(card.text) + '">' + discMeanHtml(card.text) + '</div>' +
        '<div class="small muted disc-from">found with ' + esc(discQLabel('wat', card.q)) + '</div>' + btns + '</div>';
    }
    if (card.k === 'srt') {
      return '<div class="card disc-card" data-fp="' + fp + '"><p class="disc-sit">' + esc(card.text) + '</p>' +
        '<div class="small muted disc-from"><span class="chip">' + esc(SRT_CATS[card.cat] || card.cat) + '</span></div>' + btns + '</div>';
    }
    var th = DISC.thumbs[card.fp];
    var box = DISC.thumbFail[card.fp]
      ? '<div class="disc-img off"></div>'
      : '<div class="disc-img' + (th ? '' : ' wait') + '"><img data-thumb="' + fp + '"' + (th ? ' src="' + esc(th.url) + '"' : '') +
        (th && th.grey ? ' class="disc-grey"' : '') + ' alt="' + esc(card.title) + '" decoding="async" /></div>';
    return '<div class="card disc-card disc-piccard" data-fp="' + fp + '">' + box +
      '<div class="disc-title">' + esc(card.title) + '</div>' +
      (card.artist ? '<div class="small muted">' + esc(card.artist) + '</div>' : '') +
      '<div class="small muted disc-from">' + (card.src === 'loc' ? 'Library of Congress · no known restrictions' : 'Art Institute of Chicago · public domain') +
      ' · shown as a pencil sketch</div>' + btns + '</div>';
  }
  function discEngineHtml(kind) {
    var d = discState();
    var Q = d.queries[kind];
    var keys = Object.keys(Q);
    var rows = keys.filter(function (k) { return Q[k].runs; })
      .sort(function (a, b) { return discScore(kind, b) - discScore(kind, a); }).slice(0, 8);
    var strat = d.strat[kind];
    var changes = Object.keys(strat).map(function (h) {
      return esc(h) + ' ' + Math.round(strat[h].y * 100) + '% new (' + strat[h].n + ')';
    });
    var topical = kind === 'srt' && d.topical && d.topical.cats ? Object.keys(d.topical.cats).sort(function (a, b) { return d.topical.cats[b] - d.topical.cats[a]; }).slice(0, 4) : [];
    return '<details class="disc-engine"><summary>How the finder is learning</summary>' +
      '<p class="small muted">' + keys.length + ' searches tried or waiting · ' + d.seen[kind].length + ' things remembered so they do not repeat · ' +
      Object.keys(d.tokens).length + ' liked or disliked words weighing in.</p>' +
      (rows.length
        ? '<ul class="disc-qlist">' + rows.map(function (k) {
          var r = Q[k];
          return '<li><b>' + esc(discQLabel(kind, k)) + '</b> · ' + r.runs + ' run' + (r.runs === 1 ? '' : 's') + ' · ' + r.fresh + ' new of ' + r.results +
            ' · ❤️ ' + r.likes + ' · 👎 ' + r.dislikes + ' · score ' + discScore(kind, k).toFixed(2) +
            (r.from ? ' <span class="muted">(changed from ' + esc(discQLabel(kind, r.from)) + ')</span>' : '') + '</li>';
        }).join('') + '</ul>'
        : '<p class="small muted">Nothing searched yet.</p>') +
      (changes.length ? '<p class="small muted">Changes tried so far: ' + changes.join(' · ') + '</p>' : '') +
      (topical.length ? '<p class="small muted">In the news now: ' + topical.map(function (c) { return esc(SRT_CATS[c] || c); }).join(', ') + '</p>' : '') +
      (kind === 'srt' ? '<p class="small muted">Situations are written on this ' + (onPhone() ? 'phone' : 'computer') + ' from ' + SRT_SETUPS.length +
        ' openings and ' + SRT_EVENTS.length + ' events made for this app; nothing is copied from coaching books or sites. Headlines only decide which kinds are topical.</p>' : '') +
      (kind === 'wat' ? '<p class="small muted">Words come from Datamuse (free, no account), each with its English and Hindi meaning.</p>' : '') +
      (kind === 'pic' ? '<p class="small muted">Pictures are black-and-white drawings, prints and photographs of people, from the Art Institute of Chicago ' +
        '(public domain, CC0) and the Library of Congress (only items marked “no known restrictions”). Paintings, colour pictures, objects and empty landscapes are left out, ' +
        'and every picture is shown and saved as a pencil sketch, like a TAT plate.' +
        (discSrcPaused('loc') ? ' The Library of Congress asked for a pause; it is tried again later.' : '') + '</p>' : '') +
      '</details>';
  }

  function renderDiscover(keepScroll) {
    var d = discState();
    var kind = DISC_TABS[DISC.tab] ? DISC.tab : 'wat';
    DISC.tab = kind;
    DISC.sheetOpen = false;
    var sc = appEl.querySelector('.scroll');
    var top = keepScroll && sc ? sc.scrollTop : 0;
    var online = !!(S.config && S.config.onlineEnabled);
    var busy = !!DISC.busy[kind];
    var cards = d.cards[kind];
    var empty = {
      wat: 'No new words here yet. Press Find more.',
      srt: 'No new situations here yet. Press Find more — they are written on this ' + (onPhone() ? 'phone' : 'computer') + ', even offline.',
      pic: 'No new pictures here yet. Press Find more.'
    };
    var tabsHtml = '<div class="tabs disc-tabs" id="discTabs">' + DISC_KINDS.map(function (k) {
      var n = k === 'pic' ? (S.tatImages || []).length : d.cards[k].length;
      return '<button class="navlink' + (k === kind ? ' active' : '') + '" data-disctab="' + k + '">' + esc(DISC_TABS[k]) +
        ' <span class="chip">' + n + '</span></button>';
    }).join('') + '</div>';
    var lead = '<h1>Discover</h1>' +
      '<p class="lead">New WAT words and SRT situations, found for you, and your own pictures for TAT and PPDT. <b>❤️ Add</b> puts a word or situation into your set (or a new set you name) and tells the finder you liked it; ' +
      '<b>👎 Not for me</b> hides it and steers the finder away. It learns which searches bring new things and changes the ones that keep bringing the same.</p>';
    if (kind === 'pic') {
      body(lead + discWebHtml() + tabsHtml + discMineHtml());
      wireDiscover(kind);
      wireDiscMine();
      return;
    }
    body(
      lead +
      (online ? '' : '<div class="note">Online lookup is off, so this shows what was found before' +
        (kind === 'srt' ? '; new situations are still written here.' : '.') + ' Turn it on in Settings to find new words.</div>') +
      discWebHtml() +
      tabsHtml +
      '<div class="row disc-bar"><button class="btn primary" id="discFind"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Finding…' : 'Find more') + '</button>' +
      '<span class="small disc-status" id="discStatus" role="status" aria-live="polite">' +
      esc(busy ? DISC.note[kind] || 'Looking…' : d.status[kind] || 'Press Find more to start.') + '</span></div>' +
      '<div class="small muted disc-dest" id="discDest">' + discDestHtml(kind) + '</div>' +
      (cards.length
        ? '<div class="disc-grid disc-' + kind + '" id="discCards">' + cards.map(discCardHtml).join('') + '</div>'
        : '<div class="note disc-empty" id="discCards">' + esc(empty[kind]) + '</div>') +
      discEngineHtml(kind)
    );
    var sc2 = appEl.querySelector('.scroll');
    if (sc2 && top) sc2.scrollTop = top;
    wireDiscover(kind);
    // An empty tab looks once by itself (never in the test run, never in a loop).
    var testRun = window.__noStateGate || /[?&]smoke=1/.test(location.search);
    if (!cards.length && !busy && !testRun && !DISC.autoTried[kind] && (kind === 'srt' || online)) {
      DISC.autoTried[kind] = true;
      setTimeout(function () { if (S.view === 'discover' && DISC.tab === kind) discRun(kind); }, 50);
    }
  }

  function wireDiscover(kind) {
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-disctab]'), function (b) {
      b.addEventListener('click', function () {
        DISC.tab = b.getAttribute('data-disctab');
        renderDiscover(false);
      });
    });
    var find = document.getElementById('discFind');
    if (find) find.addEventListener('click', function () { discRun(kind); });
    wireDiscWeb();
    discPaintDest();
    var box = document.getElementById('discCards');
    if (box) box.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-disc-add], [data-disc-no]') : null;
      if (!b || b.disabled) return;
      var fp = b.getAttribute('data-disc-add') || b.getAttribute('data-disc-no');
      var card = discState().cards[kind].filter(function (c) { return c.fp === fp; })[0];
      if (!card) return;
      if (b.hasAttribute('data-disc-add')) discHeart(card, b);
      else discNope(card, b);
    });
    // A picture that cannot load says so instead of showing a broken frame.
    Array.prototype.forEach.call(appEl.querySelectorAll('.disc-img img'), function (img) {
      img.addEventListener('error', function () {
        DISC.thumbFail[img.getAttribute('data-thumb')] = 1;
        discThumbOff(img);
      });
    });
    if (kind === 'pic') discLoadThumbs();
    if (kind === 'wat') discMeaningTick();
  }

  /* ---- Add your image ---- */
  // The person's own TAT/PPDT pictures: a photo, a drawing or a picture saved
  // on the phone or PC. The same upload as Add material and the TAT/PPDT
  // screens, so the pictures join the same sets.
  function discMineHtml() {
    var tat = myPictures('tat').length;
    var ppdt = myPictures('ppdt').length;
    var all = (S.tatImages || []).length;
    return '<div class="card disc-mine" id="discMine">' +
      '<h2 style="margin-top:0">Add your image</h2>' +
      '<p class="small muted" style="margin-top:0">Add a picture for practice: a photo you took, a drawing, or a picture saved on your ' +
      (onPhone() ? 'phone' : 'computer') + '. It joins your TAT or PPDT practice and stays on this device.</p>' +
      '<div class="row"><button class="btn primary" data-mine-for="both">Add for TAT and PPDT…</button>' +
      '<button class="btn" data-mine-for="tat">Add for TAT only…</button>' +
      '<button class="btn" data-mine-for="ppdt">Add for PPDT only…</button></div>' +
      '<p class="small"><span class="chip">' + all + ' added</span> <span class="chip">TAT ' + tat + '</span> <span class="chip">PPDT ' + ppdt + '</span></p>' +
      '<p class="small muted">Only add pictures you took yourself or are free to use. A wrong picture can be taken out from the TAT or PPDT screen and brought back from the Bin.</p>' +
      '</div>';
  }
  function wireDiscMine() {
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-mine-for]'), function (b) {
      b.addEventListener('click', function () {
        var test = b.getAttribute('data-mine-for');
        if (test !== 'both') { uploadPicturesFor(test); return; }
        Promise.resolve(window.api.pickTatImages()).then(function (list) {
          S.tatImages = list || [];
          return window.api.tatLastPick();
        }).then(function (r) {
          r = r || {};
          toast((r.added || 0) + ' new picture(s) added for TAT and PPDT.' + (r.duplicates ? ' ' + r.duplicates + ' already in the app.' : ''));
          render();
        });
      });
    });
  }

  /* ---- Practice from the web ---- */
  // Ready-made searches and the owner's chosen links. They only open the
  // person's browser (window.api.openExternal, which takes http(s) only):
  // nothing from those sites is copied, downloaded or shown in the app.
  var DISC_WEB = [
    { label: 'TAT pictures', q: 'SSB TAT pictures' },
    { label: 'PPDT pictures', q: 'SSB PPDT pictures hazy' }
  ];
  var DISC_LINK_KINDS = ['TAT', 'PPDT', 'WAT', 'SRT', 'Lecturette', 'GD', 'Other'];
  function discWebUrl(s) {
    return 'https://www.google.com/search?q=' + encodeURIComponent(s.q) + '&tbm=isch';
  }
  // The site's name from a plain http(s) address: no user name or password
  // part, no spaces, a dotted host. '' when it is anything else.
  function discLinkHost(url) {
    var u = String(url || '');
    var m = /^https?:\/\/([a-z0-9.-]+)(:\d{1,5})?([/?#]|$)/i.exec(u);
    if (!m || /\s/.test(u) || u.length > 500 || m[1].indexOf('.') < 0 || /^\.|\.$|\.\./.test(m[1])) return '';
    return m[1].toLowerCase().replace(/^www\./, '');
  }
  // One owner link, cleaned; null when it must not be shown.
  function discCleanLink(l) {
    if (!l || typeof l !== 'object') return null;
    var url = String(l.url || '').trim();
    var title = String(l.title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    var host = discLinkHost(url);
    if (!host || !title) return null;
    return { title: title, url: url, kind: DISC_LINK_KINDS.indexOf(String(l.kind)) >= 0 ? String(l.kind) : 'Other', host: host };
  }
  function discCleanLinks(list) {
    return (Array.isArray(list) ? list : []).slice(0, 40).map(discCleanLink).filter(Boolean);
  }
  // The master shows its own list; every other copy the published one.
  function discLinks() {
    return discCleanLinks(S.isMaster ? S.config.masterLinks : S.config.sharedContent && S.config.sharedContent.links);
  }
  function discWebHtml() {
    var links = discLinks();
    var groups = {};
    links.forEach(function (l, i) { (groups[l.kind] = groups[l.kind] || []).push({ l: l, i: i }); });
    return '<div class="card disc-web" id="discWeb"><div class="disc-web-head"><b>Practice from the web</b>' +
      DISC_WEB.map(function (s, i) {
        return '<button class="btn sm" data-web-search="' + i + '">🔎 ' + esc(s.label) + '</button>';
      }).join('') + '</div>' +
      DISC_LINK_KINDS.filter(function (k) { return groups[k]; }).map(function (k) {
        return '<div class="disc-web-group"><span class="chip">' + esc(k) + '</span><ul class="disc-web-list">' + groups[k].map(function (x) {
          return '<li><button class="disc-link" data-web-link="' + x.i + '">' + esc(x.l.title) + '</button> <span class="small muted">' + esc(x.l.host) + '</span></li>';
        }).join('') + '</ul></div>';
      }).join('') +
      '<p class="small muted disc-web-note">These open in your browser. The pictures and text belong to those sites.</p></div>';
  }
  function wireDiscWeb() {
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-web-search]'), function (b) {
      b.addEventListener('click', function () {
        var s = DISC_WEB[parseInt(b.getAttribute('data-web-search'), 10)];
        if (s) window.api.openExternal(discWebUrl(s));
      });
    });
    Array.prototype.forEach.call(appEl.querySelectorAll('[data-web-link]'), function (b) {
      b.addEventListener('click', function () {
        var l = discLinks()[parseInt(b.getAttribute('data-web-link'), 10)];
        if (l && discLinkHost(l.url)) window.api.openExternal(l.url);
      });
    });
  }

  function discThumbOff(img) {
    var box = img && img.parentNode;
    if (!box) return;
    box.classList.remove('wait');
    box.classList.add('off');
    box.removeChild(img);
  }
  // Card pictures come through window.api.discoverThumb (the main process on
  // the PC, the native layer on the phone), one at a time to keep the
  // sources' pace, are drawn as pencil sketches and remembered for this
  // launch. The PC keeps the files, so the last cards still show offline. A
  // picture that cannot be read into a canvas (the phone's last resort, a web
  // address without CORS) is shown grey by CSS instead.
  function discLoadThumbs() {
    if (DISC.thumbBusy || S.view !== 'discover' || DISC.tab !== 'pic') return;
    var img = Array.prototype.filter.call(appEl.querySelectorAll('.disc-img img[data-thumb]'), function (i) { return !i.getAttribute('src'); })[0];
    if (!img) return;
    var fp = img.getAttribute('data-thumb');
    var card = discState().cards.pic.filter(function (c) { return c.fp === fp; })[0];
    var done = function (url, grey) {
      DISC.thumbBusy = false;
      if (url) DISC.thumbs[fp] = { url: url, grey: !!grey };
      else DISC.thumbFail[fp] = 1;
      // The page may have been redrawn meanwhile: use whatever shows this card now.
      var live = Array.prototype.filter.call(appEl.querySelectorAll('.disc-img img[data-thumb]'), function (i) { return i.getAttribute('data-thumb') === fp; })[0];
      if (live && url) {
        if (grey) live.classList.add('disc-grey');
        live.setAttribute('src', url);
        if (live.parentNode) live.parentNode.classList.remove('wait');
      } else if (live) discThumbOff(live);
      setTimeout(discLoadThumbs, 0);
    };
    var draw = function (raw) {
      if (!raw) return done('');
      discSketch(raw, { max: 480 }).then(function (sk) { done(sk.dataUrl); }, function () { done(raw, true); });
    };
    if (!card || !window.api.discoverThumb) return draw(card && onPhone() ? discImgUrl(card) : '');
    DISC.thumbBusy = true;
    Promise.resolve(window.api.discoverThumb(discPicRec(card))).then(function (res) {
      // On the phone the WebView may load the picture itself (its CSP allows it).
      draw(res && res.ok ? res.dataUrl || fileUrl(res.file || res.url) : onPhone() ? discImgUrl(card) : '');
    }, function () { draw(onPhone() ? discImgUrl(card) : ''); });
  }

  // Meanings arrive in the background (the meaning engine); fill them in as
  // they come, without redrawing the page.
  function discMeaningTick() {
    if (DISC.meanTimer) return;
    DISC.meanTimer = setInterval(function () {
      if (S.view !== 'discover' || DISC.tab !== 'wat') {
        clearInterval(DISC.meanTimer);
        DISC.meanTimer = null;
        return;
      }
      Array.prototype.forEach.call(appEl.querySelectorAll('.disc-mean[data-w]'), function (el) {
        if (el.getAttribute('data-done')) return;
        var w = el.getAttribute('data-w');
        var m = meaningOf(w);
        if (m.en || m.hi) {
          el.innerHTML = discMeanHtml(w);
          if (m.en && m.hi) el.setAttribute('data-done', '1');
        }
      });
    }, 2500);
  }

  /* ---------------------------------------------------------------- boot */

  window.__smoke = {
    summary: function () {
      return {
        view: S.view,
        wat: allSets('wat').length,
        srt: allSets('srt').length,
        tat: allSets('tat').length,
        homeTiles: document.querySelectorAll('[data-start]').length,
        attempts: S.attempts.length
      };
    },
    goto: function (v) {
      // Smoke-test navigation: never trip the "attempt still running" confirmation.
      S.session = null;
      S.refs = null;
      stopTick();
      window.api.keepAwake(false);
      S.view = v;
      render();
      return S.view;
    },
    startWAT: function (i) { start('wat', i || 0); return true; },
    // Share the app screen: its three buttons and links (2026-12-15).
    // The news roll: moves by itself, stops while held, goes on after (2026-12-15).
    newsRoll: async function () {
      goto('home');
      var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
      await sleep(800);
      var R = S.nbRoll;
      if (!R) return { roll: false, items: document.querySelectorAll('.nb-roll li').length };
      var t0 = R.win.scrollTop; await sleep(1500); var t1 = R.win.scrollTop;
      R.win.dispatchEvent(new Event('touchstart')); await sleep(200);
      var h0 = R.win.scrollTop; await sleep(1000); var h1 = R.win.scrollTop;
      R.win.scrollTop = h1 + 40; await sleep(100); var dragged = R.win.scrollTop;
      R.win.dispatchEvent(new Event('touchend')); await sleep(1500); var a1 = R.win.scrollTop;
      return { roll: true, overflow: getComputedStyle(R.win).overflowY, moved: t1 - t0, heldMoved: h1 - h0, dragged: dragged - h1, after: (function (d) { var h = R.ul.scrollHeight / 2; return d < -h / 2 ? d + h : d; })(a1 - dragged) };
    },
    shareApp: function () {
      goto('shareapp');
      var b = [].map.call(document.querySelectorAll('#shareApp [data-sa]'), function (x) { return x.getAttribute('data-sa') + ':' + x.textContent; });
      var inMenu = !!document.querySelector('[data-menu="shareapp"]');
      return { h1: (document.querySelector('h1') || {}).textContent, buttons: b, links: appLinks(), inMenu: inMenu, text: shareAppText() };
    },
    // The WAT setup screen with its rolling tips (2026-12-15).
    watTips: function () {
      openTile('wat');
      var box = document.getElementById('watTips');
      var roll = box && box.querySelector('.wt-roll');
      var anim = roll ? getComputedStyle(roll).animationName : '';
      var styles = SENTENCE_STYLES.map(function (s) { return s.label; }).join(',');
      var set25 = allSets('wat').filter(function (s) { return /video words/.test(s.name); })[0];
      return { box: !!box, tips: roll ? roll.children.length : 0, anim: anim, top: box ? box.getBoundingClientRect().top : -1,
        styles: styles, set25: set25 ? set25.items.length : 0, hint: (S.hints || {}).harassment || null };
    },
    startSRT: function (i) { start('srt', i || 0); return true; },
    startTAT: function (i) { start('tat', i || 0); return true; },
    session: function () {
      var s = S.session;
      if (!s) return null;
      var it = s.items[s.index] || {};
      return {
        test: s.test,
        index: s.index,
        phase: s.phase,
        total: s.items.length,
        prompt: it.prompt,
        remaining: Math.round(s.remaining),
        paused: s.paused
      };
    },
    type: function (text) {
      var el = document.querySelector('textarea.answer');
      if (!el) return false;
      el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    // The WAT screen has no answer box by design; these probes assert that.
    watScreen: function () {
      var s = S.session;
      var clockEl = document.getElementById('clock');
      var wordEl = document.getElementById('word');
      var meanEl = document.getElementById('meaning');
      return {
        test: s ? s.test : null,
        textareas: document.querySelectorAll('textarea.answer').length,
        clearBtn: !!document.getElementById('clearBtn'),
        word: wordEl ? wordEl.textContent : '',
        meaning: meanEl ? meanEl.textContent : '',
        clock: clockEl ? clockEl.textContent : '',
        clockFontPx: clockEl ? parseFloat(getComputedStyle(clockEl).fontSize) : 0,
        hasNext: !!document.getElementById('nextBtn')
      };
    },
    hintsInfo: function () {
      return { words: Object.keys(S.hints || {}).length };
    },
    digestStatusInfo: function () {
      return window.api.digestStatus();
    },
    diagUi: function () {
      var log = document.getElementById('diagLog');
      return {
        view: S.view,
        saveBtn: !!document.getElementById('diagSave'),
        backBtn: !!document.getElementById('diagBack'),
        rows: document.querySelectorAll('.diag-row').length,
        flowSteps: document.querySelectorAll('.diag-flow li').length,
        log: log ? log.textContent : ''
      };
    },
    diagInfo: function () {
      return window.api.diagInfo();
    },
    logAppend: function (scope, msg) {
      return window.api.logAppend(scope, msg);
    },
    logTail: function (n) {
      return window.api.logTail(n);
    },
    tatScreen: function () {
      var s = S.session;
      return {
        textareas: document.querySelectorAll('textarea.answer').length,
        classic: (S.tatClassic || []).length,
        source: S.config.tatSource || 'classic',
        copyNote: !!document.querySelector('.tat-copy'),
        img: (function () {
          var el = document.querySelector('.slide-img');
          if (!el) return null;
          var r = el.getBoundingClientRect();
          return {
            src: el.getAttribute('src'),
            complete: !!el.complete,
            w: el.naturalWidth,
            h: el.naturalHeight,
            shown: { w: Math.round(r.width), h: Math.round(r.height) }
          };
        })()
      };
    },
    themeProbe: function () {
      var root = getComputedStyle(document.documentElement);
      var card = document.querySelector('.card');
      var body = getComputedStyle(document.body);
      var bg = root.getPropertyValue('--bg').trim();
      var text = root.getPropertyValue('--text').trim();
      return {
        name: document.documentElement.getAttribute('data-theme') || 'alpine',
        accent: root.getPropertyValue('--accent').trim(),
        bg: bg,
        text: text,
        bodyColor: body.color,
        cardBg: card ? getComputedStyle(card).backgroundColor : null,
        contrast: Math.round(contrastRatio(text, bg) * 100) / 100
      };
    },
    digestUi: function () {
      return {
        runBtn: !!document.getElementById('digRun'),
        dateInput: !!document.getElementById('digDate'),
        monitor: !!document.querySelector('.dig-monitor'),
        radar: !!document.querySelector('.dig-radar'),
        // The section is reachable from the dashboard, not from a top menu.
        tile: TILES.some(function (t) { return t.id === 'digest'; })
      };
    },
    digestExec: function (args) {
      return new Promise(function (resolve) {
        var log = '';
        var settled = false;
        var offLog = window.api.onDigestLog(function (p) {
          log += (p && p.text) || '';
        });
        var offDone = window.api.onDigestDone(function (p) {
          if (settled) return;
          settled = true;
          offLog();
          offDone();
          resolve({ code: p && p.code, log: log });
        });
        window.api.digestRun({ args: args });
        setTimeout(function () {
          if (settled) return;
          settled = true;
          offLog();
          offDone();
          resolve({ code: null, timeout: true, log: log });
        }, 20000);
      });
    },
    modelSentenceInfo: function () {
      var tags = Array.prototype.map.call(document.querySelectorAll('.model-tag'), function (t) {
        return t.textContent;
      });
      return {
        words: document.querySelectorAll('.model-word').length,
        rows: document.querySelectorAll('.model-row').length,
        tags: tags,
        text: document.body.innerText
      };
    },
    next: function () {
      var b = document.getElementById('nextBtn');
      if (b) { b.click(); return true; }
      return false;
    },
    skipPhase: function () {
      var s = S.session;
      if (!s) return false;
      if (s.test === 'tat' && s.phase === 'view') { toWritePhase(); return true; }
      return false;
    },
    end: function () {
      var b = document.querySelector('[data-end]');
      if (b) { b.click(); return true; }
      return false;
    },
    domText: function () { return document.body.innerText.slice(0, 3000); },
    setConfig: function (patch) {
      Object.assign(S.config, patch || {});
      return window.api.setConfig(patch || {});
    },
    // Switch palette the way the Settings buttons do, so the smoke can prove
    // both themes and the round trip back to the shipped one.
    setTheme: function (name) {
      setTheme(name === 'alpine' ? 'alpine' : 'mist');
      return document.documentElement.getAttribute('data-theme');
    },
    // The two real buttons on Settings → Appearance, and which one is marked
    // as the active palette.
    settingsThemeUi: function () {
      var mist = document.getElementById('themeMist');
      var alpine = document.getElementById('themeAlpine');
      function marked(el) {
        return !!el && /\bprimary\b/.test(el.className);
      }
      return {
        mist: !!mist,
        alpine: !!alpine,
        selected: marked(mist) ? 'mist' : marked(alpine) ? 'alpine' : null
      };
    },
    clickTheme: function (name) {
      var b = document.getElementById(name === 'alpine' ? 'themeAlpine' : 'themeMist');
      if (!b) return false;
      b.click();
      return true;
    },
    layout: function () {
      function rect(sel) {
        var el = document.querySelector(sel);
        if (!el) return null;
        var r = el.getBoundingClientRect();
        return {
          w: Math.round(r.width),
          h: Math.round(r.height),
          top: Math.round(r.top),
          bottom: Math.round(r.bottom)
        };
      }
      var a = document.getElementById('app');
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        appScrollH: a.scrollHeight,
        appClientH: a.clientHeight,
        overflowing: a.scrollHeight > a.clientHeight + 2,
        bar: rect('.runbar'),
        body: rect('.runbody'),
        stage: rect('.wordbox, .slidebox, .situation'),
        input: rect('textarea.answer'),
        foot: rect('.footbar')
      };
    },

    /* --- lecturette and the picture library --- */

    lectureInfo: function () {
      return {
        topics: lectTopics().length,
        boards: lectBoards().length,
        phases: LECT_PHASES.map(function (p) { return p.id + ':' + p.secs; })
      };
    },
    lectureStart: function (i) {
      var t = lectTopics()[i || 0];
      if (!t) return null;
      startLecture(t, null);
      return lectState().mode;
    },
    lecturePhase: function () {
      var R = lectState().run;
      return R
        ? { phase: LECT_PHASES[R.phase].id, remaining: R.remaining, paused: R.paused, topic: R.topic.topic }
        : null;
    },
    lectureLastAi: function () { return lectState().lastAi || null; },
    // What the screen asks the speaker to cover in this phase (the cue box).
    lectureCueText: function () {
      var el = document.getElementById('lectCue');
      return el ? el.innerText : '';
    },
    lectureClock: function () {
      var el = document.getElementById('lectClock');
      return el ? el.textContent : '';
    },
    lectureBodyText: function () {
      var el = document.getElementById('lectBody');
      return el ? el.innerText.slice(0, 2500) : '';
    },
    lectureFactsText: function () {
      var el = document.querySelector('.lect-side');
      return el ? el.innerText.slice(0, 2500) : '';
    },
    lectureHasInput: function () {
      return document.querySelectorAll('#lectBody textarea, #lectBody input').length;
    },
    lectureNext: function () {
      lectureNextPhase();
      var R = lectState().run;
      return R ? LECT_PHASES[R.phase].id : 'done';
    },
    lecturePause: function () { return lecturePause(); },
    lectureFinish: function () {
      finishLecture('manual');
      return lectState().mode;
    },
    lectureSummary: function () { return lectState().summary; },
    lectureListCount: function () { return document.querySelectorAll('[data-lectstart]').length; },
    lectureStats: function () {
      var topics = lectTopics();
      var counts = { curated: 0, draft: 0, outline: 0 };
      topics.forEach(function (t) {
        if (t.source === 'curated') counts.curated++;
        else if (t.source === 'draft') counts.draft++;
        else counts.outline++;
      });
      return {
        topics: topics.length,
        categories: lectCats().length,
        boards: lectBoards().length,
        counts: counts,
        searchField: !!document.getElementById('lectSearch'),
        categoryField: !!document.getElementById('lectCat')
      };
    },
    lectureSearch: function (text) {
      lectState().q = String(text || '');
      render();
      return lectFiltered().length;
    },
    lectureCategoryCount: function (name) {
      lectState().cat = name || 'all';
      render();
      return lectFiltered().length;
    },
    lectureFind: function (text) {
      var needle = String(text || '').toLowerCase();
      var topics = lectTopics();
      for (var i = 0; i < topics.length; i++) {
        if (String(topics[i].topic || '').toLowerCase().indexOf(needle) >= 0) return topics[i];
      }
      return null;
    },
    lectureStartByTopic: function (text) {
      var t = window.__smoke.lectureFind(text);
      if (!t) return null;
      startLecture(t, null);
      return { id: t.id, source: t.source };
    },
    lectureScriptText: function () {
      var el = document.querySelector('.lectessay');
      return el ? el.innerText.slice(0, 4000) : '';
    },
    lectureLive: function () {
      var L = lectState();
      var el = document.getElementById('lectLiveCard');
      return {
        busy: !!(L.live && L.live.busy),
        rendered: !!el,
        text: el ? el.innerText.slice(0, 2500) : '',
        points: el ? el.querySelectorAll('.newsgroup li, .livepoints li').length : 0,
        res: L.live && L.live.res ? { ok: !!L.live.res.ok, error: L.live.res.error || '', cached: !!L.live.res.cached, offline: !!L.live.res.offline, count: (L.live.res.points || []).length, checkedOn: L.live.res.checkedOn || '' } : null
      };
    },
    lectureLiveRefresh: function () { loadLive(true); return true; },
    lectLayout: function () {
      var a = document.getElementById('app');
      var grid = document.querySelector('.lect-grid');
      var dock = document.querySelector('.lectlivedock');
      return {
        scale: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--scale')) || 1,
        viewport: { w: window.innerWidth, h: window.innerHeight },
        overflow: a ? a.scrollHeight > a.clientHeight + 2 : false,
        gridColumns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0,
        dockH: dock ? Math.round(dock.getBoundingClientRect().height) : 0
      };
    },
    lectureToggleFacts: function (i) {
      var t = lectTopics()[i || 0];
      if (!t) return false;
      var L = lectState();
      L.open[t.id] = !L.open[t.id];
      render();
      return !!L.open[t.id];
    },
    lectureOpenFactsText: function () {
      var el = document.querySelector('.lectcard .lectfacts');
      return el ? el.innerText.slice(0, 2000) : '';
    },
    tatLibraryCount: function () { return (S.tatLibrary || []).length; },
    tatClassicCount: function () { return (S.tatClassic || []).length; },
    tatPickSets: function (times) {
      var out = [];
      for (var i = 0; i < (times || 3); i++) {
        out.push(
          pickTatPictures(11).map(function (p) {
            return p.id;
          })
        );
      }
      return out;
    },

    /* --- word library --- */

    libraryInfo: function () {
      return window.api.dictInfo();
    },
    // The Action-verbs tab loads its own list, not a word page, so it needs
    // its own probe rather than waiting for L.items to fill.
    libraryConnectors: function () {
      var b = document.querySelector('[data-libt="connectors"]');
      if (!b) return Promise.resolve(null);
      b.click();
      return new Promise(function (resolve) {
        var tries = 0;
        var iv = setInterval(function () {
          tries++;
          var L = libState();
          if (L.connectors || tries > 100) {
            clearInterval(iv);
            var C = L.connectors || { groups: [] };
            resolve({
              groups: C.groups.length,
              labels: C.groups.map(function (g) { return g.label; }),
              counts: C.groups.map(function (g) { return (g.items || []).length; }),
              rows: document.querySelectorAll('.conn-group [data-meaning]').length
            });
          }
        }, 100);
      });
    },
    librarySearch: function (q) {
      var L = libState();
      L.tab = 'all';
      L.query = String(q || '');
      L.open = {};
      L.started = true;
      return new Promise(function (resolve) {
        window.api.dictSearch({ query: L.query, offset: 0, limit: L.limit }).then(function (res) {
          L.items = (res && res.items) || [];
          L.hasMore = !!(res && res.hasMore);
          L.offset = L.items.length;
          paintList();
          resolve({ count: L.items.length, hasMore: L.hasMore, first: L.items.slice(0, 3).map(function (i) { return i.word; }) });
        });
      });
    },
    libraryTab: function (tab) {
      var L = libState();
      L.tab = tab;
      L.open = {};
      return new Promise(function (resolve) {
        var req =
          tab === 'positive' || tab === 'negative'
            ? window.api.dictSentiment({ type: tab, offset: 0, limit: 5 })
            : window.api.dictSearch({ query: '', offset: 0, limit: 5 });
        req.then(function (res) {
          L.items = (res && res.items) || [];
          L.offset = L.items.length;
          L.hasMore = false;
          paintList();
          resolve({
            tab: tab,
            total: res && res.total,
            sample: L.items.slice(0, 3).map(function (i) { return { word: i.word, s: i.sentiment }; })
          });
        });
      });
    },
    libraryMeaning: function (word) {
      var L = libState();
      L.open = {};
      return new Promise(function (resolve) {
        window.api.dictGet(word).then(function (res) {
          if (res && res.ok && res.entry.senses && res.entry.senses.length) {
            L.open[word] = res.entry.senses;
          } else {
            L.open[word] = 'none';
          }
          paintList();
          var el = document.querySelector('.wordrow.open .defs');
          resolve({ word: word, ok: !!(res && res.ok), text: el ? el.innerText.replace(/\s+/g, ' ').slice(0, 240) : '' });
        });
      });
    },
    libraryMeaningButtons: function () {
      return document.querySelectorAll('[data-meaning]').length;
    },
    libraryLayout: function () {
      function rect(el) {
        if (!el) return null;
        var r = el.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom) };
      }
      var a = document.getElementById('app');
      var rows = document.querySelectorAll('.wordrow');
      var first = rows[0] || null;
      var btn = first ? first.querySelector('[data-meaning]') : null;
      var rects = [];
      Array.prototype.forEach.call(rows, function (r) {
        rects.push(rect(r));
      });
      var overlapping = 0;
      for (var i = 1; i < rects.length; i++) {
        if (rects[i].top < rects[i - 1].bottom - 1) overlapping++;
      }
      var rb = rect(btn);
      var rf = rect(first);
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        appScrollH: a.scrollHeight,
        appClientH: a.clientHeight,
        overflowing: a.scrollHeight > a.clientHeight + 2,
        rowCount: rows.length,
        tabs: document.querySelectorAll('[data-libt]').length,
        searchBox: rect(document.getElementById('libQ')),
        firstRow: rf,
        meaningButton: rb,
        buttonInsideRow: !!(rf && rb) && rb.top >= rf.top - 1 && rb.bottom <= rf.bottom + 1,
        overlappingRows: overlapping,
        firstName: first ? first.querySelector('.w').textContent : ''
      };
    },
    libraryOpenRows: function () {
      return document.querySelectorAll('.wordrow.open').length;
    },
    librarySetOnline: function (on) {
      Object.assign(S.config, { onlineEnabled: !!on });
      var L = libState();
      L.online = { enabled: !!on };
      return window.api.setConfig({ onlineEnabled: !!on }).then(function (cfg) {
        if (S.view === 'library') renderLibrary();
        return cfg;
      });
    },
    libraryPanel: function () {
      return {
        onlineToggle: !!document.getElementById('libOnline'),
        themeInput: !!document.getElementById('libTheme'),
        fetchBtn: !!document.getElementById('libFetch'),
        saveBtn: !!document.getElementById('libSaveSet'),
        externalLinks: document.querySelectorAll('[data-external]').length
      };
    },
    libraryOnlineFetch: function (theme) {
      return window.api.onlineWords({ theme: theme || 'duty', count: 60 });
    },
    libraryOnlineMeaning: function (word) {
      return window.api.onlineMeaning(word);
    },

    /* --- coverage probes: the parts the run above never touches --- */

    importSheet: function (b64, name) {
      var bytes = Uint8Array.from(atob(b64), function (c) { return c.charCodeAt(0); });
      var keep = JSON.stringify(S.config.custom || {});
      var had = {};
      ((S.config.custom || {}).srt || []).forEach(function (s) { had[s.id] = 1; });
      return importFile(new File([bytes], name)).then(function () {
        // Earlier sheets are kept now, so the one this import made is the new id.
        var got = (S.config.custom.srt || []).filter(function (s) { return String(s.id).indexOf('excel-') === 0 && !had[s.id]; })[0];
        S.config.custom = JSON.parse(keep);
        return window.api.setConfig({ custom: S.config.custom }).then(function () { return { items: got ? got.items : [] }; });
      });
    },
    importLectureDupes: function () {
      var keep = S.config.lectOwn || [];
      var known = (S.lecturesBase || [])[0];
      var rows = [[known ? known.topic : 'x', ''], ['Fresh Zebra-Crossing Rules', 'Testing'], ['fresh zebra crossing rule (ZCR)', ''], ['E-Commerce Quokka Laws', ''], ['Ecommerce quokka law in India', ''], ['Quokka Defense Budget Debate', ''], ['Quokka Defence Budget Debate Today', '']];
      return importRows('lect', rows).then(function () {
        var added = (S.config.lectOwn || []).length - keep.length;
        S.config.lectOwn = keep;
        return window.api.setConfig({ lectOwn: keep }).then(function () {
          S.lectures = lectWithWritten(S.lecturesBase || []);
          return { added: added, skipped: rows.length - added };
        });
      });
    },
    updateLogic: function () {
      var was = S.update;
      S.update = { ok: true, current: '1.0.9', latest: 'v1.0.10', url: 'https://example.com/x' };
      var shown = /Update available: v1.0.10/.test(updateBanner());
      S.update = { ok: true, current: '1.0.17', latest: 'v1.0.17', url: 'https://example.com/x' };
      var same = updateBanner() === '';
      S.update = was;
      return { shown: shown, same: same, older: !versionIsNewer('1.0.9', '1.0.10'), newer: versionIsNewer('v1.1.0', '1.0.99') };
    },
    newScreens: function () {
      window.__noStateGate = false;
      DG.stateAsked = false;
      goto('digest');
      var stateBox = !!document.getElementById('digState');
      window.__noStateGate = true;
      S.timeline = [{ id: 'x', section: 'Economic', title: 'T', events: [{ date: '2026-10-29', headline: 'Container scheme <b>', sources: ['PIB'] }, { date: '2026-10-31', headline: 'Container follow-up' }] }];
      goto('timeline');
      var timeline = !!appEl.querySelector('.tl-thread') && appEl.textContent.indexOf('1 follow-up') >= 0 && !appEl.querySelector('.tl-thread b b');
      S.timeline = null;
      goto('settings');
      var providers = document.querySelectorAll('[data-aikey]').length;
      goto('home');
      return { stateBox: stateBox, timeline: timeline, providers: providers };
    },
    // How to use this app: first on the dashboard, with the tour and video
    // buttons (no video player on the page itself), the AI-key steps and one
    // guide row per section; the first-time invitation is on the dashboard.
    tutorialInfo: function () {
      goto('home');
      var firstRow = appEl.querySelector('.grid-tile');
      var invite = !!document.getElementById('tourInvite') && !!document.getElementById('tourInviteStart') && !!document.getElementById('tourInviteLater');
      goto('tutorial');
      var thumb = appEl.querySelector('.tut-thumb');
      return {
        first: firstRow ? firstRow.textContent.indexOf('How to use this app') >= 0 : false,
        invite: invite,
        title: (appEl.querySelector('h1') || {}).textContent,
        tourButton: !!document.getElementById('tourStart'),
        videoButton: !!document.getElementById('tutPlay'),
        videoOnPage: !!appEl.querySelector('video'),
        thumb: thumb ? thumb.getAttribute('src') : '',
        tourLoaded: !!window.SSBTour,
        tourSteps: tourSteps().length,
        steps: appEl.querySelectorAll('.tut-steps li').length,
        guideRows: appEl.querySelectorAll('.tut-row').length,
        blurbsFilled: Array.prototype.every.call(appEl.querySelectorAll('.tut-row .small'), function (d) { return d.textContent.trim().length > 20; })
      };
    },
    // Every step of the guided tour, in order: the screen it opens, whether its
    // part of the screen was found and lit up, and that the card sits on
    // screen without covering it. Then Back, the voice switch and Skip/Finish.
    tourSteps: function () {
      return tourSteps().map(function (s) { return { id: s.id, audio: s.audio || '' }; });
    },
    tourFlow: function () {
      S.config.tourSeen = false;
      S.config.tourInviteClosed = false;
      goto('home');
      var hadInvite = !!document.getElementById('tourInvite');
      var startBtn = document.getElementById('tourInviteStart');
      if (!startBtn) return Promise.resolve({ hadInvite: false, error: 'the first-time invitation was not shown' });
      startBtn.click();
      var steps = tourSteps();
      var seen = [];
      var settle = function (i) {
        var t0 = performance.now();
        return new Promise(function (resolve) {
          (function poll() {
            var s = window.SSBTour.state();
            if (!s) return resolve(null);
            if (s.i === i && s.settled) return resolve(s);
            if (performance.now() - t0 > 6000) return resolve(s);
            setTimeout(poll, 60);
          })();
        });
      };
      var walk = function (i) {
        return settle(i).then(function (s) {
          if (!s) return { error: 'the tour closed at step ' + i };
          seen.push({ id: s.id, view: S.view, wanted: s.wanted, lit: s.lit, cardOnScreen: s.cardOnScreen, covers: s.covers, room: s.covers ? s.room : undefined });
          if (i + 1 < steps.length) {
            window.SSBTour.next();
            return walk(i + 1);
          }
          return null;
        });
      };
      var out = { hadInvite: hadInvite, count: steps.length };
      return walk(0).then(function (err) {
        if (err) out.error = err.error;
        out.seen = seen;
        out.missing = seen.filter(function (x) { return x.wanted && !x.lit; }).map(function (x) { return x.id; });
        out.offScreen = seen.filter(function (x) { return !x.cardOnScreen; }).map(function (x) { return x.id; });
        out.covering = seen.filter(function (x) { return x.covers; }).map(function (x) { return x.id; });
        // Back one step, then the voice switch, then Finish on the last step.
        window.SSBTour.back();
        return settle(steps.length - 2);
      }).then(function (s) {
        out.backWorks = !!s && s.i === steps.length - 2;
        var before = s && s.voice;
        document.getElementById('tourVoice').click();
        out.voiceToggles = !!window.SSBTour.state() && window.SSBTour.state().voice === !before && S.config.tourVoice === !before;
        document.getElementById('tourVoice').click();
        window.SSBTour.next();
        return settle(steps.length - 1);
      }).then(function () {
        document.getElementById('tourNext').click();
        out.closed = !window.SSBTour.active() && !document.getElementById('tour');
        out.seenSaved = S.config.tourSeen === true;
        goto('home');
        out.inviteGone = !document.getElementById('tourInvite');
        // Skip from the middle closes it too, from the How to use screen.
        goto('tutorial');
        document.getElementById('tourStart').click();
        return settle(0);
      }).then(function () {
        window.SSBTour.next();
        return settle(1);
      }).then(function () {
        document.getElementById('tourSkip').click();
        out.skipCloses = !window.SSBTour.active() && !document.getElementById('tour');
        out.backToTutorial = S.view === 'tutorial';
        return out;
      });
    },
    // Newspaper: the bundled test paper is analysed, saved, shown, its notes
    // and Line opened, then deleted again.
    paperFlow: function (b64) {
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var out = { engine: !!window.SSBPaper };
      return import('./lib/pdf.min.js').then(function (lib) {
        lib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
        return window.SSBPaper.analyze(lib, bytes.buffer, 'smoke-test-paper.pdf');
      }).then(function (res) {
        out.ok = !!res.ok;
        if (!res.ok) { out.error = res.error; return out; }
        var arts = res.paper.articles;
        out.stories = arts.length;
        out.sections = arts.map(function (a) { return a.sectionKey; }).sort().join(',');
        out.topIsFront = arts[0].frontPage;
        out.pointsEach = arts.every(function (a) { return a.points.length > 0 && a.prompts.length === 3; });
        out.plan = window.SSBPaper.plan(res.paper).length;
        out.cuts = res.cuts.length;
        out.marked = arts.filter(function (a) { return a.cut && a.marks && a.marks.length; }).length;
        return window.SSBPaper.db.save(res.paper, res.cuts).then(function () {
          var P = paperState();
          P.cur = res.paper;
          P.tab = 'plan';
          P.hist = null;
          goto('paper');
          out.cards = appEl.querySelectorAll('.paper-story').length;
          var first = appEl.querySelector('.paper-story');
          first.open = true;
          first.dispatchEvent(new Event('toggle'));
          return new Promise(function (r) { setTimeout(r, 800); });
        }).then(function () {
          var line = appEl.querySelector('[data-line]');
          out.lineFilled = !!line && !!line.getAttribute('data-done');
          var img = appEl.querySelector('.paper-story .cut-wrap img');
          out.cutShown = !!img && img.complete && img.naturalWidth > 40;
          out.cutMarks = appEl.querySelectorAll('.paper-story .cut-wrap .mk').length;
          out.aiButton = !!appEl.querySelector('[data-aibtn]');
          return window.SSBPaper.db.countCuts(res.paper.id);
        }).then(function (n) {
          out.cutsStored = n;
          return window.SSBPaper.db.remove(res.paper.id);
        }).then(function () {
          return Promise.all([window.SSBPaper.db.list(), window.SSBPaper.db.countCuts(res.paper.id)]);
        }).then(function (r2) {
          out.removed = !r2[0].some(function (p) { return p.id === res.paper.id; }) && r2[1] === 0;
          return out;
        });
      });
    },
    // Important Topics: real list from GitHub, the smallest PDF downloaded,
    // checksum-checked, opened (stubbed under --smoke) and removed again.
    topicsFlow: function () {
      var out = { tile: TILES.some(function (t) { return t.id === 'topics'; }), listed: 0, offline: false };
      S.topicsDb = null;
      return Promise.resolve(window.api.topicsIndex({ force: true })).then(function (r) {
        if (!r || !r.index) {
          out.offline = true;
          out.enabled = r && r.enabled;
          out.error = r && r.error;
          return out;
        }
        out.listed = r.index.topics.length;
        var small = r.index.topics.slice().sort(function (a, b) { return a.size - b.size; })[0];
        out.file = small.file;
        return Promise.resolve(window.api.topicsDownload(small.file))
          .then(function (d) {
            out.download = !!(d && d.ok);
            out.shaOk = !!d && d.sha === small.sha256;
            return window.api.topicsIndex({});
          })
          .then(function (r2) {
            out.local = !!(r2.local || {})[small.file];
            return loadTopics(false).then(function () { goto('topics'); });
          })
          .then(function () {
            out.rows = appEl.querySelectorAll('.lectcard').length;
            out.openBtn = !!appEl.querySelector('[data-tpopen="' + small.file + '"]');
            return window.api.topicsOpen(small.file);
          })
          .then(function (o) {
            out.open = !!(o && o.ok);
            return window.api.topicsRemove(small.file);
          })
          .then(function () { return window.api.topicsIndex({}); })
          .then(function (r3) {
            out.removed = !(r3.local || {})[small.file];
            S.topicsDb.data.local = r3.local || {};
            goto('topics');
            return out;
          });
      });
    },
    bootCheck: function () {
      var w = builtinSets('wat');
      var s = builtinSets('srt');
      var t = builtinSets('tat');
      return {
        view: S.view,
        watSets: w.length,
        srtSets: s.length,
        tatSets: t.length,
        watItems: w[0] ? w[0].items.length : 0,
        srtItems: s[0] ? s[0].items.length : 0,
        tatScenes: t[0] ? t[0].items.length : 0,
        homeTiles: document.querySelectorAll('[data-tile]').length,
        tileCount: homeTiles().length,
        navLinks: 1,
        configKeys: Object.keys(S.config).length
      };
    },
    // 1.0.27: meanings, attempted words, no think step, the PDF writer, the menu views.
    newFeatures: function () {
      var pdf = jpegPagesToPdf([encodePage(pdfPage('Smoke', 'one page').canvas)]);
      var head = String.fromCharCode.apply(null, pdf.subarray(0, 8));
      var views = ['suggest', 'donate', 'owner'].map(function (v) {
        S.view = v;
        render();
        return !!document.querySelector('h1') && document.querySelector('h1').textContent;
      });
      S.view = 'home';
      render();
      return {
        meanings: Object.keys(S.meanings || {}).length,
        courage: meaningOf('courage'),
        watDone: Object.keys(watDone()).length,
        ppdtPhases: ppdtPhases().map(function (p) { return p.id; }),
        pdfHead: head,
        pdfEnd: String.fromCharCode.apply(null, pdf.subarray(pdf.length - 6)),
        views: views,
        military: (function () {
          document.documentElement.setAttribute('data-palette', 'military');
          var bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
          applyTheme();
          return bg;
        })()
      };
    },
    clickHomeTile: function (t) {
      var b = document.querySelector('[data-tile="' + t + '"]');
      if (!b) return false;
      b.click();
      return true;
    },
    setupSetNames: function () {
      return Array.prototype.map.call(document.querySelectorAll('#setSel option'), function (o) {
        return o.textContent;
      });
    },
    clickSetupManagePics: function () {
      var b = document.getElementById('manageImgs');
      if (!b) return false;
      b.click();
      return S.view;
    },
    clickSetupTimings: function () {
      var b = document.getElementById('goSettings');
      if (!b) return false;
      b.click();
      return S.view;
    },
    clickSettingsBack: function () {
      var b = document.getElementById('back');
      if (!b) return false;
      b.click();
      return S.view;
    },
    // Sections live on the dashboard now, so navigation in the smoke test goes
    // through a tile when one is on screen and straight to the view otherwise.
    clickNav: function (v) {
      var tile = document.querySelector('[data-tile="' + v + '"]');
      if (tile) {
        tile.click();
        return S.view;
      }
      goto(v);
      return S.view;
    },
    dashInfo: function () {
      var tiles = Array.prototype.slice.call(document.querySelectorAll('[data-tile]'));
      var sel = tiles.filter(function (t) { return t.classList.contains('sel'); })[0];
      var root = getComputedStyle(document.documentElement);
      return {
        tiles: tiles.length,
        selected: sel ? sel.getAttribute('data-tile') : null,
        settingsInTopBar: !!document.querySelector('.topnav [data-goto="settings"]'),
        topLinks: document.querySelectorAll('.topnav [data-goto]').length,
        bg: root.getPropertyValue('--bg').trim(),
        auto: !!S.dashAuto,
        rows: document.querySelectorAll('.grid-tile').length,
        grid: !!document.querySelector('.dash-grid'),
        icons: document.querySelectorAll('.grid-tile .ico svg').length,
        menuItems: document.querySelectorAll('#drawer [data-menu]').length,
        menuButton: !!document.getElementById('menuBtn'),
        suggestBox: !!document.getElementById('suggestBox'),
        ring: !!document.querySelector('.dash-ring'),
        wheel: !!document.querySelector('.dash-wheel'),
        moved: tiles.some(function (t) { var tr = getComputedStyle(t).transform; return tr && tr !== 'none'; }),
        columns: dashColumns()
      };
    },
    // Discover: the Home tile opens it, with its three tabs, Find more, the
    // status line and the cards box. No network: the test run never looks by itself.
    discoverInfo: function () {
      DISC.tab = 'wat';
      S.view = 'home';
      render();
      var tileEl = document.querySelector('[data-tile="discover"]');
      var out = { tile: !!tileEl, icon: !!(tileEl && tileEl.querySelector('.ico svg')) };
      if (tileEl) tileEl.click();
      out.view = S.view;
      out.h1 = (appEl.querySelector('h1') || {}).textContent || '';
      out.tabs = Array.prototype.map.call(document.querySelectorAll('[data-disctab]'), function (b) { return b.getAttribute('data-disctab'); });
      out.find = !!document.getElementById('discFind');
      out.status = !!document.getElementById('discStatus');
      out.cards = !!document.getElementById('discCards');
      out.dest = !!document.getElementById('discDest');
      out.tabOpens = out.tabs.map(function (k) {
        var b = document.querySelector('[data-disctab="' + k + '"]');
        if (b) b.click();
        var act = document.querySelector('[data-disctab].active');
        if (!act || act.getAttribute('data-disctab') !== k) return false;
        // "Add your image" has the three upload buttons and no finder.
        if (k === 'pic') return document.querySelectorAll('#discMine [data-mine-for]').length === 3 && !document.getElementById('discFind');
        return !!document.getElementById('discFind') && !!document.getElementById('discCards');
      });
      out.picLabel = (document.querySelector('[data-disctab="pic"]') || {}).textContent || '';
      DISC.tab = 'wat';
      render();
      return out;
    },
    // The engine fed made-up runs (no network): a run of nothing but repeats
    // changes its query and records the new one; a run of new items does not.
    discoverMutation: function () {
      var keep = JSON.stringify(S.config.discover || {});
      S.config.discover = null;
      DISC.seenMap = null;
      var d = discState();
      var words = ['bravery', 'valour', 'nerve', 'mettle', 'spirit', 'grit', 'daring', 'boldness', 'fortitude', 'heroism'];
      discMarkSeen('wat', words.map(function (w) { return 'w:' + w; }));
      var run = discRecordRun('wat', 'courage', words.map(function (w) { return { fp: 'w:' + w, text: w, q: 'courage' }; }), { inApp: {} });
      var to = run.mutated && run.mutated.to;
      var made = to ? d.queries.wat[to] : null;
      var run2 = discRecordRun('wat', 'duty', ['obligation', 'loyalty', 'service'].map(function (w) { return { fp: 'w:' + w, text: w, q: 'duty' }; }), { inApp: {} });
      // SRT: every situation of one kind already seen; pictures: a page all seen.
      var fire = srtCombos('fire', '').map(function (c) {
        return { fp: 's:' + discHash(SRT_SETUPS[c[0]][1] + '|' + SRT_EVENTS[c[1]][1]), text: srtText(c[0], c[1]), q: 'fire' };
      });
      discMarkSeen('srt', fire.map(function (c) { return c.fp; }));
      var run3 = discRecordRun('srt', 'fire', fire.slice(0, 12), { inApp: {} });
      var pics = [11, 12, 13, 14].map(function (n) { return { fp: 'p:' + n, id: n, q: 'aic:village people drawing' }; });
      discMarkSeen('pic', pics.map(function (c) { return c.fp; }));
      var run4 = discRecordRun('pic', 'aic:village people drawing', pics, { inApp: {}, totalPages: 5 });
      var out = {
        results: run.results, repeats: run.repeats, rate: run.rate, mutated: run.mutated,
        recorded: !!made, madeFrom: made ? made.from : '', how: made ? made.how : '',
        runs: d.queries.wat.courage.runs, fresh: d.queries.wat.courage.fresh,
        keptWhenNew: !run2.mutated && run2.fresh.length === 3,
        note: to ? discMutNote('wat', to) : '',
        srt: run3.mutated, pic: run4.mutated,
        srtBank: { setups: SRT_SETUPS.length, events: SRT_EVENTS.length, sample: srtText(0, 0) },
        seeds: { wat: DISC_SEEDS.wat.length, pic: DISC_SEEDS.pic.length, picQueries: discSeeds('pic').length, srt: Object.keys(SRT_CATS).length },
        picLabel: discQLabel('pic', 'loc:drawing of workers@2')
      };
      S.config.discover = JSON.parse(keep);
      DISC.seenMap = null;
      return out;
    },
    // ❤️ Add through the screen: the first tap asks (a new set named in the
    // sheet), the next tap goes straight to that set.
    discoverAdd: function () {
      var keepD = JSON.stringify(S.config.discover || {});
      var keepC = JSON.stringify(S.config.custom || { tat: [], wat: [], srt: [] });
      S.config.discover = null;
      DISC.seenMap = null;
      var d = discState();
      var name = 'Smoke playlist ' + Date.now().toString(36);
      var c1 = { k: 'wat', fp: 'w:steadfast', q: 'courage', text: 'steadfast' };
      var c2 = { k: 'wat', fp: 'w:unflinching', q: 'courage', text: 'unflinching' };
      discQ('wat', 'courage');
      d.cards.wat = [c1, c2];
      DISC.tab = 'wat';
      S.view = 'discover';
      render();
      var wait = function (test) {
        var t0 = Date.now();
        return new Promise(function (resolve) {
          (function poll() {
            if (test() || Date.now() - t0 > 4000) return resolve(test());
            setTimeout(poll, 50);
          })();
        });
      };
      var setNamed = function () { return ((S.config.custom && S.config.custom.wat) || []).filter(function (s) { return s.name === name; })[0]; };
      var out = {};
      var b1 = document.querySelector('[data-disc-add="w:steadfast"]');
      if (b1) b1.click();
      out.sheet = !!document.getElementById('discSheet');
      var input = document.getElementById('discNewName');
      if (input) input.value = name;
      var add = document.getElementById('discSheetAdd');
      if (add) add.click();
      return wait(function () { var s = setNamed(); return !!s && s.items.indexOf('Steadfast') >= 0; }).then(function (ok1) {
        out.inNewSet = ok1;
        out.cardGone = !document.querySelector('[data-fp="w:steadfast"]');
        var b2 = document.querySelector('[data-disc-add="w:unflinching"]');
        if (b2) b2.click();
        out.sheetSecond = !!document.getElementById('discSheet');
        return wait(function () { var s = setNamed(); return !!s && s.items.indexOf('Unflinching') >= 0; });
      }).then(function (ok2) {
        var s = setNamed();
        out.oneTap = ok2 && !out.sheetSecond;
        out.items = s ? s.items.slice() : [];
        out.remembered = !!s && d.last.wat === s.id;
        out.likes = d.queries.wat.courage.likes;
        out.seen = !!discSeenMap('wat')['w:steadfast'];
        out.dest = (document.getElementById('discDest') || {}).textContent || '';
        out.savedShape = !!s && typeof s.id === 'string' && Array.isArray(s.items);
        S.config.custom = JSON.parse(keepC);
        S.config.discover = JSON.parse(keepD);
        DISC.seenMap = null;
        return Promise.resolve(window.api.setConfig({ custom: S.config.custom, discover: S.config.discover })).then(function () {
          S.view = 'home';
          render();
          return out;
        });
      });
    },
    // 👎 through the screen: the card goes, the query gets a dislike and the
    // card's words are weighted down.
    discoverDislike: function () {
      var keep = JSON.stringify(S.config.discover || {});
      S.config.discover = null;
      DISC.seenMap = null;
      var d = discState();
      var card = { k: 'srt', fp: 's:smoke', q: 'snake', text: 'He was camping with his scout troop near a forest when a big snake was lying across the narrow path ahead of the group. He…', cat: 'snake', grp: 'outdoor' };
      discQ('srt', 'snake');
      d.cards.srt = [card];
      var before = discScore('srt', 'snake');
      DISC.tab = 'srt';
      S.view = 'discover';
      render();
      var shown = !!document.querySelector('[data-fp="s:smoke"]');
      var b = document.querySelector('[data-disc-no="s:smoke"]');
      if (b) b.click();
      var out = {
        shown: shown,
        cardGone: !document.querySelector('[data-fp="s:smoke"]') && !d.cards.srt.length,
        dislikes: d.queries.srt.snake.dislikes,
        seen: !!discSeenMap('srt')['s:smoke'],
        weight: d.tokens.snake || 0,
        steered: discScore('srt', 'snake') < before
      };
      S.config.discover = JSON.parse(keep);
      DISC.seenMap = null;
      DISC.tab = 'wat';
      S.view = 'home';
      render();
      return out;
    },
    // Find more for real: SRT is written on the device (no network, asserted);
    // words and pictures go to their sources when online (reported only, as
    // the network decides). The state is left for the screenshot.
    discoverLive: function () {
      S.config.discover = null;
      DISC.seenMap = null;
      DISC.busy = {};
      DISC.tab = 'srt';
      S.view = 'discover';
      render();
      var out = { online: !!(S.config && S.config.onlineEnabled) };
      return discRun('srt').then(function (r) {
        var d = discState();
        out.srt = { found: r ? r.found : 0, cards: d.cards.srt.length, shown: appEl.querySelectorAll('.disc-card').length, status: d.status.srt, sample: (d.cards.srt[0] || {}).text || '' };
        if (!out.online) return null;
        DISC.tab = 'wat';
        render();
        return discRun('wat').then(function (r2) {
          out.wat = { found: r2 ? r2.found : 0, status: discState().status.wat, words: discState().cards.wat.slice(0, 6).map(function (c) { return c.text; }) };
          // No picture search since 1.0.29: that tab is "Add your image".
        });
      }).then(function () { return out; });
    },
    // The plate check on made-up records (no network): a colour painting, a
    // vase, a drawing of a landscape, a nude study, a low-colour drawing with
    // people, a Library of Congress photograph of farmers and one in colour;
    // and the cards and searches kept from 1.0.28 are dropped on load.
    discoverFilter: function () {
      var mk = function (title, kind, cls, medium, sat, subj) { return { title: title, meta: { k: kind, c: cls, m: medium, s: sat, t: subj } }; };
      var cases = {
        painting: mk('Venetian Glass Workers', 'Painting', 'painting', 'Oil on canvas', 14, 'everyday life (genre); women; work; people'),
        colourPrint: mk('The Tapestry Worker', 'Print; mezzotint', 'mezzotint', 'Color mezzotint from four plates, on cream laid paper', 42, ''),
        saturated: mk('Peasants at the Fair', 'Print; etching', 'etching', 'Etching on paper', 55, 'people'),
        vase: mk('Vase with Two Handles', 'Print; drawing', 'drawings (visual works)', 'Graphite on paper', 8, 'vessels; ceramics'),
        landscape: mk('View of the River Near the Mill', 'Print; etching', 'etching', 'Etching on ivory laid paper', 10, 'landscapes; trees'),
        emptyStreet: mk('Street at Saverne', 'Print; etching', 'etching', 'Etching on cream laid paper', 12, ''),
        fair: mk('The Village Fair', 'Print; woodcut', 'woodcut', 'Woodcut on ivory laid paper', 9, ''),
        nude: mk('Seated Male Nude', 'Drawing and Watercolor; charcoal', 'charcoal', 'Charcoal with stumping on cream laid paper', 10, ''),
        old: { title: 'Market Day', id: 5, imageId: 'x' },
        drawing: mk('Peasant Family Going to Market', 'Print; engraving', 'engraving', 'Engraving in black on ivory laid paper', 12, ''),
        noColourData: mk('Children Sitting on a Fence', 'Drawing and Watercolor; graphite', 'graphite', 'Various graphites, heightened with opaque white watercolor', null, 'people; children; farm life'),
        locPhoto: mk('Farmer plowing his field, Georgia', 'photo, print, drawing', '', '1 negative : nitrate ; 35mm', null, 'farmers; agriculture; plowing'),
        locColour: mk('Farmers at a market, Vermont', 'photo, print, drawing', '', '1 transparency : color', null, 'farmers; markets')
      };
      var verdict = {};
      Object.keys(cases).forEach(function (k) { verdict[k] = discPicOk(cases[k]); });
      // A config as 1.0.28 left it: an unchecked card, a colour painting card,
      // one passing card and source-less searches.
      var keep = JSON.stringify(S.config.discover || {});
      var good = Object.assign({ k: 'pic', fp: 'p:91', id: 91, src: 'aic', imageId: '00000000-0000-0000-0000-000000000000', q: 'aic:farm family print' }, cases.drawing);
      S.config.discover = {
        v: 1,
        cards: { pic: [{ k: 'pic', fp: 'p:5', id: 5, imageId: 'x', title: 'Market Day', q: 'villagers' }, Object.assign({ k: 'pic', fp: 'p:6', id: 6, q: 'villagers' }, cases.painting), good] },
        queries: { pic: { villagers: { runs: 2, y: 0.8 }, 'villagers@2': { runs: 1, y: 0.1 }, 'aic:farm family print': { runs: 1, y: 0.7 } } },
        next: { pic: 'soldiers@3' }
      };
      DISC.seenMap = null;
      var d = discState();
      var out = {
        verdict: verdict,
        cardsLeft: d.cards.pic.map(function (c) { return c.fp; }),
        queriesLeft: Object.keys(d.queries.pic),
        nextLeft: d.next.pic || '',
        plain: discPicPlain('drawing of workers') + '|' + discPicPlain('mother and child drawing'),
        parts: discPicParts('loc:family scene etching@3')
      };
      S.config.discover = JSON.parse(keep);
      DISC.seenMap = null;
      return out;
    },
    // The sketch converter on a colourful test canvas: it must give a grey
    // JPEG of the same size (both from the canvas and through a data: picture).
    discoverSketch: function () {
      var c = document.createElement('canvas');
      c.width = 320;
      c.height = 200;
      var g = c.getContext('2d');
      var grad = g.createLinearGradient(0, 0, 320, 0);
      grad.addColorStop(0, '#d23c1e');
      grad.addColorStop(0.5, '#1e8cd2');
      grad.addColorStop(1, '#f0c814');
      g.fillStyle = grad;
      g.fillRect(0, 0, 320, 200);
      g.fillStyle = '#2a7a2a';
      g.beginPath();
      g.arc(110, 100, 46, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#5a1e78';
      g.fillRect(190, 50, 80, 110);
      var colourful = 0;
      var src = g.getImageData(0, 0, 320, 200).data;
      for (var i = 0; i < src.length; i += 4) if (Math.max(src[i], src[i + 1], src[i + 2]) - Math.min(src[i], src[i + 1], src[i + 2]) > 40) colourful++;
      var check = function (url) {
        return loadImage(url).then(function (img) {
          var k = document.createElement('canvas');
          k.width = img.naturalWidth;
          k.height = img.naturalHeight;
          var kg = k.getContext('2d');
          kg.drawImage(img, 0, 0);
          var px = kg.getImageData(0, 0, k.width, k.height).data;
          var maxDiff = 0;
          var dark = 0;
          var light = 0;
          for (var j = 0; j < px.length; j += 4) {
            maxDiff = Math.max(maxDiff, Math.max(px[j], px[j + 1], px[j + 2]) - Math.min(px[j], px[j + 1], px[j + 2]));
            if (px[j] < 150) dark++;
            if (px[j] > 200) light++;
          }
          return { mime: url.slice(5, url.indexOf(';')), width: k.width, height: k.height, maxDiff: maxDiff, darkShare: dark / (px.length / 4), lightShare: light / (px.length / 4) };
        });
      };
      var direct = discSketchDraw(c, 320, 200, 800).toDataURL('image/jpeg', 0.86);
      return check(direct).then(function (a) {
        return discSketch(c.toDataURL('image/png'), { max: 800 }).then(function (sk) {
          return check(sk.dataUrl).then(function (b) {
            return { source: { width: 320, height: 200, colourfulShare: colourful / (320 * 200) }, direct: a, viaPicture: b, jpeg: sk.dataUrl };
          });
        });
      });
    },
    // Practice from the web: two ready-made picture searches, and the owner's
    // links from the content pack, checked again (a javascript: one never shows).
    discoverWeb: function () {
      var keep = { pack: S.config.sharedContent, master: S.isMaster, ml: S.config.masterLinks };
      S.isMaster = false;
      S.config.sharedContent = Object.assign({}, keep.pack || {}, {
        links: [
          { title: 'Smoke TAT set', url: 'https://example.org/tat-set', kind: 'TAT' },
          { title: 'Smoke bad link', url: 'javascript:alert(1)', kind: 'TAT' },
          { title: 'Smoke tricky link', url: 'https://example.org@evil.test/x', kind: 'PPDT' }
        ]
      });
      DISC.tab = 'wat';
      S.view = 'discover';
      render();
      var sec = document.getElementById('discWeb');
      var out = {
        section: !!sec,
        searches: Array.prototype.map.call(document.querySelectorAll('[data-web-search]'), function (b) { return b.textContent; }),
        links: Array.prototype.map.call(document.querySelectorAll('[data-web-link]'), function (b) { return b.textContent; }),
        hosts: Array.prototype.map.call(document.querySelectorAll('.disc-web-list .muted'), function (s) { return s.textContent; }),
        note: !!sec && /These open in your browser\. The pictures and text belong to those sites\./.test(sec.textContent),
        urls: DISC_WEB.map(discWebUrl)
      };
      var first = document.querySelector('[data-web-search="0"]');
      if (first) first.click();
      var link = document.querySelector('[data-web-link]');
      if (link) link.click();
      // The owner's own list goes into the pack cleaned.
      S.config.masterLinks = [
        { title: 'Good', url: 'https://example.org/a', kind: 'GD' },
        { title: 'Ftp', url: 'ftp://example.org/b', kind: 'GD' },
        { title: 'Script', url: 'javascript:void(0)', kind: 'Other' },
        { title: '', url: 'https://example.org/untitled', kind: 'WAT' }
      ];
      out.packLinks = masterPack().links;
      S.config.sharedContent = keep.pack;
      S.isMaster = keep.master;
      S.config.masterLinks = keep.ml;
      S.view = 'home';
      render();
      return out;
    },
    // For the owner to look at: the first n picture cards drawn full size as
    // they would be saved (online only; the main process writes the files).
    discoverSamples: function (n) {
      var cards = discState().cards.pic.slice(0, n || 6);
      var out = [];
      var chain = Promise.resolve();
      cards.forEach(function (c) {
        chain = chain.then(function () {
          return Promise.resolve(window.api.discoverPicture(discPicRec(c))).then(function (pic) {
            if (!pic || !pic.ok) { out.push({ title: c.title, src: c.src, error: (pic && pic.error) || 'none' }); return null; }
            return discSketch(pic.dataUrl || pic.url, { max: 800 }).then(function (sk) {
              out.push({ title: c.title, src: c.src, id: String(c.id), q: c.q, why: discPicOk(c).why, width: sk.width, height: sk.height, jpeg: sk.dataUrl });
            });
          });
        });
      });
      return chain.then(function () { return out; });
    },
    // ❤️ Add on a found picture (online only): it must join your own pictures,
    // tagged for PPDT, so the PPDT pool can use it.
    discoverLiveSave: function () {
      var c = discState().cards.pic[0];
      if (!c) return Promise.resolve({ skipped: 'no picture card' });
      var before = (S.tatImages || []).length;
      return discAddPicture(c, 'ppdt', null).then(function (res) {
        var file = res && (res.file || res.url);
        return {
          ok: !!(res && res.ok),
          error: res && res.error,
          added: (S.tatImages || []).length - before,
          tagged: !!file && picFor(file) === 'ppdt',
          inPpdtPool: !!file && myPictures('ppdt').some(function (p) { return p.file === file; }),
          notInTatPool: !!file && !myPictures('tat').some(function (p) { return p.file === file; }),
          file: file ? String(file).split(/[\\/]/).pop() : ''
        };
      });
    },
    // What's new on the Home board: shown (first, own tag) while fresh even
    // with no headlines, apart from a headline's tag, and gone after 4 hours.
    whatsNewInfo: function () {
      var keep = { v: S.config.whatsNewVersion, since: S.config.whatsNewSince, nb: S.config.newsBoard };
      var look = function () {
        S.view = 'home';
        render();
        var rows = Array.prototype.slice.call(document.querySelectorAll('#bulletin li.nb-new'));
        var texts = {};
        rows.forEach(function (r) { texts[r.querySelector('.nb-text').textContent] = 1; });
        var first = document.querySelector('#bulletin li');
        var tag = rows[0] ? rows[0].querySelector('.nb-tag') : null;
        var news = document.querySelector('#bulletin li.nb-news .nb-tag');
        var cs = function (el) { var s = el ? getComputedStyle(el) : null; return s ? s.backgroundColor + '|' + s.color + '|' + s.borderTopColor : ''; };
        return {
          board: !!document.getElementById('bulletin'),
          rows: Object.keys(texts).length,
          first: !!first && first.classList.contains('nb-new'),
          tag: tag ? tag.textContent : '',
          newStyle: cs(tag),
          newsStyle: cs(news),
          discoverGo: !!document.querySelector('#bulletin li.nb-new[data-new-go="discover"]')
        };
      };
      S.config.whatsNewVersion = WHATS_NEW.version;
      S.config.whatsNewSince = Date.now();
      S.config.newsBoard = null;
      var on = look();
      S.config.newsBoard = { at: Date.now(), items: [{ section: 'defence', label: 'Defence', title: 'Smoke headline for the board', source: 'Test', link: 'https://example.com/x' }] };
      var mixed = look();
      mixed.distinct = !!mixed.newStyle && !!mixed.newsStyle && mixed.newStyle !== mixed.newsStyle;
      S.config.whatsNewSince = Date.now() - 5 * 3600 * 1000;
      var off = look();
      S.config.whatsNewVersion = keep.v;
      S.config.whatsNewSince = keep.since;
      S.config.newsBoard = keep.nb;
      S.view = 'home';
      render();
      return { version: WHATS_NEW.version, items: WHATS_NEW.items.length, on: on, mixed: mixed, off: off };
    },
    // The WAT of the hour on Home: pinned above the rolling list, the same
    // line the notification sends, its word in the neon green token (unlike the
    // yellow notices and the green What's-new tag) in both palettes. A headline
    // fetched only for notifications (`nf`) stays off the board.
    notifyHome: function () {
      // The row cycles every few seconds; the check reads its first line, the hour's own.
      S.watCycle = null;
      var keep = { nb: S.config.newsBoard, shared: S.config.sharedContent, master: S.config.masterBulletin, v: S.config.whatsNewVersion, since: S.config.whatsNewSince, view: S.view };
      var notice = [{ text: 'Smoke notice for the colour check', at: '2026-12-01T00:00:00Z' }];
      S.config.sharedContent = Object.assign({}, keep.shared || {}, { bulletin: notice });
      S.config.masterBulletin = notice;
      S.config.whatsNewVersion = WHATS_NEW.version;
      S.config.whatsNewSince = Date.now();
      S.config.newsBoard = { at: Date.now(), items: [
        { section: 'defence', label: 'Defence', title: 'Army chief praises courage of soldiers at Siachen post', source: 'Test', link: 'https://example.com/a' },
        { section: 'sports', label: 'Sports', title: 'Notification-only headline that must stay off the board', source: 'Test', link: 'https://example.com/b', nf: 1 }
      ] };
      S.view = 'home';
      render();
      var row = document.querySelector('#nbPinned .nb-wat');
      var wordEl = row ? row.querySelector('.nb-wat-word') : null;
      var colours = {};
      var root = document.documentElement;
      var theme = root.getAttribute('data-theme');
      ['mist', 'alpine'].forEach(function (t) {
        root.setAttribute('data-theme', t);
        var c = function (sel) { var el = document.querySelector(sel); return el ? getComputedStyle(el).color : ''; };
        colours[t] = { word: c('#nbPinned .nb-wat-word'), notice: c('#bulletin .nb-notice .nb-text'), newTag: c('#bulletin .nb-new .nb-tag'), text: c('#bulletin .nb-news .nb-text'), bg: getComputedStyle(document.body).backgroundColor };
      });
      if (theme) root.setAttribute('data-theme', theme); else root.removeAttribute('data-theme');
      var w = watOfHour(Date.now());
      var texts = Array.prototype.map.call(document.querySelectorAll('#bulletin li .nb-text'), function (el) { return el.textContent; });
      var out = {
        row: !!row,
        pinnedOutsideRoll: !!row && !row.closest('.nb-roll'),
        line: row ? row.querySelector('.nb-text').textContent : '',
        word: wordEl ? wordEl.textContent : '',
        expected: w ? w.line : '',
        expectedWord: w ? w.word : '',
        colours: colours,
        nfHidden: texts.indexOf('Notification-only headline that must stay off the board') < 0 && texts.indexOf('Army chief praises courage of soldiers at Siachen post') >= 0,
        lines: Object.keys(watLines()).length,
        pool: notifyWatPool().length
      };
      S.config.newsBoard = keep.nb;
      S.config.sharedContent = keep.shared;
      S.config.masterBulletin = keep.master;
      S.config.whatsNewVersion = keep.v;
      S.config.whatsNewSince = keep.since;
      S.view = keep.view || 'home';
      render();
      return out;
    },
    // Settings -> Notifications with a stand-in bridge (the PC has no
    // notifications): every change is saved and rebuilds the schedule at once;
    // active hours, the once-a-day time and the news-section filter are honoured;
    // "Send a test notification" sends one WAT and one News.
    notifyFlow: function () {
      var calls = { schedule: [], now: [], permission: 0 };
      var keep = { notify: S.config.notify, nb: S.config.newsBoard, online: S.config.onlineEnabled, view: S.view };
      window.__notifyStub = {
        notifyStatus: function () { return Promise.resolve({ supported: true, granted: true }); },
        notifyPermission: function () { calls.permission++; return Promise.resolve({ supported: true, granted: true }); },
        notifySchedule: function (plan) { calls.schedule.push(plan); return Promise.resolve({ ok: true, count: plan.length }); },
        notifyNow: function (list) { calls.now.push(list); return Promise.resolve({ ok: true, count: list.length }); }
      };
      // No real fetch from here: a ticked section would otherwise refresh the board.
      S.config.onlineEnabled = false;
      S.config.notify = { asked: true };
      S.config.newsBoard = { at: Date.now(), items: [
        { section: 'defence', label: 'Defence', title: 'Army chief praises courage of soldiers at Siachen post', link: 'https://example.com/d' },
        { section: 'sports', label: 'Sports', title: 'Young archer wins gold prize at Asian championship - The Hindu', link: 'https://example.com/s' }
      ] };
      var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
      var lastPlan = function () { return calls.schedule.length ? calls.schedule[calls.schedule.length - 1] : null; };
      var hm = function (t) { var d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); };
      var fire = function (id, value) {
        var el = document.getElementById(id);
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      var out = {};
      S.view = 'settings';
      render();
      var card = document.getElementById('ntCard');
      out.card = !!card;
      out.sectionBoxes = card ? card.querySelectorAll('[data-ntsec]').length : 0;
      out.toggles = card ? card.querySelectorAll('[data-nttoggle]').length : 0;
      if (card) card.scrollIntoView();
      return wait(50).then(function () {
        fire('ntFreq', '2h');
        return wait(450);
      }).then(function () {
        var p = lastPlan() || [];
        out.twoHourly = { saved: (S.config.notify || {}).freq, rebuilt: calls.schedule.length, times: p.filter(function (n) { return n.kind === 'wat'; }).map(function (n) { return hm(n.at); }) };
        fire('ntFreq', 'hourly');
        fire('ntFrom', '09:00');
        fire('ntTo', '12:00');
        return wait(450);
      }).then(function () {
        var p = lastPlan() || [];
        out.active = { from: S.config.notify.from, to: S.config.notify.to, times: p.map(function (n) { return hm(n.at); }) };
        fire('ntFreq', 'daily');
        fire('ntDaily', '10:30');
        return wait(450);
      }).then(function () {
        var p = lastPlan() || [];
        out.daily = { dailyAt: S.config.notify.dailyAt, shown: !document.getElementById('ntDailyRow').hidden, times: p.filter(function (n) { return n.kind === 'wat'; }).map(function (n) { return hm(n.at); }) };
        fire('ntDaily', '23:30');
        return wait(450);
      }).then(function () {
        out.dailyOutside = { scheduled: (lastPlan() || []).length, warn: document.getElementById('ntWarn').textContent };
        fire('ntDaily', '10:30');
        fire('ntFreq', 'hourly');
        fire('ntFrom', '07:00');
        fire('ntTo', '22:00');
        // Only Sports ticked.
        Array.prototype.forEach.call(document.querySelectorAll('[data-ntsec]'), function (c) {
          var want = c.getAttribute('data-ntsec') === 'sports';
          if (c.checked !== want) { c.checked = want; c.dispatchEvent(new Event('change', { bubbles: true })); }
        });
        return wait(450);
      }).then(function () {
        var p = lastPlan() || [];
        var news = p.filter(function (n) { return n.kind === 'news'; });
        var wat = p.filter(function (n) { return n.kind === 'wat'; });
        out.sections = {
          saved: (S.config.notify.sections || []).join(','),
          news: news.length,
          wat: wat.length,
          newsBodies: news.slice(0, 3).map(function (n) { return n.body; }),
          allSports: news.length > 0 && news.every(function (n) { return /PRIZE|ARCHER|GOLD|YOUNG|WINS/.test(n.body) && !/COURAGE|SOLDIER/.test(n.body); }),
          thirtySecondsAfter: news.length > 0 && news.every(function (n) { return wat.some(function (w) { return n.at - w.at === 30000; }); }),
          watBodies: wat.slice(0, 3).map(function (n) { return n.body; }),
          // Back on "every hour": the once-a-day time is out of sight.
          dailyRowDisplay: getComputedStyle(document.getElementById('ntDailyRow')).display
        };
        var toggle = document.querySelector('[data-nttoggle="news"]');
        toggle.click();
        return wait(450);
      }).then(function () {
        out.newsOff = { saved: S.config.notify.news, news: (lastPlan() || []).filter(function (n) { return n.kind === 'news'; }).length };
        document.querySelector('[data-nttoggle="news"]').click();
        return wait(450);
      }).then(function () {
        calls.now = [];
        document.getElementById('ntTest').click();
        return wait(300);
      }).then(function () {
        var sent = calls.now[0] || [];
        out.test = { kinds: sent.map(function (n) { return n.title; }), bodies: sent.map(function (n) { return n.body; }), out: document.getElementById('ntOut').textContent };
        out.rebuilds = calls.schedule.length;
        return out;
      }).then(function (res) {
        delete window.__notifyStub;
        S.config.notify = keep.notify;
        S.config.newsBoard = keep.nb;
        S.config.onlineEnabled = keep.online;
        window.api.setConfig({ notify: keep.notify || {}, onlineEnabled: keep.online });
        return res;
      });
    },
    // The phone's update row on the news board, in each state (drawn here
    // without a phone), and Restart refused while a test runs.
    patchRows: function () {
      var keep = { patch: S.patch, session: S.session, view: S.view };
      var m = { version: '1.0.30', notes: ['First smoke note', 'Second smoke note'] };
      S.view = 'home';
      render();
      var look = function (phase, pct) {
        S.patch = { phase: phase, m: m, pct: pct || 0, error: 'download' };
        drawPatchRow();
        var row = document.querySelector('#nbPinned .nb-update');
        var btn = row ? row.querySelector('[data-patch]') : null;
        return { text: row ? row.querySelector('.nb-text').textContent : '', button: btn ? btn.getAttribute('data-patch') + ':' + btn.textContent : '', bar: !!(row && row.querySelector('.nb-progress i')) };
      };
      var out = { available: look('available'), downloading: look('downloading', 42), ready: look('ready'), failed: look('failed') };
      out.firstPinned = (document.querySelector('#nbPinned .nb-pin') || {}).className || '';
      S.patch = { phase: 'ready', m: m, pct: 100 };
      S.session = { test: 'wat', items: [], index: 0 };
      patchAction('restart');
      out.duringTest = document.getElementById('toast') ? document.getElementById('toast').textContent : (toastEl ? toastEl.textContent : '');
      out.running = testRunning();
      S.session = keep.session;
      S.patch = keep.patch;
      S.view = keep.view;
      render();
      return out;
    },
    // The patch manifest check in this page's own WebCrypto (Chromium, as in
    // the phone's WebView): patch-core.js is loaded here only for the test.
    patchVerify: function (signed, tampered, publicKey) {
      var load = window.SSB_PATCH ? Promise.resolve() : new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = 'patch-core.js';
        s.onload = resolve;
        s.onerror = function () { reject(new Error('patch-core.js did not load')); };
        document.head.appendChild(s);
      });
      return load.then(function () {
        var ctx = { publicKey: publicKey, native: '1.0.29', running: '1.0.29' };
        return Promise.all([window.SSB_PATCH.check(signed, ctx), window.SSB_PATCH.check(tampered, ctx)]);
      }).then(function (r) { return { signed: r[0], tampered: r[1] }; });
    },
    dashKey: function (key) {
      var ev = new KeyboardEvent('keydown', { key: key, bubbles: true, cancelable: true });
      document.dispatchEvent(ev);
      var tiles = Array.prototype.slice.call(document.querySelectorAll('[data-tile]'));
      var sel = tiles.filter(function (t) { return t.classList.contains('sel'); })[0];
      return {
        selected: sel ? sel.getAttribute('data-tile') : null,
        auto: !!S.dashAuto,
        columns: dashColumns()
      };
    },
    binInfo: function () {
      return {
        items: (S.tatBin || []).length,
        cards: document.querySelectorAll('[data-bin]').length,
        restoreButtons: document.querySelectorAll('[data-restore]').length,
        purgeButtons: document.querySelectorAll('[data-purge]').length
      };
    },
    binDrop: function (kind, index) {
      var list = kind === 'classic' ? S.tatClassic : S.tatImages;
      var item = (list || [])[index || 0];
      if (!item) return null;
      if (kind === 'classic') {
        dropPicture({ id: item.id, kind: 'classic', file: item.file, title: item.title, source: item.source });
        return { id: item.id, title: item.title };
      }
      var p = String(item);
      var parts = p.split(/[\\/]/);
      dropPicture({ id: p, kind: 'mine', file: p, title: parts[parts.length - 1] });
      return { id: p, title: parts[parts.length - 1] };
    },
    binRestore: function (id) {
      restorePicture(id);
      return true;
    },
    binPurge: function (id) {
      purgePicture(id);
      return true;
    },
    binResetGone: function () {
      var b = document.getElementById('resetGone');
      if (!b) return false;
      b.click();
      return true;
    },
    binResurrect: function (id) {
      var b = document.querySelector('[data-resurrect="' + String(id).replace(/"/g, '') + '"]');
      if (!b) return false;
      b.click();
      return true;
    },
    addWordsRemove: function (name) {
      var buttons = Array.prototype.slice.call(document.querySelectorAll('[data-delwat]'));
      for (var i = 0; i < buttons.length; i++) {
        var row = buttons[i].parentNode;
        if (row && String(row.textContent).indexOf(name) >= 0) {
          buttons[i].click();
          return true;
        }
      }
      return false;
    },
    lectureNewsGroups: function () {
      return Array.prototype.map.call(document.querySelectorAll('.newsgroup h4'), function (h) {
        return h.textContent;
      });
    },
    addInfo: function () {
      return {
        addPics: !!document.getElementById('addTatPics'),
        wordName: !!document.getElementById('addWatName'),
        wordBox: !!document.getElementById('addWatWords'),
        addSet: !!document.getElementById('addWatSet'),
        picks: document.querySelectorAll('[data-drop]').length,
        watSets: customSets('wat').length
      };
    },
    addWords: function (text) {
      var box = document.getElementById('addWatWords');
      var name = document.getElementById('addWatName');
      var btn = document.getElementById('addWatSet');
      if (!box || !btn) return false;
      if (name) name.value = 'Smoke words';
      box.value = String(text || '');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      btn.click();
      return true;
    },
    validWordCount: function (text) {
      return validWords(text).length;
    },
    newsRefresh: function (force) {
      return new Promise(function (resolve) {
        S.newsLoading = false;
        window.api
          .newsIndex({ force: !!force })
          .then(function (res) {
            S.newsIndex = res && res.ok ? res : { ok: false, error: res && res.error };
            resolve({ ok: !!(res && res.ok), count: (res && res.items ? res.items.length : 0), cached: !!(res && res.cached) });
          })
          .catch(function (err) {
            resolve({ ok: false, error: err && err.message });
          });
      });
    },
    newsLine: function (word) {
      var item = newsExampleFor(word);
      return item ? { text: item.text, source: item.source || '', date: item.date || '' } : null;
    },
    newsRows: function () {
      return document.querySelectorAll('.model-tag.news').length;
    },

    /* attempts / history / export */
    attemptList: function () {
      return S.attempts.map(function (a) {
        return {
          id: a.id,
          test: a.test,
          setName: a.setName,
          answered: a.answered,
          total: a.total,
          reason: a.reason,
          items: (a.items || []).length
        };
      });
    },
    attemptCount: function () {
      return S.attempts.length;
    },
    historyDomCount: function () {
      return document.querySelectorAll('.attempt').length;
    },
    clickHistoryOpen: function (i) {
      var b = document.querySelectorAll('[data-open]')[i || 0];
      if (!b) return false;
      b.click();
      return {
        openAttempt: S.openAttempt,
        qaRows: document.querySelectorAll('.qa').length,
        galleryRows: document.querySelectorAll('.tat-gallery .tat-thumb').length
      };
    },
    clickHistoryExport: function (i) {
      var b = document.querySelectorAll('[data-export]')[i || 0];
      if (!b) return false;
      b.click();
      return true;
    },
    clickHistoryDelete: function (i) {
      var b = document.querySelectorAll('[data-del]')[i || 0];
      if (!b) return false;
      b.click();
      return true;
    },
    clickClearAll: function () {
      var b = document.getElementById('clearAll');
      if (!b) return false;
      b.click();
      return true;
    },
    resultScreen: function () {
      return { hasStat: !!document.querySelector('.stat'), text: document.body.innerText.slice(0, 600) };
    },
    clickExportResult: function () {
      var b = document.getElementById('export');
      if (!b) return false;
      b.click();
      return true;
    },
    clickAgain: function () {
      var b = document.getElementById('again');
      if (!b) return false;
      b.click();
      return true;
    },

    /* pause / resume / clear */
    clickPause: function () {
      var b = document.getElementById('pauseBtn');
      if (!b) return false;
      b.click();
      return { paused: !!(S.session && S.session.paused), label: b.textContent };
    },
    sessionRemaining: function () {
      return S.session ? Math.round(S.session.remaining) : null;
    },
    watClear: function () {
      var b = document.getElementById('clearBtn');
      if (!b) return null;
      b.click();
      return S.refs && S.refs.input ? S.refs.input.value : null;
    },

    /* SRT navigation */
    srtNav: function () {
      var s = S.session;
      if (!s) return null;
      return {
        index: s.index,
        navButtons: document.querySelectorAll('.qbtn').length,
        answeredLabel: S.refs && S.refs.answered ? S.refs.answered.textContent : '',
        textareas: document.querySelectorAll('textarea.answer').length,
        copyNote: !!document.querySelector('.srt-copy'),
        current: document.querySelectorAll('.qbtn.current').length
      };
    },
    srtClickNext: function () {
      var b = document.getElementById('nextBtn');
      if (!b) return false;
      b.click();
      return true;
    },
    srtClickPrev: function () {
      var b = document.getElementById('prevBtn');
      if (!b) return false;
      b.click();
      return true;
    },
    srtClickNav: function (i) {
      var b = document.querySelectorAll('.qbtn')[i];
      if (!b) return false;
      b.click();
      return true;
    },
    srtAnsweredCount: function () {
      var s = S.session;
      if (!s) return null;
      return s.items.filter(itemDone).length;
    },

    /* TAT slides and pictures */
    tatSlideKinds: function () {
      var s = S.session;
      if (!s) return null;
      return s.items.map(function (i) {
        return i.kind;
      });
    },
    tatImageSrc: function () {
      var el = document.querySelector('.slide-img');
      return el ? el.getAttribute('src') : null;
    },
    tatImageLoaded: function () {
      // naturalWidth is only non-zero once Chromium has actually decoded and
      // drawn the picture, which is the thing that matters.
      var el = document.querySelector('.slide-img');
      if (!el) return null;
      return { complete: !!el.complete, w: el.naturalWidth, h: el.naturalHeight };
    },
    clickExternal: function (i) {
      var b = document.querySelectorAll('[data-external]')[i || 0];
      if (!b) return null;
      b.click();
      return b.getAttribute('data-external');
    },
    tatAdvance: function () {
      var b = document.getElementById('nextBtn');
      if (!b) return false;
      b.click();
      return true;
    },
    tatPhase: function () {
      var s = S.session;
      return s ? { phase: s.phase, index: s.index } : null;
    },
    tatPromptHidden: function () {
      var el = document.getElementById('slideContent');
      return el ? el.hidden : null;
    },
    tatClickPeek: function () {
      var b = document.getElementById('peekBtn');
      if (!b) return false;
      b.click();
      return document.getElementById('slideContent').hidden === false;
    },
    pickImages: function () {
      return window.api.pickTatImages().then(function (l) {
        S.tatImages = l || [];
        // Same rule as the Add pictures button: eleven is enough, so use them.
        if (S.tatImages.length >= 11) {
          S.config.tatSource = 'mine';
          window.api.setConfig({ tatSource: 'mine' });
        }
        return S.tatImages.length;
      });
    },
    clearImages: function () {
      return window.api.clearTatImages().then(function () {
        S.tatImages = [];
        if (S.config.tatSource === 'mine') {
          S.config.tatSource = 'classic';
          window.api.setConfig({ tatSource: 'classic' });
        }
        return 0;
      });
    },
    imageCount: function () {
      return (S.tatImages || []).length;
    },

    /* dictionary, straight through */
    dictGet: function (w) {
      return window.api.dictGet(w);
    },
    dictSearch: function (q, offset, limit) {
      return window.api.dictSearch({ query: q, offset: offset || 0, limit: limit || 5 });
    },
    dictSentiment: function (type, offset, limit) {
      return window.api.dictSentiment({ type: type, offset: offset || 0, limit: limit || 5 });
    },
    dictRandom: function (filter, count) {
      return window.api.dictRandom({ filter: filter || 'all', count: count || 10 });
    },

    /* library interface */
    libraryRowCount: function () {
      return document.querySelectorAll('.wordrow').length;
    },
    libraryRows: function () {
      return Array.prototype.map.call(document.querySelectorAll('.wordrow .w'), function (w) {
        return w.textContent;
      });
    },
    libraryClickMore: function () {
      var b = document.getElementById('libMore');
      if (!b) return false;
      b.click();
      return true;
    },
    libraryClickMeaning: function (word) {
      var rows = document.querySelectorAll('.wordrow');
      for (var i = 0; i < rows.length; i++) {
        var w = rows[i].querySelector('.w');
        if (w && w.textContent === word) {
          var btn = rows[i].querySelector('[data-meaning]');
          if (!btn) return { found: true, clicked: false };
          btn.click();
          return { found: true, clicked: true };
        }
      }
      return { found: false, clicked: false };
    },
    libraryCloseMeaning: function (word) {
      return this.libraryClickMeaning(word);
    },
    libraryOpenText: function () {
      var el = document.querySelector('.wordrow.open .defs');
      return el ? el.innerText.replace(/\s+/g, ' ').slice(0, 200) : '';
    },
    libraryTypeSearch: function (text) {
      var q = document.getElementById('libQ');
      if (!q) return false;
      q.value = text;
      q.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    libraryClickRandom: function () {
      var b = document.getElementById('libRandom');
      if (!b) return false;
      b.click();
      return true;
    },
    libraryClickTab: function (tab) {
      var b = document.querySelector('[data-libt="' + tab + '"]');
      if (!b) return null;
      b.click();
      return new Promise(function (resolve) {
        var tries = 0;
        var iv = setInterval(function () {
          tries++;
          var L = libState();
          if (!L.busy && L.items.length > 0) {
            clearInterval(iv);
            resolve({
              view: S.view,
              tab: L.tab,
              rows: document.querySelectorAll('.wordrow').length,
              loadedTab: L.tab,
              listMatchesTab: true,
              allPositive: L.items.every(function (i) { return i.sentiment > 0; }),
              allNegative: L.items.every(function (i) { return i.sentiment < 0; })
            });
          } else if (tries > 60) {
            clearInterval(iv);
            resolve({ view: S.view, tab: L.tab, rows: 0, allPositive: false, timedOut: true });
          }
        }, 100);
      });
    },
    libraryClickFetch: function (theme) {
      var el = document.getElementById('libTheme');
      if (el) el.value = theme || 'duty';
      var b = document.getElementById('libFetch');
      if (!b) return Promise.resolve({ clicked: false });
      b.click();
      return new Promise(function (resolve) {
        var tries = 0;
        var iv = setInterval(function () {
          tries++;
          var L = libState();
          if ((!L.fetching && L.fetched) || tries > 120) {
            clearInterval(iv);
            resolve({ clicked: true, fetched: L.fetched, saveBtn: !!document.getElementById('libSaveSet'), timedOut: tries > 120 });
          }
        }, 100);
      });
    },
    libraryClickSaveSet: function () {
      var b = document.getElementById('libSaveSet');
      if (!b) return false;
      b.click();
      return true;
    },

    /* settings and custom sets */
    settingsSetNum: function (key, val) {
      var inp = document.querySelector('[data-num="' + key + '"]');
      if (!inp) return null;
      inp.value = String(val);
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      return S.config[key];
    },
    settingsNumValue: function (key) {
      var inp = document.querySelector('[data-num="' + key + '"]');
      return inp ? inp.value : null;
    },
    settingsToggle: function (key) {
      var b = document.querySelector('[data-toggle="' + key + '"]');
      if (!b) return null;
      b.click();
      return S.config[key];
    },
    settingsAddCustom: function (test, name, lines) {
      var t = document.getElementById('cTest');
      var n = document.getElementById('cName');
      var it = document.getElementById('cItems');
      var add = document.getElementById('addCustom');
      if (!t || !n || !it || !add) return false;
      t.value = test;
      n.value = name;
      it.value = (Array.isArray(lines) ? lines : [lines]).join('\n');
      add.click();
      return true;
    },
    settingsClearCustom: function (test) {
      var b = document.querySelector('[data-clearcustom="' + test + '"]');
      if (!b) return false;
      b.click();
      return true;
    },
    settingsText: function () {
      return document.body.innerText.slice(0, 12000);
    },
    customSetNames: function (test) {
      return customSets(test).map(function (s) {
        return s.name;
      });
    },
    allSetCount: function (test) {
      return allSets(test).length;
    },
    configFromDisk: function () {
      return window.api.getConfig();
    },
    startSetByName: function (test, name) {
      var idx = allSets(test)
        .map(function (s) { return s.name; })
        .indexOf(name);
      if (idx < 0) return false;
      start(test, idx);
      return !!S.session;
    },
    // Every WAT set opened five times: same words, not the same order each time.
    // Then the one-time switch: an older copy (off, no mark) is turned on, and
    // an off chosen after that stays off.
    shuffleEverySet: function () {
      var keep = { on: S.config.shuffleWAT, mark: S.config.watShuffleOn, done: S.config.watDone, view: S.view };
      var out = { freshDefault: keep.mark === true, sets: 0, bad: [] };
      S.config.watDone = {};
      S.config.shuffleWAT = true;
      allSets('wat').forEach(function (set, i) {
        if (!set || !set.items || set.items.length < 8) return;
        out.sets++;
        var orders = {};
        var words = {};
        for (var n = 0; n < 5; n++) {
          start('wat', i);
          var list = S.session ? S.session.items.map(function (it) { return it.prompt; }) : [];
          S.session = null;
          S.refs = null;
          stopTick();
          window.api.keepAwake(false);
          orders[list.join('|')] = 1;
          words[list.slice().sort().join('|')] = 1;
        }
        var want = set.items.slice().sort().join('|');
        if (Object.keys(orders).length < 5 || Object.keys(words).length !== 1 || !words[want]) out.bad.push(set.name);
      });
      S.config.shuffleWAT = false;
      S.config.watShuffleOn = undefined;
      watShuffleOnce();
      out.turnedOn = S.config.shuffleWAT === true && S.config.watShuffleOn === true;
      S.config.shuffleWAT = false;
      watShuffleOnce();
      out.offKept = S.config.shuffleWAT === false;
      S.config.watDone = keep.done;
      S.config.shuffleWAT = keep.on;
      S.config.watShuffleOn = keep.mark;
      window.api.setConfig({ shuffleWAT: keep.on, watShuffleOn: keep.mark });
      S.view = keep.view;
      render();
      return out;
    },
    shuffleProbe: function (i) {
      var original = !!S.config.shuffleWAT;
      var prevView = S.view;
      function drop() {
        S.session = null;
        S.refs = null;
        stopTick();
        window.api.keepAwake(false);
      }
      // No session when the set had nothing left to run (every word attempted).
      function words() {
        return S.session && S.session.items ? S.session.items.map(function (it) { return it.prompt; }) : [];
      }
      S.config.shuffleWAT = false;
      start('wat', i || 0);
      var ordered = words();
      drop();
      S.config.shuffleWAT = true;
      start('wat', i || 0);
      var mixed = words();
      drop();
      S.config.shuffleWAT = original;
      S.view = prevView;
      return {
        sameSize: ordered.length === mixed.length && ordered.length > 1,
        sameWords: ordered.slice().sort().join('|') === mixed.slice().sort().join('|'),
        differentOrder: ordered.join('|') !== mixed.join('|'),
        orderedFirst: ordered[0],
        shuffledFirst: mixed[0]
      };
    },
    xssProbe: function () {
      return { pwned: !!document.getElementById('pwned'), flag: !!window.__xssed };
    },
    keepAwake: function (on) {
      return window.api.keepAwake(!!on);
    },
    openExternal: function (u) {
      return window.api.openExternal(u);
    }
  };

  // The app scales itself to the window: base type and content width are
  // multiplied by one factor derived from the window size, so a 1280px screen
  // and a 3840px screen both look designed rather than clipped or stretched.
  // Layout below 900px already collapses in CSS; this only handles legibility.
  function fitScale() {
    var w = window.innerWidth || 1164;
    var h = window.innerHeight || 801;
    // Shrink on short/narrow windows, grow generously on large ones, and
    // never go so small that body copy stops being readable.
    var s = Math.min(w / 1100, h / 760);
    if (s > 1) s = 1 + (s - 1) * 0.45; // soft gain on big screens
    s = Math.max(0.8, Math.min(1.45, s));
    // Settings → Appearance (owner, 2026-12-13): Text size multiplies the type,
    // Display size zooms the whole screen (buttons, icons, spacing too).
    s *= sizeSetting('fontScale', [0.85, 1, 1.15, 1.3]);
    document.documentElement.style.setProperty('--scale', s.toFixed(3));
    var z = sizeSetting('displayScale', [0.9, 1, 1.1, 1.2]);
    document.documentElement.style.setProperty('--dzoom', String(z));
    document.body.style.zoom = z === 1 ? '' : String(z);
  }
  function sizeSetting(key, allowed) {
    var v = parseFloat(S && S.config && S.config[key]);
    return allowed.indexOf(v) >= 0 ? v : 1;
  }
  var SIZE_CHOICES = {
    fontScale: [[0.85, 'Small'], [1, 'Normal'], [1.15, 'Large'], [1.3, 'Extra large']],
    displayScale: [[0.9, 'Compact'], [1, 'Normal'], [1.1, 'Large'], [1.2, 'Extra large']]
  };
  function sizeButtons(key) {
    var cur = sizeSetting(key, SIZE_CHOICES[key].map(function (c) { return c[0]; }));
    return SIZE_CHOICES[key].map(function (c) {
      return '<button class="btn sm' + (c[0] === cur ? ' primary' : '') + '" data-size-key="' + key + '" data-size-val="' + c[0] + '">' + c[1] + '</button>';
    }).join('');
  }

  /* -------------------------------------------------------------- sound */

  // Cues are synthesised, not shipped as audio files: a phone has no asset to
  // lose, and the notes are the same on every platform. The audio context is
  // created inside the click that starts the test, because mobile browsers
  // only allow sound after a real touch.
  var AUDIO = null;

  function audioCtx() {
    if (AUDIO) return AUDIO;
    var Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      AUDIO = new Ctor();
    } catch (_) {
      AUDIO = null;
    }
    return AUDIO;
  }

  function cue(kind) {
    if (S.config && S.config.soundOn === false) return;
    var ctx = audioCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try { ctx.resume(); } catch (_) {}
    }
    // 'next' marks a new word, picture or phase; 'tap' is the soft click on a button.
    var notes = kind === 'end' ? [784, 587, 392] : kind === 'write' ? [659, 880] : kind === 'next' ? [880] : kind === 'tap' ? [1320] : [523, 659, 784];
    var t0 = ctx.currentTime + 0.02;
    var peak = kind === 'tap' ? 0.05 : 0.22;
    for (var i = 0; i < notes.length; i++) {
      var at = t0 + i * 0.16;
      var dur = kind === 'end' ? 0.4 : kind === 'tap' ? 0.04 : kind === 'next' ? 0.15 : 0.22;
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = notes[i];
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + dur + 0.02);
    }
    // A phone also buzzes, so the cue lands even with the media volume down; a tap only ticks.
    try {
      if (navigator.vibrate) navigator.vibrate(kind === 'end' ? [120, 80, 120] : kind === 'tap' ? 8 : 60);
    } catch (_) {}
  }

  // Two palettes ship with the app: Mist (dark — the Windows 11 theme this
  // app now follows) and Alpine light (the sage paper one). The choice lives
  // in Settings, is saved like any other setting, and is applied before the
  // first paint so the ground never flashes the wrong colour.
  // Reduce motion is a preference on top of the operating system's own
  // "Animation effects" switch, never a replacement for it: the stylesheet
  // honours this attribute and the prefers-reduced-motion media query.
  function motionReduced() {
    if (S.config && S.config.reduceMotion) return true;
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function applyMotion() {
    var on = !!(S.config && S.config.reduceMotion);
    document.documentElement.setAttribute('data-reduce-motion', on ? 'true' : 'false');
    return on;
  }

  function applyTheme() {
    var name = S.config && S.config.theme === 'alpine' ? 'alpine' : 'mist';
    document.documentElement.setAttribute('data-theme', name);
    document.documentElement.setAttribute('data-palette', (S.config && S.config.palette) || 'navy');
    applyMotion();
    return name;
  }

  function setTheme(name, palette) {
    S.config.theme = name;
    S.config.palette = palette || 'navy';
    applyTheme();
    window.api.setConfig({ theme: name, palette: S.config.palette }).then(function () {
      render();
      toast(name === 'alpine' ? 'Light theme applied' : (palette === 'crimson' ? 'Crimson' : palette === 'green' ? 'Green' : palette === 'military' ? 'Military' : 'Navy and gold') + ' theme applied');
    });
  }

  /* ------------------------------------------------------- opening sheet */

  // The sheet in index.html is what you see before anything else. It names
  // the piece of data being read, so a slow first launch on a phone is
  // visible progress rather than a blank window.
  function bootProgress(pct, note, foot) {
    var bar = document.getElementById('bootBar');
    var name = document.getElementById('bootNote');
    var tail = document.getElementById('bootFoot');
    if (bar) bar.style.width = Math.max(0, Math.min(100, pct)).toFixed(1) + '%';
    if (name && note) name.textContent = note;
    if (tail && foot) tail.textContent = foot;
  }

  var BOOT_AT = window.__bootAt || Date.now();

  // While the opening sheet is up: build the offline dictionary index, decode
  // the Home pictures and the first PPDT pictures, and warm the word meanings,
  // so the first taps afterwards are instant. All best effort and silent.
  // Not the dictionary on the phone: there it is read and sorted on the page's
  // own thread (19 MB), which froze every launch; the first lookup loads it.
  function warmUp() {
    try {
      if (window.api.dictGet && !onPhone()) window.api.dictGet('courage').catch(function () {});
      (S.ppdt || []).slice(0, 4).forEach(function (p) {
        var img = new Image();
        img.decoding = 'async';
        img.src = fileUrl(p.file);
      });
      if (window.api.connectors) window.api.connectors().then(function (c) { S.connectorsWarm = c; }, function () {});
    } catch (_) { /* never block opening */ }
  }

  function bootDone() {
    var el = document.getElementById('bootScreen');
    bootProgress(100, 'Ready', 'Opening Home');
    if (!el) return;
    // The opening sheet (with its weapon scene) stays at least five seconds from
    // launch; the heavy things are warmed up meanwhile (see warmUp). The test run skips the wait.
    var testRun = window.__noStateGate || /[?&]smoke=1/.test(location.search);
    var wait = testRun ? 0 : Math.max(0, 5000 - (Date.now() - BOOT_AT));
    warmUp();
    setTimeout(function () {
      el.classList.add('done');
      el.setAttribute('aria-hidden', 'true');
      setTimeout(function () { el.hidden = true; }, 420);
    }, wait);
  }

  // After the first Home: notification taps, the schedule ahead, and the update
  // check - at start, on resume and at most every 4 hours. Phone only; on the
  // PC the bridge functions do not exist and nothing here runs.
  function bootPhoneExtras() {
    var testRun = window.__noStateGate || /[?&]smoke=1/.test(location.search);
    if (testRun || !onPhone()) return;
    window.__ssbNotifyTap = handleNotifyTap;
    if (window.api.notifyTapTake) {
      window.api.notifyTapTake().then(function (x) { if (x) handleNotifyTap(x); }, function () {});
    }
    // Someone whose profile was done before notifications existed is asked
    // once now; a first start is asked after the profile builder instead.
    if (profile().done) setTimeout(askNotifyOnce, 6000);
    setTimeout(rebuildNotifications, 2000);
    setTimeout(function () { checkPatch(!!S.config.patchPending); }, 4000);
    setInterval(function () { checkPatch(false); }, 30 * 60 * 1000);
    var lastResume = Date.now();
    document.addEventListener('visibilitychange', function () {
      if (document.hidden || Date.now() - lastResume < 30 * 60 * 1000) return;
      lastResume = Date.now();
      rebuildNotifications();
      checkPatch(false);
      if (S.view === 'home') drawPatchRow();
    });
    // The WAT of the hour turns over with the hour while Home is open.
    setInterval(function () { if (S.view === 'home') drawPatchRow(); }, 5 * 60 * 1000);
  }

  function boot() {
    fitScale();
    applyTheme();
    window.addEventListener('resize', fitScale);

    // Read one piece at a time, so each line on the opening sheet is true.
    var steps = [
      ['Opening your store', function () { return window.api.loadData(); }, 'data'],
      ['Reading your settings', function () { return window.api.getConfig(); }, 'config'],
      ['Loading attempt history', function () { return window.api.listAttempts(); }, 'attempts'],
      ['Indexing your TAT pictures', function () { return window.api.listTatImages(); }, 'images'],
      ['Reading the TAT library', function () { return window.api.tatLibrary(); }, 'library'],
      ['Loading lecturettes', function () { return window.api.lecturesList(); }, 'lectures'],
      ['Opening WAT hints', function () { return window.api.watHints(); }, 'hints'],
      ['Opening WAT meanings', function () { return window.api.watMeanings ? window.api.watMeanings() : {}; }, 'meanings'],
      ['Reading the classic set', function () { return window.api.tatClassic(); }, 'classic'],
      ['Reading the PPDT pictures', function () { return window.api.ppdtList ? window.api.ppdtList() : []; }, 'ppdt'],
      ['Checking removed pictures', function () { return window.api.tatBin(); }, 'bin'],
      ['Checking deleted pictures', function () { return window.api.tatGoneList(); }, 'gone'],
      ['Checking for the master copy', function () { return window.api.contentIsMaster ? window.api.contentIsMaster() : false; }, 'master'],
      // Phone only: the running version and a downloaded update (mobile/updates.js).
      ['Checking the app version', function () { return window.api.patchState ? window.api.patchState() : null; }, 'patch']
    ];
    var got = {};
    var at = 0;

    function nextStep() {
      if (at >= steps.length) return Promise.resolve(got);
      var step = steps[at];
      at++;
      bootProgress(4 + ((at - 1) / steps.length) * 88, step[0], 'Step ' + at + ' of ' + steps.length);
      return Promise.resolve()
        .then(step[1])
        .then(function (value) {
          got[step[2]] = value;
          return nextStep();
        });
    }

    nextStep()
      .then(function (res) {
        S.data = res.data || S.data;
        S.config = res.config || {};
        fitScale();
        watShuffleOnce();
        applyTheme();
        S.attempts = res.attempts || [];
        S.tatImages = res.images || [];
        S.tatLibrary = res.library || [];
        S.lecturesBase = res.lectures || [];
        S.lectures = lectWithWritten(S.lecturesBase);
        S.ppdt = res.ppdt || [];
        S.hints = res.hints || {};
        S.meanings = res.meanings || {};
        S.tatClassic = res.classic || [];
        S.tatBin = res.bin || [];
        S.tatGoneItems = res.gone || [];
        S.tatGone = S.tatGoneItems.length;
        S.isMaster = res.master === true;
        S.patchState = res.patch || null;
        if (S.patchState && S.patchState.ready) S.patch = { phase: 'ready', m: S.patchState.ready, pct: 100 };
        noteWhatsNew();
        bootProgress(96, 'Drawing Home');
        render();
        bootDone();
        // Home is drawn, so this version works: on a phone running a patch the
        // updater keeps it (without this call in time it rolls back).
        if (window.api.updateReady) window.api.updateReady();
        bootPhoneExtras();
        // Headlines for the sixth WAT example. Off the clock and never fatal.
        loadNewsIndex(false);
        // Meanings for any WAT word that has none yet (custom, shared, uploaded sets).
        setTimeout(scanMeanings, 4000);
        // New notices and the donation QR from the owner, at most every six hours.
        setTimeout(autoRefreshContent, 2500);
        // Headlines for the news board, at most every 15 minutes.
        setTimeout(function () { refreshNewsBoard(false); }, 3500);
        // Then every minute check whether 15 minutes have passed, and again
        // whenever the app comes back to the front.
        setInterval(function () { if (!document.hidden) refreshNewsBoard(false); }, 60 * 1000);
        document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshNewsBoard(false); });
        // First start: the profile builder, once (not in the test run).
        var testRunBoot = window.__noStateGate || /[?&]smoke=1/.test(location.search);
        // First start: the support message (Skip leads on), then the profile builder.
        if (!profile().done && !testRunBoot) {
          S.donateIntro = !S.config.donateIntroSeen;
          S.view = S.donateIntro ? 'donate' : 'profile';
          render();
        }
        // Honest online/offline indicator. Non-blocking and cached; a failed
        // probe just shows "offline" and never stops anything working.
        refreshNet(true);
        refreshLiveStatus();
      })
      .catch(function (err) {
        var msg = err && err.message ? err.message : String(err);
        bootProgress(100, 'Startup problem', msg);
        appEl.innerHTML =
          '<div class="scroll"><div class="wrap"><h1>Startup problem</h1>' +
          '<div class="note">' + esc(msg) + '</div></div></div>';
        appEl.hidden = false;
      });
  }

  // Renderer-side failures go to the same log file as everything else.
  window.addEventListener('error', function (e) {
    try {
      window.api.logAppend('renderer', 'error: ' + (e.message || '') + ' @ ' + (e.filename || '') + ':' + (e.lineno || 0));
    } catch (_) {}
  });
  window.addEventListener('unhandledrejection', function (e) {
    try {
      window.api.logAppend('renderer', 'unhandledRejection: ' + ((e.reason && (e.reason.message || e.reason)) || ''));
    } catch (_) {}
  });


  // The Android hardware back button asks this before Capacitor closes the
  // app. A screen returns to the dashboard; a running test asks before it is
  // thrown away; only the dashboard lets the press leave the app.
  window.__ssbBack = function () {
    // The phone's Back button closes the notices window or the ☰ menu first.
    if (window.SSB_NOTICES && window.SSB_NOTICES.close()) return true;
    var drawer = document.getElementById('drawer');
    if (drawer && !drawer.hidden) {
      drawer.hidden = true;
      var dback = document.getElementById('drawerBack');
      if (dback) dback.hidden = true;
      return true;
    }
    // Then the tutorial video, then the guided tour (like Skip).
    if (tutPlayerClose) {
      tutPlayerClose();
      return true;
    }
    if (window.SSBTour && window.SSBTour.active()) {
      window.SSBTour.skip();
      return true;
    }
    // Phone Home: Back slides the Exercises sheet down to the news board first.
    if (S.view === 'home' && S.exOpen && document.getElementById('homePhone')) return setHomeSheet(false);
    if (S.view === 'home') return false;
    var running = !!S.session;
    var lect = S.view === 'lecturette' && lectState().run;
    var ppdtRun = S.view === 'ppdt' && S.pp && S.pp.mode === 'run';
    if (ppdtRun) {
      if (!window.confirm('Leave this PPDT round?')) return true;
      stopPpdtTimer();
      S.pp.mode = 'setup';
      window.api.keepAwake(false);
    }
    if (running || lect) {
      var ok = window.confirm('Leave this practice session? The attempt will not be saved.');
      if (!ok) return true;
      stopTick();
      stopLectTimer();
      if (S.view === 'lecturette') {
        lectState().run = null;
        lectState().mode = 'list';
      }
      S.session = null;
      S.refs = null;
      window.api.keepAwake(false);
    }
    goto('home');
    return true;
  };

  // Every button and tile answers a tap with a soft click (and a tick of
  // vibration on a phone), so a press is felt even when the screen is glanced at.
  document.addEventListener('click', function (e) {
    var hit = e.target && e.target.closest && e.target.closest('button, [data-tile]');
    if (hit && !hit.disabled) cue('tap');
  }, true);

  boot();
})();
