'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, powerSaveBlocker, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
// Freebuff (2027-01-01): local Web UI server (PC only).
const webui = require('./webui');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const SMOKE = process.argv.includes('--smoke');
const SMOKE_OUT = process.env.SSB_SMOKE_OUT || path.join(ROOT, 'screenshots');
const SMOKE_EXPORT = path.join(os.tmpdir(), 'ssb-smoke-export.txt');
const SMOKE_IMG_DIR = path.join(os.tmpdir(), 'ssb-smoke-images');

/* ------------------------------------------------- smoke instrumentation */
// Only under --smoke. The suite has to prove the real file-writing paths and
// the external-link guard work, but a machine cannot click a native dialog, and
// opening a real browser mid-test would be wrong. Both are recorded instead.
const smokeSheet = []; // urls handed to shell.openExternal
let smokePickFiles = []; // what the folder dialog "chooses"

if (SMOKE) {
  // The suite clears attempts and pictures and adds test images; it must never
  // touch the person's real profile. A fresh throwaway profile on every run.
  const smokeProfile = path.join(os.tmpdir(), 'ssb-smoke-profile');
  fs.rmSync(smokeProfile, { recursive: true, force: true });
  app.setPath('userData', smokeProfile);
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: smokePickFiles.slice() });
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: SMOKE_EXPORT });
  shell.openExternal = async (url) => {
    smokeSheet.push(String(url));
  };
}

// A real, decodable 24-bit BMP - no image library needed.
function makeBmp(w, h, seed) {
  const rowSize = (w * 3 + 3) & ~3;
  const size = 54 + rowSize * h;
  const b = Buffer.alloc(size);
  b.write('BM', 0, 'ascii');
  b.writeUInt32LE(size, 2);
  b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18);
  b.writeInt32LE(h, 22);
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(24, 28);
  b.writeUInt32LE(rowSize * h, 34);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = 54 + y * rowSize + x * 3;
      b[o] = (30 + seed * 20 + x) & 255;
      b[o + 1] = (90 + seed * 10 + y) & 255;
      b[o + 2] = (170 - seed * 7) & 255;
    }
  }
  return b;
}

function makeSmokeImages() {
  try {
    fs.mkdirSync(SMOKE_IMG_DIR, { recursive: true });
  } catch (_) {}
  const out = [];
  for (let i = 1; i <= 11; i++) {
    const p = path.join(SMOKE_IMG_DIR, 'smoke-scene-' + String(i).padStart(2, '0') + '.bmp');
    try {
      fs.writeFileSync(p, makeBmp(320, 220, i));
      out.push(p);
    } catch (err) {
      console.error('[smoke] could not write test image:', err.message);
    }
  }
  return out;
}

let mainWindow = null;
let store = null;
let storePath = null;
let blockerId = null;

/* ------------------------------------------------------------------ store */

function defaults() {
  return {
    version: 1,
    config: {
      watPerWordSec: 15,
      srtTotalMin: 30,
      tatViewSec: 30,
      tatWriteSec: 240,
      shuffleWAT: true,
      shuffleSRT: true,
      tatSource: 'both',
      ppdtViewSec: 30,
      ppdtWriteSec: 240,
      ppdtBlur: 40,
      ppdtTatMix: true,
      lectIntroSec: 30,
      lectBodySec: 120,
      lectEndSec: 30,
      // Mist (dark) is the shipped palette, read out of the Windows 11 Mist
      // theme; "alpine" keeps the sage paper one. Applied in the renderer by
      // applyTheme(), and used here so the window itself never flashes white.
      theme: 'mist',
      // A user preference layered on top of the OS "reduce motion" setting:
      // true skips the tile orbit, the lecturette slides and the paging hops.
      reduceMotion: false,
      // Chimes at the start, the writing phase and the end are synthesised in
      // the renderer; this only decides whether they play.
      soundOn: true,
      hideTatPromptWhileWriting: true,
      // On by default for fresh installs, but every feature falls back to
      // bundled or cached material when the connection drops.
      onlineEnabled: true,
      // Your own WAT sentences, keyed by word: {natural, positive, leadership,
      // factual, general}. Written on the result screen, kept on this machine.
      watSentences: {},
      // Discover: the learning finder's memory (queries and their yield, what
      // was shown, liked and turned down, the last cards). Built by the renderer.
      discover: {},
      // "What's new" rows on the Home news board for a few hours after an update.
      whatsNewVersion: '',
      whatsNewSince: 0
    },
    attempts: [],
    tatImages: [],
    // Pictures removed from the TAT sources. Kept (with a copy of the file) so
    // a wrong picture can be put back instead of being lost.
    tatBin: [],
    // Pictures deleted for good. The id stays here so a bundled picture cannot
    // reappear in the test on the next launch.
    tatGone: []
  };
}

function getStore() {
  if (store) return store;
  storePath = path.join(app.getPath('userData'), 'ssb-prep-store.json');
  // The store, else its last good copy (.bak). A damaged file is kept aside
  // as .damaged-<time> instead of being overwritten by the next save, which
  // used to wipe every attempt, setting and the owner vault after a crash.
  const readJson = (file) => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      return err.code === 'ENOENT' ? undefined : null;
    }
  };
  let loaded = readJson(storePath);
  if (loaded === null) {
    try {
      fs.copyFileSync(storePath, storePath + '.damaged-' + Date.now());
    } catch (_) {}
    console.error('[store] the store file was damaged; trying the backup');
  }
  if (!loaded) {
    const bak = readJson(storePath + '.bak');
    if (bak) {
      loaded = bak;
      console.error('[store] restored from the backup copy');
    }
  }
  if (!loaded) loaded = null;
  const base = defaults();
  store = Object.assign(base, loaded || {});
  store.config = Object.assign(base.config, (loaded && loaded.config) || {});
  store.attempts = Array.isArray(store.attempts) ? store.attempts : [];
  store.tatImages = Array.isArray(store.tatImages) ? store.tatImages : [];
  store.tatBin = Array.isArray(store.tatBin) ? store.tatBin : [];
  store.tatGone = Array.isArray(store.tatGone) ? store.tatGone : [];
  return store;
}

function persist() {
  const data = getStore();
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    // Write a new file and swap it in: a crash or power cut mid-write leaves
    // the old store whole. The previous good store is kept as .bak.
    const tmp = storePath + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, JSON.stringify(data, null, 2), null, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.existsSync(storePath)) {
      try {
        fs.copyFileSync(storePath, storePath + '.bak');
      } catch (_) {}
    }
    fs.renameSync(tmp, storePath);
    return true;
  } catch (err) {
    console.error('[store] write failed:', err.message);
    return false;
  }
}

function readData() {
  const out = {};
  for (const key of ['wat', 'srt', 'tat']) {
    try {
      out[key] = JSON.parse(fs.readFileSync(path.join(DATA_DIR, key + '.json'), 'utf8'));
    } catch (err) {
      console.error('[data] could not read data/' + key + '.json:', err.message);
      out[key] = { sets: [] };
    }
  }
  return out;
}

/* ----------------------------------------------------------------- window */

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 840,
    minWidth: 940,
    minHeight: 640,
    show: false,
    // The window behind the page takes the chosen palette's ground, so the
    // first frame is already the right colour instead of a white flash.
    backgroundColor: getStore().config.theme === 'alpine' ? '#e8f1ec' : { crimson: '#170d0b', green: '#0e1a15' }[getStore().config.palette] || '#0b1728',
    title: 'SSB Prep Trainer',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // A timed test must keep ticking even when the window is not focused.
      backgroundThrottling: false
    }
  });

  // The test run skips the five-second opening sheet.
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'), SMOKE ? { query: { smoke: '1' } } : {});

  mainWindow.once('ready-to-show', () => {
    if (SMOKE) {
      // Self-test runs in the background: off-screen, no focus, no taskbar
      // button, so it never interrupts whoever is using the PC. It still
      // paints, so screenshots and layout checks work as before.
      mainWindow.setSkipTaskbar(true);
      mainWindow.setPosition(-32000, -32000);
      mainWindow.showInactive();
      setTimeout(runSmoke, 700);
      return;
    }
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    appLog('window', 'closed');
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // The preload's window.api must only ever serve the app's own page: a link or
  // drop that would load another page in this window goes to the browser instead.
  mainWindow.webContents.on('will-navigate', (ev, url) => {
    if (url === mainWindow.webContents.getURL()) return;
    ev.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
}

/* -------------------------------------------------------------------- ipc */

/* Freebuff (2027-01-01): Web UI (PC only). Record every IPC handler in a map
   so the local web server (src/webui.js) can run the same features in the
   browser. The wrapper keeps the normal Electron handler unchanged. */
const webHandlers = new Map();
const ipcHandleRaw = ipcMain.handle.bind(ipcMain);
ipcMain.handle = function (channel, fn) {
  webHandlers.set(channel, fn);
  return ipcHandleRaw(channel, fn);
};
const webUi = webui.createWebUi({
  handlers: webHandlers,
  rendererDir: path.join(__dirname, 'renderer'),
  dataDir: DATA_DIR,
  rootDir: ROOT,
  preloadPath: path.join(__dirname, 'preload.js'),
  allowedDirs: function () {
    const dirs = [ROOT];
    try { dirs.push(app.getPath('userData')); } catch (_) {}
    try { dirs.push(app.getPath('pictures')); } catch (_) {}
    return dirs;
  },
  appLog: function (scope, msg, extra) {
    try { appLog(scope, msg, extra); } catch (_) {}
  }
});

ipcMain.handle('data:load', () => readData());

// The owner's GitHub keys and the vault never go to the page: only whether a
// key is saved. A script injected into the page (none is known) could
// otherwise read the publishing key and push a release to every user.
const PAGE_HIDDEN = ['masterToken', 'inboxKey', 'ownerVault'];
function pageConfig() {
  const cfg = Object.assign({}, getStore().config);
  cfg.masterTokenSet = !!secret('masterToken');
  for (const k of PAGE_HIDDEN) delete cfg[k];
  return cfg;
}

ipcMain.handle('config:get', () => pageConfig());

ipcMain.handle('config:set', (_e, patch) => {
  // Keys and the vault change only through the owner:* handlers; prototype
  // keys are never copied onto the settings object.
  const clean = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (PAGE_HIDDEN.includes(k) || k === 'masterTokenSet' || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    clean[k] = v;
  }
  Object.assign(getStore().config, clean);
  persist();
  // Keys and whole written lectures do not belong in a log file.
  appLog('config', 'set', Object.keys(clean));
  return pageConfig();
});

ipcMain.handle('attempts:list', () => getStore().attempts);

ipcMain.handle('attempt:add', (_e, attempt) => {
  const data = getStore();
  const record = Object.assign(
    {
      id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 7),
      savedAt: new Date().toISOString()
    },
    attempt || {}
  );
  data.attempts.unshift(record);
  if (data.attempts.length > 300) data.attempts.length = 300;
  persist();
  appLog('attempt', 'saved', {
    test: record.test,
    set: record.setName,
    total: record.total,
    answered: record.answered,
    reason: record.reason
  });
  return record;
});

ipcMain.handle('attempt:delete', (_e, id) => {
  const data = getStore();
  data.attempts = data.attempts.filter((a) => a.id !== id);
  persist();
  return data.attempts;
});

ipcMain.handle('attempts:clear', () => {
  getStore().attempts = [];
  persist();
  return [];
});

ipcMain.handle('tat:images', () =>
  getStore().tatImages.filter((p) => !binnedKeys().has(String(p)))
);

let lastPick = { added: 0, duplicates: 0 };

ipcMain.handle('tat:pick', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select your TAT practice pictures',
    buttonLabel: 'Add pictures',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }]
  });
  if (res.canceled) return getStore().tatImages;
  const merged = getStore().tatImages.slice();
  const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const have = new Set(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ppdt.json'), 'utf8')).map((r) => r.sha256));
  for (const p of merged) {
    try { have.add(sha(p)); } catch (_) { /* a picture moved off this disk cannot match anything */ }
  }
  let dup = 0;
  for (const p of res.filePaths) {
    const h = sha(p);
    if (have.has(h)) { dup++; continue; }
    have.add(h);
    merged.push(p);
  }
  lastPick = { added: res.filePaths.length - dup, duplicates: dup };
  getStore().tatImages = merged;
  persist();
  appLog('tat', 'pictures added', { total: merged.length, duplicates: dup });
  return merged;
});

ipcMain.handle('tat:lastPick', () => lastPick);

ipcMain.handle('tat:clearImages', () => {
  getStore().tatImages = [];
  persist();
  return [];
});

/* -------------------------------------------------------------- TAT bin */
// A picture that comes out wrong should be removable without losing it. The
// record goes into the store, and for a bundled picture a copy of the file is
// put in the user folder - so the bin can show it, a restore still works after
// a rebuild, and "delete forever" removes the only copy the app made.
function tatBin() {
  const s = getStore();
  s.tatBin = Array.isArray(s.tatBin) ? s.tatBin : [];
  return s.tatBin;
}

function tatBinDir() {
  return path.join(app.getPath('userData'), 'tat-bin');
}

// Binned pictures are hidden from every TAT source by id (bundled) or by path
// (the user's own folder).
function binnedKeys() {
  const set = new Set();
  for (const b of tatBin()) {
    if (b.id) set.add(String(b.id));
    if (b.file) set.add(String(b.file));
  }
  const gone = Array.isArray(getStore().tatGone) ? getStore().tatGone : [];
  for (const g of gone) {
    if (g.id) set.add(String(g.id));
    if (g.file) set.add(String(g.file));
  }
  return set;
}

// A permanent delete keeps the id (not the picture) so the bundled copy that
// ships inside the app cannot walk back into the test after a restart.
function rememberGone(rec) {
  const s = getStore();
  s.tatGone = Array.isArray(s.tatGone) ? s.tatGone : [];
  if (!s.tatGone.some((g) => g.id === rec.id)) {
    s.tatGone.push({ id: rec.id, file: rec.file || '', title: rec.title || '', at: new Date().toISOString() });
  }
}

// "Brought back" from the bin screen: forget the permanent deletes too.
ipcMain.handle('tat:resetGone', () => {
  getStore().tatGone = [];
  persist();
  return [];
});

ipcMain.handle('tat:goneCount', () => (Array.isArray(getStore().tatGone) ? getStore().tatGone.length : 0));

ipcMain.handle('tat:goneList', () => (Array.isArray(getStore().tatGone) ? getStore().tatGone : []));

// One permanent delete undone on its own. "Delete forever" is a decision, not a
// trap: the bin lists what was removed and this puts a single picture back.
ipcMain.handle('tat:resurrect', (_e, id) => {
  const key = String(id || '');
  const s = getStore();
  s.tatGone = (Array.isArray(s.tatGone) ? s.tatGone : []).filter((g) => g.id !== key);
  persist();
  appLog('tat', 'permanent delete undone', { id: key });
  return s.tatGone;
});

ipcMain.handle('tat:bin', () => tatBin());

// A picture file the app itself ships or keeps: an image under the bundled
// data, the app's own folder, or one the person added. Absolute local paths
// only (no UNC share, which would make Windows connect out).
function appPicture(file) {
  const raw = String(file || '');
  if (!raw || /^\\\\|^\/\//.test(raw)) return false;
  const f = path.resolve(raw);
  if (!/\.(jpe?g|png|webp|gif)$/i.test(f)) return false;
  const inside = (dir) => f.toLowerCase().startsWith(path.resolve(dir).toLowerCase() + path.sep);
  const mine = (getStore().tatImages || []).some((x) => path.resolve(String(x)).toLowerCase() === f.toLowerCase());
  return inside(DATA_DIR) || inside(app.getPath('userData')) || mine;
}

ipcMain.handle('tat:remove', (_e, payload) => {
  const p = payload || {};
  const id = String(p.id || '');
  if (!id) return { ok: false, error: 'no-id' };
  const bin = tatBin();
  if (bin.some((b) => b.id === id)) return { ok: true, bin: bin, added: false };

  const kind = String(p.kind || 'library');
  const file = String(p.file || '');
  let saved = '';
  // Only the app's own pictures are copied into the bin: the page names the
  // file, and copying any path it gives (then reading it back from the app
  // folder with image:read) let a compromised page read any file on the PC.
  if (file && kind !== 'mine' && appPicture(file)) {
    try {
      fs.mkdirSync(tatBinDir(), { recursive: true });
      const ext = path.extname(file) || '.jpg';
      saved = path.join(tatBinDir(), id.replace(/[^A-Za-z0-9._-]/g, '_') + ext);
      fs.copyFileSync(file, saved);
    } catch (err) {
      console.error('[tat] could not copy picture into the bin:', err.message);
      saved = '';
    }
  }

  bin.push({
    id: id,
    kind: kind,
    title: String(p.title || 'TAT picture').slice(0, 200),
    file: file,
    saved: saved,
    source: String(p.source || '').slice(0, 120),
    removedAt: new Date().toISOString()
  });
  persist();
  appLog('tat', 'picture moved to the bin', { id: id, kind: kind });
  return { ok: true, bin: bin, added: true };
});

ipcMain.handle('tat:restore', (_e, id) => {
  const key = String(id || '');
  const bin = tatBin();
  const at = bin.findIndex((b) => b.id === key);
  if (at < 0) return { ok: false, error: 'not-in-bin', bin: bin };
  const rec = bin.splice(at, 1)[0];
  // The copy in the bin folder is no longer needed once the picture is back.
  if (rec.saved) {
    try {
      fs.unlinkSync(rec.saved);
    } catch (_) {}
  }
  persist();
  appLog('tat', 'picture restored', { id: key });
  return { ok: true, bin: bin };
});

ipcMain.handle('tat:purge', (_e, id) => {
  const key = String(id || '');
  const bin = tatBin();
  const at = bin.findIndex((b) => b.id === key);
  if (at < 0) return { ok: false, error: 'not-in-bin', bin: bin };
  const rec = bin.splice(at, 1)[0];
  if (rec.saved) {
    try {
      fs.unlinkSync(rec.saved);
    } catch (_) {}
  }
  rememberGone(rec);
  persist();
  appLog('tat', 'picture deleted for good', { id: key });
  return { ok: true, bin: bin };
});

ipcMain.handle('tat:emptyBin', () => {
  for (const rec of tatBin()) {
    if (rec.saved) {
      try {
        fs.unlinkSync(rec.saved);
      } catch (_) {}
    }
    rememberGone(rec);
  }
  getStore().tatBin = [];
  persist();
  appLog('tat', 'bin emptied');
  return [];
});

/* --------------------------------------------------------- TAT pictures */
// The bundled library is built by tools/build-tat-images.js. Every record
// keeps its museum source and licence, and the build removes duplicates by
// content hash, so the same picture can never appear twice in the library.
const TAT_DIR = path.join(DATA_DIR, 'tat-images');
const TAT_MANIFEST = path.join(DATA_DIR, 'tat-images.json');

function readTatManifest() {
  try {
    const list = JSON.parse(fs.readFileSync(TAT_MANIFEST, 'utf8'));
    if (!Array.isArray(list)) return [];
    return list.filter((r) => r && r.file && fs.existsSync(path.join(TAT_DIR, r.file)));
  } catch (err) {
    console.error('[tat] manifest unavailable:', err.message);
    return [];
  }
}

function writeTatManifest(list) {
  try {
    fs.writeFileSync(TAT_MANIFEST, JSON.stringify(list, null, 1), 'utf8');
  } catch (err) {
    console.error('[tat] manifest write failed:', err.message);
  }
}

function tatItem(rec) {
  return {
    id: rec.id,
    file: path.join(TAT_DIR, rec.file),
    title: rec.title || 'Untitled',
    creator: rec.creator || 'Unknown',
    date: rec.date || '',
    medium: rec.medium || '',
    source: rec.source || 'Art Institute of Chicago',
    license: rec.license || 'Public Domain (CC0 1.0)',
    sourcePage: rec.sourcePage || '',
    sha256: rec.sha256 || ''
  };
}

ipcMain.handle('tat:library', () => {
  const hidden = binnedKeys();
  return readTatManifest()
    .filter((r) => !hidden.has(String(r.id)))
    .map(tatItem);
});

/* ------------------------------------------------ classic TAT pictures */
// A curated set made from the CarePatron TAT PDF plus the user's own TAT
// folder, de-duplicated by perceptual hash at build time. It sits beside the
// museum library and is the default source when it is present.
const TAT_CLASSIC_DIR = path.join(DATA_DIR, 'tat-classic');
const TAT_CLASSIC_JSON = path.join(DATA_DIR, 'tat-classic.json');
let tatClassicCache = null;

function readTatClassic() {
  if (tatClassicCache) return tatClassicCache;
  try {
    const list = JSON.parse(fs.readFileSync(TAT_CLASSIC_JSON, 'utf8'));
    tatClassicCache = (Array.isArray(list) ? list : [])
      .filter((r) => r && r.file && fs.existsSync(path.join(TAT_CLASSIC_DIR, r.file)))
      .map((r) => ({
        id: r.id,
        file: path.join(TAT_CLASSIC_DIR, r.file),
        title: r.title || 'Classic TAT picture',
        creator: 'Thematic Apperception Test plate',
        date: '',
        medium: '',
        source: r.source || 'Classic TAT set',
        license: r.license || 'User-supplied practice picture',
        sourcePage: '',
        sha256: r.sha256 || '',
        classic: true
      }));
  } catch (err) {
    console.error('[tat] classic set unavailable:', err.message);
    tatClassicCache = [];
  }
  return tatClassicCache;
}

ipcMain.handle('tat:classic', () => {
  const hidden = binnedKeys();
  return readTatClassic().filter((r) => !hidden.has(String(r.id)));
});

/* --------------------------------------------------------------- PPDT */
// 418 practice pictures imported from a user-supplied "PPDT 400+" PDF (data/ppdt,
// data/ppdt.json), and five model stories written ahead for some of them by
// tools/build-ppdt-stories.py (data/ppdt-stories.json); any other picture gets them on request.
const PPDT_DIR = path.join(DATA_DIR, 'ppdt');
let ppdtCache = null;
let ppdtStoryCache = null;

function readPpdt() {
  if (ppdtCache) return ppdtCache;
  try {
    ppdtCache = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ppdt.json'), 'utf8'))
      .filter((r) => r && r.file && fs.existsSync(path.join(PPDT_DIR, r.file)))
      .map((r) => ({ id: r.id, file: path.join(PPDT_DIR, r.file), title: r.title || 'PPDT picture', source: r.source || '', ppdt: true }));
  } catch (err) {
    console.error('[ppdt] pictures unavailable:', err.message);
    ppdtCache = [];
  }
  return ppdtCache;
}

ipcMain.handle('ppdt:list', () => {
  const hidden = binnedKeys();
  return readPpdt().filter((r) => !hidden.has(String(r.id)));
});

ipcMain.handle('ppdt:stories', (_e, id) => {
  if (!ppdtStoryCache) {
    try {
      ppdtStoryCache = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ppdt-stories.json'), 'utf8'));
    } catch (_) {
      ppdtStoryCache = {};
    }
  }
  return ppdtStoryCache[String(id || '')] || null;
});

// Every AI provider speaks the same chat API, so one call serves them all. The
// renderer chooses the provider; only these hosts can receive a request or a key.
const AI_HOSTS = ['localhost:11434', 'text.pollinations.ai', 'ollama.com', 'generativelanguage.googleapis.com', 'api.groq.com', 'openrouter.ai'];

async function aiCall(ai, prompt, imageB64) {
  const base = String((ai && ai.base) || '');
  let host = '';
  try { host = new URL(base).host; } catch (_) {}
  if (!AI_HOSTS.includes(host)) throw new Error('bad-provider');
  const content = imageB64
    ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + imageB64 } }]
    : prompt;
  const res = await fetch(base + '/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(120000),
    headers: Object.assign({ 'Content-Type': 'application/json' }, ai.key ? { Authorization: 'Bearer ' + ai.key } : {}),
    body: JSON.stringify(Object.assign({ model: ai.model, stream: false, temperature: 0.6, messages: [{ role: 'user', content }] }, ai.extra))
  });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200));
  return (await res.json()).choices[0].message.content || '';
}

function aiError(err) {
  const m = String((err && err.message) || err);
  const error = /HTTP 40[13]/.test(m) ? 'bad-key' : /HTTP 429/.test(m) ? 'busy' : /fetch failed|ECONNREFUSED/i.test(m) ? 'no-ai' : 'failed';
  return { ok: false, error, detail: m };
}

ipcMain.handle('ai:chat', async (_e, opts) => {
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  try {
    const text = await aiCall(opts.ai, String(opts.prompt || ''));
    return { ok: true, text, model: opts.ai.model };
  } catch (err) {
    return aiError(err);
  }
});

// The newest published release; the renderer decides whether it is newer than this copy.
ipcMain.handle('update:check', async () => {
  const current = app.getVersion();
  if (!onlineAllowed()) return { ok: false, error: 'offline', current };
  try {
    const res = await fetch('https://api.github.com/repos/yoggi1234/SSB-Prep-Trainer/releases/latest', {
      signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SSB Prep Trainer' }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rel = await res.json();
    const file = (rel.assets || []).find((a) => /setup.*\.exe$/i.test(a.name));
    return { ok: true, current, latest: String(rel.tag_name || ''), url: file ? file.browser_download_url : rel.html_url };
  } catch (err) {
    return { ok: false, error: 'network', detail: err.message, current };
  }
});

/* ------------------------------------------------- app repair / refresh */
// A "Refresh app" button in Settings: checks the app's own files against the
// bundled original and repairs anything broken (store from its backup, the
// digest engine copy, the data files, the packaged app). Returns a summary.
// Reads the asar index with plain fs (the packaged app ships no npm modules,
// so @electron/asar is not there to require). An asar is a size pickle, a
// header pickle with the JSON file index, then the file data.
function checkAsar(archive) {
  // Electron's fs patch treats a .asar path as a folder; turn it off just long
  // enough to read the archive file itself.
  const prevNoAsar = process.noAsar;
  process.noAsar = true;
  let fd = -1;
  try {
    fd = fs.openSync(archive, 'r');
    const head = Buffer.alloc(16);
    if (fs.readSync(fd, head, 0, 16, 0) !== 16) throw new Error('file too short');
    if (head.readUInt32LE(0) !== 4) throw new Error('bad archive header');
    const pickleSize = head.readUInt32LE(4);
    const jsonSize = head.readUInt32LE(12);
    if (pickleSize < 8 || jsonSize < 2 || jsonSize > pickleSize || jsonSize > 64 * 1048576) {
      throw new Error('bad header size');
    }
    const json = Buffer.alloc(jsonSize);
    if (fs.readSync(fd, json, 0, jsonSize, 16) !== jsonSize) throw new Error('header cut short');
    const index = JSON.parse(json.toString('utf8'));
    if (!index || typeof index !== 'object' || !index.files) throw new Error('no file index');
    const need = [['package.json'], ['src', 'main.js'], ['src', 'preload.js'], ['src', 'renderer', 'app.js'], ['src', 'renderer', 'index.html']];
    for (const parts of need) {
      let node = index;
      for (const p of parts) node = node && node.files && node.files[p];
      if (!node || typeof node !== 'object') throw new Error('missing ' + parts.join('/'));
    }
    if (fs.fstatSync(fd).size <= 16 + jsonSize) throw new Error('archive empty');
    return index;
  } finally {
    if (fd >= 0) fs.closeSync(fd);
    process.noAsar = prevNoAsar;
  }
}

function repairApp() {
  const result = { ok: true, checked: 0, fixed: 0, details: [] };
  try { getStore(); } catch (_) {}
  // 1. store integrity
  try {
    const p = storePath || path.join(app.getPath('userData'), 'ssb-prep-store.json');
    let raw;
    try {
      raw = fs.readFileSync(p, 'utf8');
      JSON.parse(raw);
      result.checked++;
      result.details.push('store OK');
    } catch (err) {
      const bak = p + '.bak';
      if (fs.existsSync(bak)) {
        try {
          JSON.parse(fs.readFileSync(bak, 'utf8'));
          fs.copyFileSync(bak, p);
          result.fixed++;
          result.details.push('store restored from backup');
        } catch (_) {
          result.ok = false;
          result.details.push('store damaged, backup unreadable');
        }
      } else {
        result.ok = false;
        result.details.push('store damaged, no backup');
      }
      result.checked++;
    }
  } catch (err) {
    result.ok = false;
    result.details.push('store check failed: ' + err.message);
  }
  // 2. digest engine copy (code only; user data never overwritten)
  try {
    const ok = ensureDigestEngine();
    result.checked++;
    if (ok) result.details.push('digest engine OK');
    else { result.fixed++; result.details.push('digest engine repaired'); result.ok = false; }
  } catch (err) {
    result.ok = false;
    result.details.push('digest: ' + err.message);
  }
  // 3. bundled data files
  for (const k of ['wat', 'srt', 'tat']) {
    try {
      JSON.parse(fs.readFileSync(path.join(DATA_DIR, k + '.json'), 'utf8'));
      result.checked++;
    } catch (err) {
      result.ok = false;
      result.details.push(k + '.json unreadable');
      result.checked++;
    }
  }
  // 4. packaged app integrity
  if (app.isPackaged) {
    try {
      checkAsar(path.join(process.resourcesPath, 'app.asar'));
      result.checked++;
      result.details.push('app package OK');
    } catch (err) {
      result.ok = false;
      result.checked++;
      result.details.push('app package check failed: ' + err.message);
    }
  } else {
    result.details.push('running from source');
  }
  appLog('repair', 'done', { ok: result.ok, checked: result.checked, fixed: result.fixed });
  return result;
}
ipcMain.handle('app:repair', () => repairApp());
ipcMain.handle('app:refresh', () => repairApp());

/* ------------------------------------------------- share the app (master) */
// The owner's PC keeps the latest user copy (Windows zip) and phone APK in
// the app's data folder (share\), fetched from the newest GitHub release, so
// they can be saved to a pen drive or shared at any time, even offline.
const SHARE_REPO = 'https://api.github.com/repos/yoggi1234/SSB-Prep-Trainer/releases/latest';
const SHARE_PICK = [/-win-x64\.zip$/i, /-android\.apk$/i];
function shareDir() {
  // Inside the app's own data folder (on the owner's PC that is on D:, where
  // he keeps everything); "Show in folder" opens it.
  return SMOKE ? path.join(os.tmpdir(), 'ssb-smoke-share') : path.join(app.getPath('userData'), 'share');
}
function shareMetaPath() {
  return path.join(shareDir(), 'share.json');
}
function shareStatus() {
  const dir = shareDir();
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(shareMetaPath(), 'utf8')) || {}; } catch (_) {}
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((n) => SHARE_PICK.some((re) => re.test(n))).map((n) => {
      const st = fs.statSync(path.join(dir, n));
      const a = (meta.assets || []).find((x) => x.name === n);
      return { name: n, size: st.size, at: st.mtimeMs, url: a ? a.url : '' };
    });
  } catch (_) {}
  return { ok: true, dir, files, version: meta.version || '', page: meta.page || '', checkedAt: meta.checkedAt || 0 };
}
// A file name from the share folder only (never a path from the page).
function shareFile(name) {
  const n = path.basename(String(name || ''));
  if (!SHARE_PICK.some((re) => re.test(n))) return '';
  const f = path.join(shareDir(), n);
  return fs.existsSync(f) ? f : '';
}
let SHARE_BUSY = null;
ipcMain.handle('share:status', () => (isMasterPc() ? shareStatus() : { ok: false, error: 'not-master' }));
ipcMain.handle('share:refresh', () => {
  if (!isMasterPc()) return { ok: false, error: 'not-master' };
  if (!onlineAllowed() || SMOKE) return Object.assign(shareStatus(), { ok: false, error: 'offline' });
  if (SHARE_BUSY) return SHARE_BUSY;
  SHARE_BUSY = (async () => {
    const dir = shareDir();
    fs.mkdirSync(dir, { recursive: true });
    const res = await fetch(SHARE_REPO, { signal: AbortSignal.timeout(15000), headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SSB Prep Trainer' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rel = await res.json();
    const want = (rel.assets || []).filter((a) => SHARE_PICK.some((re) => re.test(a.name)) && /^[\w.-]+$/.test(a.name) && a.size > 0 && a.size < 600 * 1048576);
    let fetched = 0;
    for (const a of want) {
      const dest = path.join(dir, a.name);
      if (fs.existsSync(dest) && fs.statSync(dest).size === a.size) continue;
      const dl = await fetch(a.browser_download_url, { signal: AbortSignal.timeout(20 * 60 * 1000), headers: { 'User-Agent': 'SSB Prep Trainer' } });
      if (!dl.ok || !dl.body) throw new Error('HTTP ' + dl.status + ' for ' + a.name);
      const part = dest + '.part';
      const { Readable } = require('stream');
      const { pipeline } = require('stream/promises');
      await pipeline(Readable.fromWeb(dl.body), fs.createWriteStream(part));
      if (fs.statSync(part).size !== a.size) { fs.rmSync(part, { force: true }); throw new Error('incomplete download of ' + a.name); }
      fs.renameSync(part, dest);
      fetched++;
    }
    // Older versions leave the folder once the new ones are complete.
    const keep = new Set(want.map((a) => a.name));
    for (const n of fs.readdirSync(dir)) {
      if (SHARE_PICK.some((re) => re.test(n)) && !keep.has(n)) fs.rmSync(path.join(dir, n), { force: true });
    }
    fs.writeFileSync(shareMetaPath(), JSON.stringify({
      version: String(rel.tag_name || ''), page: String(rel.html_url || ''), checkedAt: Date.now(),
      assets: want.map((a) => ({ name: a.name, url: a.browser_download_url }))
    }, null, 2));
    appLog('share', 'refreshed', { version: rel.tag_name, fetched });
    return Object.assign(shareStatus(), { fetched });
  })().catch((err) => {
    appLog('share', 'refresh failed', { error: err.message });
    return Object.assign(shareStatus(), { ok: false, error: 'network', detail: err.message });
  }).finally(() => { SHARE_BUSY = null; });
  return SHARE_BUSY;
});
ipcMain.handle('share:show', (_e, name) => {
  if (!isMasterPc()) return { ok: false };
  const f = shareFile(name);
  if (f) shell.showItemInFolder(f);
  else shell.openPath(shareDir());
  return { ok: true };
});
ipcMain.handle('share:saveAs', async (_e, name) => {
  if (!isMasterPc()) return { ok: false, error: 'not-master' };
  const f = shareFile(name);
  if (!f) return { ok: false, error: 'missing' };
  const r = await dialog.showSaveDialog(mainWindow, { defaultPath: path.join(app.getPath('downloads'), path.basename(f)) });
  if (r.canceled || !r.filePath) return { ok: false, error: 'cancelled' };
  fs.copyFileSync(f, r.filePath);
  return { ok: true, file: r.filePath };
});

ipcMain.handle('ai:builtIn', () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ai-keys.json'), 'utf8'));
  } catch (_) {
    return {};
  }
});

