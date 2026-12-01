/*
 * Checks a phone update patch manifest (patch.json) before anything is downloaded.
 *
 * The owner signs each manifest on his PC with an ECDSA P-256 private key that
 * never leaves it (tools/make-patch.js); the app carries only the public key.
 * The signature covers every field that decides what is installed, including
 * the SHA-256 of the zip, and the updater plugin itself refuses a zip whose
 * SHA-256 is not that one. So a patch runs on a phone only if the owner signed
 * exactly that file.
 *
 * Pure functions over WebCrypto (crypto.subtle), so the same file runs in the
 * phone's WebView, in the desktop smoke suite (Node's webcrypto, via require())
 * and in tools/make-patch.js, which builds the signed string with canonical().
 */
(function (root) {
  'use strict';

  var FORMAT = 'ssb-patch-1';
  var VERSION_RE = /^\d+(\.\d+){1,3}$/;

  // The exact bytes that are signed: a JSON array in a fixed order, so the
  // signer and the phone can never disagree about key order or spacing.
  function canonical(m) {
    m = m || {};
    return JSON.stringify([
      FORMAT,
      String(m.version),
      String(m.minApk),
      String(m.url),
      String(m.sha256).toLowerCase(),
      Number(m.size),
      (Array.isArray(m.notes) ? m.notes : []).map(String),
      String(m.published)
    ]);
  }

  // Dotted numbers, missing parts count as 0: 1.0.30 > 1.0.29.4 > 1.0.29.
  function compare(a, b) {
    var x = String(a || '').replace(/^v/i, '').split('.');
    var y = String(b || '').replace(/^v/i, '').split('.');
    for (var i = 0; i < Math.max(x.length, y.length); i++) {
      var p = parseInt(x[i], 10) || 0;
      var q = parseInt(y[i], 10) || 0;
      if (p !== q) return p > q ? 1 : -1;
    }
    return 0;
  }

  // '' when the manifest has the right shape, else what is wrong with it.
  // Every field must already be the right type: canonical() turns ["1.0.30"]
  // and "1234567" into the same signed text as "1.0.30" and 1234567, so a
  // looser check would let an edited manifest keep its signature.
  function shapeError(m) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return 'not-a-manifest';
    var str = function (v) { return typeof v === 'string'; };
    if (!str(m.version) || !VERSION_RE.test(m.version)) return 'bad-version';
    if (!str(m.minApk) || !VERSION_RE.test(m.minApk)) return 'bad-minApk';
    // Patches are GitHub release assets; no other host, query or fragment.
    if (!str(m.url) || !/^https:\/\/github\.com\/[A-Za-z0-9._\/-]+\.zip$/.test(m.url) || /\.\.|\/\//.test(m.url.slice(8))) return 'bad-url';
    if (!str(m.sha256) || !/^[0-9a-f]{64}$/.test(m.sha256)) return 'bad-sha256';
    if (typeof m.size !== 'number' || !(m.size > 0 && m.size < 200 * 1048576 && Math.floor(m.size) === m.size)) return 'bad-size';
    if (!Array.isArray(m.notes) || m.notes.length > 12 || m.notes.some(function (n) { return typeof n !== 'string' || n.length > 200; })) return 'bad-notes';
    if (!str(m.published) || !/^\d{4}-\d{2}-\d{2}T/.test(m.published) || isNaN(Date.parse(m.published))) return 'bad-published';
    if (!m.signature) return 'unsigned';
    if (!/^[A-Za-z0-9+/]+=*$/.test(String(m.signature))) return 'bad-signature';
    return '';
  }

  function b64bytes(b64) {
    var bin = typeof atob === 'function' ? atob(String(b64)) : Buffer.from(String(b64), 'base64').toString('binary');
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function subtleOf(subtle) {
    if (subtle) return subtle;
    var c = (typeof crypto !== 'undefined' && crypto) || (typeof globalThis !== 'undefined' && globalThis.crypto);
    return c && c.subtle;
  }

  // Resolves true only for a manifest signed by the private key of publicKey
  // (SPKI, base64). The signature is the raw 64-byte r||s form WebCrypto uses.
  function verify(m, publicKey, subtle) {
    var s = subtleOf(subtle);
    if (!s) return Promise.reject(new Error('no WebCrypto here'));
    return s.importKey('spki', b64bytes(publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
      .then(function (key) {
        var sig = b64bytes(m.signature);
        if (sig.length !== 64) return false;
        return s.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, new TextEncoder().encode(canonical(m)));
      });
  }

  // The whole decision: { ok: true } or { ok: false, error }.
  //   ctx.publicKey  the app's public key
  //   ctx.native     the running APK version (minApk must not be above it)
  //   ctx.running    the running web version (the patch must be newer)
  // Errors: not-a-manifest / bad-* / unsigned / bad-signature / unknown-version /
  // needs-apk / not-newer.
  // An unreadable running version refuses every patch: with '' any older
  // signed manifest would count as newer and roll the phone back.
  function check(m, ctx) {
    var bad = shapeError(m);
    if (bad) return Promise.resolve({ ok: false, error: bad });
    if (!VERSION_RE.test(String(ctx.running || '')) || !VERSION_RE.test(String(ctx.native || ''))) {
      return Promise.resolve({ ok: false, error: 'unknown-version' });
    }
    return verify(m, ctx.publicKey, ctx.subtle).then(function (good) {
      if (!good) return { ok: false, error: 'bad-signature' };
      if (!ctx.native || compare(m.minApk, ctx.native) > 0) return { ok: false, error: 'needs-apk' };
      if (compare(m.version, ctx.running) <= 0) return { ok: false, error: 'not-newer' };
      return { ok: true };
    }, function () {
      return { ok: false, error: 'bad-signature' };
    });
  }

  var api = { FORMAT: FORMAT, canonical: canonical, compare: compare, shapeError: shapeError, verify: verify, check: check };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SSB_PATCH = api;
})(typeof window !== 'undefined' ? window : null);
