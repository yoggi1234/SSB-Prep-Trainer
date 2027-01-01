/*
 * Phone updates without a new APK: signed web patches.
 *
 * The screens and features (everything in mobile/www) can change without a new
 * APK. The owner builds a patch on his PC (tools/make-patch.js): a zip of
 * mobile/www, its SHA-256, and a manifest signed with his private key. The zip
 * goes up as a GitHub release asset, the manifest as patch.json on the repo's
 * `content` branch (where pack.json lives). This module:
 *
 *   1. reads patch.json the way contentFetch reads pack.json,
 *   2. accepts it only with a valid signature from the key below, a minApk not
 *      above this APK, and a version newer than the running one
 *      (src/renderer/patch-core.js),
 *   3. hands the zip to @capgo/capacitor-updater (manual mode, no Capgo cloud)
 *      with the signed SHA-256 as its checksum: the plugin hashes the file it
 *      downloaded and throws it away on a mismatch,
 *   4. marks it to apply on the next start (`next`, held back until the app is
 *      closed so a running test is never cut off), or at once when the person
 *      taps Restart (`set`).
 *
 * The page calls updateReady() once Home is drawn; a patch that cannot get that
 * far is rolled back by the plugin to the version before it.
 *
 * On the desktop none of this exists: the PC build updates by installer.
 */