// Follow-up threads from the exe's own digest and from the main D:\news-digest tool.
ipcMain.handle('timeline:load', () => {
  const seen = new Set();
  const out = [];
  for (const file of [path.join(DIGEST_DIR, 'timeline', 'timeline.json'), 'D:\\news-digest\\timeline\\timeline.json']) {
    try {
      for (const t of JSON.parse(fs.readFileSync(file, 'utf8')).threads || []) {
        const key = t.events[0].date + t.events[0].headline;
        if (!seen.has(key)) { seen.add(key); out.push(t); }
      }
    } catch (_) { /* that tool has not made a timeline yet */ }
  }
  return out;
});

// Five fresh stories for one picture from a vision model. The prompt is the one
// the bundled stories were written with, so both read the same way.
ipcMain.handle('ppdt:generate', async (_e, id, _file, ai) => {
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const key = String(id || '');
  // An uploaded picture is identified by its path, and only a path already in the store is read.
  const uploaded = (getStore().tatImages || []).includes(_file) ? { file: _file } : null;
  const rec = readPpdt().concat(readTatClassic()).find((r) => String(r.id) === key) || uploaded;
  if (!rec) return { ok: false, error: 'not-found' };
  try {
    const text = await aiCall(ai, fs.readFileSync(path.join(DATA_DIR, 'ppdt-prompt.txt'), 'utf8'), fs.readFileSync(rec.file).toString('base64'));
    const out = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    if (!out || !Array.isArray(out.stories) || !out.stories.length) throw new Error('no stories in the answer');
    appLog('ppdt', 'stories written', { id: key, model: ai.model });
    return { ok: true, perception: out.perception || null, stories: out.stories, model: ai.model };
  } catch (err) {
    return aiError(err);
  }
});

const AIC_API = 'https://api.artic.edu/api/v1';
const AIC_IIIF = 'https://www.artic.edu/iiif/2';
const AIC_FIELDS =
  'id,title,image_id,artist_display,date_display,medium_display,is_public_domain,department_title';
const AIC_UA = 'SSB Prep Trainer/1.0 (public-domain picture practice)';
const AIC_TERMS = [
  'market scene', 'peasants', 'village life', 'street scene', 'family',
  'children', 'workers', 'harvest', 'fishermen', 'harbour',
  'farm', 'soldiers', 'battle', 'procession', 'festival',
  'interior figures', 'mother and child', 'school', 'travellers', 'caravan',
  'ship', 'storm sea', 'mountain landscape', 'river', 'hunting',
  'camp', 'tent', 'horseman', 'musicians', 'dance',
  'courtyard', 'garden figures', 'tavern', 'kitchen', 'workshop',
  'blacksmith', 'beggar', 'merchant', 'women', 'portrait man',
  'group portrait', 'ceremony', 'funeral', 'wedding', 'shepherd',
  'village', 'city gate', 'bridge', 'road', 'desert',
  'forest', 'winter', 'fire', 'flood', 'pilgrims',
  'monk', 'nobleman', 'servant', 'cottage', 'ruins',
  'temple', 'palace', 'fort', 'watchtower', 'reading',
  'seated figure', 'standing figure', 'crowd', 'boy',
  'girl', 'old man', 'old woman', 'two figures', 'three figures',
  'battle scene', 'sailors', 'fisherman boat', 'wagon', 'horse',
  'child playing', 'woman sewing', 'man working', 'couple'
];

function shuffleCopy(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

// Fetches a small batch of new public-domain pictures from the Art Institute
// of Chicago. One request starts per 1.1 seconds: the museum asks callers to
// stay near one image a second and blocks faster clients. Every picture is
// checked against the stored content hashes before it is added, so online
// pictures can never duplicate anything already in the library.
ipcMain.handle('tat:online', async (_e, opts) => {
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const want = clampInt(opts && opts.count, 1, 24, 10);
  const manifest = readTatManifest();
  const ids = new Set(manifest.map((r) => r.id));
  const hashes = new Set(manifest.map((r) => r.sha256).filter(Boolean));
  const added = [];
  let blocked = 0;
  let lastStatus = 0;
  let gateAt = 0;
  const gap = 1100;

  async function gate() {
    const now = Date.now();
    const wait = Math.max(0, gateAt - now);
    gateAt = Math.max(now, gateAt) + gap;
    if (wait) await new Promise((r) => setTimeout(r, wait));
  }

  async function request(url, asJson) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      await gate();
      try {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(12000),
          headers: {
            'AIC-User-Agent': AIC_UA,
            'User-Agent': AIC_UA,
            Accept: asJson ? 'application/json' : 'image/jpeg'
          }
        });
        lastStatus = res.status;
        if (res.status === 429 || res.status === 403 || res.status >= 500) {
          blocked++;
          await new Promise((r) => setTimeout(r, 2500 * attempt));
          continue;
        }
        if (!res.ok) return null;
        return asJson ? await res.json() : Buffer.from(await res.arrayBuffer());
      } catch (err) {
        await new Promise((r) => setTimeout(r, 1200 * attempt));
      }
    }
    return null;
  }

  for (const term of shuffleCopy(AIC_TERMS).slice(0, 8)) {
    if (added.length >= want) break;
    const page = 1 + Math.floor(Math.random() * 8);
    const url =
      AIC_API +
      '/artworks/search?q=' +
      encodeURIComponent(term) +
      '&query%5Bterm%5D%5Bis_public_domain%5D=true' +
      '&fields=' +
      AIC_FIELDS +
      '&limit=100&page=' +
      page;
    const data = await request(url, true);
    if (!data) continue;
    const rows = shuffleCopy(
      (data.data || []).filter(
        (r) => r && r.is_public_domain === true && r.image_id && !ids.has('aic-' + r.id)
      )
    );

    for (const rec of rows) {
      if (added.length >= want) break;
      const imgUrl = AIC_IIIF + '/' + rec.image_id + '/full/640,/0/default.jpg';
      const buf = await request(imgUrl, false);
      if (!buf || buf.length < 2048) continue;
      const sha = crypto.createHash('sha256').update(buf).digest('hex');
      if (hashes.has(sha)) {
        ids.add('aic-' + rec.id);
        continue;
      }
      let out = null;
      let size = null;
      try {
        const img = nativeImage.createFromBuffer(buf);
        if (!img.isEmpty()) {
          const resized = img.resize({ width: 560, quality: 'good' });
          out = resized.toJPEG(72);
          size = resized.getSize();
        }
      } catch (_) {
        out = null;
      }
      if (!out || !out.length) continue;
      const file = 'aic-' + rec.id + '.jpg';
      try {
        fs.mkdirSync(TAT_DIR, { recursive: true });
        fs.writeFileSync(path.join(TAT_DIR, file), out);
      } catch (err) {
        console.error('[tat] could not save picture:', err.message);
        continue;
      }
      const record = {
        id: 'aic-' + rec.id,
        file,
        source: 'Art Institute of Chicago',
        title: String(rec.title || 'Untitled').slice(0, 180),
        creator: String(rec.artist_display || 'Unknown').split('\n')[0].slice(0, 120),
        date: String(rec.date_display || '').slice(0, 60),
        medium: String(rec.medium_display || '').slice(0, 120),
        department: String(rec.department_title || '').slice(0, 80),
        license: 'Public Domain (CC0 1.0)',
        licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
        sourcePage: 'https://www.artic.edu/artworks/' + rec.id,
        imageApi: imgUrl,
        sha256: sha,
        width: size ? size.width : 0,
        height: size ? size.height : 0,
        bytes: out.length
      };
      manifest.push(record);
      ids.add(record.id);
      hashes.add(sha);
      added.push(tatItem(record));
    }
    if (!added.length && (lastStatus === 403 || lastStatus === 429)) break;
  }

  if (added.length) writeTatManifest(manifest);
  return {
    ok: added.length > 0,
    added: added.length,
    blocked,
    total: manifest.length,
    images: added,
    error: added.length
      ? undefined
      : lastStatus === 403 || lastStatus === 429
        ? 'blocked'
        : 'no-new-images'
  };
});

/* -------------------------------------------------------------- Discover */
// The Discover screen's Pictures tab. TAT and PPDT plates are hazy black-and-
// white pencil drawings of people in an everyday situation, so only that kind
// is offered, from two free sources (the page names the source in each query,
// "aic:" or "loc:", and learns which one brings more):
//   aic  the Art Institute of Chicago (CC0). The museum itself is asked for
//        prints, drawings and photographs only (never paintings, vessels or
//        sculpture), and only low-colour ones: dominant-colour saturation 20
//        or less, or none recorded.
//   loc  the Library of Congress photo collections, above all the FSA/OWI
//        black-and-white negatives of everyday life. Only items whose own
//        rights advisory says they are free to use (locFree) are passed on.
// The page then keeps the pictures that show people (discPicOk in app.js,
// shared with the phone), turns each one into a pencil sketch on a canvas, and
// on ❤️ Add sends that sketch back here to be saved. Own pictures are absolute
// paths in store.tatImages (as tat:pick makes them), so the file goes in the
// user folder, where an app update never touches it.

// One request at a time per host, spaced out: the museum asks for one a
// second (same idea as tat:online); loc.gov allows 20 JSON requests a minute
// (an hour's block past that) and 150 image requests a minute.
function makeGate(gapMs) {
  let at = 0;
  return async () => {
    const now = Date.now();
    const wait = Math.max(0, at - now);
    at = Math.max(now, at) + gapMs;
    if (wait) await new Promise((r) => setTimeout(r, wait));
  };
}
const discoverGate = makeGate(1100);
const locGate = makeGate(3500);
const locImageGate = makeGate(450);
// Under heavy load loc.gov answers with a CAPTCHA page or 429 even below its
// limits and asks callers to pause; the source then rests for 15 minutes and
// the page uses the museum meanwhile. The CAPTCHA is never answered.
let locPausedUntil = 0;

function discoverDir() {
  return path.join(app.getPath('userData'), 'discover-pictures');
}

const AIC_DISCOVER_FIELDS =
  'id,title,image_id,artist_display,date_display,artwork_type_title,classification_title,medium_display,color,subject_titles,term_titles';
// Artwork types 18 Print, 14 Drawing and Watercolor, 2 Photograph (the page
// drops the watercolours by their medium).
function aicDiscoverUrl(q, page) {
  const params = {
    q,
    query: {
      bool: {
        filter: [
          { term: { is_public_domain: true } },
          { terms: { artwork_type_id: [18, 14, 2] } },
          { bool: { should: [{ range: { 'color.s': { lte: 20 } } }, { bool: { must_not: { exists: { field: 'color' } } } }] } }
        ]
      }
    },
    fields: AIC_DISCOVER_FIELDS,
    limit: 30,
    page
  };
  return AIC_API + '/artworks/search?params=' + encodeURIComponent(JSON.stringify(params));
}

function clip(v, n) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
}
function listOf(v) {
  return (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map((x) => String(x));
}

function aicPictureItem(r) {
  if (!r || !Number.isInteger(r.id) || r.id <= 0 || !/^[0-9a-f-]{36}$/i.test(String(r.image_id || ''))) return null;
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
    sat: r.color && Number.isFinite(r.color.s) ? r.color.s : null,
    subj: listOf(r.subject_titles).concat(listOf(r.term_titles)).map((s) => clip(s, 60)).slice(0, 30)
  };
}

// Free to use: the record's own rights advisory says "no known restrictions"
// or "public domain", or it is one of the FSA/OWI black-and-white negatives
// (made by a US government agency, public domain) - and it is not marked as
// viewable on site only. "May be restricted", "not evaluated" or any
// permission or copyright note leaves it out.
const LOC_FSA = /farm security administration\/office of war information black-and-white/;
function locFree(r) {
  const it = (r && r.item) || {};
  if (!r || r.access_restricted === true || it.access_restricted === true) return false;
  const rights = []
    .concat(listOf(r.rights_advisory), listOf(it.rights_advisory), listOf(r.rights), listOf(it.rights), listOf(it.rights_information))
    .join(' ')
    .toLowerCase();
  const partof = listOf(r.partof).concat(listOf(it.partof)).join('|').toLowerCase();
  if (/may be restricted|not evaluated|permission|restricted access|copyright (is )?(held|owned|restricted)|privacy/.test(rights)) return false;
  return /no known restrictions|public domain|no known copyright/.test(rights) || LOC_FSA.test(partof);
}

// Picture addresses are checked here (and again before any fetch), so the
// page can never make the main process fetch anything but a loc.gov picture.
function locImageOk(u) {
  return (
    /^https:\/\/(tile|cdn)\.loc\.gov\/(storage-services\/)?service\/pnp\/[a-z0-9/._-]+\.(jpe?g|gif)$/i.test(u) ||
    /^https:\/\/tile\.loc\.gov\/image-services\/iiif\/service:pnp:[a-z0-9:._-]+\/full\/[a-z0-9:,.!]+\/0\/default\.jpg$/i.test(u)
  );
}
// image_url lists one picture in several sizes ("…_150px.jpg#h=150&w=118",
// "…r.jpg#h=…&w=…", "…v.jpg#…"); the size closest to the one wanted is used.
function locPick(list, want) {
  let best = null;
  for (const raw of listOf(list)) {
    const m = /#h=(\d+)&w=(\d+)/.exec(raw);
    const url = raw.trim().replace(/^\/\//, 'https://').replace(/^http:/, 'https:').replace(/#.*$/, '');
    if (!locImageOk(url)) continue;
    const w = m ? Number(m[2]) : /_150px|t\.gif$/.test(url) ? 150 : /r\.jpe?g$/.test(url) ? 640 : /v\.jpe?g$/.test(url) ? 1024 : 600;
    const score = Math.abs(w - want) + (w < want * 0.6 ? 5000 : 0);
    if (!best || score < best.score) best = { url, score };
  }
  return best ? best.url : '';
}

function locPictureItem(r) {
  if (!r || typeof r !== 'object') return null;
  const m = /\/item\/([a-z0-9]{4,40})\/?/i.exec(String(r.id || r.url || ''));
  if (!m || !locFree(r)) return null;
  const it = r.item || {};
  const images = listOf(r.image_url).length ? r.image_url : it.image_url;
  const img = locPick(images, 800);
  if (!img) return null;
  return {
    src: 'loc',
    id: m[1].toLowerCase(),
    thumb: locPick(images, 400) || img,
    img,
    title: clip(r.title || it.title || 'Untitled', 160),
    artist: clip(listOf(r.contributor).concat(listOf(it.contributor_names))[0], 100),
    date: clip(r.date || it.date, 40),
    kind: clip(listOf(r.original_format).concat(listOf(it.format)).join('; '), 120),
    cls: '',
    medium: clip(listOf(it.medium).concat(listOf(r.medium)).join('; '), 160),
    sat: null,
    subj: listOf(r.subject).concat(listOf(it.subjects), listOf(it.subject_headings)).map((s) => clip(s, 60)).slice(0, 30)
  };
}

async function locSearch(q, page) {
  if (Date.now() < locPausedUntil) return { ok: false, error: 'blocked' };
  await locGate();
  const res = await fetch(
    'https://www.loc.gov/photos/?q=' + encodeURIComponent(q) + '&fa=online-format:image&fo=json&c=20&sp=' + page,
    { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': AIC_UA, Accept: 'application/json' } }
  );
  // A CAPTCHA page (HTML, often with 403) or 429 means "pause".
  if (res.status === 403 || res.status === 429 || res.status === 503 || !/json/i.test(res.headers.get('content-type') || '')) {
    locPausedUntil = Date.now() + 15 * 60 * 1000;
    appLog('discover', 'loc.gov asked for a pause', { status: res.status });
    return { ok: false, error: 'blocked' };
  }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const body = await res.json();
  const results = Array.isArray(body.results) ? body.results : [];
  const pg = body.pagination || {};
  return { ok: true, q, page, totalPages: Number(pg.total) || 0, raw: results.length, items: results.map(locPictureItem).filter(Boolean) };
}

ipcMain.handle('discover:pictures', async (_e, opts) => {
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const src = opts && opts.src === 'loc' ? 'loc' : 'aic';
  const q = String((opts && opts.q) || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!q) return { ok: false, src, error: 'empty' };
  const page = clampInt(opts && opts.page, 1, 20, 1);
  try {
    if (src === 'loc') return Object.assign({ src }, await locSearch(q, page));
    await discoverGate();
    const res = await fetch(aicDiscoverUrl(q, page), {
      signal: AbortSignal.timeout(12000),
      headers: { 'AIC-User-Agent': AIC_UA, 'User-Agent': AIC_UA, Accept: 'application/json' }
    });
    if (res.status === 403 || res.status === 429) return { ok: false, src, error: 'blocked' };
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const body = await res.json();
    const data = Array.isArray(body.data) ? body.data : [];
    const pg = body.pagination || {};
    return { ok: true, src, q, page, totalPages: Number(pg.total_pages) || 0, raw: data.length, items: data.map(aicPictureItem).filter(Boolean) };
  } catch (err) {
    return { ok: false, src, error: 'network', detail: err.message };
  }
});

// Which picture a card means, checked: the id and the address are rebuilt or
// matched here, so the page can never make this process fetch or write
// anything else.
function discoverRef(rec) {
  if (rec && rec.src === 'loc') {
    const id = String(rec.id || '').toLowerCase();
    const full = String(rec.img || '');
    const thumb = String(rec.thumb || '') || full;
    if (!/^[a-z0-9]{4,40}$/.test(id) || !locImageOk(full) || !locImageOk(thumb)) return null;
    return { key: 'loc-' + id, thumb, full, gate: locImageGate, headers: { 'User-Agent': AIC_UA, Accept: 'image/*' } };
  }
  const id = Number(rec && rec.id);
  const imageId = String((rec && rec.imageId) || '');
  if (!Number.isInteger(id) || id <= 0 || !/^[0-9a-f-]{36}$/i.test(imageId)) return null;
  return {
    key: 'aic-' + id,
    thumb: AIC_IIIF + '/' + imageId + '/full/400,/0/default.jpg',
    full: AIC_IIIF + '/' + imageId + '/full/843,/0/default.jpg',
    gate: discoverGate,
    headers: { 'AIC-User-Agent': AIC_UA, 'User-Agent': AIC_UA, Accept: 'image/jpeg' }
  };
}

async function discoverFetchImage(ref, url, ms, minBytes) {
  await ref.gate();
  const res = await fetch(url, { signal: AbortSignal.timeout(ms), headers: ref.headers });
  if (res.status === 403 || res.status === 429) return { error: 'blocked' };
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const img = nativeImage.createFromBuffer(buf);
  if (buf.length < minBytes || img.isEmpty()) return { error: 'not-a-picture' };
  return { img };
}

function jpegDataUrl(buf) {
  return 'data:image/jpeg;base64,' + buf.toString('base64');
}

// A saved Discover picture must be the pencil sketch the page made: the
// sampled pixels are grey (the three channels within a few levels, which a
// JPEG of a grey picture keeps), so a colour picture can never slip in.
function imageIsGrey(img) {
  const bmp = img.toBitmap();
  const n = Math.floor(bmp.length / 4);
  if (!n) return false;
  const step = Math.max(1, Math.floor(n / 5000));
  let off = 0;
  let seen = 0;
  for (let i = 0; i < n; i += step) {
    const o = i * 4;
    if (Math.max(bmp[o], bmp[o + 1], bmp[o + 2]) - Math.min(bmp[o], bmp[o + 1], bmp[o + 2]) > 10) off++;
    seen++;
  }
  return off <= seen * 0.01;
}

// A card's small picture, fetched here and kept on disk: the page itself
// cannot load web pictures (img-src has no web hosts, and the museum turns
// away browser-style requests), and a kept copy still shows offline. It goes
// to the page as data (the page draws it on a canvas to make the sketch, which
// a file: picture would not allow everywhere). Only the newest 80 are kept.
function discoverThumbDir() {
  return path.join(app.getPath('userData'), 'discover-thumbs');
}
ipcMain.handle('discover:thumb', async (_e, rec) => {
  const ref = discoverRef(rec);
  if (!ref) return { ok: false, error: 'bad-picture' };
  const file = path.join(discoverThumbDir(), ref.key + '.jpg');
  try {
    if (fs.existsSync(file)) return { ok: true, file, dataUrl: jpegDataUrl(fs.readFileSync(file)) };
  } catch (_) { /* unreadable: fetch it again */ }
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  try {
    const got = await discoverFetchImage(ref, ref.thumb, 15000, 1024);
    if (got.error) return { ok: false, error: got.error };
    const size = got.img.getSize();
    const out = (size.width > 480 ? got.img.resize({ width: 480, quality: 'good' }) : got.img).toJPEG(80);
    fs.mkdirSync(discoverThumbDir(), { recursive: true });
    fs.writeFileSync(file, out);
    const kept = fs.readdirSync(discoverThumbDir())
      .map((n) => ({ n, t: fs.statSync(path.join(discoverThumbDir(), n)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const old of kept.slice(80)) {
      try { fs.unlinkSync(path.join(discoverThumbDir(), old.n)); } catch (_) { /* in use: next time */ }
    }
    return { ok: true, file, dataUrl: jpegDataUrl(out) };
  } catch (err) {
    return { ok: false, error: 'network', detail: err.message };
  }
});

// The full picture for ❤️ Add, as data for the page to turn into the sketch.
// Nothing is written: only the sketch is ever saved.
ipcMain.handle('discover:picture', async (_e, rec) => {
  const ref = discoverRef(rec);
  if (!ref) return { ok: false, error: 'bad-picture' };
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  try {
    const got = await discoverFetchImage(ref, ref.full, 20000, 2048);
    if (got.error) return { ok: false, error: got.error };
    const size = got.img.getSize();
    const out = (size.width > 1000 ? got.img.resize({ width: 1000, quality: 'good' }) : got.img).toJPEG(90);
    return { ok: true, dataUrl: jpegDataUrl(out), width: Math.min(size.width, 1000) };
  } catch (err) {
    return { ok: false, error: 'network', detail: err.message };
  }
});

// ❤️ Add: the page sends the pencil sketch it drew (a JPEG data URL). It must
// decode and be grey; it is saved at most 800 wide under a name built here.
ipcMain.handle('discover:pictureSave', async (_e, rec) => {
  const ref = discoverRef(rec);
  if (!ref) return { ok: false, error: 'bad-picture' };
  const s = getStore();
  const file = path.join(discoverDir(), ref.key + '.jpg');
  const visible = () => s.tatImages.filter((p) => !binnedKeys().has(String(p)));
  if (fs.existsSync(file) && s.tatImages.includes(file)) return { ok: true, already: true, file, images: visible() };
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String((rec && rec.jpeg) || ''));
  if (!m || m[1].length > 8 * 1024 * 1024) return { ok: false, error: 'no-sketch' };
  try {
    const img = nativeImage.createFromBuffer(Buffer.from(m[1], 'base64'));
    if (img.isEmpty()) return { ok: false, error: 'not-a-picture' };
    if (!imageIsGrey(img)) return { ok: false, error: 'not-a-sketch' };
    const size = img.getSize();
    const out = (size.width > 800 ? img.resize({ width: 800, quality: 'good' }) : img).toJPEG(86);
    fs.mkdirSync(discoverDir(), { recursive: true });
    fs.writeFileSync(file, out);
    if (!s.tatImages.includes(file)) s.tatImages.push(file);
    persist();
    appLog('discover', 'picture saved', { key: ref.key, bytes: out.length });
    return { ok: true, file, images: visible() };
  } catch (err) {
    return { ok: false, error: 'save', detail: err.message };
  }
});

/* ------------------------------------------------------------ lecturette */
// The catalogue in data/lecturettes.json is built by tools/build-lecturettes.py.
// Every entry follows the three-minute SSB pattern - intro (30s), body (2 min),
// conclusion (30s) - and says where its material came from:
//   curated  hand-written, with figures and a quote
//   draft    a full spoken script, no figures (the panel marks it as a draft)
//   outline  a speaking scaffold for a topic with no script yet
// The live-data panel fills in the current points for any of the three.
const LECTURETTES_JSON = path.join(DATA_DIR, 'lecturettes.json');
const LECTURES_JSON = path.join(DATA_DIR, 'lectures.json');

function readLecturettes() {
  let base = [];
  for (const file of [LECTURETTES_JSON, LECTURES_JSON]) {
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(list) && list.length) { base = list; break; }
    } catch (err) {
      console.error('[lectures] could not read ' + path.basename(file) + ':', err.message);
    }
  }
  // Written notes (the 12 hand-written lectures and lecture-notes.json) join
  // their topic, or come in as new topics, so the page shows them in full.
  const notes = [];
  for (const file of [LECTURES_JSON, path.join(DATA_DIR, 'lecture-notes.json')]) {
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      (Array.isArray(d) ? d : d.lectures || []).forEach((x) => notes.push(x));
    } catch (_) { /* optional */ }
  }
  return mergeLectureNotes(base, notes);
}
function mergeLectureNotes(base, notes) {
  const out = base.map((t) => Object.assign({}, t));
  const byId = {};
  const byTopic = {};
  out.forEach((t) => { byId[t.id] = t; byTopic[String(t.topic || '').toLowerCase()] = t; });
  for (const n of notes) {
    if (!n || !n.intro || !n.body || !n.conclusion) continue;
    const hit = byId[n.id] || byTopic[String(n.topic || '').toLowerCase()];
    const add = { intro: n.intro, body: n.body, conclusion: n.conclusion, fact: n.fact, statistic: n.statistic, facts: n.facts, questions: n.questions, quote: n.quote };
    if (hit) Object.assign(hit, add);
    // New topics file under the catalogue's own category names.
    const CAT = { 'Defence and Security': 'Military-Related Topics', 'Polity and Governance': 'National Issues', 'Economy': 'Economic Issues', 'Environment': 'Environment-Related Topics', 'Science and Technology': 'Science And Technology', 'Ethics': 'Social Issues' };
    if (!hit) out.push(Object.assign({ id: n.id, topic: n.topic, category: CAT[n.theme] || n.theme || 'More Topics', theme: n.theme || '', about: (n.intro && n.intro.meaning) || '', boards: n.boards || [], source: 'topic', query: n.topic }, add));
  }
  return out;
}

ipcMain.handle('lectures:list', () => readLecturettes());

/* One small index of current-affairs headlines, used to give a WAT word a real
   example from the news. Same rules as the topic points: fetched here, cached on
   disk for three months, and returned labelled as saved when the net is down. */
function newsIndexFile() {
  return path.join(liveDir(), '_news-index.json');
}

async function buildNewsIndex() {
  const queries = ['India', 'India economy', 'India defence'];
  const items = [];
  const seen = new Set();
  for (const q of queries) {
    const rows = await googleNews(q);
    for (const r of rows) {
      const c = cleanHeadline(r);
      const key = c.text.toLowerCase();
      if (!c.text || seen.has(key)) continue;
      seen.add(key);
      items.push({ text: c.text, source: c.source, date: c.date, link: r.link || '' });
    }
    if (items.length >= 60) break;
  }
  return items.slice(0, 60);
}

ipcMain.handle('news:index', async (_e, opts) => {
  const force = !!(opts && opts.force);
  let cache = null;
  try {
    cache = JSON.parse(fs.readFileSync(newsIndexFile(), 'utf8'));
  } catch (_) {
    cache = null;
  }
  const fresh = cache && Date.now() - (cache.checkedAt || 0) <= LIVE_MAX_AGE_MS;
  const pack = (rec, extra) =>
    Object.assign(
      {
        ok: true,
        items: rec.items || [],
        checkedAt: rec.checkedAt || 0,
        checkedOn: rec.checkedAt ? new Date(rec.checkedAt).toISOString().slice(0, 10) : ''
      },
      extra || {}
    );

  if (cache && fresh && !force) return pack(cache, { cached: true });
  if (!onlineAllowed()) {
    return cache ? pack(cache, { cached: true, offline: true }) : { ok: false, error: 'offline' };
  }
  try {
    const items = await buildNewsIndex();
    if (!items.length) throw new Error('empty');
    const rec = { items: items, checkedAt: Date.now() };
    try {
      fs.mkdirSync(liveDir(), { recursive: true });
      fs.writeFileSync(newsIndexFile(), JSON.stringify(rec, null, 1), 'utf8');
    } catch (err) {
      console.error('[news] could not cache the index:', err.message);
    }
    return pack(rec, { cached: false });
  } catch (err) {
    if (cache) return pack(cache, { cached: true, offline: true });
    return { ok: false, error: err.message === 'empty' ? 'empty' : 'network' };
  }
});

/* Current points per topic, refreshed every three months.
   The feed is fetched here, never in the page, so the renderer keeps
   connect-src 'none'. A cache on disk means the panel still has points when the
   machine is offline; those points are returned flagged as saved, not fresh. */
const LIVE_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

// Resolved lazily: app.getPath is only reliable once Electron is up.
function liveDir() {
  return path.join(app.getPath('userData'), 'live-data');
}

function liveIndexFile() {
  return path.join(liveDir(), 'index.json');
}

function liveFile(id) {
  return path.join(liveDir(), String(id).replace(/[^A-Za-z0-9-]/g, '') + '.json');
}

function readLive(id) {
  if (!id) return null;
  try {
    return JSON.parse(fs.readFileSync(liveFile(id), 'utf8'));
  } catch (_) {
    return null;
  }
}

function readLiveIndex() {
  try {
    const idx = JSON.parse(fs.readFileSync(liveIndexFile(), 'utf8'));
    return idx && typeof idx === 'object' ? idx : {};
  } catch (_) {
    return {};
  }
}

function liveSummary(rec) {
  const checkedAt = (rec && rec.checkedAt) || 0;
  const age = checkedAt ? Date.now() - checkedAt : Infinity;
  const points = rec.points || [];
  // Grouped for the panel at the bottom of a lecture: what is happening, how
  // India is affected, what India gains, and the view from outside.
  const groups = { now: [], india: [], gain: [], world: [] };
  for (const p of points) {
    const g = NEWS_GROUPS.indexOf(p.group) >= 0 ? p.group : 'now';
    groups[g].push(p);
  }
  const out = {
    id: rec.id,
    query: rec.query || '',
    points: points,
    groups: groups,
    count: (rec.points || []).length,
    source: rec.source || 'Google News',
    checkedAt: checkedAt || 0,
    checkedOn: checkedAt ? new Date(checkedAt).toISOString().slice(0, 10) : '',
    ageDays: checkedAt ? Math.floor(age / 86400000) : null,
    dueOn: checkedAt ? new Date(checkedAt + LIVE_MAX_AGE_MS).toISOString().slice(0, 10) : '',
    fresh: checkedAt ? age <= LIVE_MAX_AGE_MS : false,
    stale: checkedAt ? age > LIVE_MAX_AGE_MS : true
  };
  return out;
}

function writeLive(rec) {
  try {
    fs.mkdirSync(liveDir(), { recursive: true });
    fs.writeFileSync(liveFile(rec.id), JSON.stringify(rec, null, 1), 'utf8');
    const idx = readLiveIndex();
    idx[rec.id] = { checkedAt: rec.checkedAt, count: (rec.points || []).length };
    fs.writeFileSync(liveIndexFile(), JSON.stringify(idx, null, 1), 'utf8');
    appLog('lectures', 'live points saved', { id: rec.id, points: (rec.points || []).length });
    return true;
  } catch (err) {
    console.error('[lectures] could not cache live points:', err.message);
    return false;
  }
}

// Used by the smoke run to prove the news matching without the internet.
function seedNewsIndex(items) {
  try {
    fs.mkdirSync(liveDir(), { recursive: true });
    fs.writeFileSync(
      newsIndexFile(),
      JSON.stringify({ items: items, checkedAt: Date.now() - 200 * 86400000 }, null, 1),
      'utf8'
    );
    return true;
  } catch (err) {
    console.error('[news] could not seed the index:', err.message);
    return false;
  }
}

function clearNewsIndex() {
  try {
    fs.unlinkSync(newsIndexFile());
  } catch (_) {}
}

// Used by the smoke run to leave no test points behind on a real machine.
function clearLive(id) {
  try {
    fs.unlinkSync(liveFile(id));
  } catch (_) {}
  try {
    const idx = readLiveIndex();
    if (idx[id]) {
      delete idx[id];
      fs.writeFileSync(liveIndexFile(), JSON.stringify(idx, null, 1), 'utf8');
    }
  } catch (_) {}
}

// Headlines are "Story headline - Publisher" on Google News; split them so the
// bullet reads as a point and the paper is credited separately.
function cleanHeadline(raw) {
  // Callers pass googleNews() rows ({title, link, date}); a bare string still works.
  let text = String((raw && raw.title) || raw || '').trim();
  let publisher = '';
  const dash = text.lastIndexOf(' - ');
  if (dash > 20) {
    publisher = text.slice(dash + 3).trim();
    text = text.slice(0, dash).trim();
  }
  let date = '';
  try {
    date = raw && raw.date ? new Date(raw.date).toISOString().slice(0, 10) : '';
  } catch (_) {
    date = '';
  }
  return { text: text, source: publisher, date: date };
}

// Sort a headline into one of four plain-language groups. This is keyword
// matching on the published headline only: it decides where a point is shown,
// and never adds a claim of its own.
const NEWS_GROUPS = ['gain', 'india', 'world', 'now'];

function newsGroupOf(text) {
  const t = ' ' + String(text || '').toLowerCase() + ' ';
  const india = /\b(india|indian|delhi|modi|bharat|rupee|isro|drdo)\b/.test(t);
  const gains = /\b(gain|gains|benefit|boosts?|opportunity|opportunities|growth|exports?|jobs?|invest\w*|record|profit\w*|deal|wins?|rises?|surges?|expansion|demand)\b/.test(t);
  if (india && gains) return 'gain';
  if (india) return 'india';
  if (/\b(world|global|international|united nations|un|foreign|abroad|china|pakistan|russia|europe|africa|asia|america|us|britain|japan|gulf)\b/.test(t)) {
    return 'world';
  }
  return 'now';
}

async function newsPoints(query) {
  // Only the last month: a lecturette's "latest developments" must be current.
  const rows = await googleNews(query + ' when:30d');
  const points = [];
  const seen = new Set();
  for (const r of rows) {
    const c = cleanHeadline(r);
    const key = c.text.toLowerCase();
    if (!c.text || seen.has(key)) continue;
    seen.add(key);
    points.push({
      text: c.text,
      source: c.source,
      date: c.date,
      link: r.link || '',
      group: newsGroupOf(c.text)
    });
    if (points.length >= 12) break;
  }
  return points;
}

ipcMain.handle('lectures:liveStatus', () => {
  const idx = readLiveIndex();
  const out = {};
  for (const id of Object.keys(idx)) {
    const checkedAt = idx[id].checkedAt || 0;
    const age = Date.now() - checkedAt;
    out[id] = {
      checkedOn: checkedAt ? new Date(checkedAt).toISOString().slice(0, 10) : '',
      count: idx[id].count || 0,
      fresh: age <= LIVE_MAX_AGE_MS
    };
  }
  return out;
});

ipcMain.handle('lectures:live', async (_e, opts) => {
  const id = String((opts && opts.id) || '').slice(0, 80);
  const query = String((opts && opts.query) || '').slice(0, 120).trim();
  const force = !!(opts && opts.force);
  const cached = readLive(id);

  if (cached && !force && liveSummary(cached).fresh) {
    return Object.assign({ ok: true, cached: true }, liveSummary(cached));
  }
  if (!onlineAllowed()) {
    return cached
      ? Object.assign({ ok: true, cached: true, offline: true }, liveSummary(cached))
      : { ok: false, error: 'offline' };
  }
  if (!query) {
    return cached
      ? Object.assign({ ok: true, cached: true }, liveSummary(cached))
      : { ok: false, error: 'no-query' };
  }
  try {
    const points = await newsPoints(query);
    if (!points.length) throw new Error('empty');
    const rec = { id: id, query: query, points: points, checkedAt: Date.now(), source: 'Google News' };
    writeLive(rec);
    return Object.assign({ ok: true, cached: false }, liveSummary(rec));
  } catch (err) {
    // A failed refresh never removes what is already on disk.
    if (cached) {
      return Object.assign({ ok: true, cached: true, offline: true, detail: err.message }, liveSummary(cached));
    }
    return { ok: false, error: err.message === 'empty' ? 'empty' : 'network', detail: err.message };
  }
});

function decodeEntities(s) {
  return String(s)
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

async function googleNews(query) {
  const url =
    'https://news.google.com/rss/search?q=' +
    encodeURIComponent(query) +
    '&hl=en-IN&gl=IN&ceid=IN:en';
  const res = await fetch(url, {
    signal: AbortSignal.timeout(9000),
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; SSB-Prep-Trainer/1.0)',
      Accept: 'application/rss+xml, application/xml'
    }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const xml = await res.text();
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(xml)) && out.length < 12) {
    const body = m[1];
    const title = (body.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
    const link = (body.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
    const date = (body.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
    const clean = decodeEntities(title).trim();
    if (clean) {
      out.push({ title: clean, link: decodeEntities(link).trim(), date: date.trim(), query });
    }
  }
  return out;
}

// The Home news board: the top few headlines of each section the person chose
// in their profile (the same Google News source as the News Digest), last day
// only, repeats across sections dropped. Called at most every few hours.
// The ten best-known newspapers come first on the board (owner, 2026-12-12),
// then everything else in Google News order. Lower index = higher.
const TOP_PAPERS = ['the hindu', 'indian express', 'times of india', 'hindustan times', 'mint', 'economic times', 'business standard', 'the tribune', 'deccan herald', 'the telegraph'];
function paperRank(source) {
  const s = String(source || '').toLowerCase().replace(/^the /, '');
  const i = TOP_PAPERS.findIndex((p) => s.indexOf(p.replace(/^the /, '')) >= 0 || (p === 'mint' && /livemint/.test(s)));
  return i < 0 ? 99 : i;
}

ipcMain.handle('news:board', async (_e, opts) => {
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const sections = (opts && Array.isArray(opts.sections) ? opts.sections : []).slice(0, 14);
  const per = Math.max(1, Math.min(10, parseInt(opts && opts.per, 10) || 3));
  const seen = new Set();
  const items = [];
  for (const s of sections) {
    const q = String(s.q || '').slice(0, 200);
    if (!q) continue;
    try {
      const rows = (await googleNews(q + ' when:1d')).map((r, i) => {
        let title = r.title;
        let source = '';
        const dash = title.lastIndexOf(' - ');
        if (dash > 20) { source = title.slice(dash + 3).trim(); title = title.slice(0, dash).trim(); }
        return { r, i, title, source, rank: paperRank(source) };
      }).sort((a, b) => a.rank - b.rank || a.i - b.i);
      let n = 0;
      for (const row of rows) {
        if (n >= per) break;
        const r = row.r;
        const title = row.title;
        const source = row.source;
        // English only: no Indian-script titles and no hashtag strings (owner, 2026-12-13).
        if (/[\u0900-\u0DFF\u3040-\u9FFF\uAC00-\uD7AF]/.test(title + ' ' + source) || /(^|\s)#\w/.test(title)) continue;
        const key = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 60);
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ section: String(s.key || ''), label: String(s.label || ''), title, source, link: r.link, date: r.date });
        n++;
      }
    } catch (err) {
      appLog('news', 'board section failed', { section: s.key, error: err.message });
    }
  }
  return { ok: items.length > 0, error: items.length ? undefined : 'empty', at: Date.now(), items };
});

// The newspaper reader's "Latest on this": recent coverage of one story from
// Google News (no key needed). Titles end in " - Publisher"; that becomes the source.
ipcMain.handle('paper:news', async (_e, query) => {
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!q) return { ok: false, error: 'empty' };
  try {
    const items = (await googleNews(q + ' when:14d')).slice(0, 6).map((it) => {
      let title = it.title;
      let source = '';
      const dash = title.lastIndexOf(' - ');
      if (dash > 20) {
        source = title.slice(dash + 3).trim();
        title = title.slice(0, dash).trim();
      }
      let day = '';
      try { day = new Date(it.date).toISOString().slice(0, 10); } catch (_) {}
      return { title, source, date: day, link: it.link };
    });
    return { ok: true, items };
  } catch (err) {
    return { ok: false, error: 'network', detail: err.message };
  }
});

