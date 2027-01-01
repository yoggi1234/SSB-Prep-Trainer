'use strict';

/* Freebuff (2027-01-01): new file.
   Web UI server for the PC app. It serves the same renderer files on
   http://127.0.0.1:<port>/ and lets the page call the main-process IPC
   handlers (recorded by main.js) through /api/call. The whole page runs in a
   normal web browser, and every feature - offline and online - runs in the
   main process as before. It only listens on the loopback address (this PC).
*/

const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8'
};

// Only picture files are served from a user path through /api/local.
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg', '.ico']);
// Channels that push events from main to the page (digest engine log).
const EVENT_CHANNELS = new Set(['digest:log', 'digest:done', 'digest:started']);

// Freebuff (2027-01-01): read the api functions from preload.js so the browser
// bridge has exactly the same names and arguments as the Electron preload.
function parsePreload(src) {
  const fns = [];
  const re = /^\s*([A-Za-z0-9_]+):\s*\(([^)]*)\)\s*=>\s*ipcRenderer\.invoke\('([^']+)'([^)]*)\),?\s*$/;
  for (const line of String(src).split(/\r?\n/)) {
    const m = re.exec(line);
    if (!m) continue;
    if (m[3].startsWith('webui:')) continue;
    fns.push({ name: m[1], params: m[2].trim(), channel: m[3] });
  }
  return fns;
}

function buildBridge(preloadSrc) {
  const fns = parsePreload(preloadSrc);
  const lines = fns.map(function (f) {
    return '  api.' + f.name + ' = function (' + f.params + ') { return wcall(' + JSON.stringify(f.channel) + ', [' + f.params + ']); };';
  });
  return (
    "'use strict';\n" +
    '/* Freebuff (2027-01-01): Web UI bridge. Gives the browser page the same\n' +
    '   window.api as the Electron preload. Each call goes to the main process\n' +
    '   through /api/call, so online lookups and file features work as before. */\n' +
    '(function () {\n' +
    '  function wcall(channel, args) {\n' +
    "    return fetch('/api/call', {\n" +
    "      method: 'POST',\n" +
    "      headers: { 'Content-Type': 'application/json' },\n" +
    '      body: JSON.stringify({ channel: channel, args: args || [] })\n' +
    '    }).then(function (r) { return r.json(); }).then(function (j) {\n' +
    "      if (!j || j.ok !== true) throw new Error((j && j.error) || 'call failed');\n" +
    '      return j.result;\n' +
    '    });\n' +
    '  }\n' +
    '  var subs = {};\n' +
    '  function wsub(channel, fn) {\n' +
    '    var list = subs[channel];\n' +
    '    if (!list) {\n' +
    '      list = subs[channel] = [];\n' +
    "      var es = new EventSource('/api/events?channel=' + encodeURIComponent(channel));\n" +
    '      es.onmessage = function (ev) {\n' +
    '        var data;\n' +
    '        try { data = JSON.parse(ev.data); } catch (_) { return; }\n' +
    '        list.slice().forEach(function (f) { try { f(data); } catch (_) {} });\n' +
    '      };\n' +
    '    }\n' +
    '    list.push(fn);\n' +
    '    return function () {\n' +
    '      var i = list.indexOf(fn);\n' +
    '      if (i >= 0) list.splice(i, 1);\n' +
    '    };\n' +
    '  }\n' +
    '  var api = {};\n' +
    '  api.webui = true;\n' +
    lines.join('\n') + '\n' +
    "  api.onDigestLog = function (fn) { return wsub('digest:log', fn); };\n" +
    "  api.onDigestDone = function (fn) { return wsub('digest:done', fn); };\n" +
    "  api.onDigestStarted = function (fn) { return wsub('digest:started', fn); };\n" +
    '  window.api = api;\n' +
    '})();\n'
  );
}