(function () {
  'use strict';

  var SSB = window.SSB || (window.SSB = {});
  var store = SSB.store;
  var net = SSB.net;

  // The owner's patch-signing public key (ECDSA P-256, SPKI, base64). The private
  // half is only on the owner's PC (from-claude\keys\ssb-patch-private.pem,
  // Freebuff 2027-01-01: moved from D:\Claude\keys);
  // tools/make-patch.js refuses to sign with a key that does not match this one.
  var PUBLIC_KEY = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAElT+Suylb0q5qIZ9sVwm+8RgflKM48S9gi4DwYdwzyjLHmlDr7rTSbQsCkOLXkp8vpKozCxQTaN2oBHqf6oy/WQ==';
  var MANIFEST_URL = 'https://api.github.com/repos/yoggi1234/SSB-Prep-Trainer/contents/patch.json?ref=content&t=';

  // localStorage records (they survive a patch: same origin, same storage).
  var READY_KEY = 'ssb-patch-ready'; // { version, id, notes, at, tries } downloaded, not yet running
  var NOTES_KEY = 'ssb-patch-notes'; // { version, notes } of the patch now running, for What's new
  var BAD_KEY = 'ssb-patch-bad'; // [versions] that failed to install or start: never fetched again

  function updater() {
    var P = window.Capacitor && window.Capacitor.Plugins;
    return P && P.CapacitorUpdater && net.nativeHttp() ? P.CapacitorUpdater : null;
  }

  function bad() {
    var list = store.readJson(BAD_KEY, []);
    return Array.isArray(list) ? list : [];
  }
  function markBad(version) {
    var list = bad();
    if (version && list.indexOf(version) < 0) list.push(String(version));
    store.writeJson(BAD_KEY, list.slice(-20));
  }

  // The web version running now (data/version.json inside the loaded bundle;
  // make-patch writes the patch version there) and the APK's own version.
  var versions = null;
  function readVersions() {
    if (versions) return versions;
    var web = fetch('data/version.json').then(function (r) { return r.json(); }).then(function (v) { return String(v.version || ''); }, function () { return ''; });
    var up = updater();
    var native = up ? up.current().then(function (c) { return { native: String(c.native || ''), bundle: c.bundle || {} }; }, function () { return { native: '', bundle: {} }; })
      : Promise.resolve({ native: '', bundle: {} });
    versions = Promise.all([web, native]).then(function (r) {
      return { running: r[0], native: r[1].native || r[0], bundle: r[1].bundle };
    });
    return versions;
  }

  // At every start, before the page draws anything: a patch that finished
  // downloading in an earlier session is switched in now (nothing is running
  // yet), and one that is already running is recorded for What's new. Two
  // failed starts of the same patch and it is dropped for good.
  var progress = { pct: 0 };
  var bootApply = (function () {
    var up = updater();
    if (!up) return Promise.resolve(false);
    // A patch the plugin rolled back since the last start (it never reached
    // updateReady) is recorded by the plugin; it is never offered again.
    var failed = up.getFailedUpdate ? up.getFailedUpdate().then(function (f) {
      var v = f && f.bundle && f.bundle.version;
      if (!v) return;
      markBad(v);
      var r = store.readJson(READY_KEY, null);
      if (r && r.version === v) store.writeJson(READY_KEY, null);
    }, function () {}) : Promise.resolve();
    var ready = null;
    return failed.then(readVersions).then(function (v) {
      ready = store.readJson(READY_KEY, null);
      if (!ready || !ready.id) return false;
      if (v.bundle && v.bundle.id === ready.id) {
        store.writeJson(NOTES_KEY, { version: ready.version, notes: ready.notes || [] });
        store.writeJson(READY_KEY, null);
        return false;
      }
      if ((ready.tries || 0) >= 2) {
        markBad(ready.version);
        store.writeJson(READY_KEY, null);
        return false;
      }
      ready.tries = (ready.tries || 0) + 1;
      store.writeJson(READY_KEY, ready);
      // A refused switch (the bundle is gone: a new APK clears downloaded
      // patches) only forgets it; the next check may fetch it again.
      return up.set({ id: ready.id }).then(function () { return true; }, function () {
        store.writeJson(READY_KEY, null);
        return false;
      });
    }).catch(function () { return false; });
  })();

  // A patch the plugin rolled back (it never reached updateReady) is not offered again.
  (function watchFailures() {
    var up = updater();
    if (!up || !up.addListener) return;
    try {
      up.addListener('updateFailed', function (ev) {
        var v = ev && ev.bundle && ev.bundle.version;
        if (v) markBad(v);
      });
      up.addListener('download', function (ev) {
        progress.pct = Math.max(0, Math.min(100, Number(ev && ev.percent) || 0));
        if (typeof progress.cb === 'function') { try { progress.cb(progress.pct); } catch (_) {} }
      });
    } catch (_) {}
  })();

  SSB.updates = {
    api: {
      // What the page needs at boot: is this a phone that can patch, which
      // versions run, the notes of the patch now running (for What's new) and a
      // downloaded patch still waiting.
      patchState: function () {
        if (!updater()) return Promise.resolve({ supported: false });
        // A switch at start reloads the page; should it not, the start goes on
        // after 4 s rather than waiting on the opening sheet for ever.
        var settled = Promise.race([bootApply, new Promise(function (r) { setTimeout(function () { r(false); }, 4000); })]);
        return settled.then(readVersions).then(function (v) {
          var notes = store.readJson(NOTES_KEY, null);
          var ready = store.readJson(READY_KEY, null);
          return {
            supported: true,
            running: v.running,
            native: v.native,
            notes: notes && notes.version === v.running ? notes : null,
            ready: ready && ready.id ? { version: ready.version, notes: ready.notes || [] } : null
          };
        });
      },

      // Reads patch.json and decides. { ok: true, patch } only for a signed,
      // newer patch this APK can run; otherwise { ok: false, error }:
      // unsupported / offline / none / network / damaged / unsigned / bad-* /
      // bad-signature / needs-apk / not-newer / failed-before.
      patchCheck: function () {
        if (!updater()) return Promise.resolve({ ok: false, error: 'unsupported' });
        if (!SSB.online.enabled()) return Promise.resolve({ ok: false, error: 'offline' });
        var core = window.SSB_PATCH;
        if (!core) return Promise.resolve({ ok: false, error: 'unsupported' });
        return Promise.all([
          readVersions(),
          net.getText(MANIFEST_URL + Date.now(), 15000, { headers: { Accept: 'application/vnd.github.raw+json' } })
        ]).then(function (r) {
          var v = r[0];
          var m;
          try { m = JSON.parse(r[1]); } catch (_) { return { ok: false, error: 'damaged' }; }
          return core.check(m, { publicKey: PUBLIC_KEY, native: v.native, running: v.running }).then(function (res) {
            if (!res.ok) return { ok: false, error: res.error, version: m && m.version, running: v.running, native: v.native };
            if (bad().indexOf(String(m.version)) >= 0) return { ok: false, error: 'failed-before', version: m.version };
            var ready = store.readJson(READY_KEY, null);
            return { ok: true, patch: m, running: v.running, native: v.native, downloaded: !!(ready && ready.version === m.version) };
          });
        }, function (err) {
          var msg = String((err && err.message) || err);
          return { ok: false, error: /HTTP 404/.test(msg) ? 'none' : 'network', detail: msg };
        });
      },

      // Downloads a patch that patchCheck accepted (the manifest is checked
      // again here) and sets it to apply on the next start. onProgress(percent)
      // is called while it downloads.
      patchDownload: function (m, onProgress) {
        var up = updater();
        var core = window.SSB_PATCH;
        if (!up || !core) return Promise.resolve({ ok: false, error: 'unsupported' });
        progress.cb = onProgress;
        progress.pct = 0;
        return readVersions().then(function (v) {
          return core.check(m, { publicKey: PUBLIC_KEY, native: v.native, running: v.running });
        }).then(function (res) {
          if (!res.ok) return { ok: false, error: res.error };
          // checksum: the plugin hashes the zip it downloaded (SHA-256) and
          // refuses it unless it is exactly the file the owner signed.
          return up.download({ url: m.url, version: m.version, checksum: m.sha256 }).then(function (bundle) {
            // Held back until the app is closed and opened again: without the
            // 'kill' condition the plugin would switch as soon as the app goes
            // to the background, which could be in the middle of a test.
            var hold = up.setMultiDelay ? up.setMultiDelay({ delayConditions: [{ kind: 'kill' }] }).catch(function () {}) : Promise.resolve();
            return hold.then(function () { return up.next({ id: bundle.id }); }).then(function () {
              store.writeJson(READY_KEY, { version: m.version, id: bundle.id, notes: m.notes || [], at: Date.now(), tries: 0 });
              return { ok: true, version: m.version };
            });
          });
        }).catch(function (err) {
          var msg = String((err && err.message) || err);
          return { ok: false, error: /checksum/i.test(msg) ? 'checksum' : 'download', detail: msg };
        }).then(function (out) {
          progress.cb = null;
          return out;
        });
      },

      // Switch to the downloaded patch now: the page reloads into it. The page
      // only offers this when no test, PPDT round or lecturette is running.
      patchApply: function () {
        var up = updater();
        var ready = store.readJson(READY_KEY, null);
        if (!up || !ready || !ready.id) return Promise.resolve({ ok: false, error: 'nothing-ready' });
        ready.tries = (ready.tries || 0) + 1;
        store.writeJson(READY_KEY, ready);
        return up.set({ id: ready.id }).then(function () { return { ok: true }; }, function (err) {
          store.writeJson(READY_KEY, null);
          return { ok: false, error: String((err && err.message) || err) };
        });
      },

      // Home is drawn: this bundle works. Without this call in time a patch is
      // rolled back to the version before it.
      updateReady: function () {
        var up = updater();
        if (!up) return Promise.resolve(false);
        return up.notifyAppReady().then(function () { return true; }, function () { return false; });
      }
    }
  };
})();