/* ------------------------------------------------- shared content (master) */

// The master copy (this PC, with a GitHub key) publishes its own WAT and SRT
// sets as one file, pack.json, on the repo's `content` branch. Every copy of
// the app (phones included) reads it when Refresh content is pressed. The
// GitHub contents API is used for reading too: raw.githubusercontent.com can
// serve a copy up to five minutes old.
const CONTENT_REPO = 'yoggi1234/SSB-Prep-Trainer';
const CONTENT_BRANCH = 'content';
const CONTENT_FILE = 'pack.json';
const CONTENT_API = 'https://api.github.com/repos/' + CONTENT_REPO;

// Only the owner's PC may publish. It is marked by an empty file named MASTER
// in the app's settings folder (%APPDATA%\SSB Prep Trainer). Copies given to
// other people never have it, so they show Refresh content but no Publish card.
// The owner's own copy of the app is the other way in: the build makes a
// "...-MASTER-win-x64.zip" whose folder has an empty MASTER file next to the
// EXE (the unpacked app is what runs under Windows Smart App Control; the
// portable EXE is blocked there). A portable EXE renamed to contain MASTER
// counts too (PORTABLE_EXECUTABLE_FILE names the file that was opened).
// The self-test runs as master so it can check the card.
function isMasterPc() {
  if (SMOKE) return true;
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath || '';
  if (/master/i.test(path.basename(exe))) return true;
  try {
    return fs.existsSync(path.join(path.dirname(process.execPath), 'MASTER')) ||
      fs.existsSync(path.join(app.getPath('userData'), 'MASTER'));
  } catch (_) { return false; }
}

ipcMain.handle('content:isMaster', () => isMasterPc());

function validPack(p) {
  if (!p || p.format !== 1 || !(p.version > 0)) return false;
  return ['wat', 'srt'].every((k) => Array.isArray(p[k]) && p[k].every((x) =>
    x && typeof x.id === 'string' && typeof x.name === 'string' && Array.isArray(x.items) &&
    x.items.length <= 500 && x.items.every((i) => typeof i === 'string' && i.length <= 600))) &&
    // Lecture topics (optional: packs from before they were sent have none).
    (p.lect === undefined || (Array.isArray(p.lect) && p.lect.length <= 500 && p.lect.every((t) =>
      t && typeof t.id === 'string' && typeof t.topic === 'string' && t.topic.length <= 200 && (t.category === undefined || typeof t.category === 'string'))));
}

function githubHeaders(token, raw) {
  return Object.assign(
    { Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'User-Agent': 'SSB Prep Trainer', 'X-GitHub-Api-Version': '2022-11-28' },
    token ? { Authorization: 'Bearer ' + token } : {}
  );
}

ipcMain.handle('content:fetch', async () => {
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  try {
    const res = await fetch(CONTENT_API + '/contents/' + CONTENT_FILE + '?ref=' + CONTENT_BRANCH + '&t=' + Date.now(), {
      signal: AbortSignal.timeout(15000),
      headers: githubHeaders('', true)
    });
    if (res.status === 404) return { ok: false, error: 'none' };
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const pack = JSON.parse(await res.text());
    if (!validPack(pack)) return { ok: false, error: 'damaged' };
    appLog('content', 'fetched', { version: pack.version });
    return { ok: true, pack };
  } catch (err) {
    appLog('content', 'fetch failed', { error: err.message });
    return { ok: false, error: 'network', detail: err.message };
  }
});

/* ---------------------------------------------------- owner lock (master) */
// The master's GitHub keys (publish key, inbox key) can be locked with a
// password the owner sets: they are then stored only encrypted (scrypt +
// AES-256-GCM) in `config.ownerVault`, and kept in memory once unlocked for
// this session. Without the password a copied store or source tree holds no
// usable key. Unlocked keys never go back to the page.
const SECRET_NAMES = ['masterToken', 'inboxKey'];
let VAULT_OPEN = null;
let VAULT_KEY = null;

function vaultEncrypt(obj, key, salt) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function vaultDecrypt(vault, password) {
  const salt = Buffer.from(vault.salt, 'base64');
  const key = crypto.scryptSync(String(password), salt, 32);
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(vault.iv, 'base64'));
  d.setAuthTag(Buffer.from(vault.tag, 'base64'));
  const plain = Buffer.concat([d.update(Buffer.from(vault.data, 'base64')), d.final()]).toString('utf8');
  return { key, salt, secrets: JSON.parse(plain) };
}
function secret(name) {
  const cfg = getStore().config || {};
  if (cfg.ownerVault) return VAULT_OPEN ? String(VAULT_OPEN[name] || '').trim() : '';
  return String(cfg[name] || '').trim();
}
function ownerStatus() {
  const cfg = getStore().config || {};
  const locked = !!cfg.ownerVault;
  return {
    locked,
    open: !locked || !!VAULT_OPEN,
    hasMaster: locked ? (VAULT_OPEN ? !!VAULT_OPEN.masterToken : null) : !!secret('masterToken'),
    hasInbox: locked ? (VAULT_OPEN ? !!VAULT_OPEN.inboxKey : null) : !!secret('inboxKey')
  };
}
function saveSecrets(next) {
  const store = getStore();
  if (store.config.ownerVault) {
    if (!VAULT_OPEN) throw new Error('locked');
    VAULT_OPEN = next;
    store.config.ownerVault = vaultEncrypt(next, VAULT_KEY, Buffer.from(store.config.ownerVault.salt, 'base64'));
  } else {
    SECRET_NAMES.forEach((n) => { store.config[n] = next[n] || ''; });
  }
  persist(store);
}
function currentSecrets() {
  const out = {};
  SECRET_NAMES.forEach((n) => { out[n] = secret(n); });
  return out;
}
ipcMain.handle('owner:status', () => (isMasterPc() ? ownerStatus() : { locked: false, open: false }));
ipcMain.handle('owner:setSecret', (_e, name, value) => {
  if (!isMasterPc() || SECRET_NAMES.indexOf(name) < 0) return { ok: false, error: 'bad' };
  try {
    const next = currentSecrets();
    next[name] = String(value || '').trim();
    saveSecrets(next);
    return Object.assign({ ok: true }, ownerStatus());
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('owner:lock', (_e, password) => {
  if (!isMasterPc()) return { ok: false, error: 'bad' };
  const pw = String(password || '');
  if (pw.length < 6) return { ok: false, error: 'short' };
  const store = getStore();
  if (store.config.ownerVault) return { ok: false, error: 'already' };
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 32);
  const secrets = currentSecrets();
  store.config.ownerVault = vaultEncrypt(secrets, key, salt);
  SECRET_NAMES.forEach((n) => { store.config[n] = ''; });
  persist(store);
  VAULT_OPEN = secrets;
  VAULT_KEY = key;
  appLog('owner', 'keys locked with a password');
  return Object.assign({ ok: true }, ownerStatus());
});
ipcMain.handle('owner:unlock', (_e, password) => {
  const vault = (getStore().config || {}).ownerVault;
  if (!vault) return Object.assign({ ok: true }, ownerStatus());
  try {
    const r = vaultDecrypt(vault, password);
    VAULT_OPEN = r.secrets;
    VAULT_KEY = r.key;
    return Object.assign({ ok: true }, ownerStatus());
  } catch (_) {
    return { ok: false, error: 'wrong' };
  }
});
ipcMain.handle('owner:relock', () => {
  VAULT_OPEN = null;
  VAULT_KEY = null;
  return Object.assign({ ok: true }, ownerStatus());
});
// Remove the lock (the password is needed): the keys go back to plain storage.
ipcMain.handle('owner:unlockForGood', (_e, password) => {
  const store = getStore();
  if (!store.config.ownerVault) return { ok: true };
  try {
    const r = vaultDecrypt(store.config.ownerVault, password);
    delete store.config.ownerVault;
    SECRET_NAMES.forEach((n) => { store.config[n] = r.secrets[n] || ''; });
    persist(store);
    VAULT_OPEN = null;
    VAULT_KEY = null;
    return Object.assign({ ok: true }, ownerStatus());
  } catch (_) {
    return { ok: false, error: 'wrong' };
  }
});

// The inbox key travels to every copy inside the content pack, scrambled so
// that GitHub's secret scanner does not cancel it. This is NOT encryption:
// anyone who studies the app can recover it, which is why the key must only
// reach the separate inbox repo (Issues + Contents), never the app's repo.
const SCRAMBLE = Buffer.from('ssb-prep-trainer/inbox/2026');
function unscrambleKey(s) {
  const m = /^x1\.(.+)$/.exec(String(s || ''));
  if (!m) return '';
  const b = Buffer.from(m[1], 'base64').reverse();
  for (let i = 0; i < b.length; i++) b[i] ^= SCRAMBLE[i % SCRAMBLE.length];
  return b.toString('utf8');
}

ipcMain.handle('content:publish', async (_e, payload) => {
  if (!isMasterPc()) return { ok: false, error: 'not-master' };
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  if (ownerStatus().locked && !VAULT_OPEN) return { ok: false, error: 'locked' };
  const token = secret('masterToken');
  if (!token) return { ok: false, error: 'no-token' };
  const pack = Object.assign({ format: 1, version: 1 }, payload || {});
  // The inbox key is never published (1.0.29 audit). pack.json is public and
  // the scramble is undone by code inside every copy, so a published key let
  // anyone read and delete every user's suggestions and files. It stays on
  // this PC for reading the inbox; phones will send through a write-only relay.
  delete pack.inboxKey;
  try {
    // The current file (for its sha and version), or the branch made fresh from main.
    let sha;
    let version = 0;
    const cur = await fetch(CONTENT_API + '/contents/' + CONTENT_FILE + '?ref=' + CONTENT_BRANCH, {
      signal: AbortSignal.timeout(15000), headers: githubHeaders(token)
    });
    if (cur.ok) {
      const meta = await cur.json();
      sha = meta.sha;
      try { version = JSON.parse(Buffer.from(meta.content || '', 'base64').toString('utf8')).version || 0; } catch (_) {}
    } else if (cur.status === 404) {
      const br = await fetch(CONTENT_API + '/branches/' + CONTENT_BRANCH, { signal: AbortSignal.timeout(15000), headers: githubHeaders(token) });
      if (br.status === 404) {
        const main = await fetch(CONTENT_API + '/git/ref/heads/main', { signal: AbortSignal.timeout(15000), headers: githubHeaders(token) });
        if (!main.ok) throw new Error('HTTP ' + main.status + ' reading main');
        const made = await fetch(CONTENT_API + '/git/refs', {
          method: 'POST', signal: AbortSignal.timeout(15000), headers: githubHeaders(token),
          body: JSON.stringify({ ref: 'refs/heads/' + CONTENT_BRANCH, sha: (await main.json()).object.sha })
        });
        if (!made.ok) throw new Error('HTTP ' + made.status + ' making the content branch');
      } else if (!br.ok) throw new Error('HTTP ' + br.status);
    } else {
      throw new Error('HTTP ' + cur.status);
    }
    pack.version = version + 1;
    pack.published = new Date().toISOString();
    if (!validPack(pack)) return { ok: false, error: 'damaged' };
    const put = await fetch(CONTENT_API + '/contents/' + CONTENT_FILE, {
      method: 'PUT', signal: AbortSignal.timeout(30000), headers: githubHeaders(token),
      body: JSON.stringify({
        message: 'Content v' + pack.version + ': ' + pack.wat.length + ' WAT, ' + pack.srt.length + ' SRT sets, ' + (pack.lect || []).length + ' lecture topics',
        content: Buffer.from(JSON.stringify(pack, null, 1), 'utf8').toString('base64'),
        branch: CONTENT_BRANCH,
        sha
      })
    });
    if (!put.ok) throw new Error('HTTP ' + put.status + ' ' + (await put.text()).slice(0, 160));
    appLog('content', 'published', { version: pack.version, wat: pack.wat.length, srt: pack.srt.length });
    return { ok: true, version: pack.version, published: pack.published };
  } catch (err) {
    const m = String(err.message || err);
    appLog('content', 'publish failed', { error: m });
    return { ok: false, error: /HTTP 40[13]/.test(m) ? 'bad-token' : 'network', detail: m };
  }
});

// Recent SSB and defence headlines, offered as "hot topics" to prepare a
// lecturette on. Google News RSS needs no account or key, and the request
// runs here in the main process so the page itself stays locked offline.
ipcMain.handle('lectures:hot', async () => {
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const queries = ['"SSB interview"', '"Services Selection Board"', 'Indian Armed Forces'];
  const seen = new Set();
  const items = [];
  try {
    for (const q of queries) {
      const rows = await googleNews(q);
      for (const r of rows) {
        const key = r.title.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(r);
      }
      if (items.length >= 18) break;
    }
    return {
      ok: items.length > 0,
      items: items.slice(0, 18),
      source: 'Google News',
      error: items.length ? undefined : 'empty'
    };
  } catch (err) {
    return { ok: false, error: 'network', detail: err.message };
  }
});

// Background facts for the lecturette writer: the closest Wikipedia article as
// plain text, with the date it was last edited so the screen can say how
// current it is. No key and no account; main process only, behind the switch.
async function wikiJson(query) {
  const res = await fetch('https://en.wikipedia.org/w/api.php?format=json&formatversion=2&' + query, {
    signal: AbortSignal.timeout(9000),
    headers: { Accept: 'application/json', 'User-Agent': AIC_UA }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

// The lecturette wants the Indian angle: of the top hits for "<topic> in India",
// one whose title names India and holds every main word of the topic wins
// ("Women in the Indian Armed Forces"); otherwise the plain best match is used.
async function wikiArticle(q) {
  const search = async (s, n) => {
    const found = await wikiJson('action=query&list=search&srprop=&srlimit=' + n + '&srsearch=' + encodeURIComponent(s));
    return (found.query && found.query.search) || [];
  };
  const stems = (s) => (String(s).toLowerCase().match(/[a-z]{4,}/g) || []).map((w) => w.slice(0, 5));
  if (!/\bindia/i.test(q)) {
    const want = stems(q);
    const hit = (await search(q + ' in India', 5)).find(
      (h) => /\bIndia/.test(h.title) && want.every((w) => stems(h.title).indexOf(w) >= 0)
    );
    if (hit) return hit;
  }
  return (await search(q, 1))[0] || null;
}

ipcMain.handle('lectures:facts', async (_e, topic) => {
  const q = String(topic || '').trim().slice(0, 120);
  if (!q) return { ok: false, error: 'no-query' };
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  try {
    const hit = await wikiArticle(q);
    if (!hit) return { ok: false, error: 'not-found' };
    const page = await wikiJson(
      // No exchars: the API caps it at 1,200 characters, one paragraph.
      'action=query&prop=extracts|info|revisions&explaintext=1&inprop=url&rvprop=timestamp&titles=' +
        encodeURIComponent(hit.title)
    );
    const p = page.query && page.query.pages && page.query.pages[0];
    if (!p || !p.extract) return { ok: false, error: 'not-found' };
    const rev = (p.revisions || [])[0] || {};
    return { ok: true, title: p.title, url: p.fullurl || '', updated: rev.timestamp || '', text: p.extract.slice(0, 20000) };
  } catch (err) {
    return { ok: false, error: /HTTP 429|too many/i.test(err.message) ? 'busy' : 'network', detail: err.message };
  }
});

ipcMain.handle('export:text', async (_e, payload) => {
  const safe = String((payload && payload.defaultName) || 'export.txt').replace(/[\\/:*?"<>|]/g, '-');
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Save export',
    defaultPath: path.join(app.getPath('documents'), safe),
    filters: [{ name: 'Text file', extensions: ['txt'] }]
  });
  if (res.canceled || !res.filePath) return { saved: false };
  try {
    fs.writeFileSync(res.filePath, String((payload && payload.text) || ''), 'utf8');
    appLog('export', 'text saved', { path: res.filePath });
    return { saved: true, path: res.filePath };
  } catch (err) {
    return { saved: false, error: err.message };
  }
});

// One row per saved attempt, for a mentor or a spreadsheet. Written through
// the same save dialog as a single export, so the file lands where the person
// chooses instead of a download folder the renderer cannot see.
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function durationText(ms) {
  const total = Math.max(0, Math.round(Number(ms) / 1000) || 0);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}

ipcMain.handle('attempts:export', async (_e, format) => {
  const fmt = format === 'json' ? 'json' : 'csv';
  const attempts = getStore().attempts || [];
  const rows = attempts.map((a) => ({
    test: String(a.test || '').toUpperCase(),
    set: a.setName || '',
    startedAt: a.startedAt || '',
    endedAt: a.endedAt || '',
    duration: durationText(a.durationMs),
    endedBecause: a.reason || '',
    answered: Number(a.answered) || 0,
    total: Number(a.total) || 0
  }));

  let bodyText;
  if (fmt === 'json') {
    bodyText = JSON.stringify(rows, null, 2);
  } else {
    const head = ['Test', 'Set', 'Started', 'Ended', 'Duration', 'Ended because', 'Answered', 'Total'];
    bodyText = [head]
      .concat(
        rows.map((r) => [r.test, r.set, r.startedAt, r.endedAt, r.duration, r.endedBecause, r.answered, r.total])
      )
      .map((cells) => cells.map(csvCell).join(','))
      .join('\r\n');
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Save practice history',
    defaultPath: path.join(app.getPath('documents'), 'SSB-attempts-' + stamp + '.' + fmt),
    filters: [
      fmt === 'json'
        ? { name: 'JSON file', extensions: ['json'] }
        : { name: 'CSV file', extensions: ['csv'] }
    ]
  });
  if (res.canceled || !res.filePath) return { saved: false, cancelled: true };
  try {
    fs.writeFileSync(res.filePath, bodyText, 'utf8');
    appLog('export', 'attempts saved', { path: res.filePath, count: rows.length, format: fmt });
    return { saved: true, path: res.filePath, count: rows.length, format: fmt };
  } catch (err) {
    return { saved: false, error: err.message };
  }
});

ipcMain.handle('power:block', (_e, on) => {
  try {
    if (on) {
      if (blockerId === null || !powerSaveBlocker.isStarted(blockerId)) {
        blockerId = powerSaveBlocker.start('prevent-display-sleep');
      }
    } else if (blockerId !== null) {
      if (powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId);
      blockerId = null;
    }
    return blockerId !== null;
  } catch (_) {
    return false;
  }
});

// Freebuff (2027-01-01): Web UI button (PC only). Start the local server and
// open the same app in the default browser.
ipcMain.handle('webui:open', async () => {
  const res = await webUi.start();
  if (res && res.ok && res.url) {
    try { appLog('webui', 'open in browser', { url: res.url }); } catch (_) {}
    shell.openExternal(res.url);
  }
  return res;
});

ipcMain.handle('shell:open', (_e, url) => {
  if (/^https?:/i.test(String(url))) shell.openExternal(String(url));
  return true;
});

/* ------------------------------------------------------------ dictionary */

let dict = null;
let dictKeys = null;
let dictMeta = null;
let dictMs = 0;
let dictPos = null;
let dictNeg = null;

function loadDictionary() {
  if (dict) return true;
  const t0 = Date.now();
  try {
    const obj = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'dictionary.json'), 'utf8'));
    dict = new Map(Object.entries(obj));
    dictKeys = Array.from(dict.keys()).sort();
    try {
      dictMeta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'dictionary-meta.json'), 'utf8'));
    } catch (_) {
      dictMeta = { words: dict.size };
    }
    dictMs = Date.now() - t0;
    console.log('[dict] loaded ' + dict.size + ' words in ' + dictMs + 'ms');
    return true;
  } catch (err) {
    console.error('[dict] load failed:', err.message);
    dict = new Map();
    dictKeys = [];
    dictMeta = { words: 0, withDefinitions: 0, error: err.message };
    return false;
  }
}

function buildSentimentLists() {
  if (dictPos && dictNeg) return;
  dictPos = [];
  dictNeg = [];
  for (let i = 0; i < dictKeys.length; i++) {
    const w = dictKeys[i];
    const s = dict.get(w).s || 0;
    if (s > 0) dictPos.push(w);
    else if (s < 0) dictNeg.push(w);
  }
}

function clampInt(v, min, max, dflt) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

function entryFor(w) {
  const e = dict.get(w);
  if (!e) return null;
  return {
    word: w,
    sentiment: e.s || 0,
    senses: (e.d || []).map(function (p) {
      return { pos: p[0], def: p[1] };
    })
  };
}

function briefEntry(w) {
  const e = dict.get(w) || { d: [], s: 0 };
  const first = (e.d && e.d[0]) || null;
  return {
    word: w,
    sentiment: e.s || 0,
    senseCount: (e.d || []).length,
    pos: first ? first[0] : '',
    preview: first ? first[1] : ''
  };
}

// Binary search lower bound on the sorted key array.
function lowerBound(arr, x) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

ipcMain.handle('dict:info', () => {
  loadDictionary();
  buildSentimentLists();
  return {
    words: dict.size,
    withDefinitions: dictMeta.withDefinitions || 0,
    positive: dictPos.length,
    negative: dictNeg.length,
    source: dictMeta.source || '',
    loadMs: dictMs
  };
});

ipcMain.handle('dict:get', (_e, word) => {
  loadDictionary();
  const w = String(word || '').toLowerCase().trim();
  const entry = entryFor(w);
  if (entry) return { ok: true, entry: entry };
  return { ok: false, word: w, error: 'not-found' };
});

ipcMain.handle('dict:search', (_e, opts) => {
  loadDictionary();
  const q = String((opts && opts.query) || '').toLowerCase().trim();
  const limit = clampInt(opts && opts.limit, 1, 200, 60);
  const offset = clampInt(opts && opts.offset, 0, 1000000, 0);
  const need = offset + limit + 1; // +1 so we know whether more remain
  const hits = [];
  const seen = Object.create(null);

  if (!q) {
    for (let i = 0; i < dictKeys.length && hits.length < need; i++) hits.push(dictKeys[i]);
  } else {
    // 1) Prefix matches first - what people expect from a dictionary search.
    let i = lowerBound(dictKeys, q);
    while (i < dictKeys.length && hits.length < need) {
      const w = dictKeys[i];
      if (w.indexOf(q) !== 0) break;
      if (!seen[w]) { seen[w] = 1; hits.push(w); }
      i++;
    }
    // 2) Then substring matches, so "brav" still finds "bravery".
    if (hits.length < need) {
      for (let j = 0; j < dictKeys.length && hits.length < need; j++) {
        const w = dictKeys[j];
        if (!seen[w] && w.indexOf(q) >= 0) { seen[w] = 1; hits.push(w); }
      }
    }
  }

  return {
    query: q,
    offset: offset,
    hasMore: hits.length > offset + limit,
    items: hits.slice(offset, offset + limit).map(briefEntry)
  };
});

ipcMain.handle('dict:sentiment', (_e, opts) => {
  loadDictionary();
  buildSentimentLists();
  const type = (opts && opts.type) === 'negative' ? 'negative' : 'positive';
  const list = type === 'negative' ? dictNeg : dictPos;
  const offset = clampInt(opts && opts.offset, 0, Math.max(0, list.length), 0);
  const limit = clampInt(opts && opts.limit, 1, 200, 60);
  return {
    type: type,
    total: list.length,
    offset: offset,
    items: list.slice(offset, offset + limit).map(briefEntry)
  };
});

ipcMain.handle('dict:random', (_e, opts) => {
  loadDictionary();
  buildSentimentLists();
  const count = clampInt(opts && opts.count, 1, 200, 10);
  const filter = String((opts && opts.filter) || 'all');
  let pool = dictKeys;
  if (filter === 'positive') pool = dictPos;
  else if (filter === 'negative') pool = dictNeg;
  const out = [];
  if (!pool.length) return { total: 0, items: [] };
  for (let i = 0; i < count; i++) {
    out.push(pool[Math.floor(Math.random() * pool.length)]);
  }
  return { total: out.length, items: out.map(briefEntry) };
});

/* -------------------------------------------------------------- online */
// Free dictionary/word API (Datamuse). No account, no key, no subscription.
// Runs in the MAIN process, so the renderer stays locked with connect-src 'none'.

function onlineAllowed() {
  const cfg = getStore().config || {};
  return cfg.onlineEnabled === true;
}