function createWebUi(opts) {
  const handlers = opts.handlers;
  const rendererDir = path.resolve(opts.rendererDir);
  const dataDir = path.resolve(opts.dataDir);
  const rootDir = path.resolve(opts.rootDir);
  const preloadPath = opts.preloadPath;
  const log = typeof opts.appLog === 'function' ? opts.appLog : function () {};
  const allowedDirs = opts.allowedDirs;
  const HOST = '127.0.0.1';
  const BASE_PORT = 43110;

  let server = null;
  let port = 0;
  let bridge = '';
  const clients = new Set();
  let beat = null;

  function send(res, status, type, body) {
    res.writeHead(status, {
      'Content-Type': type || 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(body);
  }

  function within(base, target) {
    const rel = path.relative(base, target);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  }

  function serveFile(res, file) {
    fs.readFile(file, function (err, buf) {
      if (err) { send(res, 404, 'text/plain; charset=utf-8', 'Not found'); return; }
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  }

  // Freebuff (2027-01-01): the served page allows fetches to itself only
  // (connect-src 'self'), so /api/call and /api/events work, and it loads the
  // bridge before app.js.
  function webIndexHtml() {
    let html = fs.readFileSync(path.join(rendererDir, 'index.html'), 'utf8');
    html = html.replace("connect-src 'none'", "connect-src 'self'");
    html = html.replace('<script src="app.js"></script>', '<script src="webui-bridge.js"></script>\n    <script src="app.js"></script>');
    return html;
  }

  function readBody(req, limit) {
    return new Promise(function (resolve, reject) {
      let size = 0;
      const chunks = [];
      req.on('data', function (c) {
        size += c.length;
        if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
      req.on('error', reject);
    });
  }

  async function onRequest(req, res) {
    const u = new URL(req.url, 'http://' + HOST + ':' + (port || 80));
    const p = u.pathname;

    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      try { return send(res, 200, 'text/html; charset=utf-8', webIndexHtml()); }
      catch (err) { return send(res, 500, 'text/plain; charset=utf-8', 'Web UI page could not be read: ' + err.message); }
    }

    if (req.method === 'GET' && p === '/webui-bridge.js') {
      try {
        if (!bridge) bridge = buildBridge(fs.readFileSync(preloadPath, 'utf8'));
        return send(res, 200, MIME['.js'], bridge);
      } catch (err) {
        return send(res, 500, 'text/plain; charset=utf-8', 'Bridge could not be made: ' + err.message);
      }
    }

    if (p === '/api/call' && req.method === 'POST') {
      let body;
      try { body = JSON.parse(await readBody(req, 64 * 1024 * 1024)); }
      catch (err) { return send(res, 400, MIME['.json'], JSON.stringify({ ok: false, error: 'bad-json' })); }
      const channel = String((body && body.channel) || '');
      const args = Array.isArray(body && body.args) ? body.args : [];
      const fn = handlers.get(channel);
      if (!fn || channel.startsWith('webui:')) {
        return send(res, 404, MIME['.json'], JSON.stringify({ ok: false, error: 'unknown-channel' }));
      }
      try {
        const result = await fn({ sender: null }, ...args);
        return send(res, 200, MIME['.json'], JSON.stringify({ ok: true, result: result === undefined ? null : result }));
      } catch (err) {
        log('webui', 'call failed', { channel: channel, error: (err && err.message) || String(err) });
        return send(res, 200, MIME['.json'], JSON.stringify({ ok: false, error: (err && err.message) || 'call failed' }));
      }
    }

    if (p === '/api/events' && req.method === 'GET') {
      const channel = String(u.searchParams.get('channel') || '');
      if (!EVENT_CHANNELS.has(channel)) return send(res, 404, 'text/plain; charset=utf-8', 'Unknown event');
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write(': connected\n\n');
      const client = { res: res, channel: channel };
      clients.add(client);
      if (!beat) {
        beat = setInterval(function () {
          for (const c of clients) { try { c.res.write(': ping\n\n'); } catch (_) {} }
        }, 25000);
      }
      req.on('close', function () {
        clients.delete(client);
        if (!clients.size && beat) { clearInterval(beat); beat = null; }
      });
      return;
    }

    if (p === '/api/local' && req.method === 'GET') {
      let raw = String(u.searchParams.get('p') || '').replace(/\\/g, '/');
      if (!raw) return send(res, 400, 'text/plain; charset=utf-8', 'No path');
      let target;
      if (/^[a-zA-Z]:\//.test(raw) || raw.startsWith('//')) target = path.resolve(raw);
      else if (raw.startsWith('/')) target = path.resolve(rootDir, '.' + raw);
      else if (raw.startsWith('data/')) target = path.resolve(rootDir, raw);
      else target = path.resolve(rendererDir, raw);
      if (!IMAGE_EXT.has(path.extname(target).toLowerCase())) {
        return send(res, 403, 'text/plain; charset=utf-8', 'Not a picture');
      }
      const dirs = (typeof allowedDirs === 'function' ? allowedDirs() : allowedDirs) || [];
      const allowed = dirs.some(function (d) {
        const base = path.resolve(String(d));
        return target === base || within(base, target);
      });
      if (!allowed) return send(res, 403, 'text/plain; charset=utf-8', 'Not allowed');
      return serveFile(res, target);
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      let rel;
      try { rel = decodeURIComponent(p); } catch (_) { return send(res, 400, 'text/plain; charset=utf-8', 'Bad path'); }
      if (rel.startsWith('/data/')) {
        const target = path.resolve(rootDir, '.' + rel);
        if (target === dataDir || within(dataDir, target)) return serveFile(res, target);
        return send(res, 403, 'text/plain; charset=utf-8', 'Not allowed');
      }
      const target = path.resolve(rendererDir, '.' + rel);
      if (within(rendererDir, target)) return serveFile(res, target);
    }

    return send(res, 404, 'text/plain; charset=utf-8', 'Not found');
  }

  function listenOn(p) {
    return new Promise(function (resolve, reject) {
      const s = http.createServer(function (req, res) {
        onRequest(req, res).catch(function (err) {
          try { send(res, 500, 'text/plain; charset=utf-8', 'Web UI error: ' + ((err && err.message) || err)); } catch (_) {}
        });
      });
      s.once('error', reject);
      s.listen(p, HOST, function () { resolve(s); });
    });
  }

  async function start() {
    if (server && port) return { ok: true, url: 'http://' + HOST + ':' + port + '/' };
    for (let i = 0; i < 20; i++) {
      try {
        server = await listenOn(BASE_PORT + i);
        port = BASE_PORT + i;
        log('webui', 'server started', { url: 'http://' + HOST + ':' + port + '/' });
        return { ok: true, url: 'http://' + HOST + ':' + port + '/' };
      } catch (_) {
        server = null;
      }
    }
    try {
      server = await listenOn(0);
      port = server.address().port;
      log('webui', 'server started', { url: 'http://' + HOST + ':' + port + '/' });
      return { ok: true, url: 'http://' + HOST + ':' + port + '/' };
    } catch (err) {
      log('webui', 'server failed', { error: (err && err.message) || String(err) });
      return { ok: false, error: (err && err.message) || 'listen failed' };
    }
  }

  function stop() {
    for (const c of clients) { try { c.res.end(); } catch (_) {} }
    clients.clear();
    if (beat) { clearInterval(beat); beat = null; }
    if (server) { try { server.close(); } catch (_) {} }
    server = null;
    port = 0;
  }

  function broadcast(channel, payload) {
    if (!clients.size) return;
    let data;
    try { data = 'data: ' + JSON.stringify(payload === undefined ? null : payload) + '\n\n'; } catch (_) { return; }
    for (const c of clients) {
      if (c.channel !== channel) continue;
      try { c.res.write(data); } catch (_) {}
    }
  }

  return {
    start: start,
    stop: stop,
    broadcast: broadcast,
    isRunning: function () { return !!(server && port); }
  };
}

module.exports = { createWebUi: createWebUi, buildBridge: buildBridge, parsePreload: parsePreload };
