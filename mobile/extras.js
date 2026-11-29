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