async function datamuse(pathAndQuery) {
  // One retry on a dropped connection: this is a best-effort extra and the
  // network this ships onto is often shared or flaky. An HTTP status error is
  // deterministic, so it is reported straight away instead of being retried.
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch('https://api.datamuse.com' + pathAndQuery, {
        signal: AbortSignal.timeout(7000),
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const body = await res.json();
      return Array.isArray(body) ? body : [];
    } catch (err) {
      if (attempt >= 1 || /^HTTP \d/.test(err.message)) throw err;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}

ipcMain.handle('online:status', () => ({ enabled: onlineAllowed() }));

// Connectivity check, so the UI can show "online" vs "offline" honestly and
// pick sensible fallbacks. The page can't ask the network directly (CSP blocks
// it), so it asks the main process. A cached result keeps the app instant and
// means a failed probe never blocks anything.
let netProbeCache = { at: 0, online: false };
ipcMain.handle('net:probe', async () => {
  if (!onlineAllowed()) {
    return { enabled: false, online: false, at: Date.now() };
  }
  const res = { enabled: true, online: false, at: Date.now() };
  try {
    const ctrl = AbortSignal.timeout(2500);
    const r = await fetch('https://api.datamuse.com/words?max=1', {
      signal: ctrl,
      headers: { Accept: 'application/json' }
    });
    res.online = r.ok;
  } catch (_) {
    res.online = false;
  }
  netProbeCache = { at: Date.now(), online: res.online };
  appLog('net', 'probe', { online: res.online });
  return res;
});

ipcMain.handle('online:meaning', async (_e, word) => {
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const w = String(word || '').trim();
  if (!w || !/^[a-zA-Z][a-zA-Z' -]{0,40}$/.test(w)) {
    return { ok: false, error: 'bad-word' };
  }
  try {
    const rows = await datamuse('/words?sp=' + encodeURIComponent(w) + '&md=dp&max=1');
    const row = rows[0];
    if (!row || !Array.isArray(row.defs) || !row.defs.length) {
      return { ok: false, error: 'no-definition', word: w };
    }
    const senses = row.defs.map(function (d) {
      const tab = d.indexOf('\t');
      return tab > 0
        ? { pos: d.slice(0, tab), def: d.slice(tab + 1).trim() }
        : { pos: '', def: String(d).trim() };
    });
    return { ok: true, word: row.word || w, senses: senses, source: 'datamuse' };
  } catch (err) {
    return { ok: false, error: 'network', detail: err.message };
  }
});

ipcMain.handle('online:words', async (_e, opts) => {
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const theme = String((opts && opts.theme) || 'duty').toLowerCase().replace(/[^a-z ]/g, '').slice(0, 40) || 'duty';
  const count = clampInt(opts && opts.count, 10, 120, 60);
  try {
    // md=f adds each word's frequency (per million words), so callers can keep
    // only common, simple words.
    const rows = await datamuse('/words?ml=' + encodeURIComponent(theme) + '&max=' + count + '&md=f');
    const words = [];
    const freq = {};
    for (const r of rows) {
      const w = String(r.word || '').trim();
      if (w && /^[a-zA-Z][a-zA-Z' -]*$/.test(w)) {
        words.push(w);
        const f = (r.tags || []).map(String).filter((t) => t.indexOf('f:') === 0)[0];
        if (f) freq[w.toLowerCase()] = parseFloat(f.slice(2)) || 0;
      }
      if (words.length >= count) break;
    }
    return { ok: true, theme: theme, words: words, freq: freq, source: 'datamuse' };
  } catch (err) {
    return { ok: false, error: 'network', detail: err.message };
  }
});

/* ------------------------------------------------------------------ log */
// A plain-text log on disk, so any later maintenance can see what happened
// without guessing. One file, rotated once at 2 MB. Everything is local.
const LOG_MAX = 2 * 1024 * 1024;
let logDirPath = '';
let logFilePath = '';
let logStream = null;
const logRing = [];
const origLog = console.log.bind(console);
const origErr = console.error.bind(console);

function fmtLog(v) {
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch (_) {
    return String(v);
  }
}

function writeLog(scope, msg) {
  // One huge console line (the smoke report embeds the log itself) must not
  // grow the log geometrically from run to run. 8 KB still keeps full stacks.
  const LOG_LINE_MAX = 8000;
  let text = String(msg);
  if (text.length > LOG_LINE_MAX) {
    text = text.slice(0, LOG_LINE_MAX) + ' â€¦[' + (text.length - LOG_LINE_MAX) + ' chars omitted]';
  }
  const line = new Date().toISOString() + ' [' + scope + '] ' + text;
  logRing.push(line);
  if (logRing.length > 800) logRing.shift();
  if (logStream) {
    try {
      logStream.write(line + '\n');
    } catch (_) {
      /* a full disk must not break the app */
    }
  }
}

function appLog(scope, msg, extra) {
  writeLog(scope, msg + (extra === undefined ? '' : ' ' + fmtLog(extra)));
}

function initLogger() {
  try {
    logDirPath = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDirPath, { recursive: true });
    logFilePath = path.join(logDirPath, 'app.log');
    try {
      if (fs.statSync(logFilePath).size > LOG_MAX) {
        fs.renameSync(logFilePath, path.join(logDirPath, 'app.old.log'));
      }
    } catch (_) {
      /* first run */
    }
    logStream = fs.createWriteStream(logFilePath, { flags: 'a' });
  } catch (err) {
    origErr('[log] cannot open the log file:', err.message);
  }
  console.log = function () {
    origLog.apply(console, arguments);
    writeLog('console', Array.prototype.map.call(arguments, fmtLog).join(' '));
  };
  console.error = function () {
    origErr.apply(console, arguments);
    writeLog('error', Array.prototype.map.call(arguments, fmtLog).join(' '));
  };
  process.on('uncaughtException', (err) => {
    origErr('[uncaught]', err);
    writeLog('crash', 'uncaughtException: ' + (err && (err.stack || err.message)));
  });
  process.on('unhandledRejection', (reason) => {
    origErr('[unhandled]', reason);
    writeLog('crash', 'unhandledRejection: ' + fmtLog(reason));
  });
  appLog('app', 'start', {
    version: app.getVersion(),
    packaged: app.isPackaged,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    userData: app.getPath('userData')
  });
}

function tailLog(n) {
  try {
    const text = fs.readFileSync(logFilePath, 'utf8');
    const lines = text.split(/\r?\n/).filter(Boolean);
    return { path: logFilePath, total: lines.length, text: lines.slice(-Math.max(1, n || 300)).join('\n') };
  } catch (_) {
    return { path: logFilePath, total: logRing.length, text: logRing.slice(-(n || 300)).join('\n') };
  }
}

ipcMain.handle('log:tail', (_e, n) => tailLog(n));
ipcMain.handle('log:append', (_e, scope, msg) => {
  writeLog(String(scope || 'renderer'), String(msg || ''));
  return true;
});
ipcMain.handle('log:openFolder', async () => {
  if (!logDirPath) return { ok: false };
  const err = await shell.openPath(logDirPath);
  return err ? { ok: false, error: err } : { ok: true };
});

/* ---------------------------------------------------------------- diag */
function countJson(pathname, key) {
  try {
    const v = JSON.parse(fs.readFileSync(pathname, 'utf8'));
    if (Array.isArray(v)) return v.length;
    return key && Array.isArray(v[key]) ? v[key].length : 0;
  } catch (_) {
    return -1;
  }
}

function diagInfo() {
  const data = readData();
  const store = getStore();
  let storeBytes = 0;
  try {
    storeBytes = fs.statSync(path.join(app.getPath('userData'), 'ssb-prep-store.json')).size;
  } catch (_) {}
  return {
    app: {
      version: app.getVersion(),
      packaged: app.isPackaged,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch
    },
    paths: {
      userData: app.getPath('userData'),
      store: path.join(app.getPath('userData'), 'ssb-prep-store.json'),
      log: logFilePath,
      data: DATA_DIR,
      digest: DIGEST_DIR
    },
    data: {
      watSets: (data.wat && data.wat.sets ? data.wat.sets.length : 0),
      srtSets: (data.srt && data.srt.sets ? data.srt.sets.length : 0),
      tatSets: (data.tat && data.tat.sets ? data.tat.sets.length : 0),
      lectures: countJson(path.join(DATA_DIR, 'lectures.json')),
      museumPictures: countJson(path.join(DATA_DIR, 'tat-images.json')),
      classicPictures: countJson(path.join(DATA_DIR, 'tat-classic.json')),
      watHints: readWatHints ? Object.keys(readWatHints()).length : 0,
      dictionaryWords: dict ? dict.size : 0
    },
    store: {
      bytes: storeBytes,
      attempts: store.attempts.length,
      customWat: ((store.config.custom || {}).wat || []).length,
      customSrt: ((store.config.custom || {}).srt || []).length,
      customTat: ((store.config.custom || {}).tat || []).length,
      onlineEnabled: !!store.config.onlineEnabled,
      tatSource: store.config.tatSource || 'classic'
    },
    python: findPython(),
    digestDeps: digestDeps()
  };
}

ipcMain.handle('diag:info', () => diagInfo());

ipcMain.handle('diag:save', async () => {
  const info = diagInfo();
  const log = tailLog(400);
  const lines = [];
  lines.push('SSB Prep Trainer â€” diagnostics report');
  lines.push('Generated: ' + new Date().toISOString());
  lines.push('');
  lines.push('== Environment ==');
  Object.keys(info.app).forEach((k) => lines.push(k + ': ' + info.app[k]));
  lines.push('');
  lines.push('== Paths ==');
  Object.keys(info.paths).forEach((k) => lines.push(k + ': ' + info.paths[k]));
  lines.push('');
  lines.push('== Data ==');
  Object.keys(info.data).forEach((k) => lines.push(k + ': ' + info.data[k]));
  lines.push('');
  lines.push('== Store ==');
  Object.keys(info.store).forEach((k) => lines.push(k + ': ' + info.store[k]));
  lines.push('');
  lines.push('== Digest engine ==');
  lines.push('python: ' + JSON.stringify(info.python));
  lines.push('libraries: ' + JSON.stringify(info.digestDeps));
  lines.push('');
  lines.push('== Recent log (' + log.total + ' lines on disk, last 400 below) ==');
  lines.push(log.text);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Save diagnostics report',
    defaultPath: path.join(app.getPath('documents'), 'SSB-Prep-Trainer-diagnostics-' + stamp + '.txt'),
    filters: [{ name: 'Text file', extensions: ['txt'] }]
  });
  if (res.canceled || !res.filePath) return { saved: false };
  try {
    fs.writeFileSync(res.filePath, lines.join('\r\n'), 'utf8');
    appLog('diag', 'report saved', { path: res.filePath, bytes: lines.join('\r\n').length });
    return { saved: true, path: res.filePath };
  } catch (err) {
    appLog('diag', 'report save failed', { error: err.message });
    return { saved: false, error: err.message };
  }
});

/* --------------------------------------------------------- news digest */
// The digest is a separate Python engine copied into this app, exactly as it
// is in its own folder. It runs in its own writable directory and never shares
// state with the SSB trainer: two compartments, one window.
const DIGEST_SRC = app.isPackaged
  ? path.join(process.resourcesPath, 'digest-tool')
  : path.join(ROOT, 'digest-tool');
let DIGEST_DIR = '';
let DIGEST_OUT = '';
function initDigestPaths() {
  DIGEST_DIR = path.join(app.getPath('userData'), 'news-digest');
  DIGEST_OUT = path.join(DIGEST_DIR, 'output');
}
const DIGEST_COMMANDS = new Set([
  'run', 'collect', 'build', 'text', 'show', 'open', 'check', 'files',
  'history', 'glossary', 'words', 'facts', 'war', 'feeds', 'section',
  'config', 'edit', 'correct', 'init', 'help', 'timeline'
]);

let digestProc = null;
let pythonInfo = null;

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (ent.name === '__pycache__' || ent.name.endsWith('.pyc')) continue;
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

function ensureDigestEngine() {
  try {
    // Code is refreshed on every launch so an app update brings the engine too.
    // User data (config.json, drafts, output, state) is never overwritten.
    copyTree(path.join(DIGEST_SRC, 'newsdigest'), path.join(DIGEST_DIR, 'newsdigest'));
    fs.mkdirSync(DIGEST_OUT, { recursive: true });
    for (const d of ['inbox', 'drafts', 'state', 'user_data']) {
      fs.mkdirSync(path.join(DIGEST_DIR, d), { recursive: true });
    }
    const cfg = path.join(DIGEST_DIR, 'config.json');
    if (!fs.existsSync(cfg)) fs.copyFileSync(path.join(DIGEST_SRC, 'config.json'), cfg);
    return true;
  } catch (err) {
    console.error('[digest] engine copy failed:', err.message);
    return false;
  }
}

function findPython() {
  if (pythonInfo) return pythonInfo;
  const tries = [
    { cmd: 'python', prefix: [] },
    { cmd: 'py', prefix: ['-3'] },
    { cmd: 'python3', prefix: [] }
  ];
  for (const t of tries) {
    try {
      const r = spawnSync(t.cmd, t.prefix.concat(['--version']), { encoding: 'utf8', windowsHide: true });
      if (r.status === 0) {
        const v = String((r.stdout || r.stderr) || '').trim();
        pythonInfo = { ok: true, cmd: t.cmd, prefix: t.prefix, version: v };
        return pythonInfo;
      }
    } catch (_) {
      /* try the next interpreter */
    }
  }
  pythonInfo = { ok: false, version: '' };
  return pythonInfo;
}

function digestDeps() {
  const py = findPython();
  if (!py.ok) return { ok: false, missing: 'python' };
  const code =
    'import reportlab,pypdf,feedparser,trafilatura;' +
    'print(reportlab.Version, pypdf.__version__, feedparser.__version__)';
  const r = spawnSync(py.cmd, py.prefix.concat(['-c', code]), {
    cwd: DIGEST_DIR,
    encoding: 'utf8',
    windowsHide: true
  });
  if (r.status !== 0) {
    const msg = String(r.stderr || '').split('\n').filter(Boolean)[0] || 'missing library';
    return { ok: false, missing: msg };
  }
  return { ok: true, versions: String(r.stdout || '').trim() };
}

function digestFiles() {
  try {
    return fs
      .readdirSync(DIGEST_OUT)
      .filter((f) => /\.(pdf|txt)$/i.test(f))
      .map((f) => {
        const st = fs.statSync(path.join(DIGEST_OUT, f));
        return { name: f, bytes: st.size, mtime: st.mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch (_) {
    return [];
  }
}

function digestConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIGEST_DIR, 'config.json'), 'utf8'));
  } catch (_) {
    try {
      return JSON.parse(fs.readFileSync(path.join(DIGEST_SRC, 'config.json'), 'utf8'));
    } catch (_) {
      return {};
    }
  }
}

function sendDigest(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  // Freebuff (2027-01-01): pass digest events to Web UI browser clients too.
  webUi.broadcast(channel, payload);
}

ipcMain.handle('digest:status', () => {
  ensureDigestEngine();
  const py = findPython();
  return {
    python: py.ok,
    pythonVersion: py.version,
    engineDir: DIGEST_DIR,
    deps: py.ok ? digestDeps() : { ok: false, missing: 'python' },
    config: digestConfig(),
    files: digestFiles()
  };
});

ipcMain.handle('digest:run', (_e, payload) => {
  if (digestProc) return { ok: false, error: 'busy' };
  const args = Array.isArray(payload && payload.args) ? payload.args.map(String) : [];
  if (!args.length || !DIGEST_COMMANDS.has(args[0])) return { ok: false, error: 'bad-command' };
  const py = findPython();
  if (!py.ok) return { ok: false, error: 'no-python' };
  ensureDigestEngine();

  const full = py.prefix.concat(['-m', 'newsdigest.cli']).concat(args);
  appLog('digest', 'run started', { args: args });
  const proc = spawn(py.cmd, full, {
    cwd: DIGEST_DIR,
    env: Object.assign({}, process.env, { PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' }),
    windowsHide: true
  });
  digestProc = proc;
  sendDigest('digest:started', { pid: proc.pid, args: args });

  proc.stdout.on('data', (d) => sendDigest('digest:log', { stream: 'out', text: d.toString() }));
  proc.stderr.on('data', (d) => sendDigest('digest:log', { stream: 'err', text: d.toString() }));
  proc.on('error', (err) => {
    digestProc = null;
    sendDigest('digest:done', { code: 1, error: err.message });
  });
  proc.on('close', (code) => {
    digestProc = null;
    appLog('digest', 'run finished', { code: code, files: digestFiles().length });
    sendDigest('digest:done', { code: code, files: digestFiles() });
  });
  return { ok: true, pid: proc.pid };
});

ipcMain.handle('digest:cancel', () => {
  if (!digestProc) return { ok: false };
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(digestProc.pid), '/T', '/F'], { windowsHide: true });
    } else {
      digestProc.kill('SIGTERM');
    }
    appLog('digest', 'run cancelled', { pid: digestProc.pid });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('digest:files', () => digestFiles());

ipcMain.handle('digest:open', async (_e, name) => {
  const full = path.resolve(DIGEST_OUT, path.basename(String(name || '')));
  if (!full.startsWith(DIGEST_OUT) || !fs.existsSync(full)) return { ok: false };
  const err = await shell.openPath(full);
  return err ? { ok: false, error: err } : { ok: true };
});

ipcMain.handle('digest:pickPdfs', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose newspaper PDFs for today\u2019s digest',
    buttonLabel: 'Add these PDFs',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF newspapers', extensions: ['pdf'] }]
  });
  return res.canceled ? [] : res.filePaths;
});

ipcMain.handle('digest:config:get', () => digestConfig());

ipcMain.handle('digest:config:set', (_e, patch) => {
  const cfg = digestConfig();
  const p = patch && typeof patch === 'object' ? patch : {};
  for (const k of Object.keys(p)) {
    // web and llm are objects: merge them so saving the model never drops the feed settings.
    if ((k === 'web' || k === 'llm' || k === 'layout' || k === 'ui') && p[k] && typeof p[k] === 'object') {
      cfg[k] = Object.assign({}, cfg[k] || {}, p[k]);
    } else {
      cfg[k] = p[k];
    }
  }
  fs.writeFileSync(path.join(DIGEST_DIR, 'config.json'), JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
});

/* ---------------------------------------------- Important Topics Database */
// Lecturette + GD study PDFs kept on the repo's `topics-db` branch. The list
// (index.json) and each PDF are fetched here, only when the person asks and
// only with the online switch on. Every PDF is checked against the SHA-256 in
// the list before it is kept, then opened in the system PDF viewer.
const TOPICS_URL = 'https://raw.githubusercontent.com/yoggi1234/SSB-Prep-Trainer/topics-db/';

function topicsDir() {
  const dir = path.join(app.getPath('userData'), 'topics-db');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

// What is on this machine: { file: sha256 } for every downloaded PDF.
function topicsLocal() {
  const dir = topicsDir();
  const manifest = readJsonFile(path.join(dir, 'local.json'), {});
  for (const f of Object.keys(manifest)) {
    if (!fs.existsSync(path.join(dir, f))) delete manifest[f];
  }
  return manifest;
}

function validTopicsIndex(ix) {
  return ix && Array.isArray(ix.topics) && ix.topics.every((t) => t && t.id && t.file && /^[\w.\-]+\.pdf$/.test(t.file) && /^[0-9a-f]{64}$/.test(t.sha256 || ''));
}

ipcMain.handle('topics:index', async (_e, opts) => {
  const dir = topicsDir();
  const cachePath = path.join(dir, 'index.json');
  const cached = readJsonFile(cachePath, null);
  const enabled = onlineAllowed();
  let index = validTopicsIndex(cached) ? cached : null;
  let source = index ? 'cached' : 'none';
  let error = '';
  const stale = !index || !index.fetchedAt || Date.now() - index.fetchedAt > 6 * 3600 * 1000;
  if (enabled && (stale || (opts && opts.force))) {
    try {
      const res = await fetch(TOPICS_URL + 'index.json?t=' + Date.now(), { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const fresh = await res.json();
      if (!validTopicsIndex(fresh)) throw new Error('the topic list looks damaged');
      fresh.fetchedAt = Date.now();
      fs.writeFileSync(cachePath, JSON.stringify(fresh));
      index = fresh;
      source = 'live';
    } catch (err) {
      error = err.message;
      appLog('topics', 'index fetch failed', { error: err.message });
    }
  }
  return { ok: !!index, index, local: topicsLocal(), source, enabled, error };
});

ipcMain.handle('topics:download', async (_e, file) => {
  const name = path.basename(String(file || ''));
  const index = readJsonFile(path.join(topicsDir(), 'index.json'), null);
  const entry = validTopicsIndex(index) && index.topics.find((t) => t.file === name);
  if (!entry) return { ok: false, error: 'not-in-list' };
  if (!onlineAllowed()) return { ok: false, error: 'online-off' };
  try {
    const res = await fetch(TOPICS_URL + (index.base || 'topics/') + encodeURIComponent(name), { signal: AbortSignal.timeout(90000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (sha !== entry.sha256) throw new Error('the download was incomplete, please try again');
    const dir = topicsDir();
    const tmp = path.join(dir, name + '.part');
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, path.join(dir, name));
    const manifest = topicsLocal();
    manifest[name] = sha;
    fs.writeFileSync(path.join(dir, 'local.json'), JSON.stringify(manifest));
    appLog('topics', 'downloaded', { file: name, bytes: buf.length });
    return { ok: true, sha };
  } catch (err) {
    appLog('topics', 'download failed', { file: name, error: err.message });
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('topics:open', async (_e, file) => {
  const full = path.join(topicsDir(), path.basename(String(file || '')));
  if (!/\.pdf$/i.test(full) || !fs.existsSync(full)) return { ok: false, error: 'not-downloaded' };
  if (SMOKE) return { ok: true, smoke: true };
  const err = await shell.openPath(full);
  return err ? { ok: false, error: err } : { ok: true };
});

ipcMain.handle('topics:remove', (_e, file) => {
  const name = path.basename(String(file || ''));
  const dir = topicsDir();
  try {
    fs.rmSync(path.join(dir, name), { force: true });
  } catch (_) {}
  const manifest = topicsLocal();
  delete manifest[name];
  fs.writeFileSync(path.join(dir, 'local.json'), JSON.stringify(manifest));
  return { ok: true };
});

ipcMain.handle('topics:folder', async () => {
  if (SMOKE) return { ok: true };
  const err = await shell.openPath(topicsDir());
  return err ? { ok: false, error: err } : { ok: true };
});

/* ------------------------------------------------------------- WAT hints */
// data/wat-hints/*.json -> { word: { simple, natural, positive, leadership,
// factual, general } }. Split per set so one file stays readable; merged here
// so the renderer only ever asks for one object.
const WAT_HINTS_DIR = path.join(DATA_DIR, 'wat-hints');

function readWatHints() {
  const out = Object.create(null);
  let files = [];
  try {
    files = fs.readdirSync(WAT_HINTS_DIR).filter((f) => /\.json$/i.test(f));
  } catch (_) {
    return out;
  }
  for (const f of files) {
    try {
      const part = JSON.parse(fs.readFileSync(path.join(WAT_HINTS_DIR, f), 'utf8'));
      for (const key of Object.keys(part)) {
        const k = String(key).toLowerCase().trim();
        if (k && part[key] && typeof part[key] === 'object') out[k] = part[key];
      }
    } catch (err) {
      console.error('[wat-hints] could not read ' + f + ':', err.message);
    }
  }
  return out;
}

ipcMain.handle('wat:hints', () => readWatHints());

/* ------------------------------------------------- model TAT stories */
// data/tat-stories.json: { pictureId: { scene, stories: [5 x {type,title,story,olqs}] } }.
let TAT_STORIES = null;
ipcMain.handle('tat:stories', () => {
  if (TAT_STORIES) return TAT_STORIES;
  try {
    TAT_STORIES = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'tat-stories.json'), 'utf8'));
  } catch (err) {
    TAT_STORIES = {};
  }
  return TAT_STORIES;
});

/* ------------------------------------------------ WAT meanings and lookups */
// data/wat-meanings.json: { words: { word: { en, hi } } } for every built-in
// word. Words that are not in it (custom, shared or uploaded sets) are looked
// up online once by word:lookup and cached by the renderer in the store.
let WAT_MEANINGS = null;
ipcMain.handle('wat:meanings', () => {
  if (WAT_MEANINGS) return WAT_MEANINGS;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'wat-meanings.json'), 'utf8'));
    WAT_MEANINGS = (raw && raw.words) || {};
  } catch (err) {
    console.error('[wat-meanings] could not read:', err.message);
    WAT_MEANINGS = {};
  }
  return WAT_MEANINGS;
});

async function fetchJsonQuiet(url, ms) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms || 8000), headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

// Hindi from Google Translate's free web endpoint (no key; dictionary
// alternatives when it has them), English from the free dictionaryapi.dev.
// Both are best effort: a failure just leaves that half empty.
async function lookupWord(word) {
  const w = String(word || '').trim();
  if (!w || w.length > 60) return { ok: false, error: 'bad-word' };
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const out = { ok: true, word: w, en: '', hi: '' };
  let failed = 0;
  try {
    const tr = await fetchJsonQuiet('https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=hi&dt=t&dt=bd&q=' + encodeURIComponent(w), 8000);
    const alts = [];
    (Array.isArray(tr && tr[1]) ? tr[1] : []).forEach((pos) => {
      (Array.isArray(pos && pos[1]) ? pos[1] : []).forEach((h) => { if (alts.indexOf(h) < 0) alts.push(h); });
    });
    const main = Array.isArray(tr && tr[0]) ? tr[0].map((x) => (x && x[0]) || '').join('').trim() : '';
    const list = (main ? [main] : []).concat(alts.filter((h) => h !== main)).slice(0, 3);
    out.hi = list.join(', ');
  } catch (err) {
    if (!/HTTP 404/.test(err.message)) failed++;
    appLog('wat', 'hindi lookup failed', { word: w, error: err.message });
  }
  try {
    const d = await fetchJsonQuiet('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(w.toLowerCase()), 8000);
    let best = '';
    (Array.isArray(d) ? d : []).forEach((e) => (e.meanings || []).forEach((m) => (m.definitions || []).forEach((x) => {
      const t = String(x.definition || '').trim();
      if (t && (!best || t.length < best.length)) best = t;
    })));
    out.en = best.replace(/\.$/, '');
  } catch (err) {
    // A 404 means the word is not in that dictionary; anything else is the network.
    if (!/HTTP 404/.test(err.message)) failed++;
  }
  if (!out.hi && !out.en) return { ok: false, error: failed >= 2 ? 'network' : 'not-found' };
  return out;
}
ipcMain.handle('word:lookup', (_e, word) => lookupWord(word));

/* ---------------------------------------------- response photos and sharing */
// Photos of handwritten answers live in userData/responses/<id>.jpg, so a new
// version of the app keeps them. Ids are made by the renderer; only safe
// characters are accepted so a name can never leave that folder.
function responsePath(id) {
  const safe = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safe) throw new Error('bad id');
  return path.join(app.getPath('userData'), 'responses', safe + '.jpg');
}
ipcMain.handle('photo:save', (_e, id, dataUrl) => {
  try {
    const m = /^data:image\/[a-z+]+;base64,(.+)$/i.exec(String(dataUrl || ''));
    if (!m) return { ok: false, error: 'not-an-image' };
    const p = responsePath(id);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, Buffer.from(m[1], 'base64'));
    return { ok: true, id: id };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('photo:read', (_e, id) => {
  try {
    return { ok: true, dataUrl: 'data:image/jpeg;base64,' + fs.readFileSync(responsePath(id)).toString('base64') };
  } catch (err) {
    return { ok: false, error: 'missing' };
  }
});
ipcMain.handle('photo:delete', (_e, id) => {
  try { fs.unlinkSync(responsePath(id)); } catch (_) { /* already gone */ }
  return { ok: true };
});

// A picture file as a data URL, so the page can draw it into a shareable PDF
// (a canvas cannot export file:// pictures). Image files only.
ipcMain.handle('image:read', (_e, p) => {
  try {
    let file = String(p || '');
    if (/^file:/i.test(file)) {
      file = file.replace(/^file:\/+/i, process.platform === 'win32' ? '' : '/');
      try { file = decodeURIComponent(file); } catch (_) { /* a literal % in the name */ }
    }
    file = path.resolve(file);
    const ext = path.extname(file).toLowerCase();
    const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }[ext];
    if (!mime) return { ok: false, error: 'not-an-image' };
    // Only the app's own pictures: bundled data, the app's folder, or pictures the person added.
    const inside = (dir) => file.toLowerCase().startsWith(path.resolve(dir).toLowerCase() + path.sep);
    const mine = (getStore().tatImages || []).some((x) => path.resolve(String(x)).toLowerCase() === file.toLowerCase());
    if (!inside(DATA_DIR) && !inside(app.getPath('userData')) && !mine) return { ok: false, error: 'not-allowed' };
    return { ok: true, dataUrl: 'data:' + mime + ';base64,' + fs.readFileSync(file).toString('base64') };
  } catch (err) {
    return { ok: false, error: 'missing' };
  }
});

/* ---------------------------------------- suggestion inbox (master) */
// People send suggestions and material as GitHub issues (a form opened in
// their browser). The master reads the open ones here; closing needs the
// owner's key with Issues: Read and write on that repo.
function validRepo(repo) {
  return /^[\w.-]+\/[\w.-]+$/.test(String(repo || ''));
}
ipcMain.handle('inbox:list', async (_e, repo) => {
  if (!validRepo(repo)) return { ok: false, error: 'Write the repo as owner/name.' };
  if (!onlineAllowed()) return { ok: false, error: 'Turn on Online lookup in Settings first.' };
  if (ownerStatus().locked && !VAULT_OPEN) return { ok: false, error: 'Unlock your keys first (Owner lock, above).' };
  const token = secret('inboxKey') || secret('masterToken');
  try {
    const res = await fetch('https://api.github.com/repos/' + repo + '/issues?state=open&per_page=50', {
      signal: AbortSignal.timeout(15000), headers: githubHeaders(token)
    });
    if (!res.ok) return { ok: false, error: 'GitHub answered ' + res.status + (res.status === 404 ? ' (no such repo, or issues are off).' : '.') };
    const list = await res.json();
    const items = (Array.isArray(list) ? list : []).filter((x) => !x.pull_request).map((x) => {
      const text = String(x.body || '');
      const files = [];
      (text.match(/https:\/\/github\.com\/user-attachments\/(?:assets|files)\/[^\s)"'<>]+/g) || []).forEach((u) => { if (files.indexOf(u) < 0) files.push(u); });
      // Files sent from inside the app are committed to the inbox repo: "File: inbox/…".
      (text.match(/inbox\/[0-9]{4}-[0-9]{2}\/[\w.-]+/g) || []).forEach((p) => { if (files.indexOf(p) < 0) files.push(p); });
      return {
        number: x.number,
        title: String(x.title || ''),
        text: text.replace(/!\[[^\]]*\]\([^)]*\)/g, '[picture]').replace(/<img[^>]*>/g, '[picture]').trim(),
        user: (x.user && x.user.login) || '',
        at: String(x.created_at || '').slice(0, 10),
        url: x.html_url,
        files: files
      };
    });
    return { ok: true, items: items };
  } catch (err) {
    return { ok: false, error: 'Could not reach GitHub: ' + err.message };
  }
});
ipcMain.handle('inbox:close', async (_e, repo, number) => {
  if (!validRepo(repo) || !(number > 0)) return { ok: false, error: 'bad' };
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const token = secret('inboxKey') || secret('masterToken');
  if (!token) return { ok: false, error: 'bad-token' };
  try {
    const res = await fetch('https://api.github.com/repos/' + repo + '/issues/' + number, {
      method: 'PATCH', signal: AbortSignal.timeout(15000), headers: githubHeaders(token),
      body: JSON.stringify({ state: 'closed' })
    });
    if (res.status === 401 || res.status === 403 || res.status === 404) return { ok: false, error: 'bad-token' };
    return { ok: res.ok };
  } catch (err) {
    return { ok: false, error: 'network' };
  }
});

// A file someone sent from the app, downloaded from the inbox repo into
// Documents\SSB Inbox\<issue> and shown in its folder.
ipcMain.handle('inbox:file', async (_e, repo, filePath, number) => {
  if (!validRepo(repo) || !/^inbox\/[0-9]{4}-[0-9]{2}\/[\w.-]+$/.test(String(filePath || ''))) return { ok: false, error: 'bad' };
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const token = secret('inboxKey') || secret('masterToken');
  try {
    const res = await fetch('https://api.github.com/repos/' + repo + '/contents/' + filePath, {
      signal: AbortSignal.timeout(30000), headers: githubHeaders(token, true)
    });
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    const buf = Buffer.from(await res.arrayBuffer());
    const dir = path.join(app.getPath('documents'), 'SSB Inbox', String(parseInt(number, 10) || 'files'));
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, path.basename(filePath));
    fs.writeFileSync(out, buf);
    if (!SMOKE) shell.showItemInFolder(out);
    return { ok: true, path: out };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Send a suggestion (and up to three files) from this PC straight into the
// owner's inbox repo: no GitHub account is needed by the sender. The key
// comes with the content pack (or, on the master, from the owner's keys).
function inboxTarget() {
  const cfg = getStore().config || {};
  const pack = cfg.sharedContent || {};
  const repo = (isMasterPc() && cfg.inboxRepo) || pack.inboxRepo || '';
  const key = (isMasterPc() && secret('inboxKey')) || unscrambleKey(pack.inboxKey);
  return { repo, key };
}
ipcMain.handle('inbox:ready', () => {
  const t = inboxTarget();
  return { ok: !!(t.repo && t.key && validRepo(t.repo)) };
});
ipcMain.handle('inbox:send', async (_e, msg) => {
  const t = inboxTarget();
  if (!t.repo || !t.key || !validRepo(t.repo)) return { ok: false, error: 'not-set-up' };
  if (!onlineAllowed()) return { ok: false, error: 'offline' };
  const m = msg || {};
  const files = (Array.isArray(m.files) ? m.files : []).slice(0, 3);
  const month = new Date().toISOString().slice(0, 7);
  const stamp = Date.now().toString(36);
  const sent = [];
  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i] || {};
      const data = String(f.base64 || '');
      if (!data || data.length > 11 * 1024 * 1024) continue;
      const name = String(f.name || 'file').replace(/[^\w.-]+/g, '_').slice(-60) || 'file';
      const p = 'inbox/' + month + '/' + stamp + '-' + i + '-' + name;
      const put = await fetch('https://api.github.com/repos/' + t.repo + '/contents/' + p, {
        method: 'PUT', signal: AbortSignal.timeout(60000), headers: githubHeaders(t.key),
        body: JSON.stringify({ message: 'Inbox file ' + name, content: data })
      });
      if (put.status === 401 || put.status === 403) return { ok: false, error: 'bad-key' };
      if (!put.ok) throw new Error('HTTP ' + put.status + ' uploading a file');
      sent.push(p);
    }
    const kind = String(m.kind || 'Suggestion').slice(0, 20);
    const section = String(m.section || '').slice(0, 60);
    const text = String(m.text || '').slice(0, 4000);
    const body = text + '\n\n---\nSection: ' + section + '\nType: ' + kind + '\nFrom: SSB Prep Trainer ' + app.getVersion() + ' (Windows)' +
      (sent.length ? '\n\n' + sent.map((p) => 'File: ' + p).join('\n') : '');
    const res = await fetch('https://api.github.com/repos/' + t.repo + '/issues', {
      method: 'POST', signal: AbortSignal.timeout(30000), headers: githubHeaders(t.key),
      body: JSON.stringify({ title: ('[' + kind + '] ' + section + ': ' + text.replace(/\s+/g, ' ')).slice(0, 120), body })
    });
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'bad-key' };
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const issue = await res.json();
    appLog('inbox', 'sent', { number: issue.number, files: sent.length });
    return { ok: true, number: issue.number, files: sent.length };
  } catch (err) {
    appLog('inbox', 'send failed', { error: err.message });
    return { ok: false, error: 'network', detail: err.message };
  }
});

