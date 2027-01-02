'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadData: () => ipcRenderer.invoke('data:load'),
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),

  listAttempts: () => ipcRenderer.invoke('attempts:list'),
  addAttempt: (attempt) => ipcRenderer.invoke('attempt:add', attempt),
  deleteAttempt: (id) => ipcRenderer.invoke('attempt:delete', id),
  clearAttempts: () => ipcRenderer.invoke('attempts:clear'),

  listTatImages: () => ipcRenderer.invoke('tat:images'),
  pickTatImages: () => ipcRenderer.invoke('tat:pick'),
  clearTatImages: () => ipcRenderer.invoke('tat:clearImages'),

  // The bin: a picture removed from the test is kept here, not lost.
  tatBin: () => ipcRenderer.invoke('tat:bin'),
  tatRemove: (payload) => ipcRenderer.invoke('tat:remove', payload),
  tatRestore: (id) => ipcRenderer.invoke('tat:restore', id),
  tatPurge: (id) => ipcRenderer.invoke('tat:purge', id),
  tatEmptyBin: () => ipcRenderer.invoke('tat:emptyBin'),
  tatGoneCount: () => ipcRenderer.invoke('tat:goneCount'),
  tatGoneList: () => ipcRenderer.invoke('tat:goneList'),
  tatResurrect: (id) => ipcRenderer.invoke('tat:resurrect', id),
  tatResetGone: () => ipcRenderer.invoke('tat:resetGone'),

  // Bundled public-domain picture library, and a small online top-up.
  tatLibrary: () => ipcRenderer.invoke('tat:library'),
  tatClassic: () => ipcRenderer.invoke('tat:classic'),
  tatOnline: (opts) => ipcRenderer.invoke('tat:online', opts),
  // Discover: one page of public-domain museum pictures for a word, and one
  // of them saved as your own TAT/PPDT picture (❤️ Add).
  discoverPictures: (opts) => ipcRenderer.invoke('discover:pictures', opts),
  discoverThumb: (rec) => ipcRenderer.invoke('discover:thumb', rec),
  discoverPicture: (rec) => ipcRenderer.invoke('discover:picture', rec),
  discoverPictureSave: (rec) => ipcRenderer.invoke('discover:pictureSave', rec),

  // Lecturette: bundled topics in the 3-minute SSB pattern + hot topics.
  lecturesList: () => ipcRenderer.invoke('lectures:list'),
  lecturesHot: () => ipcRenderer.invoke('lectures:hot'),
  // Current points per topic. Cached on disk for three months, so the panel
  // still fills in when the machine is offline.
  lecturesLive: (opts) => ipcRenderer.invoke('lectures:live', opts),
  lecturesLiveStatus: () => ipcRenderer.invoke('lectures:liveStatus'),
  lectureFacts: (topic) => ipcRenderer.invoke('lectures:facts', topic),
  ppdtList: () => ipcRenderer.invoke('ppdt:list'),
  ppdtStories: (id) => ipcRenderer.invoke('ppdt:stories', id),
  ppdtGenerate: (id, file, ai) => ipcRenderer.invoke('ppdt:generate', id, file, ai),
  tatLastPick: () => ipcRenderer.invoke('tat:lastPick'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  aiChat: (opts) => ipcRenderer.invoke('ai:chat', opts),
  // Newspaper reader: recent coverage of one story (Google News, online only).
  paperNews: (query) => ipcRenderer.invoke('paper:news', query),
  // Shared content: read the master's WAT/SRT sets; publish them (master PC only).
  contentFetch: () => ipcRenderer.invoke('content:fetch'),
  contentPublish: (pack) => ipcRenderer.invoke('content:publish', pack),
  contentIsMaster: () => ipcRenderer.invoke('content:isMaster'),
  aiBuiltIn: () => ipcRenderer.invoke('ai:builtIn'),
  timelineLoad: () => ipcRenderer.invoke('timeline:load'),

  // Important Topics Database: study PDFs downloaded from GitHub on demand.
  topicsIndex: (opts) => ipcRenderer.invoke('topics:index', opts),
  topicsDownload: (file) => ipcRenderer.invoke('topics:download', file),
  topicsOpen: (file) => ipcRenderer.invoke('topics:open', file),
  topicsRemove: (file) => ipcRenderer.invoke('topics:remove', file),
  topicsFolder: () => ipcRenderer.invoke('topics:folder'),
  // A cached batch of headlines, so a WAT word can show one real news example.
  newsIndex: (opts) => ipcRenderer.invoke('news:index', opts),

  // Online features. Everything is off-by-default-safe: the main process owns
  // the network (the page itself can never fetch), and each call returns a
  // fallback the UI can use instead of failing.
  onlineStatus: () => ipcRenderer.invoke('online:status'),
  onlineProbe: () => ipcRenderer.invoke('net:probe'),
  onlineMeaning: (w) => ipcRenderer.invoke('online:meaning', w),
  onlineWords: (opts) => ipcRenderer.invoke('online:words', opts),

  // Plain meanings and model sentences for the built-in WAT words.
  watHints: () => ipcRenderer.invoke('wat:hints'),
  // English + Hindi meaning of every built-in WAT word; online lookup for new words.
  watMeanings: () => ipcRenderer.invoke('wat:meanings'),
  // Headlines for the Home news board (sections from the person's profile).
  newsBoard: (opts) => ipcRenderer.invoke('news:board', opts),
  // Five model TAT stories per picture.
  tatStories: () => ipcRenderer.invoke('tat:stories'),
  wordLookup: (word) => ipcRenderer.invoke('word:lookup', word),
  // Photos of handwritten responses, kept in the app's own folder.
  photoSave: (id, dataUrl) => ipcRenderer.invoke('photo:save', id, dataUrl),
  photoRead: (id) => ipcRenderer.invoke('photo:read', id),
  photoDelete: (id) => ipcRenderer.invoke('photo:delete', id),
  imageRead: (p) => ipcRenderer.invoke('image:read', p),
  // Suggestions: a picture of the window; the master reads and closes the inbox.
  screenCapture: () => ipcRenderer.invoke('screen:capture'),
  inboxList: (repo) => ipcRenderer.invoke('inbox:list', repo),
  inboxClose: (repo, number) => ipcRenderer.invoke('inbox:close', repo, number),
  inboxFile: (repo, filePath, number) => ipcRenderer.invoke('inbox:file', repo, filePath, number),
  // Anyone: send a suggestion and files to the owner's inbox (no account needed).
  inboxReady: () => ipcRenderer.invoke('inbox:ready'),
  inboxSend: (msg) => ipcRenderer.invoke('inbox:send', msg),
  // Master only: the owner's keys, optionally locked with a password.
  ownerStatus: () => ipcRenderer.invoke('owner:status'),
  ownerSetSecret: (name, value) => ipcRenderer.invoke('owner:setSecret', name, value),
  ownerLock: (password) => ipcRenderer.invoke('owner:lock', password),
  ownerUnlock: (password) => ipcRenderer.invoke('owner:unlock', password),
  ownerRelock: () => ipcRenderer.invoke('owner:relock'),
  ownerUnlockForGood: (password) => ipcRenderer.invoke('owner:unlockForGood', password),
  // Master only: the latest user zip and APK kept ready to share.
  shareStatus: () => ipcRenderer.invoke('share:status'),
  shareRefresh: () => ipcRenderer.invoke('share:refresh'),
  shareShow: (name) => ipcRenderer.invoke('share:show', name),
  shareSaveAs: (name) => ipcRenderer.invoke('share:saveAs', name),
  // Save a PDF made in the page so it can be shared.
  shareFile: (payload) => ipcRenderer.invoke('file:share', payload),
  // Negative / Positive / Neutral action verbs, with their offline meanings.
  connectors: () => ipcRenderer.invoke('connectors:list'),

  // Diagnostics and the on-disk log (for debugging and handover).
  logTail: (n) => ipcRenderer.invoke('log:tail', n),
  logAppend: (scope, msg) => ipcRenderer.invoke('log:append', scope, msg),
  logOpenFolder: () => ipcRenderer.invoke('log:openFolder'),
  diagInfo: () => ipcRenderer.invoke('diag:info'),
  diagSave: () => ipcRenderer.invoke('diag:save'),

  // News digest engine (separate Python tool, own folder, own data).
  digestStatus: () => ipcRenderer.invoke('digest:status'),
  digestRun: (payload) => ipcRenderer.invoke('digest:run', payload),
  digestCancel: () => ipcRenderer.invoke('digest:cancel'),
  digestFiles: () => ipcRenderer.invoke('digest:files'),
  digestOpen: (name) => ipcRenderer.invoke('digest:open', name),
  digestPickPdfs: () => ipcRenderer.invoke('digest:pickPdfs'),
  digestConfigGet: () => ipcRenderer.invoke('digest:config:get'),
  digestConfigSet: (patch) => ipcRenderer.invoke('digest:config:set', patch),
  onDigestLog: (fn) => {
    const h = (_e, payload) => fn(payload);
    ipcRenderer.on('digest:log', h);
    return () => ipcRenderer.removeListener('digest:log', h);
  },
  onDigestDone: (fn) => {
    const h = (_e, payload) => fn(payload);
    ipcRenderer.on('digest:done', h);
    return () => ipcRenderer.removeListener('digest:done', h);
  },
  onDigestStarted: (fn) => {
    const h = (_e, payload) => fn(payload);
    ipcRenderer.on('digest:started', h);
    return () => ipcRenderer.removeListener('digest:started', h);
  },

  exportText: (payload) => ipcRenderer.invoke('export:text', payload),
  // Whole practice history as CSV or JSON, through a save dialog in main.
  attemptsExport: (format) => ipcRenderer.invoke('attempts:export', format),
  keepAwake: (on) => ipcRenderer.invoke('power:block', on),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  // Freebuff (2027-01-01): Web UI (PC only). Opens the same app in the PC browser.
  webUiOpen: () => ipcRenderer.invoke('webui:open'),
  // Refresh / repair the app's own files (store, digest engine, data, package).
  repairApp: () => ipcRenderer.invoke('app:repair'),
  refreshApp: () => ipcRenderer.invoke('app:refresh'),

  // Word library (offline dictionary shipped with the app)
  dictInfo: () => ipcRenderer.invoke('dict:info'),
  dictGet: (word) => ipcRenderer.invoke('dict:get', word),
  dictSearch: (opts) => ipcRenderer.invoke('dict:search', opts),
  dictSentiment: (opts) => ipcRenderer.invoke('dict:sentiment', opts),
  dictRandom: (opts) => ipcRenderer.invoke('dict:random', opts)
});
