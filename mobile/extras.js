/*
 * Phone side of the WAT meanings, response photos and file sharing.
 *
 *   watMeanings   data/wat-meanings.json (English + Hindi for built-in words)
 *   wordLookup    one new word online: Hindi from Google Translate's free web
 *                 endpoint, English from dictionaryapi.dev (gated by the online switch)
 *   photo*        photos of handwritten answers in the app's own storage
 *                 (Directory.Data/responses), which an app update keeps
 *   shareFile     a PDF made in the page: written to the cache and offered to
 *                 the share sheet
 *   discover*     Discover's Pictures tab: black-and-white prints, drawings and
 *                 photographs from the Art Institute of Chicago and the Library
 *                 of Congress, and the pencil sketch the page draws of one saved
 *                 among your own pictures on ❤️ Add
 *
 * Only the app's own data is read or written; nothing else on the phone.
 */
(function () {
  'use strict';

  window.SSB = window.SSB || {};
  var store = SSB.store;
  var net = SSB.net;
  var meanings = null;

  function plugins() {
    return (window.Capacitor && window.Capacitor.Plugins) || {};
  }

  function online() {
    return store.config().onlineEnabled === true;
  }

  function safeId(id) {
    var s = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!s) throw new Error('bad id');
    return s;
  }

  function lookupWord(word) {
    var w = String(word || '').trim();
    if (!w || w.length > 60) return Promise.resolve({ ok: false, error: 'bad-word' });
    if (!online()) return Promise.resolve({ ok: false, error: 'offline' });
    var out = { ok: true, word: w, en: '', hi: '' };
    var failed = 0;
    var fail = function (err) { if (!/HTTP 404/.test(String(err && err.message))) failed++; };
    var hi = net.getJson('https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=hi&dt=t&dt=bd&q=' + encodeURIComponent(w), 8000)
      .then(function (tr) {
        var alts = [];
        (Array.isArray(tr && tr[1]) ? tr[1] : []).forEach(function (pos) {
          (Array.isArray(pos && pos[1]) ? pos[1] : []).forEach(function (h) { if (alts.indexOf(h) < 0) alts.push(h); });
        });
        var main = Array.isArray(tr && tr[0]) ? tr[0].map(function (x) { return (x && x[0]) || ''; }).join('').trim() : '';
        out.hi = (main ? [main] : []).concat(alts.filter(function (h) { return h !== main; })).slice(0, 3).join(', ');
      })
      .catch(fail);
    var en = net.getJson('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(w.toLowerCase()), 8000)
      .then(function (d) {
        var best = '';
        (Array.isArray(d) ? d : []).forEach(function (e) {
          (e.meanings || []).forEach(function (m) {
            (m.definitions || []).forEach(function (x) {
              var t = String(x.definition || '').trim();
              if (t && (!best || t.length < best.length)) best = t;
            });
          });
        });
        out.en = best.replace(/\.$/, '');
      })
      .catch(fail);
    return Promise.all([hi, en]).then(function () {
      if (out.hi || out.en) return out;
      return { ok: false, error: failed >= 2 ? 'network' : 'not-found' };
    });
  }

  // The owner's inbox key arrives scrambled in the content pack (see
  // scrambleKey in src/main.js); this only undoes that, it is not a secret.
  var SCRAMBLE = new TextEncoder().encode('ssb-prep-trainer/inbox/2026');
  function unscrambleKey(s) {
    var m = /^x1\.(.+)$/.exec(String(s || ''));
    if (!m) return '';
    var bin = atob(m[1]);
    var b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(bin.length - 1 - i);
    for (var j = 0; j < b.length; j++) b[j] ^= SCRAMBLE[j % SCRAMBLE.length];
    return new TextDecoder().decode(b);
  }
  function inboxTarget() {
    var pack = store.config().sharedContent || {};
    var repo = String(pack.inboxRepo || '');
    return { repo: /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : '', key: unscrambleKey(pack.inboxKey) };
  }
  function gh(url, key, method, body, ms) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, ms || 30000) : null;
    return fetch(url, {
      method: method,
      signal: ctrl ? ctrl.signal : undefined,
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + key, 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) { if (timer) clearTimeout(timer); return r; }, function (e) { if (timer) clearTimeout(timer); throw e; });
  }

  /* ------------------------------------------------- Discover: pictures */
  // The phone side of 'discover:pictures' / 'discover:thumb' /
  // 'discover:picture' / 'discover:pictureSave' in src/main.js: the same two
  // sources with the same checks (the museum asked for low-colour prints,
  // drawings and photographs; the Library of Congress only for items marked
  // free to use). The page keeps the pictures with people (discPicOk) and
  // draws every one as a pencil sketch (discSketch, app.js); only that sketch
  // is saved. Requests go through fetch, which CapacitorHttp sends natively
  // on a device. A saved picture joins "your pictures": the same IndexedDB
  // table that platform.js keeps them in (ssb-mine / pics, one Blob per row),
  // which an app update keeps. platform.js reads that table once per launch,
  // so the page also gets an object URL to use until the next start.
  var AIC_API = 'https://api.artic.edu/api/v1';
  var AIC_IIIF = 'https://www.artic.edu/iiif/2';
  // The museum refuses requests that do not say who is asking (HTTP 403 from the phone).
  var AIC_HEADERS = { 'AIC-User-Agent': 'SSB Prep Trainer (study app)' };
  var LOC_HEADERS = { 'User-Agent': 'SSB Prep Trainer/1.0 (public-domain picture practice)', Accept: 'application/json' };
  function timedFetch(url, headers, ms, anyStatus) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, ms || 15000) : null;
    return fetch(url, { headers: headers, signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { if (timer) clearTimeout(timer); if (!r.ok && !anyStatus) throw new Error('HTTP ' + r.status); return r; },
        function (e) { if (timer) clearTimeout(timer); throw e; });
  }
  function aicFetch(url, ms) {
    return timedFetch(url, AIC_HEADERS, ms);
  }
  // Spaced out as on the PC: the museum one a second, loc.gov 20 JSON
  // requests a minute (an hour's block past that) and 150 pictures a minute.
  function gate(gapMs) {
    var at = 0;
    return function () {
      var now = Date.now();
      var wait = Math.max(0, at - now);
      at = Math.max(now, at) + gapMs;
      return new Promise(function (r) { setTimeout(r, wait); });
    };
  }
  var aicGate = gate(1100);
  var locGate = gate(3500);
  var locImageGate = gate(450);
  // A CAPTCHA page or 429 from loc.gov means "pause": 15 minutes, never answered.
  var locPausedUntil = 0;

  function clip(v, n) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  }
  function listOf(v) {
    return (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map(function (x) { return String(x); });
  }
  function aicDiscoverUrl(q, page) {
    var params = {
      q: q,
      query: { bool: { filter: [
        { term: { is_public_domain: true } },
        { terms: { artwork_type_id: [18, 14, 2] } }, // Print, Drawing and Watercolor, Photograph
        { bool: { should: [{ range: { 'color.s': { lte: 20 } } }, { bool: { must_not: { exists: { field: 'color' } } } }] } }
      ] } },
      fields: 'id,title,image_id,artist_display,date_display,artwork_type_title,classification_title,medium_display,color,subject_titles,term_titles',
      limit: 30,
      page: page
    };
    return AIC_API + '/artworks/search?params=' + encodeURIComponent(JSON.stringify(params));
  }
  function aicPictureItem(r) {
    if (!r || !(r.id > 0) || Math.floor(r.id) !== r.id || !/^[0-9a-f-]{36}$/i.test(String(r.image_id || ''))) return null;
    return {
      src: 'aic',
      id: r.id,
      imageId: String(r.image_id),
      title: clip(r.title || 'Untitled', 160),
      artist: clip(String(r.artist_display || '').split('\n')[0], 100),
      date: clip(r.date_display, 40),
      kind: clip([r.artwork_type_title, r.classification_title].filter(Boolean).join('; '), 120),
      cls: clip(r.classification_title, 80),
      medium: clip(r.medium_display, 160),
      sat: r.color && typeof r.color.s === 'number' && isFinite(r.color.s) ? r.color.s : null,
      subj: listOf(r.subject_titles).concat(listOf(r.term_titles)).map(function (s) { return clip(s, 60); }).slice(0, 30)
    };
  }
  // Free to use, as locFree in src/main.js: "no known restrictions" / public
  // domain in the record's rights advisory, or an FSA/OWI negative; never one
  // marked restricted, not evaluated, or needing permission.
  function locFree(r) {
    var it = (r && r.item) || {};
    if (!r || r.access_restricted === true || it.access_restricted === true) return false;
    var rights = [].concat(listOf(r.rights_advisory), listOf(it.rights_advisory), listOf(r.rights), listOf(it.rights), listOf(it.rights_information)).join(' ').toLowerCase();
    var partof = listOf(r.partof).concat(listOf(it.partof)).join('|').toLowerCase();
    if (/may be restricted|not evaluated|permission|restricted access|copyright (is )?(held|owned|restricted)|privacy/.test(rights)) return false;
    return /no known restrictions|public domain|no known copyright/.test(rights) || /farm security administration\/office of war information black-and-white/.test(partof);
  }
  function locImageOk(u) {
    return /^https:\/\/(tile|cdn)\.loc\.gov\/(storage-services\/)?service\/pnp\/[a-z0-9/._-]+\.(jpe?g|gif)$/i.test(u) ||
      /^https:\/\/tile\.loc\.gov\/image-services\/iiif\/service:pnp:[a-z0-9:._-]+\/full\/[a-z0-9:,.!]+\/0\/default\.jpg$/i.test(u);
  }
  function locPick(list, want) {
    var best = null;
    listOf(list).forEach(function (raw) {
      var m = /#h=(\d+)&w=(\d+)/.exec(raw);
      var url = raw.trim().replace(/^\/\//, 'https://').replace(/^http:/, 'https:').replace(/#.*$/, '');
      if (!locImageOk(url)) return;
      var w = m ? Number(m[2]) : /_150px|t\.gif$/.test(url) ? 150 : /r\.jpe?g$/.test(url) ? 640 : /v\.jpe?g$/.test(url) ? 1024 : 600;
      var score = Math.abs(w - want) + (w < want * 0.6 ? 5000 : 0);
      if (!best || score < best.score) best = { url: url, score: score };
    });
    return best ? best.url : '';
  }
  function locPictureItem(r) {
    if (!r || typeof r !== 'object') return null;
    var m = /\/item\/([a-z0-9]{4,40})\/?/i.exec(String(r.id || r.url || ''));
    if (!m || !locFree(r)) return null;
    var it = r.item || {};
    var images = listOf(r.image_url).length ? r.image_url : it.image_url;
    var img = locPick(images, 800);
    if (!img) return null;
    return {
      src: 'loc',
      id: m[1].toLowerCase(),
      thumb: locPick(images, 400) || img,
      img: img,
      title: clip(r.title || it.title || 'Untitled', 160),
      artist: clip(listOf(r.contributor).concat(listOf(it.contributor_names))[0], 100),
      date: clip(r.date || it.date, 40),
      kind: clip(listOf(r.original_format).concat(listOf(it.format)).join('; '), 120),
      cls: '',
      medium: clip(listOf(it.medium).concat(listOf(r.medium)).join('; '), 160),
      sat: null,
      subj: listOf(r.subject).concat(listOf(it.subjects), listOf(it.subject_headings)).map(function (s) { return clip(s, 60); }).slice(0, 30)
    };
  }
  // Which picture a card means, checked as discoverRef in src/main.js.
  function discoverRef(rec) {
    if (rec && rec.src === 'loc') {
      var lid = String(rec.id || '').toLowerCase();
      var full = String(rec.img || '');
      var thumb = String(rec.thumb || '') || full;
      if (!/^[a-z0-9]{4,40}$/.test(lid) || !locImageOk(full) || !locImageOk(thumb)) return null;
      return { key: 'loc-' + lid, thumb: thumb, full: full, gate: locImageGate, headers: { 'User-Agent': LOC_HEADERS['User-Agent'] } };
    }
    var id = Number(rec && rec.id);
    var imageId = String((rec && rec.imageId) || '');
    if (!(id > 0 && Math.floor(id) === id) || !/^[0-9a-f-]{36}$/i.test(imageId)) return null;
    return {
      key: 'aic-' + id,
      thumb: AIC_IIIF + '/' + imageId + '/full/400,/0/default.jpg',
      full: AIC_IIIF + '/' + imageId + '/full/843,/0/default.jpg',
      gate: aicGate,
      headers: AIC_HEADERS
    };
  }
  function refBlob(ref, url, ms, minBytes) {
    return ref.gate().then(function () { return timedFetch(url, ref.headers, ms); })
      .then(function (r) { return r.blob(); })
      .then(function (b) {
        if (!b || b.size < minBytes || !/^image\//.test(b.type || '')) throw new Error('not-a-picture');
        return b;
      });
  }

  function mineDb() {
    return new Promise(function (resolve, reject) {
      var req = window.indexedDB.open('ssb-mine', 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains('pics')) req.result.createObjectStore('pics', { autoIncrement: true });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function mineAddBlob(blob) {
    return mineDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('pics', 'readwrite');
        var key = null;
        tx.objectStore('pics').add(blob).onsuccess = function (ev) { key = ev.target.result; };
        tx.oncomplete = function () { resolve(key); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function mineHas(key) {
    return mineDb().then(function (db) {
      return new Promise(function (resolve) {
        var req = db.transaction('pics', 'readonly').objectStore('pics').count(key);
        req.onsuccess = function () { resolve(req.result > 0); };
        req.onerror = function () { resolve(false); };
      });
    }).catch(function () { return false; });
  }

  function discoverPictures(opts) {
    var src = opts && opts.src === 'loc' ? 'loc' : 'aic';
    if (!online()) return Promise.resolve({ ok: false, src: src, error: 'offline' });
    var q = String((opts && opts.q) || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!q) return Promise.resolve({ ok: false, src: src, error: 'empty' });
    var page = Math.max(1, Math.min(20, parseInt(opts && opts.page, 10) || 1));
    var fail = function (err) {
      var d = String((err && err.message) || err);
      return { ok: false, src: src, error: /HTTP (403|429)/.test(d) ? 'blocked' : 'network', detail: d };
    };
    if (src === 'loc') {
      if (Date.now() < locPausedUntil) return Promise.resolve({ ok: false, src: src, error: 'blocked' });
      return locGate().then(function () {
        return timedFetch('https://www.loc.gov/photos/?q=' + encodeURIComponent(q) + '&fa=online-format:image&fo=json&c=20&sp=' + page, LOC_HEADERS, 15000, true);
      }).then(function (r) {
        var type = (r.headers && r.headers.get && r.headers.get('content-type')) || '';
        if (r.status === 403 || r.status === 429 || r.status === 503 || !/json/i.test(type)) {
          locPausedUntil = Date.now() + 15 * 60 * 1000;
          return { ok: false, src: src, error: 'blocked' };
        }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json().then(function (body) {
          var results = Array.isArray(body && body.results) ? body.results : [];
          var pg = (body && body.pagination) || {};
          return { ok: true, src: src, q: q, page: page, totalPages: Number(pg.total) || 0, raw: results.length, items: results.map(locPictureItem).filter(Boolean) };
        });
      }).catch(fail);
    }
    return aicGate().then(function () { return aicFetch(aicDiscoverUrl(q, page), 12000); }).then(function (r) { return r.json(); }).then(function (body) {
      var data = Array.isArray(body && body.data) ? body.data : [];
      var pg = (body && body.pagination) || {};
      return { ok: true, src: src, q: q, page: page, totalPages: Number(pg.total_pages) || 0, raw: data.length, items: data.map(aicPictureItem).filter(Boolean) };
    }, fail);
  }

  // A card's small picture, as 'discover:thumb' on the PC: fetched through the
  // native layer and handed to the page as an object URL (kept for this
  // launch), which the page may draw on a canvas to make the sketch.
  var thumbs = {};
  function discoverThumb(rec) {
    var ref = discoverRef(rec);
    if (!ref) return Promise.resolve({ ok: false, error: 'bad-picture' });
    if (thumbs[ref.key]) return Promise.resolve({ ok: true, url: thumbs[ref.key] });
    if (!online()) return Promise.resolve({ ok: false, error: 'offline' });
    return refBlob(ref, ref.thumb, 20000, 1024).then(function (b) {
      thumbs[ref.key] = URL.createObjectURL(b);
      return { ok: true, url: thumbs[ref.key] };
    }).catch(function (err) {
      return { ok: false, error: 'network', detail: String((err && err.message) || err) };
    });
  }

  // The full picture for ❤️ Add, as 'discover:picture' on the PC: an object
  // URL the page draws as the sketch (let go after a minute). If the native
  // request fails, the web address itself: the page then needs the host's
  // CORS to read it, and says so if it cannot.
  function discoverPicture(rec) {
    var ref = discoverRef(rec);
    if (!ref) return Promise.resolve({ ok: false, error: 'bad-picture' });
    if (!online()) return Promise.resolve({ ok: false, error: 'offline' });
    return refBlob(ref, ref.full, 30000, 2048).then(function (b) {
      var url = URL.createObjectURL(b);
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      return { ok: true, url: url };
    }, function () {
      return { ok: true, url: ref.full, remote: true };
    });
  }

  // ❤️ Add: the sketch the page drew (a JPEG data URL) joins your pictures.
  function discoverPictureSave(rec) {
    var ref = discoverRef(rec);
    if (!ref) return Promise.resolve({ ok: false, error: 'bad-picture' });
    var key = ref.key.indexOf('aic-') === 0 ? ref.key.slice(4) : ref.key; // 1.0.28 kept museum ids bare
    var saved = store.readJson('ssb-discover-pics', {}) || {};
    var have = saved[key] ? mineHas(saved[key]) : Promise.resolve(false);
    return have.then(function (yes) {
      if (yes) return { ok: true, already: true, key: 'mine:' + saved[key] };
      var m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String((rec && rec.jpeg) || ''));
      if (!m || m[1].length > 8 * 1024 * 1024) return { ok: false, error: 'no-sketch' };
      var blob = base64ToBlob(m[1], 'image/jpeg');
      if (blob.size < 1024) return { ok: false, error: 'not-a-picture' };
      return mineAddBlob(blob).then(function (row) {
        saved[key] = row;
        store.writeJson('ssb-discover-pics', saved);
        var url = SSB.platform && SSB.platform.addMine ? SSB.platform.addMine(row, blob) : URL.createObjectURL(blob);
        return { ok: true, key: 'mine:' + row, url: url };
      });
    }).catch(function (err) {
      return { ok: false, error: 'save', detail: String((err && err.message) || err) };
    });
  }

  function base64ToBlob(b64, mime) {
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  SSB.extras = {
    api: {
      watMeanings: function () {
        if (meanings) return Promise.resolve(meanings);
        return fetch('data/wat-meanings.json')
          .then(function (r) { return r.ok ? r.json() : {}; })
          .then(function (raw) { meanings = (raw && raw.words) || {}; return meanings; })
          .catch(function () { meanings = {}; return meanings; });
      },

      wordLookup: lookupWord,

      // Discover's Pictures tab, as 'discover:pictures' / 'discover:thumb' /
      // 'discover:picture' / 'discover:pictureSave' in src/main.js.
      discoverPictures: discoverPictures,
      discoverThumb: discoverThumb,
      discoverPicture: discoverPicture,
      discoverPictureSave: discoverPictureSave,

      // The Home news board, as 'news:board' in src/main.js.
      newsBoard: function (opts) {
        var TOP = ['hindu', 'indian express', 'times of india', 'hindustan times', 'mint', 'economic times', 'business standard', 'tribune', 'deccan herald', 'telegraph'];
        var paperRank = function (src) {
          var s = String(src || '').toLowerCase();
          for (var i = 0; i < TOP.length; i++) if (s.indexOf(TOP[i]) >= 0 || (TOP[i] === 'mint' && s.indexOf('livemint') >= 0)) return i;
          return 99;
        };
        if (!online()) return Promise.resolve({ ok: false, error: 'offline' });
        var sections = (opts && Array.isArray(opts.sections) ? opts.sections : []).slice(0, 14);
        var per = Math.max(1, Math.min(10, parseInt(opts && opts.per, 10) || 3));
        var seen = {};
        var items = [];
        var chain = Promise.resolve();
        sections.forEach(function (s) {
          chain = chain.then(function () {
            return net.googleNews(String(s.q || '') + ' when:1d', 25).then(function (rows) {
              var n = 0;
              // The ten best-known newspapers first (owner, 2026-12-12).
              rows = rows.map(function (r, i) { return { r: r, i: i, k: paperRank(r.source) }; })
                .sort(function (a, b) { return a.k - b.k || a.i - b.i; }).map(function (x) { return x.r; });
              rows.forEach(function (r) {
                if (n >= per) return;
                // English only: no Indian-script titles and no hashtag strings (owner, 2026-12-13).
                if (/[\u0900-\u0DFF\u3040-\u9FFF\uAC00-\uD7AF]/.test(String(r.title) + ' ' + String(r.source || '')) || /(^|\s)#\w/.test(String(r.title))) return;
                var key = String(r.title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 60);
                if (seen[key]) return;
                seen[key] = 1;
                items.push({ section: String(s.key || ''), label: String(s.label || ''), title: r.title, source: r.source, link: r.link, date: r.date });
                n++;
              });
            }, function () {});
          });
        });
        return chain.then(function () {
          return { ok: items.length > 0, error: items.length ? undefined : 'empty', at: Date.now(), items: items };
        });
      },

      // Five model TAT stories per picture (data/tat-stories.json), read once.
      tatStories: function () {
        if (SSB.extras._tat) return Promise.resolve(SSB.extras._tat);
        return fetch('data/tat-stories.json')
          .then(function (r) { return r.ok ? r.json() : {}; })
          .then(function (d) { SSB.extras._tat = d || {}; return SSB.extras._tat; })
          .catch(function () { return {}; });
      },

      // A suggestion and up to three files, straight into the owner's inbox
      // repo; the sender needs no account (same as 'inbox:send' on the PC).
      inboxReady: function () {
        var t = inboxTarget();
        return Promise.resolve({ ok: !!(t.repo && t.key) });
      },
      inboxSend: function (msg) {
        var t = inboxTarget();
        if (!t.repo || !t.key) return Promise.resolve({ ok: false, error: 'not-set-up' });
        if (!online()) return Promise.resolve({ ok: false, error: 'offline' });
        var m = msg || {};
        var files = (Array.isArray(m.files) ? m.files : []).slice(0, 3);
        var month = new Date().toISOString().slice(0, 7);
        var stamp = Date.now().toString(36);
        var sent = [];
        var api = 'https://api.github.com/repos/' + t.repo;
        var chain = Promise.resolve();
        files.forEach(function (f, i) {
          chain = chain.then(function () {
            var data = String((f && f.base64) || '');
            if (!data || data.length > 11 * 1024 * 1024) return;
            var name = (String((f && f.name) || 'file').replace(/[^\w.-]+/g, '_').slice(-60)) || 'file';
            var p = 'inbox/' + month + '/' + stamp + '-' + i + '-' + name;
            return gh(api + '/contents/' + p, t.key, 'PUT', { message: 'Inbox file ' + name, content: data }, 60000).then(function (r) {
              if (r.status === 401 || r.status === 403) throw new Error('bad-key');
              if (!r.ok) throw new Error('HTTP ' + r.status + ' uploading a file');
              sent.push(p);
            });
          });
        });
        return chain.then(function () {
          var kind = String(m.kind || 'Suggestion').slice(0, 20);
          var section = String(m.section || '').slice(0, 60);
          var text = String(m.text || '').slice(0, 4000);
          var body = text + '\n\n---\nSection: ' + section + '\nType: ' + kind + '\nFrom: SSB Prep Trainer (Android)' +
            (sent.length ? '\n\n' + sent.map(function (p) { return 'File: ' + p; }).join('\n') : '');
          return gh(api + '/issues', t.key, 'POST', { title: ('[' + kind + '] ' + section + ': ' + text.replace(/\s+/g, ' ')).slice(0, 120), body: body });
        }).then(function (r) {
          if (r.status === 401 || r.status === 403) return { ok: false, error: 'bad-key' };
          if (!r.ok) return { ok: false, error: 'network', detail: 'HTTP ' + r.status };
          return r.json().then(function (issue) { return { ok: true, number: issue.number, files: sent.length }; });
        }).catch(function (err) {
          var d = String((err && err.message) || err);
          return { ok: false, error: d === 'bad-key' ? 'bad-key' : 'network', detail: d };
        });
      },

      photoSave: function (id, dataUrl) {
        var fsys = plugins().Filesystem;
        var m = /^data:image\/[a-z+]+;base64,(.+)$/i.exec(String(dataUrl || ''));
        if (!m) return Promise.resolve({ ok: false, error: 'not-an-image' });
        if (!fsys) {
          store.writeJson('ssb-photo-' + safeId(id), dataUrl);
          return Promise.resolve({ ok: true, id: id });
        }
        return fsys.writeFile({ path: 'responses/' + safeId(id) + '.jpg', data: m[1], directory: 'DATA', recursive: true })
          .then(function () { return { ok: true, id: id }; }, function (err) { return { ok: false, error: String(err && err.message || err) }; });
      },

      photoRead: function (id) {
        var fsys = plugins().Filesystem;
        if (!fsys) {
          var d = store.readJson('ssb-photo-' + safeId(id), '');
          return Promise.resolve(d ? { ok: true, dataUrl: d } : { ok: false, error: 'missing' });
        }
        return fsys.readFile({ path: 'responses/' + safeId(id) + '.jpg', directory: 'DATA' })
          .then(function (r) { return { ok: true, dataUrl: 'data:image/jpeg;base64,' + r.data }; }, function () { return { ok: false, error: 'missing' }; });
      },

      photoDelete: function (id) {
        var fsys = plugins().Filesystem;
        if (!fsys) {
          try { window.localStorage.removeItem('ssb-photo-' + safeId(id)); } catch (_) {}
          return Promise.resolve({ ok: true });
        }
        return fsys.deleteFile({ path: 'responses/' + safeId(id) + '.jpg', directory: 'DATA' })
          .then(function () { return { ok: true }; }, function () { return { ok: true }; });
      },

      shareFile: function (payload) {
        var p = plugins();
        var name = String((payload && payload.name) || 'SSB-Prep.pdf').replace(/[\\/:*?"<>|]+/g, '-');
        var data = String((payload && payload.base64) || '');
        if (!data) return Promise.resolve({ ok: false, error: 'empty' });
        if (!p.Filesystem) {
          var a = document.createElement('a');
          a.href = URL.createObjectURL(base64ToBlob(data, 'application/pdf'));
          a.download = name;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          return Promise.resolve({ ok: true, path: 'Downloads' });
        }
        // A copy in Documents for the person, and the share sheet from the cache copy.
        var kept = p.Filesystem.writeFile({ path: name, data: data, directory: 'DOCUMENTS' }).catch(function () {});
        return kept
          .then(function () { return p.Filesystem.writeFile({ path: name, data: data, directory: 'CACHE' }); })
          .then(function (res) {
            if (!p.Share) return { ok: true, path: 'Documents/' + name };
            return p.Share.share({ title: name, files: [res.uri], dialogTitle: 'Share' })
              .then(function () { return { ok: true, path: 'Documents/' + name }; }, function () { return { ok: true, path: 'Documents/' + name }; });
          })
          .catch(function (err) { return { ok: false, error: String(err && err.message || err) }; });
      }
    }
  };
})();