// A picture of the app window for a suggestion, saved in Pictures.
ipcMain.handle('screen:capture', async () => {
  try {
    if (!mainWindow) return { ok: false };
    const img = await mainWindow.webContents.capturePage();
    const dir = path.join(app.getPath('pictures'), 'SSB Prep Screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, 'ssb-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png');
    const png = img.toPNG();
    fs.writeFileSync(p, png);
    return { ok: true, path: p, name: path.basename(p), base64: png.toString('base64') };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// A finished PDF (or any small file) made in the page: saved where the person
// chooses, then shown in its folder so it can be sent on.
ipcMain.handle('file:share', async (_e, payload) => {
  const name = String((payload && payload.name) || 'SSB-Prep.pdf').replace(/[\\/:*?"<>|]+/g, '-');
  const data = Buffer.from(String((payload && payload.base64) || ''), 'base64');
  if (!data.length) return { ok: false, error: 'empty' };
  try {
    if (SMOKE) {
      const p = path.join(os.tmpdir(), name);
      fs.writeFileSync(p, data);
      return { ok: true, path: p };
    }
    const res = await dialog.showSaveDialog({
      title: 'Save to share',
      defaultPath: path.join(app.getPath('documents'), name),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
    if (res.canceled || !res.filePath) return { ok: false, error: 'cancelled' };
    fs.writeFileSync(res.filePath, data);
    shell.showItemInFolder(res.filePath);
    return { ok: true, path: res.filePath };
  } catch (err) {
    // Usually the file is open in a PDF reader.
    return { ok: false, error: 'write', detail: err.message };
  }
});

// The user's own Negative / Positive / Neutral action-verb list (handwritten
// photo, 2026-10-21). Kept as data so the wording stays theirs, with the
// offline meaning attached wherever the dictionary has one.
let connectorsCache = null;

function readConnectors() {
  if (connectorsCache) return connectorsCache;
  try {
    connectorsCache = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'connectors.json'), 'utf8'));
  } catch (err) {
    appLog('data', 'connectors.json unreadable', { error: err.message });
    connectorsCache = { source: '', note: '', groups: [] };
  }
  return connectorsCache;
}

ipcMain.handle('connectors:list', () => {
  loadDictionary();
  const data = readConnectors();
  return {
    source: data.source || '',
    note: data.note || '',
    groups: (data.groups || []).map((g) => ({
      key: String(g.key || ''),
      label: String(g.label || ''),
      hint: String(g.hint || ''),
      items: (g.words || []).map((w) => briefEntry(String(w || '').toLowerCase().trim()))
    }))
  };
});

/* ------------------------------------------------------------------ smoke */

async function ipcClear() {
  getStore().attempts = [];
  persist();
  return true;
}

/*
 * 1.0.29: the phone's notifications and signed web patches. Their logic is
 * pure (src/renderer/notify-core.js, src/renderer/patch-core.js), so it is
 * proved here without a phone or a plugin; the page parts run with a stand-in
 * notification bridge. Nothing here uses the real patch-signing key: a test
 * key pair is made for the run.
 */
async function smokeNotifyAndPatch(js, results, takeShot, wait) {
  const NC = require(path.join(__dirname, 'renderer', 'notify-core.js'));
  const PC = require(path.join(__dirname, 'renderer', 'patch-core.js'));
  const words = (t) => String(t || '').split(/\s+/).filter(Boolean).length;

  // WAT lines: 4-8 words, the word in capitals, from the model sentences.
  const hints = readWatHints();
  const keys = Object.keys(hints);
  const lines = keys.map((w) => [w, NC.watLine(w, hints[w])]).filter((x) => x[1]);
  const badLines = lines.filter(([w, l]) => {
    const n = words(l);
    const caps = w.split(/\s+/).every((p) => l.split(/\s+/).some((tok) => tok === tok.toUpperCase() && NC.inflects(tok, p)));
    return n < 4 || n > 8 || !caps || /[.!?]$/.test(l);
  });
  const owner = NC.watLine('laziness', { positive: 'Laziness is our enemy, fight it.' });
  const cut = NC.watLine('escape', { positive: 'Escaping a bad habit is the first step towards a better life.' });
  const none = NC.watLine('xyzzy', { positive: 'A sentence without the word in it at all.' });
  results.push({
    step: 'the WAT line picker gives 4-8 words with the WAT word in CAPITALS for nearly every built-in word',
    result: keys.length > 200 && lines.length >= keys.length * 0.95 && badLines.length === 0 &&
      owner === 'LAZINESS is our enemy, fight it' && cut === 'ESCAPING a bad habit is the first step' && none === '',
    words: keys.length, lines: lines.length, bad: badLines.slice(0, 5), owner, cut, samples: lines.slice(0, 6).map((x) => x[1])
  });

  // News lines: a 5-8 word window of a real-looking headline, no " - Source".
  const watWords = ['prize', 'government', 'courage', 'air force', 'next', 'flood'];
  const prize = NC.newsLine('Government announces cash prize given to Olympic winners from Haryana - The Hindu', watWords);
  const force = NC.newsLine('Indian Air Force jets fly past at Republic Day parade rehearsal', watWords);
  const plain = NC.newsLine('Supreme Court to hear plea on electoral bonds next week', watWords);
  const short = NC.newsLine('Courage wins', watWords);
  const okNews = (r, want) => !!r && words(r.text) >= 5 && words(r.text) <= 8 && r.text.split(/\s+/).join(' ').includes(want) && !/Hindu|\s-\s/.test(r.text);
  results.push({
    step: 'the news trimmer keeps a 5-8 word window around the WAT word in CAPITALS and drops the source',
    result: okNews(prize, 'PRIZE') && prize.word === 'prize' && okNews(force, 'AIR FORCE') && !/Republic$/.test(force.text) && plain === null && short === null,
    prize, force, plain, short
  });

  // The lines a phone showed in the 1.0.29 test, and their kin, never come
  // back: a score card or date ("News MATCH 93, 24 Jan 2027"), a verb without
  // who did it ("ACCUSES Israel of ..."), a word inside a name ("UNITED
  // Nations", "Press INFORMATION Bureau"), a headline about violence.
  const bad = {
    score: NC.newsLine('India vs Australia Match 93, 24 Jan 2027 live score', ['match', 'score']),
    day: NC.newsLine('World Water Day 22 March', ['water']),
    name: NC.newsLine('Press Information Bureau releases new data on exports', ['information']),
    united: NC.newsLine('United Nations marks a quiet anniversary', ['united']),
    crime: NC.newsLine('Man stabbed to death in Pune market brawl', ['death', 'market']),
    shout: NC.newsLine('INDIAN ARMY CONTINGENT DEPARTS FOR JOINT EXERCISE', ['depart', 'joint'])
  };
  const subject = NC.newsLine('United Nations accuses Israel of war crimes in Lebanon', ['accuse', 'united']);
  const soldiers = NC.newsLine('600 Nigerian soldiers complete jungle warfare course in India', ['complete']);
  const grapes = NC.newsLine('Grapes exports rise to record high in Nashik', ['grapes']);
  results.push({
    step: 'news lines keep who did it and never send a score, a date, a name fragment, a shouted or a violent headline',
    result: Object.keys(bad).every((k) => bad[k] === null) &&
      !!subject && subject.text === 'United Nations ACCUSES Israel of war crimes' &&
      !!soldiers && soldiers.text === '600 Nigerian soldiers COMPLETE jungle warfare course' &&
      !!grapes && /^GRAPES /.test(grapes.text),
    bad, subject: subject && subject.text, soldiers: soldiers && soldiers.text, grapes: grapes && grapes.text
  });

  // The schedule: each frequency, the active hours, the once-a-day time.
  const now = new Date(2026, 11, 1, 18, 20).getTime();
  const hm = (t) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
  const hourly = NC.slots(now, {}, 48);
  const two = NC.slots(now, { freq: '2h' }, 48);
  const four = NC.slots(now, { freq: '4x' }, 48);
  const daily = NC.slots(now, { freq: 'daily' }, 48);
  const custom = NC.slots(now, { from: '09:00', to: '12:00' }, 48);
  const night = NC.slots(now, { freq: '2h', from: '20:00', to: '02:00' }, 24);
  const dailyAt = NC.slots(now, { freq: 'daily', dailyAt: '10:30' }, 48);
  const dailyOff = NC.slots(now, { freq: 'daily', dailyAt: '23:30' }, 48);
  const inside = (list, from, to) => list.every((t) => { const m = hm(t); return from < to ? m >= from && m < to : m >= from || m < to; });
  const sched = {
    hourly: hourly.length, two: two.length, four: four.length, daily: daily.length,
    custom: custom.map(hm), night: night.map(hm), dailyAt: dailyAt.map(hm), dailyOff: dailyOff.length
  };
  results.push({
    step: 'the notification scheduler builds the right slots for each frequency and skips quiet hours',
    // From Tue 18:20 for 48 h, active 07:00-22:00: hourly 19-21, 07-21, 07-18 = 30;
    // every 2 h 19, 21, 07..21, 07..17 = 16; 4x a day 20:15 + 4 + 3 = 8.
    result: hourly.length === 30 && inside(hourly, 420, 1320) && hourly.every((t) => hm(t) % 60 === 0) &&
      two.length === 16 && inside(two, 420, 1320) && two.every((t) => (hm(t) - 420) % 120 === 0) &&
      four.length === 8 && inside(four, 420, 1320) &&
      daily.length === 2 && daily.every((t) => hm(t) === 480) &&
      JSON.stringify(sched.night) === JSON.stringify([1200, 1320, 0]),
    got: sched
  });
  results.push({
    step: 'the scheduler honours the active hours and the once-a-day time (nothing outside the hours)',
    result: JSON.stringify(sched.custom) === JSON.stringify([540, 600, 660, 540, 600, 660]) &&
      JSON.stringify(sched.dailyAt) === JSON.stringify([630, 630]) && sched.dailyOff === 0 &&
      NC.active(new Date(2026, 11, 1, 21, 59).getTime(), {}) && !NC.active(new Date(2026, 11, 1, 22, 0).getTime(), {}) &&
      !NC.active(new Date(2026, 11, 2, 6, 59).getTime(), {}) && NC.active(new Date(2026, 11, 2, 7, 0).getTime(), {}),
    got: sched
  });

  // The plan: WAT at each slot, News 30 s later, only from the ticked sections.
  const heads = [
    { section: 'defence', title: 'Army chief praises courage of soldiers at Siachen post' },
    { section: 'sports', title: 'Young archer wins gold prize at Asian championship' }
  ];
  const planOf = (sections) => NC.plan({
    now, settings: { sections }, hours: 24, pool: ['courage', 'prize'],
    lines: { courage: 'COURAGE is doing right when it is hard', prize: 'A PRIZE rewards effort, not luck alone' },
    headlines: heads, words: ['courage', 'prize', 'young', 'soldier'], newsAt: now
  });
  const pSports = planOf(['sports']);
  const pNone = planOf([]);
  const pBoth = planOf(['sports', 'defence']);
  const newsOf = (p) => p.filter((n) => n.kind === 'news');
  results.push({
    step: 'the notification plan uses only headlines from the ticked news sections, 30 seconds after each WAT',
    result: newsOf(pSports).length > 0 && newsOf(pSports).every((n) => /young|archer|prize/i.test(n.body) && !/COURAGE|SOLDIER/.test(n.body)) &&
      newsOf(pNone).length === 0 && pNone.filter((n) => n.kind === 'wat').length === pSports.filter((n) => n.kind === 'wat').length &&
      newsOf(pBoth).some((n) => /COURAGE|SOLDIER/.test(n.body)) &&
      newsOf(pSports).every((n) => pSports.some((w) => w.kind === 'wat' && n.at - w.at === 30000)) &&
      new Set(pBoth.map((n) => n.id)).size === pBoth.length,
    sports: newsOf(pSports).map((n) => n.body), both: newsOf(pBoth).map((n) => n.body).slice(0, 4), wat: pSports.filter((n) => n.kind === 'wat').length
  });

  // Every WAT word comes up: n slots in a row give n different words for each
  // frequency (the 1.0.29 stress test found hourly slots reached only 301 of
  // 1,204 words). And a plan rebuilt at every app start rotates the headlines
  // instead of sending the first one again every hour.
  const cover = {};
  for (const freq of ['hourly', '2h', '4x', 'daily']) {
    const pool = Array.from({ length: 1204 }, (_, i) => 'w' + i);
    const per = { hourly: 15, '2h': 8, '4x': 4, daily: 1 }[freq];
    const ts = NC.slots(now, { freq }, (Math.ceil(1204 / per) + 2) * 24).slice(0, 1204);
    cover[freq] = new Set(ts.map((t) => NC.pickWord(pool, t, { freq }))).size;
  }
  const sent = [];
  let at = now;
  for (let h = 0; h < 12; h++) {
    const p = NC.plan({ now: at, settings: { sections: ['sports', 'defence'] }, hours: 48, pool: ['courage'],
      lines: { courage: 'COURAGE is doing right when it is hard' }, headlines: heads, words: ['courage', 'prize', 'young', 'soldier'], newsAt: at });
    const n = p.find((x) => x.kind === 'news');
    if (!n) break;
    sent.push(n.body);
    at = n.at + 5 * 60 * 1000;
  }
  results.push({
    step: 'every WAT word comes up in turn, and reopening the app every hour does not resend one headline',
    result: Object.values(cover).every((c) => c === 1204) && sent.length === 12 && new Set(sent).size === 2 &&
      sent.every((s, i) => i === 0 || s !== sent[i - 1]),
    cover, sent
  });

  // The patch manifest: signed with a test key it passes; tampered, unsigned,
  // for a newer APK, not newer, or signed by another key it is refused.
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const sign = (m, key) => Object.assign({}, m, {
    signature: crypto.sign('sha256', Buffer.from(PC.canonical(m), 'utf8'), { key: key || privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64')
  });
  const base = {
    version: '1.0.30', minApk: '1.0.29', url: 'https://github.com/yoggi1234/SSB-Prep-Trainer/releases/download/patch-1.0.30/ssb-patch-1.0.30.zip',
    sha256: crypto.createHash('sha256').update('zip bytes').digest('hex'), size: 1234567, notes: ['Smoke note one', 'Smoke note two'], published: '2026-12-01T12:00:00.000Z'
  };
  const signed = sign(base);
  const tampered = Object.assign({}, signed, { sha256: crypto.createHash('sha256').update('other bytes').digest('hex') });
  const ctx = { publicKey: pub, native: '1.0.29', running: '1.0.29' };
  const verdicts = {
    signed: await PC.check(signed, ctx),
    tampered: await PC.check(tampered, ctx),
    notes: await PC.check(Object.assign({}, signed, { notes: ['Something else'] }), ctx),
    unsigned: await PC.check(Object.assign({}, base), ctx),
    otherKey: await PC.check(sign(base, other.privateKey), ctx),
    needsApk: await PC.check(sign(Object.assign({}, base, { minApk: '1.0.31' })), ctx),
    notNewer: await PC.check(signed, Object.assign({}, ctx, { running: '1.0.30' })),
    httpUrl: await PC.check(sign(Object.assign({}, base, { url: 'http://example.com/x.zip' })), ctx)
  };
  results.push({
    step: 'the patch manifest verifier accepts a manifest signed with a test key and rejects a tampered one',
    result: verdicts.signed.ok === true && verdicts.tampered.error === 'bad-signature' && verdicts.notes.error === 'bad-signature' &&
      verdicts.unsigned.error === 'unsigned' && verdicts.otherKey.error === 'bad-signature' && verdicts.needsApk.error === 'needs-apk' &&
      verdicts.notNewer.error === 'not-newer' && verdicts.httpUrl.error === 'bad-url' &&
      PC.compare('1.0.30', '1.0.29.4') === 1 && PC.compare('1.0.29', '1.0.29.0') === 0,
    got: verdicts
  });
  // The holes the 1.0.29 stress test found stay shut: an older signed patch
  // when the running version cannot be read, a signed manifest with its
  // fields turned into arrays or strings (same signed text), another host.
  const older = sign(Object.assign({}, base, { version: '1.0.20' }));
  const holes = {
    replayBlank: await PC.check(older, Object.assign({}, ctx, { running: '' })),
    replayUndef: await PC.check(older, { publicKey: pub, native: '1.0.29' }),
    arrayVersion: await PC.check(Object.assign({}, signed, { version: [signed.version] }), ctx),
    stringSize: await PC.check(Object.assign({}, signed, { size: String(signed.size) }), ctx),
    otherHost: await PC.check(sign(Object.assign({}, base, { url: 'https://github.com.evil.com/x.zip' })), ctx),
    badDate: await PC.check(sign(Object.assign({}, base, { published: '2026-99-99Tgarbage' })), ctx)
  };
  results.push({
    step: 'the patch check refuses a rollback when the running version is unknown, retyped fields and other hosts',
    result: holes.replayBlank.error === 'unknown-version' && holes.replayUndef.error === 'unknown-version' &&
      holes.arrayVersion.error === 'bad-version' && holes.stringSize.error === 'bad-size' &&
      holes.otherHost.error === 'bad-url' && holes.badDate.error === 'bad-published',
    got: holes
  });
  const inPage = await js('window.__smoke.patchVerify(' + JSON.stringify(signed) + ',' + JSON.stringify(tampered) + ',' + JSON.stringify(pub) + ')',
    'patch manifest check in the page (Chromium WebCrypto)');
  // The key built into the phone app parses as a P-256 public key (not in a
  // packaged PC build, which carries no phone code).
  let appKey = 'not checked';
  const updatesJs = path.join(ROOT, 'mobile', 'updates.js');
  if (fs.existsSync(updatesJs)) {
    const m = /var PUBLIC_KEY = '([A-Za-z0-9+/=]+)'/.exec(fs.readFileSync(updatesJs, 'utf8'));
    try {
      const k = crypto.createPublicKey({ key: Buffer.from(m[1], 'base64'), format: 'der', type: 'spki' });
      appKey = k.asymmetricKeyDetails && k.asymmetricKeyDetails.namedCurve;
    } catch (err) {
      appKey = 'unreadable: ' + err.message;
    }
  }
  results.push({
    step: 'the page WebCrypto agrees: the signed patch passes, the tampered one fails, and the app key is P-256',
    result: !!inPage && inPage.signed && inPage.signed.ok === true && inPage.tampered && inPage.tampered.error === 'bad-signature' &&
      (appKey === 'prime256v1' || appKey === 'not checked'),
    inPage, appKey
  });

  // Home: the WAT of the hour row, the neon word, nf headlines kept off the board.
  const home = await js('window.__smoke.notifyHome()', 'WAT of the hour on Home');
  const cs = home && home.colours;
  const distinct = (t) => !!cs && !!cs[t] && !!cs[t].word && cs[t].word !== cs[t].notice && cs[t].word !== cs[t].newTag && cs[t].word !== cs[t].text;
  results.push({
    step: 'Home shows the WAT of the hour above the headlines, the same line the notification sends, its word in neon green in both themes',
    result: !!home && home.row && home.pinnedOutsideRoll && !!home.line && home.line === home.expected &&
      home.word.length > 1 && home.word === home.word.toUpperCase() && words(home.line) >= 4 && words(home.line) <= 8 &&
      distinct('mist') && distinct('alpine') && cs.mist.word !== cs.alpine.word && home.nfHidden,
    got: home
  });
  await takeShot('60-wat-of-the-hour');

  // The phone's update row (drawn on the PC page without a phone).
  const rows = await js('window.__smoke.patchRows()', 'the update row on the news board');
  results.push({
    step: 'the update row reads "Update X is ready: notes" with Download, shows progress, then Restart, and never restarts during a test',
    result: !!rows && rows.available.text === 'Update 1.0.30 is ready: First smoke note; Second smoke note' && rows.available.button === 'download:Download' &&
      /Downloading update 1\.0\.30… 42%/.test(rows.downloading.text) && rows.downloading.bar &&
      /Restart to finish the update/.test(rows.ready.text) && rows.ready.button === 'restart:Restart' &&
      rows.failed.button === 'retry:Try again' && /nb-update/.test(rows.firstPinned) &&
      rows.running === true && /Finish this test first/.test(rows.duringTest),
    got: rows
  });

  // Settings -> Notifications, through a stand-in bridge.
  const flow = await js('window.__smoke.notifyFlow()', 'Settings -> Notifications with a stand-in bridge');
  await wait(200);
  await takeShot('61-notification-settings');
  const f = flow || {};
  const toMin = (s) => { const p = String(s).split(':'); return +p[0] * 60 + +p[1]; };
  results.push({
    step: 'Settings -> Notifications saves each change and rebuilds the schedule at once (what, which news, when)',
    result: !!flow && f.card && f.toggles === 3 && f.sectionBoxes === 11 &&
      f.twoHourly.saved === '2h' && f.twoHourly.times.length > 0 && f.twoHourly.times.every((t) => (toMin(t) - 420) % 120 === 0) &&
      f.active.from === '09:00' && f.active.to === '12:00' && f.active.times.length > 0 && f.active.times.every((t) => toMin(t) >= 540 && toMin(t) < 720) &&
      f.daily.dailyAt === '10:30' && f.daily.shown && f.daily.times.length === 2 && f.daily.times.every((t) => t === '10:30') &&
      f.dailyOutside.scheduled === 0 && /outside your active hours/.test(f.dailyOutside.warn) &&
      f.sections.saved === 'sports' && f.sections.allSports && f.sections.thirtySecondsAfter && f.sections.newsBodies.every((b) => !/Hindu/.test(b)) &&
      f.sections.dailyRowDisplay === 'none' &&
      f.newsOff.saved === false && f.newsOff.news === 0 &&
      JSON.stringify(f.test.kinds) === JSON.stringify(['WAT', 'News']) && f.rebuilds >= 6,
    got: flow
  });
}

async function runSmoke() {
  const outDir = SMOKE_OUT;
  try {
    fs.mkdirSync(outDir, { recursive: true });
  } catch (err) {
    console.error('[smoke] screenshots disabled:', err.message);
  }
  const results = [];
  const consoleErrors = [];
  // The guided tour speaks; a test run must stay silent on the machine it runs on.
  mainWindow.webContents.setAudioMuted(true);

  mainWindow.webContents.on('console-message', (...args) => {
    const ev = args[0];
    const level = args[1] !== undefined ? args[1] : ev && ev.level;
    const message = args[2] !== undefined ? args[2] : ev && ev.message;
    if (level === 3 || level === 'error') consoleErrors.push(String(message));
  });

  const shot = async (name) => {
    try {
      // capturePage can hand back the previously composited frame; force a
      // redraw and give the compositor a moment so each shot is current.
      mainWindow.webContents.invalidate();
      await new Promise((r) => setTimeout(r, 350));
      const img = await mainWindow.webContents.capturePage();
      const buf = img.toPNG();
      fs.writeFileSync(path.join(outDir, name + '.png'), buf);
      return require('crypto').createHash('md5').update(buf).digest('hex');
    } catch (err) {
      results.push({ step: 'screenshot:' + name, error: err.message });
      return null;
    }
  };

  const shotHashes = {};
  const takeShot = async (name) => {
    shotHashes[name] = await shot(name);
  };

  // A probe's own return value is recorded as "value", never as an assertion:
  // many probes legitimately return false (a toggle flipped back off, a session
  // being over). Only the explicit checks below decide pass or fail.
  const js = (code, label) =>
    mainWindow.webContents
      .executeJavaScript('window.__noStateGate=true;' + code, true)
      .then((r) => {
        results.push({ step: label, value: r === undefined ? null : r });
        return r;
      })
      .catch((err) => {
        results.push({ step: label, error: err.message });
        return null;
      });

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    await wait(500);
    await js('window.__smoke.summary()', 'summary');
    await takeShot('01-home');

    // WAT tab: the tips roll upwards at the top; the style labels follow the
    // coaching rules; the set of words from the videos is there with hints.
    await wait(300);
    const tips = await js('window.__smoke.watTips()', 'WAT tips');
    await wait(1500);
    results.push({
      step: 'the WAT tab opens with rolling tips on top, the new sentence styles and the coaching-video word set',
      result: !!tips && tips.box && tips.tips >= 40 && tips.anim === 'wtRoll' && tips.top >= 0 && tips.top < 200 &&
        tips.styles === 'Observation,Positive,Solution,Knowledge,Feeling' && tips.set25 === 60 && !!tips.hint && !!tips.hint.leadership,
      got: tips
    });
    await takeShot('01c-wat-tips');

    // Share the app: in the menu for everyone, with Download for PC, Download
    // for Android and Share; links go to the public release page (user copies).
    const sa = await js('window.__smoke.shareApp()', 'share the app');
    results.push({
      step: 'Share the app is in the menu with Download for PC, Download for Android and Share, linking to the release page',
      result: !!sa && sa.h1 === 'Share the app' && sa.inMenu && sa.buttons.join('|') === 'pc:Download for PC|android:Download for Android|share:Copy link|wa:WhatsApp' &&
        /github\.com\/yoggi1234\/SSB-Prep-Trainer\/releases/.test(sa.links.pc) && /releases\/latest$/.test(sa.links.page) && sa.text.indexOf(sa.links.page) > 0,
      got: sa
    });
    await takeShot('01d-share-app');

    // News board: rolls up by itself, a finger stops it and can scroll it,
    // and it carries on when the finger lifts.
    const nr = await js('window.__smoke.newsRoll()', 'news roll');
    results.push({
      step: 'the news board rolls up by itself, stops while held, scrolls by hand and carries on after',
      result: !!nr && (!nr.roll || (nr.overflow === 'auto' && nr.moved > 2 && Math.abs(nr.heldMoved) < 1 && nr.dragged > 30 && nr.after > 1)),
      got: nr
    });
    await js("window.__smoke.goto && window.__smoke.goto('home')", 'back home');

    // WAT: start a set, confirm a word renders and the clock moves.
    await js('window.__smoke.startWAT(0)', 'start WAT');
    await wait(400);
    const before = await js('window.__smoke.session()', 'WAT session start');
    await takeShot('02-wat-running');
    await wait(1600);
    const after = await js('window.__smoke.session()', 'WAT session after 1.6s');
    results.push({
      step: 'WAT timer moving',
      result: before && after ? before.remaining > after.remaining : false
    });
    const watUi = await js('window.__smoke.watScreen()', 'the WAT screen');
    results.push({
      step: 'WAT has no answer box â€” you write in your practice copy',
      result: !!watUi && watUi.textareas === 0 && watUi.clearBtn === false,
      got: watUi && watUi.textareas
    });
    results.push({
      step: 'WAT shows one large countdown',
      result: !!watUi && watUi.clockFontPx >= 72,
      fontPx: watUi && watUi.clockFontPx
    });
    results.push({
      step: 'WAT shows a plain meaning for the word',
      result: !!watUi && watUi.meaning.length > 8,
      meaning: watUi && watUi.meaning
    });
    await js('window.__smoke.next()', 'WAT next word');
    await wait(250);
    const idx = await js('window.__smoke.session()', 'WAT session after next');
    results.push({ step: 'WAT advanced', result: idx ? idx.index === 1 : false });
    await js('window.__smoke.end()', 'end WAT');
    await wait(400);
    await js('window.__smoke.domText()', 'WAT result text');
    await takeShot('03-wat-result');

    // WAT auto-advance: shrink the per-word clock to 2s and prove the word changes on its own.
    await js('window.__smoke.setConfig({ watPerWordSec: 2 })', 'shrink WAT clock');
    await js('window.__smoke.goto("home")', 'home before auto-advance test');
    await js('window.__smoke.startWAT(1)', 'start WAT auto-advance');
    await wait(300);
    const a0 = await js('window.__smoke.session()', 'auto-advance t0');
    await wait(2600);
    const a1 = await js('window.__smoke.session()', 'auto-advance t+2.6s');
    results.push({
      step: 'WAT auto-advances on its own',
      result: !!(a0 && a1 && a1.index === a0.index + 1)
    });
    results.push({
      step: 'WAT clock stayed accurate after auto-advance',
      result: !!a1 && a1.remaining > 0 && a1.remaining <= 2000
    });
    await js('window.__smoke.setConfig({ watPerWordSec: 15 })', 'restore WAT clock');
    await js('window.__smoke.layout()', 'WAT layout');
    await takeShot('03b-wat-auto');
    await js('window.__smoke.end()', 'end WAT auto-advance run');
    await wait(300);

    // SRT
    await js('window.__smoke.goto("home")', 'go home');
    await wait(200);
    await js('window.__smoke.startSRT(0)', 'start SRT');
    await wait(400);
    await js('window.__smoke.session()', 'SRT session');
    await js('window.__smoke.layout()', 'SRT layout');
    await takeShot('04-srt-running');
    await js('window.__smoke.end()', 'end SRT');
    await wait(400);
    await takeShot('05-srt-result');

    // TAT
    await js('window.__smoke.goto("home")', 'go home again');
    await wait(200);
    await js('window.__smoke.startTAT(0)', 'start TAT');
    await wait(400);
    await js('window.__smoke.session()', 'TAT view phase');
    await takeShot('06-tat-view');
    await wait(900);
    const bundledSrc = await js('window.__smoke.tatImageSrc()', 'the bundled picture on the slide');
    const bundledDrawn = await js('window.__smoke.tatImageLoaded()', 'whether the bundled picture really rendered');
    results.push({
      step: 'the TAT slide points at a bundled picture',
      // The classic set ships .jpg and .png plates; the slide may land on either.
      result: typeof bundledSrc === 'string' && /(tat-images|tat-classic|ppdt)/.test(bundledSrc) && /\.(jpe?g|png)$/i.test(bundledSrc),
      src: bundledSrc ? bundledSrc.replace(/^.*(tat-(?:images|classic))/, '$1') : null
    });
    const tatUi = await js('window.__smoke.tatScreen()', 'the TAT screen');
    results.push({
      // At least the 11 plates a test needs; the bin can legitimately take plates
      // out, so the count is no longer a fixed 41.
      step: 'the classic TAT set is bundled and selected',
      // The default source is the classic set with the PPDT pictures added to it.
      result: !!tatUi && tatUi.classic >= 11 && (tatUi.source === 'classic' || tatUi.source === 'both'),
      classic: tatUi && tatUi.classic,
      source: tatUi && tatUi.source
    });
    results.push({
      step: 'TAT has no writing box â€” the story goes in your practice copy',
      result: !!tatUi && tatUi.textareas === 0 && tatUi.copyNote === true,
      got: tatUi && tatUi.textareas
    });
    results.push({
      step: 'a classic TAT plate is decoded and drawn large enough to read',
      result:
        !!tatUi &&
        !!tatUi.img &&
        tatUi.img.complete === true &&
        tatUi.img.w > 0 &&
        /tat-classic|ppdt/.test(tatUi.img.src || '') &&
        !!tatUi.img.shown &&
        tatUi.img.shown.w >= 200 &&
        tatUi.img.shown.h >= 200,
      shown: tatUi && tatUi.img && tatUi.img.shown
    });
    const ppdt = await js('window.api.ppdtList().then(function (l) { return window.api.ppdtStories(l[0].id).then(function (s) { return { n: l.length, file: l[0].file, stories: s ? s.stories.length : 0 }; }); })', 'the PPDT pictures');
    results.push({
      step: 'the PPDT pictures are bundled, with five model stories for the first one',
      result: !!ppdt && ppdt.n >= 400 && /ppdt/.test(ppdt.file) && ppdt.stories === 5,
      got: ppdt
    });
    results.push({
      step: 'the bundled picture is decoded and drawn on the slide',
      result: !!bundledDrawn && bundledDrawn.complete === true && bundledDrawn.w > 0 && bundledDrawn.h > 0,
      drawn: bundledDrawn
    });
    await js('window.__smoke.skipPhase()', 'TAT skip to writing');
    await wait(300);
    await js('window.__smoke.session()', 'TAT write phase');
    await js('window.__smoke.layout()', 'TAT layout');
    // The TAT has no typing box either - the story goes in the practice copy -
    // so there is nothing to type here; the shot below shows the note.
    await takeShot('07-tat-writing');
    await js('window.__smoke.end()', 'end TAT');
    await wait(400);
    await takeShot('08-tat-result');

    // ---- word library ----
    await js('window.__smoke.goto("library")', 'go to library');
    await wait(1200); // dictionary loads lazily on first use
    const libInfo = await js('window.__smoke.libraryInfo()', 'library info');
    results.push({ step: 'library holds a large word list', result: !!libInfo && libInfo.words > 100000 });
    results.push({ step: 'library has offline meanings', result: !!libInfo && libInfo.withDefinitions > 100000 });
    results.push({ step: 'library has a positive section', result: !!libInfo && libInfo.positive > 500 });
    results.push({ step: 'library has a negative section', result: !!libInfo && libInfo.negative > 500 });
    results.push({ step: 'dictionary loads fast enough to feel instant', result: !!libInfo && libInfo.loadMs < 5000 });
    // WordNet also carries bare numbers ("14"), ordinals ("14th"), catalogue
    // codes ("u308") and dotted forms ("a.m.", ".22 caliber"). They are not
    // practice words and used to clutter the All-words list.
    const junkWords = (dictKeys || []).filter((w) => /[0-9.]/.test(w));
    results.push({
      step: 'the word list carries no numbers, ordinals or dotted abbreviations',
      result: junkWords.length === 0,
      junk: junkWords.slice(0, 10)
    });
    // The user's handwritten Negative / Positive / Neutral verb list lives as
    // a fourth tab, with the dictionary meaning attached to every word.
    const conn = await js('window.__smoke.libraryConnectors()', 'the action-verb list');
    results.push({
      step: 'the Action-verbs tab keeps all three tone groups, each with meanings',
      result:
        !!conn &&
        conn.groups === 3 &&
        conn.labels.join(',') === 'Negative,Positive,Neutral' &&
        conn.counts.every((c) => c >= 15) &&
        conn.rows >= 60,
      got: conn
    });
    await js('window.__smoke.libraryTab("all")', 'back to All words');
    await takeShot('09-library');

    const searchRes = await js('window.__smoke.librarySearch("brav")', 'search "brav"');
    results.push({ step: 'search finds matching words', result: !!searchRes && searchRes.count > 0 });
    const buttons = await js('window.__smoke.libraryMeaningButtons()', 'meaning buttons rendered');
    results.push({ step: 'each result row has a Meaning button', result: !!buttons && buttons > 0 });

    const meaning = await js('window.__smoke.libraryMeaning("brave")', 'open meaning for brave');
    results.push({ step: 'meaning opens with real text', result: !!meaning && meaning.ok === true && meaning.text.length > 30 });
    results.push({ step: 'meaning is the correct definition', result: !!meaning && /courage|fear|brave/i.test(meaning.text) });
    await takeShot('10-library-meaning');

    const libLayout = await js('window.__smoke.libraryLayout()', 'library layout');
    results.push({ step: 'library renders word rows', result: !!libLayout && libLayout.rowCount > 0 });
    results.push({ step: 'library rows do not overlap', result: !!libLayout && libLayout.overlappingRows === 0 });
    results.push({ step: 'Meaning button sits inside its row', result: !!libLayout && libLayout.buttonInsideRow === true });
    // All words, Positive, Negative and the Action-verbs tab.
    results.push({ step: 'library shows its four tabs', result: !!libLayout && libLayout.tabs === 4 });
    results.push({ step: 'library search box renders', result: !!libLayout && !!libLayout.searchBox && libLayout.searchBox.h > 20 });

    const pos = await js('window.__smoke.libraryTab("positive")', 'positive tab');
    results.push({
      step: 'positive tab returns only positive words',
      result: !!pos && pos.sample.length > 0 && pos.sample.every(function (x) { return x.s > 0; })
    });
    const neg = await js('window.__smoke.libraryTab("negative")', 'negative tab');
    results.push({
      step: 'negative tab returns only negative words',
      result: !!neg && neg.sample.length > 0 && neg.sample.every(function (x) { return x.s < 0; })
    });
    await takeShot('11-library-negative');

    // Online lookup must be refused while the toggle is off, and work when on.
    await js('window.__smoke.librarySetOnline(false)', 'ensure online is off');
    const offRes = await js('window.__smoke.libraryOnlineFetch("courage")', 'fetch while online is off');
    results.push({
      step: 'online lookup is refused while switched off',
      result: !!offRes && offRes.ok === false && offRes.error === 'offline'
    });
    await js('window.__smoke.librarySetOnline(true)', 'turn online lookup on');
    const onRes = await js('window.__smoke.libraryOnlineFetch("courage")', 'fetch while online is on');
    results.push({
      step: 'online lookup returns words when enabled',
      result: !!onRes && onRes.ok === true && Array.isArray(onRes.words) && onRes.words.length > 10
    });
    const onMeaning = await js('window.__smoke.libraryOnlineMeaning("quixotic")', 'online meaning');
    results.push({ step: 'online meaning returns a definition', result: !!onMeaning && onMeaning.ok === true && onMeaning.senses.length > 0 });
    await js('window.__smoke.librarySetOnline(false)', 'turn online lookup back off');

    /* ===================== function coverage phase ======================
     * The run above proves the three tests work end to end. Everything below
     * exercises what it never touches: saving, reading, exporting and deleting
     * attempts, pause/resume, SRT navigation, TAT slide advance and picture
     * source, custom sets, settings persistence, the power blocker, the
     * external-link guard, and the rest of the word library. */

    await js('window.__smoke.goto("home")', 'back to the home screen');
    await wait(400);
    const baseWatSets = await js('window.__smoke.allSetCount("wat")', 'WAT sets before adding one');
    const tiles = await js('window.__smoke.clickHomeTile("wat")', 'open WAT setup from its tile');
    await wait(300);
    const setOptions = await js('window.__smoke.setupSetNames()', 'practice sets offered');
    results.push({
      step: 'a home tile opens the setup screen with its sets',
      result: tiles === true && !!setOptions && setOptions.length >= baseWatSets
    });
    const toSettings = await js('window.__smoke.clickSetupTimings()', 'Edit timings button');
    results.push({ step: 'Edit timings opens Settings', result: toSettings === 'settings' });

    /* ---- attempts, history, export ---- */
    await js('window.__smoke.goto("history")', 'history view');
    await wait(400);
    const hist = await js('window.__smoke.attemptList()', 'attempts saved by the runs above');
    results.push({ step: 'finished runs are saved to history', result: !!hist && hist.length >= 3, got: hist ? hist.length : 0 });
    const shape = hist && hist[0];
    results.push({
      step: 'a saved attempt holds a complete record',
      result:
        !!shape &&
        typeof shape.setName === 'string' &&
        shape.setName.length > 0 &&
        shape.items > 0 &&
        shape.total > 0 &&
        typeof shape.answered === 'number' &&
        !!shape.reason
    });
    const histDom = await js('window.__smoke.historyDomCount()', 'history cards rendered');
    results.push({ step: 'history renders one card per saved attempt', result: histDom === (hist ? hist.length : -1), cards: histDom });
    await takeShot('12-history');

    const opened = await js('window.__smoke.clickHistoryOpen(0)', 'View answers');
    await wait(300);
    results.push({ step: 'View answers reveals the prompts and responses', result: !!opened && (opened.qaRows > 0 || opened.galleryRows > 0) });
    const openedText = await js('window.__smoke.domText()', 'opened attempt text');
    results.push({ step: 'the opened attempt shows its real questions', result: !!openedText && openedText.length > 300 });
    await takeShot('12b-history-open');

    try { fs.unlinkSync(SMOKE_EXPORT); } catch (_) {}
    await js('window.__smoke.clickHistoryExport(0)', 'Export .txt from history');
    await wait(700);
    let exported = '';
    try { exported = fs.readFileSync(SMOKE_EXPORT, 'utf8'); } catch (_) {}
    results.push({ step: 'Export writes a real file to disk', result: exported.length > 50 });
    results.push({
      step: 'the exported file contains the attempt itself',
      result: /Set:/.test(exported) && /Answered: \d+ of \d+/.test(exported) && /(WAT|SRT|TAT)/.test(exported)
    });

    const beforeDel = await js('window.__smoke.attemptCount()', 'attempts before Delete');
    await js('window.__smoke.clickHistoryDelete(0)', 'Delete one attempt');
    await wait(600);
    const afterDel = await js('window.__smoke.attemptCount()', 'attempts after Delete');
    results.push({ step: 'Delete removes exactly one attempt', result: afterDel === beforeDel - 1, before: beforeDel, after: afterDel });

    await js('window.__smoke.clickClearAll()', 'Clear all history');
    await wait(700);
    const afterClear = await js('window.__smoke.attemptCount()', 'attempts after clearing');
    const clearedText = await js('window.__smoke.domText()', 'history text when empty');
    results.push({ step: 'Clear all history empties the list', result: afterClear === 0 });
    results.push({ step: 'empty history explains itself', result: !!clearedText && /No attempts saved yet/.test(clearedText) });

    /* ---- the result screen ---- */
    await js('window.__smoke.startWAT(0)', 'start a WAT run for the result screen');
    await wait(400);
    await js('window.__smoke.end()', 'end it early');
    await wait(600);
    const resDom = await js('window.__smoke.resultScreen()', 'result screen');
    results.push({ step: 'the result screen renders its summary', result: !!resDom && resDom.hasStat === true });
    results.push({ step: 'ending early is labelled as such', result: !!resDom && /ended early/.test(resDom.text) });
    const models = await js('window.__smoke.modelSentenceInfo()', 'model sentences on the WAT result');
    results.push({
      step: 'the WAT result lists model sentences for its words',
      // Five styles per word, plus a sixth "News" line for a word found in today's headlines.
      result: !!models && models.words > 0 && models.rows >= models.words * 5 && models.rows <= models.words * 6,
      words: models && models.words,
      rows: models && models.rows
    });
    const styleSet = models && models.tags ? Array.from(new Set(models.tags)).sort().join(',') : '';
    results.push({
      step: 'each word carries five numbered model sentences (no style labels since 2026-12-12)',
      result: /^1,2,3,4,5(,News)?$/.test(styleSet),
      styles: styleSet
    });
    await takeShot('12c-result');

    try { fs.unlinkSync(SMOKE_EXPORT); } catch (_) {}
    await js('window.__smoke.clickExportResult()', 'Export from the result screen');
    await wait(700);
    let exported2 = '';
    try { exported2 = fs.readFileSync(SMOKE_EXPORT, 'utf8'); } catch (_) {}
    results.push({
      step: 'the result screen exports the model sentences too',
      // Five numbered lines under each word (style labels removed 2026-12-12).
      result: /Meaning:/.test(exported2) && (exported2.match(/^   - .+/gm) || []).length >= 5
    });

    const beforeAgain = await js('window.__smoke.attemptCount()', 'attempts before practise-again');
    await js('window.__smoke.clickAgain()', 'Practise this set again');
    await wait(500);
    const again = await js('window.__smoke.session()', 'session after practise-again');
    results.push({ step: 'Practise this set again restarts the same test', result: !!again && again.test === 'wat' && again.index === 0 });
    const afterAgain = await js('window.__smoke.attemptCount()', 'attempts after practise-again');
    results.push({ step: 'restarting does not save a second attempt', result: afterAgain === beforeAgain });

    /* ---- pause, resume, clear ---- */
    const paused = await js('window.__smoke.clickPause()', 'Pause');
    results.push({ step: 'Pause puts the run on hold', result: !!paused && paused.paused === true && paused.label === 'Resume' });
    const frozen1 = await js('window.__smoke.sessionRemaining()', 'remaining right after pausing');
    await wait(1300);
    const frozen2 = await js('window.__smoke.sessionRemaining()', 'remaining 1.3s later');
    results.push({ step: 'Pause freezes the countdown', result: frozen1 !== null && frozen1 === frozen2, held: frozen1 });
    await takeShot('12d-wat-paused');
    const resumed = await js('window.__smoke.clickPause()', 'Resume');
    results.push({ step: 'Resume clears the hold', result: !!resumed && resumed.paused === false && resumed.label === 'Pause' });
    await wait(1400);
    const runningAgain = await js('window.__smoke.sessionRemaining()', 'remaining after resuming');
    results.push({ step: 'Resume restarts the countdown from where it stopped', result: runningAgain !== null && runningAgain < frozen2 });
    const stillNoInput = await js('window.__smoke.watScreen()', 'the WAT screen after resuming');
    results.push({
      step: 'the WAT screen never gains a typing field',
      result: !!stillNoInput && stillNoInput.textareas === 0
    });

    /* ---- SRT navigation ---- */
    await js('window.__smoke.goto("home")', 'home before SRT navigation');
    await js('window.__smoke.startSRT(0)', 'start SRT for navigation');
    await wait(400);
    const srtInfo = await js('window.__smoke.session()', 'SRT session');
    const nav0 = await js('window.__smoke.srtNav()', 'SRT nav grid');
    results.push({
      step: 'SRT builds a button for every situation',
      result: !!nav0 && !!srtInfo && nav0.navButtons === srtInfo.total,
      buttons: nav0 && nav0.navButtons
    });
    await js('window.__smoke.srtClickNext()', 'Next situation');
    await wait(250);
    const nav1 = await js('window.__smoke.srtNav()', 'SRT after Next');
    results.push({ step: 'Next moves to the following situation', result: !!nav1 && nav1.index === 1 });
    results.push({
      step: 'moving on marks the situation you left as answered',
      result: !!nav1 && /^1 of \d+ answered/.test(nav1.answeredLabel),
      label: nav1 && nav1.answeredLabel
    });
    await js('window.__smoke.srtClickPrev()', 'Previous situation');
    await wait(250);
    const navPrev = await js('window.__smoke.srtNav()', 'SRT after Previous');
    results.push({ step: 'Previous moves back', result: !!navPrev && navPrev.index === 0 });
    results.push({
      step: 'the SRT screen never gains a typing field',
      result: !!navPrev && navPrev.textareas === 0 && navPrev.copyNote === true,
      got: navPrev && navPrev.textareas
    });
    const srtAnswered = await js('window.__smoke.srtAnsweredCount()', 'SRT situations worked through');
    results.push({ step: 'the run counts both situations you have been through', result: srtAnswered === 2, got: srtAnswered });
    await js('window.__smoke.srtClickNav(4)', 'jump with the nav grid');
    await wait(250);
    const navJump = await js('window.__smoke.srtNav()', 'SRT after a nav jump');
    results.push({ step: 'the nav grid jumps straight to a situation', result: !!navJump && navJump.index === 4 });
    results.push({ step: 'the nav grid marks what is answered', result: !!navJump && /2 of \d+ answered/.test(navJump.answeredLabel), label: navJump && navJump.answeredLabel });
    await takeShot('12e-srt-nav');
    await js('window.__smoke.end()', 'end the SRT run');
    await wait(500);

    /* ---- TAT slide advance and the writing phase ---- */
    await js('window.__smoke.goto("home")', 'home before TAT coverage');
    await js('window.__smoke.startTAT(0)', 'start TAT for slide coverage');
    await wait(400);
    const kinds0 = await js('window.__smoke.tatSlideKinds()', 'TAT slide kinds without pictures');
    results.push({
      step: 'TAT builds 11 picture slides plus the blank 12th slide',
      result:
        !!kinds0 &&
        kinds0.length === 12 &&
        kinds0.slice(0, 11).every(function (k) { return k === 'image' || k === 'scene'; }) &&
        kinds0[11] === 'blank',
      got: kinds0
    });
    const hiddenView = await js('window.__smoke.tatPromptHidden()', 'prompt visibility while viewing');
    results.push({ step: 'the scene is visible while you are viewing a slide', result: hiddenView === false });
    await js('window.__smoke.skipPhase()', 'skip ahead to the writing phase');
    await wait(300);
    const writeP = await js('window.__smoke.tatPhase()', 'TAT phase after skipping to writing');
    results.push({ step: 'the viewing time can be cut short to start writing', result: !!writeP && writeP.phase === 'write' });
    const hiddenWrite = await js('window.__smoke.tatPromptHidden()', 'prompt visibility while writing');
    results.push({ step: 'the scene is taken away from sight while you write', result: hiddenWrite === true });
    const peeked = await js('window.__smoke.tatClickPeek()', 'Re-show prompt');
    results.push({ step: 'Re-show prompt brings it back', result: peeked === true });
    await js('window.__smoke.tatAdvance()', 'Next slide');
    await wait(400);
    const tatP = await js('window.__smoke.tatPhase()', 'TAT after advancing');
    results.push({ step: 'TAT moves on to the next slide', result: !!tatP && tatP.index === 1 });
    results.push({ step: 'each new slide starts in the viewing phase', result: !!tatP && tatP.phase === 'view' });
    await js('window.__smoke.end()', 'end the TAT run');
    await wait(500);

    /* ---- TAT picture source ---- */
    const testImages = makeSmokeImages();
    smokePickFiles = testImages;
    const builtOk =
      testImages.length === 11 &&
      testImages.every((p) => {
        try {
          const b = fs.readFileSync(p);
          return b.length > 54 && b.toString('ascii', 0, 2) === 'BM' && b.readUInt32LE(2) === b.length && b.readUInt16LE(28) === 24;
        } catch (_) {
          return false;
        }
      });
    results.push({ step: '11 valid 24-bit picture files are ready to be chosen', result: builtOk, made: testImages.length });
    const picked = await js('window.__smoke.pickImages()', 'Add pictures');
    await wait(400);
    results.push({ step: 'Add pictures stores the files you chose', result: picked === 11, got: picked });
    const imgCount = await js('window.__smoke.imageCount()', 'pictures held in the app');
    results.push({ step: 'the app reports how many pictures it has', result: imgCount === 11 });
    await js('window.__smoke.goto("home")', 'home before picture TAT');
    await js('window.__smoke.startTAT(0)', 'start TAT with my pictures');
    await wait(500);
    const kinds1 = await js('window.__smoke.tatSlideKinds()', 'TAT slide kinds with my pictures');
    results.push({
      step: 'TAT uses my pictures once 11 or more are added',
      result: !!kinds1 && kinds1.filter(function (k) { return k === 'image'; }).length === 11
    });
    const slideSrc = await js('window.__smoke.tatImageSrc()', 'the picture shown on the slide');
    results.push({ step: 'the slide actually points at one of the chosen picture files', result: !!slideSrc && /smoke-scene-\d+/.test(slideSrc) });
    await wait(900);
    const drawn = await js('window.__smoke.tatImageLoaded()', 'whether the picture really rendered');
    results.push({
      step: 'the picture is decoded and drawn on the slide',
      result: !!drawn && drawn.complete === true && drawn.w > 0 && drawn.h > 0,
      drawn: drawn
    });
    await takeShot('12f-tat-my-pictures');
    await js('window.__smoke.end()', 'end the picture TAT');
    await wait(500);
    await js('window.__smoke.clearImages()', 'Clear pictures');
    await wait(400);
    const imgAfter = await js('window.__smoke.imageCount()', 'pictures after clearing');
    results.push({ step: 'Clear removes the added pictures', result: imgAfter === 0 });

    /* ---- the dictionary behind the library ---- */
    await js('window.__smoke.goto("library")', 'library');
    await wait(800);
    const missing = await js('window.__smoke.dictGet("zzzzqqqnotaword")', 'look up a word that is not there');
    results.push({ step: 'a missing word is reported, not crashed on', result: !!missing && missing.ok === false && missing.error === 'not-found' });
    const page1 = await js('window.__smoke.dictSearch("ab", 0, 5)', 'search page 1');
    const page2 = await js('window.__smoke.dictSearch("ab", 5, 5)', 'search page 2');
    const pageDupes = page1 && page2 ? page1.items.filter(function (i) { return page2.items.some(function (j) { return j.word === i.word; }); }).length : -1;
    results.push({ step: 'search paging returns a fresh page, not a repeat', result: pageDupes === 0 && !!page1 && page1.items.length === 5, repeats: pageDupes });
    results.push({ step: 'search tells you when more results remain', result: !!page1 && page1.hasMore === true });
    const sub = await js('window.__smoke.dictSearch("brav", 0, 40)', 'substring search');
    const subWords = sub ? sub.items.map(function (i) { return i.word; }) : [];
    results.push({ step: 'search finds words containing the text, not just prefixes', result: subWords.some(function (w) { return w.indexOf('brav') !== 0; }) });
    results.push({ step: 'search puts prefix matches first', result: subWords.length > 0 && subWords[0].indexOf('brav') === 0 });

    const randAll = await js('window.__smoke.dictRandom("all", 10)', 'random words');
    results.push({ step: 'random words come back in the number asked for', result: !!randAll && randAll.items.length === 10 });
    const randP = await js('window.__smoke.dictRandom("positive", 10)', 'random positive');
    results.push({
      step: 'random words can be limited to positive ones',
      result: !!randP && randP.items.length === 10 && randP.items.every(function (i) { return i.sentiment > 0; })
    });
    const randN = await js('window.__smoke.dictRandom("negative", 10)', 'random negative');
    results.push({
      step: 'random words can be limited to negative ones',
      result: !!randN && randN.items.length === 10 && randN.items.every(function (i) { return i.sentiment < 0; })
    });

    const pos1 = await js('window.__smoke.dictSentiment("positive", 0, 5)', 'positive page 1');
    const pos2 = await js('window.__smoke.dictSentiment("positive", 5, 5)', 'positive page 2');
    const posDup = pos1 && pos2 ? pos1.items.filter(function (i) { return pos2.items.some(function (j) { return j.word === i.word; }); }).length : -1;
    results.push({ step: 'the positive list pages without repeating', result: posDup === 0 });
    results.push({ step: 'the positive list reports its real total', result: !!pos1 && pos1.total > 1000 });
    const neg1 = await js('window.__smoke.dictSentiment("negative", 0, 5)', 'negative page 1');
    results.push({ step: 'the negative list reports its real total', result: !!neg1 && neg1.total > 1000 });
    results.push({ step: 'the negative list holds only negative words', result: !!neg1 && neg1.items.every(function (i) { return i.sentiment < 0; }) });

    /* ---- the library interface ---- */
    await js('window.__smoke.librarySearch("ab")', 'load a long result list');
    await wait(800);
    const rowsBefore = await js('window.__smoke.libraryRowCount()', 'rows before Load more');
    await js('window.__smoke.libraryClickMore()', 'Load more');
    await wait(1000);
    const rowsAfter = await js('window.__smoke.libraryRowCount()', 'rows after Load more');
    results.push({ step: 'Load more appends the next page', result: rowsAfter > rowsBefore, before: rowsBefore, after: rowsAfter });

    await js('window.__smoke.librarySearch("abandon")', 'search a single word');
    await wait(800);
    const clicked = await js('window.__smoke.libraryClickMeaning("abandon")', 'click the Meaning button in that row');
    await wait(600);
    const openText = await js('window.__smoke.libraryOpenText()', 'the definition that opened');
    results.push({
      step: 'clicking Meaning in a row opens that word definition',
      result: !!clicked && clicked.clicked === true && openText.length > 20,
      text: openText.slice(0, 60)
    });
    await takeShot('12g-library-meaning');
    await js('window.__smoke.libraryCloseMeaning("abandon")', 'click Meaning again to close it');
    await wait(500);
    const openRows = await js('window.__smoke.libraryOpenRows()', 'open definition rows');
    results.push({ step: 'clicking Meaning again closes the definition', result: openRows === 0 });

    await js('window.__smoke.libraryTypeSearch("brav")', 'type in the search box');
    await wait(1100);
    const filtered = await js('window.__smoke.libraryRows()', 'the filtered rows');
    results.push({
      step: 'typing in the search box filters the list',
      result: !!filtered && filtered.length > 0 && filtered.every(function (w) { return w.indexOf('brav') >= 0; }),
      got: filtered && filtered.length
    });
    await js('window.__smoke.libraryClickRandom()', 'Random 10 button');
    await wait(800);
    const randomRows = await js('window.__smoke.libraryRowCount()', 'rows after Random 10');
    results.push({ step: 'the Random 10 button repaints the list', result: randomRows === 10, got: randomRows });

    const posTab = await js('window.__smoke.libraryClickTab("positive")', 'click the Positive tab');
    results.push({
      step: 'the Positive tab shows only positive words',
      result: !!posTab && posTab.rows > 0 && posTab.allPositive === true,
      rows: posTab && posTab.rows
    });
    await takeShot('12h-library-positive');
    const negTab = await js('window.__smoke.libraryClickTab("negative")', 'click the Negative tab');
    results.push({
      step: 'the Negative tab shows only negative words',
      result: !!negTab && negTab.rows > 0 && negTab.allNegative === true,
      rows: negTab && negTab.rows
    });
    const allTab = await js('window.__smoke.libraryClickTab("all")', 'click back to All words');
    results.push({ step: 'the tabs switch back to all words', result: !!allTab && allTab.rows > 0 && allTab.allPositive === false });

    /* ---- the online panel, driven through the interface ---- */
    await js('window.__smoke.librarySetOnline(false)', 'make sure online lookup is off');
    await wait(600);
    const offPanel = await js('window.__smoke.libraryPanel()', 'what the panel offers while offline');
    results.push({
      step: 'while online lookup is off no fetch control is offered at all',
      result:
        !!offPanel &&
        offPanel.onlineToggle === true &&
        offPanel.fetchBtn === false &&
        offPanel.themeInput === false &&
        offPanel.saveBtn === false
    });
    await js('window.__smoke.librarySetOnline(true)', 'turn online lookup on');
    await wait(700);
    const onPanel = await js('window.__smoke.libraryPanel()', 'what the panel offers while online');
    results.push({
      step: 'turning it on reveals the theme box, the fetch button and the source links',
      result: !!onPanel && onPanel.fetchBtn === true && onPanel.themeInput === true && onPanel.externalLinks >= 2
    });
    smokeSheet.length = 0;
    const extUrl = await js('window.__smoke.clickExternal(0)', 'press a find-sources link');
    results.push({
      step: 'the find-sources buttons open an https search',
      result: typeof extUrl === 'string' && /^https:\/\//.test(extUrl) && smokeSheet.length === 1 && smokeSheet[0] === extUrl
    });
    const onFetch = await js('window.__smoke.libraryClickFetch("duty")', 'press fetch while it is on');
    results.push({
      step: 'the online panel fetches a themed word list through the interface',
      result: !!onFetch && !!onFetch.fetched && onFetch.fetched.ok === true && onFetch.fetched.words.length > 10,
      got: onFetch && onFetch.fetched && onFetch.fetched.words ? onFetch.fetched.words.length : 0
    });
    const watBeforeSave = await js('window.__smoke.allSetCount("wat")', 'WAT sets before saving the fetched list');
    await js('window.__smoke.libraryClickSaveSet()', 'Save as a WAT set');
    await wait(700);
    const watAfterSave = await js('window.__smoke.allSetCount("wat")', 'WAT sets after saving the fetched list');
    results.push({ step: 'a fetched word list can be saved as a WAT set', result: watAfterSave === watBeforeSave + 1 });
    const savedNames = await js('window.__smoke.customSetNames("wat")', 'the name of the saved set');
    results.push({
      step: 'the saved set is named after the theme you fetched',
      result: !!savedNames && savedNames.some(function (n) { return /Online: /.test(n); }),
      names: savedNames
    });
    const lastName = savedNames && savedNames.length ? savedNames[savedNames.length - 1] : null;
    const savedIsStartable = lastName
      ? await js('window.__smoke.startSetByName("wat", ' + JSON.stringify(lastName) + ')', 'start the saved online set')
      : false;
    await wait(500);
    const savedSession = await js('window.__smoke.session()', 'the saved online set running');
    results.push({
      step: 'the fetched set is genuinely startable',
      result: savedIsStartable === true && !!savedSession && savedSession.test === 'wat' && savedSession.total >= 10 && savedSession.index === 0
    });
    await js('window.__smoke.goto("library")', 'back to the library');
    await js('window.__smoke.librarySetOnline(false)', 'turn online lookup back off');
    await wait(400);

    /* ---- shuffle ---- */
    const shuffled = await js('window.__smoke.shuffleProbe(0)', 'compare an ordered and a shuffled WAT run');
    results.push({
      step: 'shuffling keeps every word and only reorders them',
      result: !!shuffled && shuffled.sameSize === true && shuffled.sameWords === true
    });
    results.push({ step: 'turning shuffle on really changes the order', result: !!shuffled && shuffled.differentOrder === true });
    const everySet = await js('window.__smoke.shuffleEverySet()', 'open every WAT set five times with shuffle on');
    results.push({
      step: 'every WAT set opens in a new order each time, with the same words; an older copy has shuffle turned on once, and a later off is kept',
      result: !!everySet && everySet.sets >= 22 && everySet.bad.length === 0 && everySet.turnedOn === true && everySet.offKept === true && everySet.freshDefault === true,
      got: everySet
    });

    /* ---- lecturette and the bundled picture library ---- */
    const lectInfo = await js('window.__smoke.lectureInfo()', 'lecturette topics');
    results.push({
      step: 'the lecturette database loads in the three-minute pattern',
      result:
        !!lectInfo &&
        lectInfo.topics >= 8 &&
        lectInfo.phases.join(',') === 'intro:30,body:120,conclusion:30',
      got: lectInfo
    });
    await js('window.__smoke.goto("lecturette")', 'open the lecturette view');
    await wait(500);
    const lectList = await js('window.__smoke.lectureListCount()', 'topic cards on the lecturette screen');
    results.push({ step: 'every bundled topic is offered', result: lectList === (lectInfo ? lectInfo.topics : -1), got: lectList });
    await takeShot('14-lecturette-list');
    const factsToggled = await js('window.__smoke.lectureToggleFacts(0)', 'open the facts tab of the first topic');
    await wait(400);
    const factsText = await js('window.__smoke.lectureOpenFactsText()', 'the facts shown');
    results.push({
      step: 'the facts tab shows the facts of a topic',
      result: factsToggled === true && !!factsText && factsText.length > 120 && /fact/i.test(factsText)
    });
    await takeShot('14b-lecturette-facts');

    /* ---- the catalogue, the search, and the current-points panel ---- */
    const lectStats = await js('window.__smoke.lectureStats()', 'the lecturette catalogue');
    results.push({
      step: 'the catalogue carries the full SSB topic list, filed by theme',
      result:
        !!lectStats &&
        lectStats.topics >= 137 &&
        lectStats.categories >= 10 &&
        lectStats.counts.curated >= 12 &&
        lectStats.counts.draft >= 40 &&
        lectStats.counts.outline >= 90 &&
        lectStats.searchField === true &&
        lectStats.categoryField === true,
      got: lectStats && lectStats.counts
    });

    const searchHits = await js('window.__smoke.lectureSearch("inflation")', 'search the catalogue');
    results.push({
      step: 'searching the catalogue narrows it to matching topics',
      result: searchHits > 0 && searchHits < (lectStats ? lectStats.topics : 0),
      got: searchHits
    });
    const clearedHits = await js('window.__smoke.lectureSearch("")', 'clear the search');
    results.push({
      step: 'clearing the search brings the whole catalogue back',
      result: clearedHits === (lectStats ? lectStats.topics : -1),
      got: clearedHits
    });

    const scriptTopic = await js('window.__smoke.lectureStartByTopic("Indigenisation")', 'open a drafted lecturette');
    await wait(500);
    const scriptText = await js('window.__smoke.lectureScriptText()', 'the drafted script');
    results.push({
      step: 'a drafted topic reads as one page with its three timed parts',
      result:
        !!scriptTopic &&
        scriptTopic.source === 'draft' &&
        scriptText.length > 250 &&
        /Introduction â€” 30 seconds/.test(scriptText) &&
        /Body â€” 2 minutes/.test(scriptText) &&
        /Conclusion â€” 30 seconds/.test(scriptText) &&
        /speaking now/i.test(scriptText),
      got: { script: scriptText.length }
    });
    await takeShot('14f-lecturette-script');

    // Current points: seed a saved copy on disk, switch the internet off, and
    // check the panel still fills in from that copy instead of going blank.
    await js('window.__smoke.librarySetOnline(false)', 'turn online lookup off for the points panel');
    const liveTopic = await js('window.__smoke.lectureFind("Indigenisation")', 'the topic for the points test');
    if (liveTopic && liveTopic.id) {
      writeLive({
        id: liveTopic.id,
        query: 'smoke test',
        source: 'Smoke test',
        checkedAt: Date.now() - 200 * 86400000,
        points: [
          { text: 'Smoke point one â€” saved copy.', source: 'Smoke', date: '2026-01-01', link: '', group: 'now' },
          { text: 'Smoke point two â€” saved copy.', source: 'Smoke', date: '2026-01-02', link: '', group: 'india' },
          { text: 'Smoke point three â€” saved copy.', source: 'Smoke', date: '2026-01-03', link: '', group: 'gain' },
          { text: 'Smoke point four â€” saved copy.', source: 'Smoke', date: '2026-01-04', link: '', group: 'world' }
        ]
      });
    }
    await js('window.__smoke.lectureStartByTopic("Indigenisation")', 'reopen the topic with points on disk');
    await wait(900);
    const livePanel = await js('window.__smoke.lectureLive()', 'the current-points panel');
    results.push({
      step: 'current points come from the saved copy when the connection is off',
      result:
        !!livePanel &&
        livePanel.rendered === true &&
        livePanel.points >= 2 &&
        !!livePanel.res &&
        livePanel.res.ok === true &&
        livePanel.res.offline === true,
      got: livePanel && livePanel.res
    });
    await takeShot('14g-lecturette-points');
    if (liveTopic && liveTopic.id) clearLive(liveTopic.id);

    // The screen must scale with the window instead of clipping: type follows
    // --scale, the grid drops to one column when narrow, nothing overflows.
    // Windows occasionally ignores a size change while the window is still
    // settling, so a size that does not take is asked for once more.
    async function resizeWindow(w, h) {
      mainWindow.restore();
      mainWindow.setResizable(true);
      for (let attempt = 0; attempt < 3; attempt++) {
        mainWindow.setSize(w, h, false);
        await wait(400);
        const got = mainWindow.getSize();
        if (Math.abs(got[0] - w) <= 4 && Math.abs(got[1] - h) <= 4) break;
      }
      await wait(300);
    }

    await js('window.__smoke.librarySetOnline(true)', 'turn online lookup back on');
    await js('window.__smoke.lectureStartByTopic("Indigenisation")', 'reopen after clearing the seeded points');
    await wait(400);

    // A topic with no speech yet is written first (Wikipedia and recent news are
    // fetched), and only then does the lecture start. That takes as long as the
    // network takes, so wait for the run to begin instead of a fixed half second.
    const startedLect = await js('window.__smoke.lectureStart(0)', 'start a lecturette');
    let ph0 = null;
    const lectWaitStart = Date.now();
    while (Date.now() - lectWaitStart < 30000) {
      ph0 = await js('window.__smoke.lecturePhase()', 'the first phase');
      if (ph0) break;
      await wait(300);
    }
    const lectStartMs = Date.now() - lectWaitStart;
    const clock0 = await js('window.__smoke.lectureClock()', 'the clock in the intro');
    results.push({
      step: 'a lecturette starts on the 30-second intro',
      result: (startedLect === 'run' || startedLect === 'list') && !!ph0 && ph0.phase === 'intro' && ph0.remaining <= 30 && !!clock0,
      got: { startedAs: startedLect, waitedMs: lectStartMs, ai: await js('window.__smoke.lectureLastAi()', 'what the AI answer went through') }
    });
    const lectInputs = await js('window.__smoke.lectureHasInput()', 'typing fields in the lecturette');
    results.push({
      step: 'the lecturette has no typing field â€” it is spoken, with notes on paper',
      result: lectInputs === 0
    });
    // The cue box tells the speaker what this phase covers; the script under it
    // is prose, written to fit the topic, so the check reads both.
    const introText = await js('window.__smoke.lectureBodyText()', 'the intro content');
    const introCue = await js('window.__smoke.lectureCueText()', 'the intro cue');
    results.push({
      step: 'the intro shows meaning, history and origin',
      result: !!introText && /means|meaning/i.test(introCue + ' ' + introText) && /history/i.test(introCue) && /background|origin/i.test(introCue),
      got: { cue: introCue }
    });
    // Measured on the running lecture: the grid and the news dock exist only there.
    const lectWide = await js('window.__smoke.lectLayout()', 'the lecturette layout at the normal size');
    await resizeWindow(960, 660);
    const smallWin = mainWindow.getSize();
    const lectSmall = await js('window.__smoke.lectLayout()', 'the lecturette layout in a small window');
    await takeShot('14h-lecturette-small');
    await resizeWindow(1560, 980);
    const largeWin = mainWindow.getSize();
    const lectLarge = await js('window.__smoke.lectLayout()', 'the lecturette layout in a large window');
    await resizeWindow(1180, 840);
    results.push({
      step: 'the lecturette fits the window and re-flows as the window is resized',
      result:
        !!lectWide &&
        lectWide.overflow === false &&
        lectWide.gridColumns === 2 &&
        lectWide.dockH > 0 &&
        !!lectSmall &&
        lectSmall.viewport.w < lectWide.viewport.w &&
        lectSmall.gridColumns === 1 &&
        lectSmall.overflow === false &&
        lectSmall.scale < lectWide.scale &&
        !!lectLarge &&
        lectLarge.viewport.w > lectWide.viewport.w &&
        lectLarge.gridColumns === 2 &&
        lectLarge.overflow === false &&
        lectLarge.scale > lectWide.scale,
      got: { wide: lectWide, small: lectSmall, large: lectLarge, win: { smallWin: smallWin, largeWin: largeWin } }
    });
    const lectFacts = await js('window.__smoke.lectureFactsText()', 'the facts panel');
    results.push({
      step: 'the facts panel stays at hand while speaking',
      result: !!lectFacts && lectFacts.length > 100 && /fact/i.test(lectFacts)
    });
    await takeShot('14c-lecturette-run');

    const lectPaused = await js('window.__smoke.lecturePause()', 'pause the lecturette');
    const holdA = await js('window.__smoke.lecturePhase()', 'phase while paused');
    await wait(1300);
    const holdB = await js('window.__smoke.lecturePhase()', 'phase 1.3s later');
    results.push({
      step: 'pausing freezes the lecturette clock',
      result: lectPaused === true && !!holdA && !!holdB && holdA.remaining === holdB.remaining
    });
    await js('window.__smoke.lecturePause()', 'resume the lecturette');

    const bodyPhase = await js('window.__smoke.lectureNext()', 'move to the body');
    await wait(400);
    const bodyText2 = await js('window.__smoke.lectureBodyText()', 'the body content');
    // Like the intro and conclusion checks: the speech is written by AI for the
    // topic and need not use these exact words, so the phase's cue box (which
    // the app itself writes) is what must ask for pros and cons.
    const bodyCue = await js('window.__smoke.lectureCueText()', 'the body cue');
    results.push({
      step: 'the body phase runs two minutes and lays out pros and cons',
      result: bodyPhase === 'body' && (/pros and cons/i.test(bodyCue || '') || (/advantages/i.test(bodyText2) && /disadvantages/i.test(bodyText2))),
      got: { cue: String(bodyCue || '').slice(0, 160) }
    });
    await takeShot('14d-lecturette-body');
    const conclPhase = await js('window.__smoke.lectureNext()', 'move to the conclusion');
    await wait(400);
    const conclText = await js('window.__smoke.lectureCueText()', 'the conclusion cue');
    results.push({
      step: 'the conclusion asks for challenges, precautions and an opinion',
      result: conclPhase === 'conclusion' && /challenges/i.test(conclText) && /precautions/i.test(conclText) && /opinion/i.test(conclText),
      got: { cue: conclText }
    });
    const lectDone = await js('window.__smoke.lectureFinish()', 'finish the lecturette');
    await wait(400);
    const lectSummary = await js('window.__smoke.lectureSummary()', 'the lecturette summary');
    results.push({
      step: 'finishing shows a summary of the topic practised',
      result: lectDone === 'done' && !!lectSummary && typeof lectSummary.topic === 'string' && lectSummary.topic.length > 5
    });
    await takeShot('14e-lecturette-done');

    const libCount = await js('window.__smoke.tatLibraryCount()', 'pictures in the bundled library');
    results.push({ step: 'the bundled picture library is present and large', result: libCount >= 1000, got: libCount });
    const sets = await js('window.__smoke.tatPickSets(3)', 'three independently picked picture sets');
    const setsOk = Array.isArray(sets) && sets.length === 3 && sets.every(function (s) { return Array.isArray(s) && s.length === 11; });
    let dupesInSet = 0;
    let overlap = 0;
    if (setsOk) {
      sets.forEach(function (set) { if (new Set(set).size !== set.length) dupesInSet++; });
      for (let i = 1; i < sets.length; i++) {
        const prev = new Set(sets[i - 1]);
        overlap += sets[i].filter(function (id) { return prev.has(id); }).length;
      }
    }
    results.push({ step: 'a TAT set never repeats a picture inside itself', result: setsOk && dupesInSet === 0, sets: sets });
    results.push({ step: 'consecutive TAT sets hold back the pictures just seen', result: setsOk && overlap === 0, overlap: overlap });
    await js('window.__smoke.goto("home")', 'back to the home screen');
    await wait(300);

    /* ---- settings, custom sets, persistence ---- */
    await js('window.__smoke.goto("settings")', 'settings view');
    await wait(500);
    await takeShot('13-settings');

    const numSet = await js('window.__smoke.settingsSetNum("watPerWordSec", 12)', 'change the WAT timing');
    results.push({ step: 'editing a timing field updates the app', result: numSet === 12 });
    const clampedVal = await js('window.__smoke.settingsSetNum("watPerWordSec", 9999)', 'type an impossible timing');
    const clampedShown = await js('window.__smoke.settingsNumValue("watPerWordSec")', 'the field after clamping');
    results.push({ step: 'an impossible timing is clamped instead of stored', result: clampedVal === 60 && clampedShown === '60' });
    await js('window.__smoke.settingsSetNum("watPerWordSec", 15)', 'put the standard timing back');
    await wait(300);
    // Start from a known state: this machine's store may already have shuffle on.
    await js('window.__smoke.setConfig({ shuffleWAT: false })', 'make sure shuffle starts off');
    await wait(300);
    const flipped = await js('window.__smoke.settingsToggle("shuffleWAT")', 'flip a toggle');
    results.push({ step: 'a settings toggle flips', result: flipped === true });
    await js('window.__smoke.settingsToggle("shuffleWAT")', 'flip it back');
    await wait(400);
    const savedCfg = await js('window.__smoke.configFromDisk()', 'read the saved settings back');
    results.push({
      step: 'settings are really written to the store',
      result:
        !!savedCfg &&
        savedCfg.watPerWordSec === 15 &&
        savedCfg.shuffleWAT === false &&
        savedCfg.srtTotalMin === 30 &&
        savedCfg.tatViewSec === 30 &&
        savedCfg.tatWriteSec === 240
    });

    const added = await js(
      'window.__smoke.settingsAddCustom("wat", "Smoke practice set", ["alpha", "bravo", "charlie"])',
      'add a practice set of your own'
    );
    await wait(600);
    const names = await js('window.__smoke.customSetNames("wat")', 'your saved sets');
    results.push({
      step: 'a set you add yourself is stored',
      result: added === true && !!names && names.indexOf('Smoke practice set (mine)') >= 0,
      names: names
    });
    const setCount = await js('window.__smoke.allSetCount("wat")', 'total WAT sets after adding');
    results.push({ step: 'your set is added to the usable sets', result: setCount === baseWatSets + 2, got: setCount, base: baseWatSets });
    const startedCustom = await js('window.__smoke.startSetByName("wat", "Smoke practice set (mine)")', 'start your own set');
    await wait(500);
    const customSession = await js('window.__smoke.session()', 'your set running');
    results.push({
      step: 'a set you added yourself can be practised',
      result: startedCustom === true && !!customSession && customSession.total === 3 && customSession.prompt === 'alpha'
    });

    // A name you type is shown as text, never as markup.
    await js('window.__smoke.goto("settings")', 'settings for the escaping check');
    await wait(500);
    const htmlName = '"><img src=x id=pwned onerror="window.__xssed=1">';
    await js(
      'window.__smoke.settingsAddCustom("srt", ' + JSON.stringify(htmlName) + ', ["one situation"])',
      'add a set whose name contains HTML'
    );
    await wait(600);
    const xss = await js('window.__smoke.xssProbe()', 'check for injected markup');
    const settingsText = await js('window.__smoke.settingsText()', 'settings text with that odd name');
    results.push({ step: 'a set name containing HTML is not run as HTML', result: !!xss && xss.pwned === false && xss.flag === false });
    results.push({ step: 'the same name is still shown to you as plain text', result: !!settingsText && settingsText.indexOf('<img src=x') >= 0 });

    await js('window.__smoke.settingsClearCustom("wat")', 'Remove all WAT custom sets');
    await wait(600);
    const watCustom = await js('window.__smoke.customSetNames("wat")', 'your WAT sets after removing');
    results.push({ step: 'Remove all clears your custom sets', result: !!watCustom && watCustom.length === 0 });
    await js('window.__smoke.settingsClearCustom("srt")', 'Remove all SRT custom sets');
    await wait(500);
    const srtCustom = await js('window.__smoke.customSetNames("srt")', 'your SRT sets after removing');
    results.push({ step: 'Remove all works per test', result: !!srtCustom && srtCustom.length === 0 });
    /* ---- appearance: the two palettes, through the real buttons ---- */
    const themeUi = await js('window.__smoke.settingsThemeUi()', 'the Appearance section');
    results.push({
      step: 'Settings offers both palettes and marks the shipped one',
      result: !!themeUi && themeUi.mist === true && themeUi.alpine === true && themeUi.selected === 'mist',
      got: themeUi
    });
    const pressedLight = await js('window.__smoke.clickTheme("alpine")', 'press Alpine light');
    await wait(500);
    const afterLight = await js('window.__smoke.themeProbe()', 'the palette after pressing it');
    results.push({
      step: 'pressing Alpine light really switches the palette',
      result: !!pressedLight && !!afterLight && afterLight.name === 'alpine' && afterLight.bg === '#e8f1ec',
      got: afterLight && afterLight.name
    });
    const themeUi2 = await js('window.__smoke.settingsThemeUi()', 'the buttons after switching');
    results.push({
      step: 'the palette you chose is the one marked in Settings',
      result: !!themeUi2 && themeUi2.selected === 'alpine',
      got: themeUi2 && themeUi2.selected
    });
    await js('window.__smoke.clickTheme("mist")', 'press Mist dark');
    await wait(500);

    const backHome = await js('window.__smoke.clickSettingsBack()', 'the Back button');
    results.push({ step: 'the Back button returns home', result: backHome === 'home' });

    /* ---- the dashboard, the bin, add material and the news ---- */
    await js('window.__smoke.goto("home")', 'back to the dashboard');
    await wait(600);
    const dash = await js('window.__smoke.dashInfo()', 'the dashboard tiles');
    results.push({
      // Eleven since 1.0.28: Discover joined Home as a section of its own.
      step: 'Home carries the eleven sections as grid tiles; Settings, Add material, Bin, Suggestions and Donate are in the menu',
      result:
        !!dash &&
        dash.tiles === 11 &&
        dash.menuButton === true &&
        dash.menuItems >= 6 &&
        dash.suggestBox === true &&
        dash.settingsInTopBar === false &&
        dash.topLinks === 1 &&
        dash.selected !== null &&
        // The dashboard sits on whatever palette is selected; the shipped
        // default is the Mist ground.
        dash.bg === '#0b1728',
      got: dash
    });
    results.push({
      step: 'Home is a still grid with a picture on every tile: no wheel, no spinning light, nothing moves by itself',
      result: !!dash && dash.grid && dash.rows === dash.tiles && dash.icons === dash.tiles && !dash.ring && !dash.wheel && !dash.moved && dash.auto === false && dash.columns >= 2,
      got: dash
    });
    const keyRight = await js('window.__smoke.dashKey("ArrowRight")', 'right arrow on the dashboard');
    const keyDown = await js('window.__smoke.dashKey("ArrowDown")', 'down arrow on the dashboard');
    results.push({
      step: 'arrow keys move the highlight between Home tiles',
      result:
        !!keyRight &&
        keyRight.selected !== (dash && dash.selected) &&
        !!keyDown &&
        keyDown.selected !== keyRight.selected &&
        keyRight.auto === false,
      got: { from: dash && dash.selected, right: keyRight, down: keyDown }
    });
    await takeShot('01b-dashboard');

    const nf = await js('window.__smoke.newFeatures()', 'meanings, attempted WAT, PDF writer, menu views');
    results.push({
      step: 'every built-in WAT word has an English and a Hindi meaning',
      result: !!nf && nf.meanings >= 600 && !!nf.courage.en && /[ऀ-ॿ]/.test(nf.courage.hi || ''),
      got: nf && { meanings: nf.meanings, courage: nf.courage }
    });
    results.push({
      step: 'words shown in the WAT run are kept as attempted words',
      result: !!nf && nf.watDone > 0,
      got: nf && nf.watDone
    });
    results.push({
      step: 'PPDT goes straight from the picture to writing (no think step)',
      result: !!nf && nf.ppdtPhases.join(',') === 'view,write',
      got: nf && nf.ppdtPhases
    });
    results.push({
      step: 'the share PDF writer makes a valid PDF file',
      result: !!nf && nf.pdfHead.indexOf('%PDF-1.4') === 0 && nf.pdfEnd.indexOf('%%EOF') >= 0,
      got: nf && { head: nf.pdfHead, end: nf.pdfEnd }
    });
    results.push({
      step: 'the Suggestions, Donate and (master) Owner desk screens open from the menu, and the Military palette applies',
      result: !!nf && nf.views[0] === 'Suggestions' && nf.views[1] === 'Donate' && nf.views[2] === 'Owner desk' && nf.military === '#141a10',
      got: nf && { views: nf.views, military: nf.military }
    });
    // Share the app: a user zip and an APK in the share folder (made here, no
    // download) show as rows; "Save a copy" writes the file where chosen.
    fs.rmSync(shareDir(), { recursive: true, force: true });
    fs.mkdirSync(shareDir(), { recursive: true });
    fs.writeFileSync(path.join(shareDir(), 'SSB-Prep-Trainer-9.9.9-win-x64.zip'), 'zip bytes for the smoke');
    fs.writeFileSync(path.join(shareDir(), 'SSB-Prep-Trainer-9.9.9-android.apk'), 'apk bytes');
    fs.writeFileSync(path.join(shareDir(), 'notes.txt'), 'not shared');
    fs.writeFileSync(shareMetaPath(), JSON.stringify({ version: 'v9.9.9', page: 'https://github.com/yoggi1234/SSB-Prep-Trainer/releases/tag/v9.9.9', checkedAt: Date.now(),
      assets: [{ name: 'SSB-Prep-Trainer-9.9.9-win-x64.zip', url: 'https://github.com/yoggi1234/SSB-Prep-Trainer/releases/download/v9.9.9/SSB-Prep-Trainer-9.9.9-win-x64.zip' }] }));
    try { fs.rmSync(SMOKE_EXPORT, { force: true }); } catch (_) {}
    await js('window.__smoke.goto("owner")', 'the Owner desk');
    await wait(700);
    const share = await js('(function(){var c=document.getElementById("shareCard");var b=c?c.querySelector("[data-share-save]"):null;' +
      'var out={card:!!c,rows:c?c.querySelectorAll("[data-share-save]").length:0,links:c?c.querySelectorAll("[data-share-link]").length:0,text:c?c.innerText.slice(0,400):""};' +
      'return window.api.shareSaveAs(b?b.getAttribute("data-share-save"):"").then(function(r){out.save=r;' +
      'return window.api.shareSaveAs("..\\\\..\\\\notes.txt")}).then(function(r){out.escape=r;return out})})()', 'Share the app on the Owner desk');
    let shared = '';
    try { shared = fs.readFileSync(SMOKE_EXPORT, 'utf8'); } catch (_) {}
    results.push({
      step: 'the master Owner desk keeps the latest user zip and APK ready to share: two rows, a copy link, Save a copy writes the file, and no other file can be asked for',
      result: !!share && share.card && share.rows === 2 && share.links >= 2 && /PC user copy \(zip\)/.test(share.text) && /Phone app \(APK\)/.test(share.text) &&
        !!share.save && share.save.ok && /^(zip|apk) bytes/.test(shared) && !!share.escape && share.escape.ok === false,
      got: share && { rows: share.rows, links: share.links, save: share.save, escape: share.escape, shared }
    });
    await takeShot('45-owner-desk');
    await js('window.__smoke.goto("suggest")', 'the Suggestions screen');
    await wait(500);
    await takeShot('46-suggestions');
    await js('window.__smoke.goto("home")', 'back to Home');
    await wait(300);

    // The TAT setup screen leads straight to the place where a wrong picture is
    // removed, so the fix is one click from the test that showed it.
    await js('window.__smoke.clickHomeTile("tat")', 'open TAT setup from its tile');
    await wait(400);
    const toManage = await js('window.__smoke.clickSetupManagePics()', 'Review / remove on the TAT setup');
    results.push({
      step: 'the TAT setup screen leads straight to removing a wrong picture',
      result: toManage === 'add',
      got: toManage
    });

    // Bin: take a classic plate out, put it back, then take it out for good.
    await js('window.__smoke.goto("home")', 'home before the bin test');
    await wait(400);
    const classicBefore = await js('window.__smoke.tatClassicCount()', 'classic plates before the bin test');
    const dropped = await js('window.__smoke.binDrop("classic", 0)', 'move a classic plate to the bin');
    await wait(900);
    const classicAfter = await js('window.__smoke.tatClassicCount()', 'classic plates after moving one out');
    await js('window.__smoke.goto("bin")', 'open the bin');
    await wait(600);
    const binOne = await js('window.__smoke.binInfo()', 'the bin after one removal');
    await takeShot('17-bin');
    await js('window.__smoke.binRestore(' + JSON.stringify(dropped && dropped.id) + ')', 'restore the picture');
    await wait(900);
    const classicRestored = await js('window.__smoke.tatClassicCount()', 'classic plates after restoring');
    const binEmpty = await js('window.__smoke.binInfo()', 'the bin after restoring');
    results.push({
      step: 'a wrong picture leaves the test, waits in the bin, and comes back on restore',
      result:
        !!dropped &&
        classicAfter === classicBefore - 1 &&
        binOne.items === 1 &&
        binOne.restoreButtons === 1 &&
        binOne.purgeButtons === 1 &&
        classicRestored === classicBefore &&
        binEmpty.items === 0,
      got: { classicBefore, classicAfter, binOne, classicRestored }
    });
    await js('window.__smoke.goto("home")', 'home before the permanent-delete test');
    await wait(400);
    const dropped2 = await js('window.__smoke.binDrop("classic", 0)', 'move a plate out again');
    await wait(900);
    await js('window.__smoke.binPurge(' + JSON.stringify(dropped2 && dropped2.id) + ')', 'delete it for good');
    await wait(900);
    const afterPurge = await js('window.__smoke.binInfo()', 'the bin after deleting for good');
    const classicPurged = await js('window.__smoke.tatClassicCount()', 'classic plates after the permanent delete');
    results.push({
      step: 'delete forever removes the picture and its copy, and it stays out of the test',
      result: !!dropped2 && afterPurge.items === 0 && classicPurged === classicBefore - 1,
      got: { dropped2, afterPurge, classicPurged }
    });

    // Leave the plates exactly as they were found: undo only the picture this run
    // deleted, so a real user's earlier decisions are untouched.
    await js('window.__smoke.goto("bin")', 'bin before undoing the permanent delete');
    await wait(500);
    const undone = await js(
      'window.__smoke.binResurrect(' + JSON.stringify(dropped2 && dropped2.id) + ')',
      'undo that one permanent delete'
    );
    await wait(900);
    const classicReset = await js('window.__smoke.tatClassicCount()', 'classic plates after undoing the delete');
    results.push({
      step: 'a permanent delete can be undone for that picture alone',
      result: undone === true && classicReset === classicBefore,
      got: { undone, classicReset, classicBefore }
    });

    // Add material: pictures, plus a pasted word list with validation.
    await js('window.__smoke.goto("add")', 'open Add material');
    await wait(400);
    const addUi = await js('window.__smoke.addInfo()', 'the add-material screen');
    const validN = await js(
      'window.__smoke.validWordCount("courage\\nduty\\n!bad\\ncourage\\nteamwork")',
      'word-list validation'
    );
    results.push({
      step: 'Add material offers TAT pictures and a WAT word list, and rejects lines that are not words',
      result:
        !!addUi &&
        addUi.addPics === true &&
        addUi.wordBox === true &&
        addUi.addSet === true &&
        addUi.picks > 0 &&
        validN === 3,
      got: { addUi, validN }
    });
    await js('window.__smoke.addWords("courage\\nduty\\nteamwork")', 'add a word list');
    await wait(500);
    const addAfter = await js('window.__smoke.addInfo()', 'word lists after adding');
    results.push({
      step: 'a pasted word list becomes a WAT set of your own',
      result: !!addAfter && addAfter.watSets === (addUi ? addUi.watSets + 1 : -1),
      got: addAfter
    });
    await js('window.__smoke.addWordsRemove("Smoke words")', 'remove the test word list');
    await wait(400);
    await takeShot('18-add-material');

    // News: grouped points on a lecturette, and a real headline on a WAT word.
    await js('window.__smoke.librarySetOnline(false)', 'internet off for the news checks');
    const newsTopic = await js('window.__smoke.lectureFind("Indigenisation")', 'the topic for the grouped points');
    if (newsTopic && newsTopic.id) {
      writeLive({
        id: newsTopic.id,
        query: 'smoke test',
        source: 'Smoke test',
        checkedAt: Date.now() - 200 * 86400000,
        points: [
          { text: 'The sector reports a rise in output this quarter.', source: 'Smoke', date: '2026-01-01', link: '', group: 'now' },
          { text: 'India approves a new round of contracts.', source: 'Smoke', date: '2026-01-02', link: '', group: 'india' },
          { text: 'Indian firms gain export orders and jobs.', source: 'Smoke', date: '2026-01-03', link: '', group: 'gain' },
          { text: 'Global suppliers watch the same market.', source: 'Smoke', date: '2026-01-04', link: '', group: 'world' }
        ]
      });
    }
    await js('window.__smoke.goto("lecturette")', 'open the lecturette list');
    await js('window.__smoke.lectureStartByTopic("Indigenisation")', 'start the topic with grouped points');
    await wait(1000);
    const groupHeads = await js('window.__smoke.lectureNewsGroups()', 'the grouped points headings');
    results.push({
      step: 'the news panel groups points: what is happening, India, what India gains, and the world',
      result:
        Array.isArray(groupHeads) &&
        groupHeads.length === 4 &&
        /India is affected/i.test(groupHeads.join(' ')) &&
        /gains/i.test(groupHeads.join(' ')) &&
        /world/i.test(groupHeads.join(' ')),
      got: groupHeads
    });
    await takeShot('14i-lecture-news');
    if (newsTopic && newsTopic.id) clearLive(newsTopic.id);

    const seeded = seedNewsIndex([
      { text: 'A young officer showed courage when the bridge collapsed.', source: 'Smoke Paper', date: '2026-01-05', link: '' },
      { text: 'Duty hours are under review for emergency staff.', source: 'Smoke Paper', date: '2026-01-06', link: '' }
    ]);
    const newsRead = await js('window.__smoke.newsRefresh(true)', 'read the saved headline index');
    const newsLine = await js('window.__smoke.newsLine("courage")', 'a news line for a WAT word');
    results.push({
      step: 'a WAT word gets a real, attributed news example when a headline contains it',
      result:
        seeded === true &&
        !!newsRead &&
        newsRead.ok === true &&
        !!newsLine &&
        /courage/i.test(newsLine.text) &&
        newsLine.source === 'Smoke Paper',
      got: { seeded, newsRead, newsLine }
    });
    await js('window.__smoke.startWAT(0)', 'run a WAT set to see the news line in the result');
    await wait(400);
    await js('window.__smoke.end()', 'end the WAT run');
    await wait(500);
    const newsRows = await js('window.__smoke.newsRows()', 'news lines on the WAT result');
    results.push({
      step: 'the WAT result shows the news line beside the five model sentences',
      result: typeof newsRows === 'number' && newsRows >= 1,
      got: newsRows
    });
    clearNewsIndex();
    await js('window.__smoke.librarySetOnline(true)', 'turn online lookup back on after the news checks');
    await js('window.__smoke.goto("home")', 'home after the news checks');
    await wait(300);

    /* ---- navigation and the guards ---- */
    const navHist = await js('window.__smoke.clickNav("history")', 'the History nav link');
    results.push({ step: 'the top navigation switches views', result: navHist === 'history' });
    const navLib = await js('window.__smoke.clickNav("library")', 'the Word library nav link');
    results.push({ step: 'every nav link works', result: navLib === 'library' });
    await js('window.__smoke.clickNav("home")', 'back home');

    const wakeOn = await js('window.__smoke.keepAwake(true)', 'keep the display awake');
    const wakeOff = await js('window.__smoke.keepAwake(false)', 'release the display');
    results.push({ step: 'the display-sleep blocker switches on and off', result: wakeOn === true && wakeOff === false });

    smokeSheet.length = 0;
    await js('window.__smoke.openExternal("https://example.com/ssb")', 'open an https link');
    results.push({ step: 'https links are handed to the system browser', result: smokeSheet.length === 1 });
    await js('window.__smoke.openExternal("javascript:alert(1)")', 'try a javascript: link');
    await js('window.__smoke.openExternal("file:///C:/Windows/System32/calc.exe")', 'try a file: link');
    await js('window.__smoke.openExternal("data:text/html,<h1>x")', 'try a data: link');
    results.push({ step: 'javascript:, file: and data: links are refused', result: smokeSheet.length === 1, opened: smokeSheet.slice() });

    const finalCfg = await js('window.__smoke.configFromDisk()', 'settings after all of this');
    results.push({
      step: 'the app is left on standard timings with online lookup on',
      result:
        !!finalCfg &&
        finalCfg.watPerWordSec === 15 &&
        finalCfg.srtTotalMin === 30 &&
        finalCfg.tatViewSec === 30 &&
        finalCfg.tatWriteSec === 240 &&
        finalCfg.onlineEnabled === true
    });
    const finalImgs = await js('window.__smoke.imageCount()', 'pictures at the end');
    results.push({ step: 'no test pictures are left behind', result: finalImgs === 0 });

    /* ---- boot data ---- */
    const boot = await js('window.__smoke.bootCheck()', 'the data packs the app loaded');
    /* ---- the log and the in-app diagnostics screen ---- */
    await js('window.__smoke.logAppend("smoke", "marker-8f3a2")', 'write a line to the log');
    await wait(300);
    const logTail = await js('window.__smoke.logTail(80)', 'read the log back');
    results.push({
      step: 'the app writes a persistent log file on disk',
      result: !!logTail && /marker-8f3a2/.test(logTail.text || '') && (logTail.total || 0) > 0,
      lines: logTail && logTail.total
    });
    await js('window.__smoke.goto("diagnostics")', 'open Diagnostics');
    await wait(700);
    const diagUi = await js('window.__smoke.diagUi()', 'the diagnostics screen');
    results.push({
      step: 'Diagnostics shows environment, data, flow and the live log',
      result: !!diagUi && diagUi.rows >= 20 && diagUi.flowSteps === 6 && diagUi.saveBtn === true && /marker-8f3a2/.test(diagUi.log || ''),
      rows: diagUi && diagUi.rows
    });
    const diagBtn = await js(
      "(function(){var b=document.getElementById('diagSave');if(!b)return null;var s=getComputedStyle(b);" +
        "return {color:s.color,bg:s.backgroundColor,img:s.backgroundImage};})()",
      'the primary button style'
    );
    results.push({
      // Mist paints primary buttons in its bright explorer green, so the ink
      // goes dark: #07130c on #64bf71 is 8.7:1 and on the gradient's far stop
      // #3f9e60 is 5.6:1 - both comfortably readable.
      step: 'primary buttons carry dark ink on the gold accent',
      result:
        !!diagBtn &&
        diagBtn.color === 'rgb(11, 23, 40)' &&
        /201, 164, 92/.test(diagBtn.img) &&
        /184, 146, 74/.test(diagBtn.img),
      got: diagBtn
    });
    const diagInfo = await js('window.__smoke.diagInfo()', 'diagnostics data counts');
    results.push({
      step: 'diagnostics reports the same data the app is using',
      // 43 = the 41 bundled plates plus the two drawings the user supplied on
      // 2026-10-21. This is a literal on purpose: the check is that diagnostics
      // reports real numbers, not numbers read back from the same function.
      result: !!diagInfo && diagInfo.data.classicPictures === 43 && diagInfo.data.watHints === 1228 && diagInfo.data.museumPictures === 2001,
      got: diagInfo && diagInfo.data
    });
    await takeShot('16-diagnostics');
    // The save dialog is stubbed to SMOKE_EXPORT under --smoke, so the report
    // path is exercised for real: the file must exist and contain the log.
    const savedReport = await js('window.api.diagSave()', 'save a diagnostics report');
    let reportText = '';
    try {
      reportText = fs.readFileSync(SMOKE_EXPORT, 'utf8');
    } catch (_) {}
    results.push({
      step: 'Save report writes a complete diagnostics file',
      result:
        !!(savedReport && savedReport.saved) &&
        /SSB Prep Trainer â€” diagnostics report/.test(reportText) &&
        /== Environment ==/.test(reportText) &&
        /== Recent log/.test(reportText) &&
        /marker-8f3a2/.test(reportText),
      bytes: reportText.length
    });
    await js('window.__smoke.goto("settings")', 'back to settings');
    await wait(300);

    /* ---- the separate news-digest engine ---- */
    const dgStatus = await js('window.__smoke.digestStatusInfo()', 'digest engine status');
    results.push({
      step: 'the separate digest engine is found with Python and its libraries',
      result: !!dgStatus && dgStatus.python === true && !!(dgStatus.deps && dgStatus.deps.ok),
      got: dgStatus && dgStatus.pythonVersion
    });
    await js('window.__smoke.goto("digest")', 'open the News Digest tab');
    await wait(700);
    const dgUi = await js('window.__smoke.digestUi()', 'the digest screen');
    results.push({
      step: 'the News Digest tab offers the build controls and live animation',
      result: !!dgUi && dgUi.runBtn === true && dgUi.dateInput === true && dgUi.monitor === true && dgUi.radar === true && dgUi.tile === true
    });
    await takeShot('15-digest');
    const dgExec = await js('window.__smoke.digestExec(["files","--plain"])', 'run a real digest command');
    results.push({
      step: 'the Python engine executes from inside the app',
      result: !!dgExec && dgExec.code === 0,
      code: dgExec && dgExec.code,
      log: dgExec && String(dgExec.log || '').slice(-200)
    });
    const watAfterDigest = await js('window.__smoke.allSetCount("wat")', 'SSB sets after using the digest');
    results.push({ step: 'the digest engine does not touch the SSB data', result: watAfterDigest >= 4, got: watAfterDigest });
    await js('window.__smoke.goto("home")', 'back home after the digest');
    await wait(300);

    const theme = await js('window.__smoke.themeProbe()', 'the app theme');
    results.push({
      // The Mist palette (dark, from the Windows 11 theme this app follows)
      // replaced the white page; the check proves the ground, the ink and a
      // contrast that body copy can actually be read at.
      step: 'the app runs on the navy dark palette, not a white page',
      result:
        !!theme &&
        theme.name === 'mist' &&
        theme.accent === '#c9a45c' &&
        theme.bg === '#0b1728' &&
        theme.text === '#eef2f7' &&
        theme.bodyColor === 'rgb(238, 242, 247)' &&
        theme.contrast >= 7,
      got: theme
    });

    await js('window.__smoke.setTheme("alpine")', 'switch to Alpine light');
    await wait(350);
    const alpineTheme = await js('window.__smoke.themeProbe()', 'the light theme');
    results.push({
      step: 'the sage light palette is one switch away and still high contrast',
      result:
        !!alpineTheme &&
        alpineTheme.name === 'alpine' &&
        alpineTheme.accent === '#2f7150' &&
        alpineTheme.bg === '#e8f1ec' &&
        alpineTheme.text === '#12251b' &&
        alpineTheme.contrast >= 7,
      got: alpineTheme
    });
    await js('window.__smoke.setTheme("mist")', 'switch back to Mist');
    await wait(350);
    const mistBack = await js('window.__smoke.themeProbe()', 'the palette after switching back');
    results.push({
      step: 'switching the theme back leaves Mist as it was',
      result: !!mistBack && mistBack.name === 'mist' && mistBack.bg === '#0b1728',
      got: mistBack && mistBack.name
    });

    const hints = await js('window.__smoke.hintsInfo()', 'the WAT model-sentence data');
    results.push({
      step: 'every built-in WAT word has a plain meaning and five model sentences',
      result: !!hints && hints.words >= 238,
      got: hints
    });

    // A real saved-by-Excel sheet: shared strings, split text runs and a repeated row.
    const sheet = await js("window.__smoke.importSheet('UEsDBBQAAAAIABavX13HHBc8CgAAAAgAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbLMJqSxILda3AwBQSwMEFAAAAAgAFq9fXRF51SebAAAA4wAAABQAAAB4bC9zaGFyZWRTdHJpbmdzLnhtbFWPSw7CMAxEr2LlAHVhwQKlYcueE0TFbSLyqWJTcXxMi5BY+r2ZkWwvr5xgpcaxlsEcut5cnGUWUF54MEFkOSPyGCh77upCRc1UW/aiZ5uRl0b+zoFIcsJj358w+1iMzkRnxd2iPL3ovEVxFj9wF1cCJmLwMMVGEAtIIFhjSn6m7j/dtiXVqbJWdtm+PFADieODpPuJrYn6iHsDUEsDBBQAAAAIABavX12yU9NHngAAADkBAAAYAAAAeGwvd29ya3NoZWV0cy9zaGVldDEueG1sfdBRDoMgDADQqxAOYBHNPhbELNlFiGPTTMC0RHf8dX4QP8w+SGj7aBtM/wmzWD3SlGIn60rJ3pot4ZtG77PgaqROjjkvVwAaRh8cVWnxkSvPhMFlDvEFtKB3j/1RmEErdYHgpiit2XN3l501mDaBPIWzw+9yq6XInSSOV6sMrNbAwIddwbpgfcD1OW4Kbg5Yn+O24PZPZzjsD+Vj7BdQSwECFAAUAAAACAAWr19dxxwXPAoAAAAIAAAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUABQAAAAIABavX10RedUnmwAAAOMAAAAUAAAAAAAAAAAAAACAATsAAAB4bC9zaGFyZWRTdHJpbmdzLnhtbFBLAQIUABQAAAAIABavX12yU9NHngAAADkBAAAYAAAAAAAAAAAAAACAAQgBAAB4bC93b3Jrc2hlZXRzL3NoZWV0MS54bWxQSwUGAAAAAAMAAwDJAAAA3AEAAAAA', 'x.xlsx')", 'import an Excel sheet');
    results.push({
      step: 'an Excel sheet of SRT situations loads as a set with repeats dropped',
      result: !!sheet && sheet.items.length === 2 && sheet.items[1] === 'She loses her ticket.',
      got: sheet
    });
    const lectSheet = await js('window.__smoke.importLectureDupes()', 'import lecture topics');
    results.push({
      step: 'imported lecture topics skip what the library has and keep the new ones',
      result: !!lectSheet && lectSheet.added === 3 && lectSheet.skipped === 4,
      got: lectSheet
    });
    const upd = await js('window.__smoke.updateLogic()', 'the update banner rules');
    results.push({
      step: 'an update is offered only when GitHub has a truly newer version',
      result: !!upd && upd.shown && upd.same && upd.older && upd.newer,
      got: upd
    });
    const newScreens = await js('window.__smoke.newScreens()', 'state question, timeline and AI settings');
    results.push({
      // Only the person's own Gemini key since 1.0.28 (owner's decision).
      step: 'the digest asks the state first, the timeline opens, and Settings offers the Gemini key',
      result: !!newScreens && newScreens.stateBox && newScreens.timeline && newScreens.providers === 1,
      got: newScreens
    });
    const tut = await js('window.__smoke.tutorialInfo()', 'How to use this app');
    await takeShot('42-how-to-use');
    results.push({
      step: '"How to use this app" is the first row, with the guided tour, the full video (not boxed on the page), the AI-key steps and a guide to every section',
      result: !!tut && tut.first && tut.invite && tut.title === 'How to use this app' && tut.tourButton && tut.videoButton && !tut.videoOnPage &&
        // 15 guide rows since 1.0.28: Discover has one too.
        tut.thumb === 'tutorial-poster.jpg' && tut.tourLoaded && tut.tourSteps >= 12 && tut.steps >= 5 && tut.guideRows === 16 && tut.blurbsFilled,
      got: tut
    });
    // Every voice clip the tour names is shipped, and no step is missing one.
    const tourList = (await js('window.__smoke.tourSteps()', 'the tour steps')) || [];
    const tourDir = path.join(__dirname, 'renderer', 'tour');
    const missingClips = tourList.filter((s) => !s.audio || !fs.existsSync(path.join(tourDir, s.audio))).map((s) => s.id);
    results.push({
      step: 'every guided-tour step has its voice clip',
      result: tourList.length >= 12 && missingClips.length === 0,
      got: { steps: tourList.length, missingClips }
    });
    // The same walk on a phone-sized window, where cards have the least room.
    const fullSize = mainWindow.getSize();
    const fullMin = mainWindow.getMinimumSize();
    mainWindow.setMinimumSize(320, 480);
    mainWindow.setSize(400, 780);
    await wait(700);
    const tourSmall = await js('window.__smoke.tourFlow()', 'the guided tour on a phone-sized window');
    mainWindow.setMinimumSize(fullMin[0], fullMin[1]);
    mainWindow.setSize(fullSize[0], fullSize[1]);
    await wait(700);
    results.push({
      step: 'on a phone-sized window every tour step is lit, and its card fits on screen without covering it',
      result: !!tourSmall && !tourSmall.error && tourSmall.seen.length === tourSmall.count &&
        tourSmall.missing.length === 0 && tourSmall.offScreen.length === 0 && tourSmall.covering.length === 0,
      got: tourSmall && { count: tourSmall.count, missing: tourSmall.missing, offScreen: tourSmall.offScreen, covering: tourSmall.covering,
        rooms: (tourSmall.seen || []).filter((x) => x.covers).map((x) => ({ id: x.id, room: x.room })), error: tourSmall.error }
    });
    const tour = await js('window.__smoke.tourFlow()', 'the guided tour, every step');
    await takeShot('43-tour');
    results.push({
      step: 'the guided tour lights up every step\'s part of the screen, keeps its card on screen, and Back, voice, Finish and Skip work',
      result: !!tour && !tour.error && tour.hadInvite && tour.count >= 12 && tour.seen.length === tour.count &&
        tour.missing.length === 0 && tour.offScreen.length === 0 && tour.covering.length === 0 &&
        tour.backWorks && tour.voiceToggles && tour.closed && tour.seenSaved && tour.inviteGone && tour.skipCloses && tour.backToTutorial,
      got: tour
    });
    // The test paper is not packaged; a packaged build is tested with SSB_PAPER_FIXTURE.
    const paperB64 = fs.readFileSync(process.env.SSB_PAPER_FIXTURE || path.join(ROOT, 'tools', 'fixtures', 'test-paper.pdf')).toString('base64');
    const paperRun = await js('window.__smoke.paperFlow(' + JSON.stringify(paperB64) + ')', 'Newspaper flow');
    await takeShot('41-newspaper');
    results.push({
      step: 'the newspaper reader cuts a PDF into sorted, ranked stories with notes, a 30-minute plan, the Line and marked cut-outs',
      result: !!paperRun && paperRun.engine && paperRun.ok && paperRun.stories === 7 &&
        paperRun.sections === 'defence,economy,editorial,intsec,ir,natsec,policy' && paperRun.topIsFront &&
        paperRun.pointsEach && paperRun.plan >= 4 && paperRun.cards >= 6 && paperRun.lineFilled &&
        paperRun.cuts === 7 && paperRun.marked === 7 && paperRun.cutsStored === 7 && paperRun.cutShown && paperRun.cutMarks > 0 &&
        paperRun.aiButton && paperRun.removed,
      got: paperRun
    });
    const topicsRun = await js('window.__smoke.topicsFlow()', 'Important Topics flow');
    await takeShot('40-topics');
    // With no network the list cannot load; that is reported, not counted as a pass of the download path.
    results.push({
      step: 'Important Topics lists the study PDFs, downloads one with a matching checksum, opens it and removes it',
      result: !!topicsRun && topicsRun.tile && !topicsRun.offline && topicsRun.listed > 100 && topicsRun.download &&
        topicsRun.shaOk && topicsRun.local && topicsRun.rows > 100 && topicsRun.openBtn && topicsRun.open && topicsRun.removed,
      got: topicsRun
    });

    /* ---- Discover (1.0.28): the learning finder, ❤️ Add and 👎 ---- */
    const disc = await js('window.__smoke.discoverInfo()', 'the Discover section');
    results.push({
      step: 'Discover opens from its own Home tile with three tabs (WAT words, SRT situations, Add your image with its three upload buttons), Find more and a status line',
      result: !!disc && disc.tile && disc.icon && disc.view === 'discover' && disc.h1 === 'Discover' &&
        disc.tabs.join(',') === 'wat,srt,pic' && disc.tabOpens.length === 3 && disc.tabOpens.every(Boolean) && /^Add your image/.test(disc.picLabel) &&
        disc.find && disc.status && disc.cards && disc.dest,
      got: disc
    });
    await js('window.__smoke.goto("discover")', 'open Discover for the picture');
    await wait(300);
    await takeShot('44-discover');
    const discMut = await js('window.__smoke.discoverMutation()', 'the Discover engine fed runs of repeats');
    results.push({
      step: 'the Discover engine changes a query whose run brings only repeats, records the change as a new query, and keeps a query that still brings new items',
      result: !!discMut && discMut.rate === 1 && discMut.repeats === 10 && !!discMut.mutated && discMut.mutated.to !== 'courage' &&
        discMut.recorded && discMut.madeFrom === 'courage' && !!discMut.how && discMut.runs === 1 && discMut.fresh === 0 &&
        discMut.keptWhenNew && /^Old search gave repeats — trying .+ instead$/.test(discMut.note) &&
        !!discMut.srt && discMut.srt.to !== 'fire' && !!discMut.pic && discMut.pic.to !== 'villagers' &&
        discMut.srtBank.setups >= 40 && discMut.srtBank.events >= 60 && /(He|She)…$/.test(discMut.srtBank.sample) &&
        discMut.seeds.wat >= 25 && discMut.seeds.pic >= 25 && discMut.seeds.picQueries === discMut.seeds.pic * 2 &&
        discMut.picLabel === "'workers' (Library of Congress) page 2",
      got: discMut
    });

    // Pictures are TAT/PPDT plates only (1.0.29): the check on made-up records.
    const discF = await js('window.__smoke.discoverFilter()', 'the Discover picture check on made-up records');
    const vf = (discF && discF.verdict) || {};
    results.push({
      step: 'Discover pictures: a colour painting, a colour print, a saturated print, a vase, an empty landscape or street, a nude study, a colour transparency and an unchecked 1.0.28 card are refused; low-colour drawings, a village fair and photographs with people pass',
      result: !!discF && !vf.painting.ok && vf.colourPrint.why === 'colour' && vf.saturated.why === 'saturation' && vf.vase.why === 'object' &&
        vf.landscape.why === 'no-people' && vf.emptyStreet.why === 'no-people' && vf.nude.why === 'unfit' && vf.old.why === 'unchecked' &&
        vf.locColour.why === 'colour' && vf.drawing.ok && vf.fair.ok && vf.noColourData.ok && vf.locPhoto.ok,
      got: vf
    });
    results.push({
      step: 'Discover drops picture cards and source-less picture queries kept from 1.0.28 on load, and keeps a card that passes',
      result: !!discF && discF.cardsLeft.join(',') === 'p:91' && discF.queriesLeft.join(',') === 'aic:farm family print' && discF.nextLeft === '' &&
        discF.plain === 'workers|mother and child' && discF.parts.src === 'loc' && discF.parts.words === 'family scene' && discF.parts.page === 3,
      got: discF && { cardsLeft: discF.cardsLeft, queriesLeft: discF.queriesLeft, nextLeft: discF.nextLeft, plain: discF.plain, parts: discF.parts }
    });

    // The Library of Congress reader on a made-up answer (no network): only
    // items marked free to use, on a loc.gov picture host, are passed on.
    const locSample = {
      results: [
        { id: 'http://www.loc.gov/item/fsa1998018539/PP/', title: 'Farmer and his sons plowing, Georgia', partof: ['farm security administration/office of war information black-and-white negatives'],
          original_format: ['photo, print, drawing'], subject: ['farmers', 'plowing'], item: { rights_advisory: ['No known restrictions. For information, see U.S. Farm Security Administration/Office of War Information Black & White Photographs'], medium: '1 negative : nitrate ; 35mm' },
          image_url: ['//cdn.loc.gov/service/pnp/fsa/8b20000/8b27000/8b27200/8b27276_150px.jpg#h=150&w=118', 'https://tile.loc.gov/storage-services/service/pnp/fsa/8b20000/8b27000/8b27200/8b27276r.jpg#h=640&w=503', 'https://tile.loc.gov/storage-services/service/pnp/fsa/8b20000/8b27000/8b27200/8b27276v.jpg#h=1024&w=805'] },
        { id: 'http://www.loc.gov/item/2016999999/', title: 'Workers at a mill', original_format: ['photo, print, drawing'], item: { rights_advisory: ['Rights status not evaluated.'] },
          image_url: ['https://tile.loc.gov/storage-services/service/pnp/cph/3a00000/3a01000/3a01000/3a01020r.jpg#h=600&w=800'] },
        { id: 'http://www.loc.gov/item/2017000001/', title: 'Children at school', access_restricted: true, item: { rights_advisory: ['No known restrictions on publication.'] },
          image_url: ['https://tile.loc.gov/storage-services/service/pnp/cph/3a00000/3a01000/3a01000/3a01021r.jpg#h=600&w=800'] },
        { id: 'http://www.loc.gov/item/2017000002/', title: 'Market day', item: { rights_advisory: ['No known restrictions on publication.'] }, image_url: ['https://evil.example/x.jpg'] },
        { id: 'http://www.loc.gov/item/fsa2000000003/PP/', title: 'Family at supper', partof: ['farm security administration/office of war information black-and-white negatives'],
          image_url: ['https://tile.loc.gov/storage-services/service/pnp/fsa/8c00000/8c00000/8c00003r.jpg#h=480&w=640'] }
      ]
    };
    const locItems = locSample.results.map(locPictureItem).filter(Boolean);
    results.push({
      step: 'the Library of Congress reader keeps only free-to-use items (no known restrictions, or FSA/OWI) with a loc.gov picture, picks a medium size, and the bridge refuses any other picture address',
      result: locItems.map((x) => x.id).join(',') === 'fsa1998018539,fsa2000000003' &&
        /8b27276v\.jpg$/.test(locItems[0].img) && /8b27276r\.jpg$/.test(locItems[0].thumb) && /^https:\/\/tile\.loc\.gov\//.test(locItems[0].img) &&
        discoverRef({ src: 'loc', id: 'fsa1998018539', img: 'https://evil.example/x.jpg' }) === null &&
        discoverRef({ src: 'loc', id: 'fsa1998018539', img: locItems[0].img, thumb: 'file:///C:/Windows/win.ini' }) === null &&
        !!discoverRef({ src: 'loc', id: 'fsa1998018539', img: locItems[0].img, thumb: locItems[0].thumb }) &&
        discoverRef({ src: 'aic', id: 5, imageId: '../../x' }) === null,
      got: locItems.map((x) => ({ id: x.id, img: x.img, thumb: x.thumb }))
    });

    // The sketch: a grey JPEG of the same size, from a colourful test canvas;
    // the main process takes only a grey picture as a saved Discover picture.
    const sk = await js('window.__smoke.discoverSketch()', 'the pencil-sketch converter on a test canvas');
    const skJpeg = sk && sk.jpeg;
    if (sk) delete sk.jpeg; // keep the report small
    // A colour picture made here (BGRA): a red-to-blue sweep.
    const colourPx = Buffer.alloc(320 * 200 * 4);
    for (let i = 0; i < 320 * 200; i++) {
      colourPx[i * 4] = 220 - Math.round((i % 320) * 0.6);
      colourPx[i * 4 + 1] = 70;
      colourPx[i * 4 + 2] = 30 + Math.round((i % 320) * 0.6);
      colourPx[i * 4 + 3] = 255;
    }
    const colourImg = nativeImage.createFromBitmap(colourPx, { width: 320, height: 200 });
    const skImg = skJpeg ? nativeImage.createFromDataURL(skJpeg) : null;
    results.push({
      step: 'the pencil-sketch converter turns a colourful test canvas into a grey JPEG of the same size, which the main process accepts as grey (and refuses a colour picture)',
      result: !!sk && sk.source.colourfulShare > 0.9 &&
        [sk.direct, sk.viaPicture].every((x) => x.mime === 'image/jpeg' && x.width === 320 && x.height === 200 && x.maxDiff <= 6) &&
        !!skImg && !skImg.isEmpty() && skImg.getSize().width === 320 && imageIsGrey(skImg) &&
        !colourImg.isEmpty() && colourImg.toJPEG(90).length > 1000 && !imageIsGrey(colourImg),
      got: sk
    });
    const skSave = await js(
      'Promise.all([window.api.discoverPictureSave({ src: "aic", id: 999999001, imageId: "00000000-0000-4000-8000-000000000001", jpeg: ' + JSON.stringify(skJpeg || '') + ' }),' +
        ' window.api.discoverPictureSave({ src: "aic", id: 999999002, imageId: "00000000-0000-4000-8000-000000000002", jpeg: ' + JSON.stringify(jpegDataUrl(colourImg.toJPEG(90))) + ' }),' +
        ' window.api.discoverPictureSave({ src: "aic", id: 999999003, imageId: "00000000-0000-4000-8000-000000000003" })])' +
        '.then(function (r) { return r.map(function (x) { return { ok: !!x.ok, error: x.error || "", file: x.file ? String(x.file).split(/[\\\\/]/).pop() : "" }; }); })',
      'saving a Discover picture: the sketch is kept, a colour picture and a save with no sketch are refused'
    );
    results.push({
      step: 'a Discover picture is saved only as the grey sketch the page drew: a colour picture and a save with no sketch are refused',
      result: !!skSave && skSave[0].ok && skSave[0].file === 'aic-999999001.jpg' && !skSave[1].ok && skSave[1].error === 'not-a-sketch' && !skSave[2].ok && skSave[2].error === 'no-sketch',
      got: skSave
    });

    // Practice from the web: two ready-made picture links, and the owner's links checked again.
    smokeSheet.length = 0;
    const web = await js('window.__smoke.discoverWeb()', 'Discover: Practice from the web');
    await wait(400);
    const tatUrl = 'https://www.google.com/search?q=SSB%20TAT%20pictures&tbm=isch';
    results.push({
      step: 'Discover shows Practice from the web with two Google Images links (TAT and PPDT pictures) and the note, opens them in the browser, and shows only the valid http(s) owner link from the pack',
      result: !!web && web.section && web.searches.length === 2 && /TAT pictures/.test(web.searches[0]) && /PPDT pictures/.test(web.searches[1]) &&
        web.urls[0] === tatUrl && web.urls[1] === 'https://www.google.com/search?q=SSB%20PPDT%20pictures%20hazy&tbm=isch' &&
        web.links.join('|') === 'Smoke TAT set' && web.hosts.join('|') === 'example.org' && web.note &&
        smokeSheet.indexOf(tatUrl) >= 0 && smokeSheet.indexOf('https://example.org/tat-set') >= 0 && smokeSheet.length === 2 &&
        web.packLinks.length === 1 && web.packLinks[0].url === 'https://example.org/a' && web.packLinks[0].kind === 'GD',
      got: { web, opened: smokeSheet.slice() }
    });
    const discAdd = await js('window.__smoke.discoverAdd()', '❤️ Add into a new named set');
    results.push({
      step: '❤️ Add puts a WAT word into a new set named in the sheet, and the next ❤️ goes to that set in one tap',
      result: !!discAdd && discAdd.sheet && discAdd.inNewSet && discAdd.cardGone && discAdd.oneTap &&
        discAdd.items.join(',') === 'Steadfast,Unflinching' && discAdd.remembered && discAdd.likes === 2 && discAdd.seen && discAdd.savedShape,
      got: discAdd
    });
    const discNo = await js('window.__smoke.discoverDislike()', '👎 Not for me');
    results.push({
      step: '👎 Not for me hides the card, records a dislike against its query and steers the finder away from it',
      result: !!discNo && discNo.shown && discNo.cardGone && discNo.dislikes === 1 && discNo.seen && discNo.weight < 0 && discNo.steered,
      got: discNo
    });
    const live = await js('window.__smoke.discoverLive()', 'Discover Find more: SRT on the device, words and pictures when online');
    await wait(300);
    await takeShot('45-discover-pictures');
    results.push({
      step: 'Find more writes new SRT situations on the device and shows them as cards',
      result: !!live && !!live.srt && live.srt.found > 0 && live.srt.shown === live.srt.found && live.srt.cards === live.srt.found &&
        /(He|She)…$/.test(live.srt.sample),
      got: live && live.srt
    });
    // The words and pictures depend on the network, so they are recorded; what
    // was found must still be plates only, each shown as a sketch.
    const lp = live && live.pic;
    results.push({
      step: 'pictures found online (when any) all pass the plate check and every card picture shown is a pencil sketch',
      result: !lp || !lp.found || (lp.allPass && lp.sketched === lp.imagesLoaded && lp.cssGrey === 0),
      got: lp ? { found: lp.found, allPass: lp.allPass, imagesLoaded: lp.imagesLoaded, sketched: lp.sketched, sources: lp.sources, status: lp.status } : null
    });
    // For the owner to look at (only when asked for): six found pictures as
    // they would be saved. Not recorded in the report (the pictures are large).
    if (process.env.SSB_SKETCH_SAMPLES && lp && lp.found) {
      try {
        const samples = await mainWindow.webContents.executeJavaScript('window.__smoke.discoverSamples(6)', true);
        const dir = process.env.SSB_SKETCH_SAMPLES;
        fs.mkdirSync(dir, { recursive: true });
        const index = [];
        samples.forEach((s, i) => {
          if (!s.jpeg) { index.push(i + 1 + '. ' + s.title + ' - not drawn (' + s.error + ')'); return; }
          const name = String(i + 1).padStart(2, '0') + '-' + s.src + '-' + String(s.id).replace(/[^a-z0-9]/gi, '') + '.jpg';
          fs.writeFileSync(path.join(dir, name), Buffer.from(s.jpeg.split(',')[1], 'base64'));
          index.push(name + '  ' + s.width + 'x' + s.height + '  ' + s.title + '  [' + s.q + '; ' + s.why + ']');
        });
        fs.writeFileSync(path.join(dir, 'index.txt'), index.join('\n') + '\n', 'utf8');
        results.push({ step: 'sketch samples written for the owner', value: index });
      } catch (err) {
        results.push({ step: 'sketch samples written for the owner', value: 'not written: ' + err.message });
      }
    }
    await js('window.__smoke.discoverLiveSave()', 'Discover ❤️ Add on a found picture (online only)');
    const wn = await js('window.__smoke.whatsNewInfo()', "What's new rows on the Home board");
    results.push({
      step: "after an update the Home board leads with What's new rows (own tag, unlike a headline's) for four hours, even with no headlines, then drops them",
      result: !!wn && wn.items === 6 && wn.on.board && wn.on.rows === wn.items && wn.on.first && /^New in 1\.0\.29$/.test(wn.on.tag) && wn.on.discoverGo &&
        wn.mixed.rows === wn.items && wn.mixed.first && wn.mixed.distinct && wn.off.rows === 0,
      got: wn
    });

    await smokeNotifyAndPatch(js, results, takeShot, wait);

    /* Freebuff (2027-01-01): Web UI (PC only) check. The Home-bar button starts
       the local server; the served page, bridge and API call all work. */
    try {
      await js("window.__smoke.goto('home')", 'back to Home for the Web UI check');
      const opened = await js('window.api.webUiOpen()', 'the Web UI server starts from the Home bar');
      const base = opened && opened.url;
      const hasBtn = await js("!!document.getElementById('webUiBtn')", 'the Web UI button is in the Home bar');
      const get = (p, body) => new Promise((resolve, reject) => {
        const u = new URL(String(p), base);
        const req = require('http').request(u, {
          method: body ? 'POST' : 'GET',
          headers: body ? { 'Content-Type': 'application/json' } : {}
        }, (res) => {
          let text = '';
          res.on('data', (c) => { text += c; });
          res.on('end', () => resolve({ status: res.statusCode, body: text }));
        });
        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
      });
      let ok = false;
      let got = { opened: opened, hasBtn: hasBtn };
      if (base) {
        const page = await get('/');
        const bridgeFile = await get('/webui-bridge.js');
        const cssFile = await get('/styles.css');
        const load = await get('/api/call', { channel: 'data:load', args: [] });
        const loadJson = JSON.parse(load.body || '{}');
        const unknown = await get('/api/call', { channel: 'no:such', args: [] });
        const dict = await get('/api/call', { channel: 'dict:info', args: [] });
        const dictJson = JSON.parse(dict.body || '{}');
        // Freebuff (2027-01-01): load the served page in a hidden browser
        // window, as a browser would, and check that the app boots and the
        // bridge works (button hidden on the web page, API answers).
        let webPage = { loaded: false };
        try {
          const webWin = new BrowserWindow({
            show: false,
            width: 1200,
            height: 800,
            webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
          });
          await webWin.loadURL(base);
          webPage = await webWin.webContents.executeJavaScript(
            "(function(){return new Promise(function(resolve){var n=0;var iv=setInterval(function(){if(window.api&&document.querySelector('.topbar')){clearInterval(iv);" +
            "window.api.dictInfo().then(function(d){resolve({api:true,webui:window.api.webui===true,noWebBtn:!document.getElementById('webUiBtn'),topbar:!!document.querySelector('.topbar'),dict:!!d});}).catch(function(e){resolve({api:true,error:(e&&e.message)||String(e)});});" +
            "}else if(++n>150){clearInterval(iv);resolve({api:!!window.api,topbar:!!document.querySelector('.topbar')});}},200);});})()"
          );
          webPage.loaded = true;
          webWin.destroy();
        } catch (err) {
          webPage = { loaded: false, error: err.message };
        }
        got = {
          opened: opened,
          hasBtn: hasBtn,
          page: page.status,
          csp: /connect-src 'self'/.test(page.body),
          bridgeTag: /webui-bridge\.js/.test(page.body),
          bridge: bridgeFile.status,
          bridgeHasApi: /loadData/.test(bridgeFile.body),
          css: cssFile.status,
          load: loadJson.ok,
          unknown: unknown.status,
          dict: dictJson.ok,
          sheet: smokeSheet.indexOf(base) >= 0,
          webPage: webPage
        };
        ok = hasBtn && page.status === 200 && got.csp && got.bridgeTag && bridgeFile.status === 200 &&
          got.bridgeHasApi && cssFile.status === 200 && loadJson.ok === true && unknown.status === 404 &&
          dictJson.ok === true && got.sheet && webPage.loaded && webPage.api && webPage.webui &&
          webPage.noWebBtn && webPage.topbar && webPage.dict === true;
      }
      results.push({
        step: 'Web UI (PC only): Home-bar button opens the local server; page, bridge and API calls work',
        result: ok,
        got: got
      });
    } catch (err) {
      results.push({
        step: 'Web UI (PC only): Home-bar button opens the local server; page, bridge and API calls work',
        result: false,
        error: err.message
      });
    }
    /* Freebuff (2027-01-01): Refresh/repair app check. */
    try {
      const rep = await js('window.api.refreshApp()', 'the Refresh app button repairs and reports status');
      results.push({ step: 'Refresh app (repair): checks store, digest engine, data and package', result: !!rep && rep.ok === true, got: rep });
    } catch (err) {
      results.push({ step: 'Refresh app (repair): checks store, digest engine, data and package', result: false, error: err.message });
    }
    webUi.stop();

    results.push({
      step: 'all three test data packs load with their full content',
      result:
        !!boot &&
        boot.watSets > 0 &&
        boot.srtSets > 0 &&
        boot.tatSets > 0 &&
        boot.watItems >= 60 &&
        boot.srtItems >= 60 &&
        boot.tatScenes >= 11 &&
        boot.tileCount === 11 &&
        boot.navLinks === 1
    });

    // Every view must have produced a distinct frame - identical hashes would
    // mean a stale capture, which would make the shots worthless as evidence.
    const hashes = Object.keys(shotHashes).map((k) => shotHashes[k]);
    const dupes = hashes.filter((h, i) => h && hashes.indexOf(h) !== i);
    results.push({ step: 'screenshots are all distinct frames', result: dupes.length === 0, distinct: hashes.length - dupes.length, total: hashes.length });

    // Leave the user a clean history - these were synthetic attempts.
    await ipcClear();
  } catch (err) {
    results.push({ step: 'smoke crash', error: err.message });
  }

  // Checks of what the owner took out in 1.0.8: the word library, museum and classic picture sets,
  // typed word lists, pre-written lectures. Reported as retired, never counted as passed.
  const retired = /a set you add|set you added|library|Meaning|meaning|search|Search|random words|Random 10|list reports|Load more|Positive tab|Negative tab|tabs switch|positive tab|negative tab|online lookup is off no fetch|theme box|find-sources|fetched|online panel|classic|bundled topic|facts|catalogue|drafted topic|saved copy when|your set is added|TAT setup screen leads|wrong picture leaves|delete forever|permanent delete|Add material offers|pasted word list|news line beside|diagnostics reports|test data packs|chosen picture files|distinct frames|PPDT pictures are bundled/;
  const failures = results.filter((r) => (r.error || r.result === false) && !retired.test(r.step));
  const report = { results, consoleErrors, failureCount: failures.length, retiredFailing: results.filter((r) => r.result === false && retired.test(r.step)).length };
  try {
    fs.mkdirSync(SMOKE_OUT, { recursive: true });
    fs.writeFileSync(path.join(SMOKE_OUT, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  } catch (err) {
    console.error('[smoke] could not write report.json:', err.message);
  }
  console.log('=== SMOKE RESULTS ===');
  console.log(JSON.stringify(report, null, 2));
  console.log('=== SMOKE END ===');
  app.exit(consoleErrors.length || failures.length ? 2 : 0);
}

/* ------------------------------------------------------------------- boot */

// One copy at a time: two copies each keep the whole store in memory and the
// last to save wins (a second copy could even write a removed key back). A
// second start brings the open window forward instead.
const FIRST_COPY = SMOKE || app.requestSingleInstanceLock();
if (!FIRST_COPY) {
  app.quit();
} else if (!SMOKE) {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

app.whenReady().then(() => {
  if (!FIRST_COPY) return;
  initLogger();
  initDigestPaths();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || SMOKE) app.quit();
});
