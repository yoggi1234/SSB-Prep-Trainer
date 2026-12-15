/*
 * Assembles the Android build's web assets into mobile/www.
 *
 * The renderer is the same app.js/styles.css the desktop app uses; only the
 * bridge changes (the modules in mobile/ implement window.api in the page). Practice
 * data is copied in full except the museum picture library, which is 92 MB and
 * not useful on a phone: the 43 bundled plates are the TAT pool there.
 *
 * Run: node tools/build-mobile.js
 *      node tools/build-mobile.js --version 1.0.30   (tools/make-patch.js: the
 *        version a phone patch reports in data/version.json)
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'renderer');
const OUT = path.join(ROOT, 'mobile', 'www');

// The phone bridge, in load order: each module puts its own window.api keys on
// SSB, and api.js last assembles them. A module may rely on anything above it.
const BRIDGE = ['store.js', 'net.js', 'material.js', 'online.js', 'edition.js', 'pdf.js', 'digest.js', 'museum.js', 'topics.js', 'extras.js', 'notify.js', 'updates.js', 'platform.js', 'api.js'];
// Shared pure code from the renderer folder that the bridge needs before it
// loads: the patch manifest check (mobile/updates.js uses it at boot).
const BRIDGE_CORE = ['patch-core.js'];

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, ent.name);
    const dest = path.join(to, ent.name);
    if (ent.isDirectory()) copyDir(src, dest);
    else fs.copyFileSync(src, dest);
  }
}

function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  // The page: same markup, a CSP that allows the local bundle to fetch its own
  // data files, and the bridge loaded before app.js.
  const html = fs
    .readFileSync(path.join(SRC, 'index.html'), 'utf8')
    .replace(
      /content="default-src[^"]*"/,
      // Only the few hosts the online extras use are allowed. Everything else
      // stays locked out, exactly like the desktop CSP's connect-src 'none'.
      // img-src needs blob: because the pictures you add are shown as object URLs.
      // api.artic.edu / www.artic.edu: Discover's Pictures tab (search, then the IIIF picture).
      // www.loc.gov / tile.loc.gov / cdn.loc.gov: its second source, the Library of Congress photos.
      'content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob: https://upload.wikimedia.org https://www.artic.edu https://tile.loc.gov https://cdn.loc.gov; media-src \'self\' https://raw.githubusercontent.com; font-src \'self\' data:; connect-src \'self\' https://api.datamuse.com https://commons.wikimedia.org https://upload.wikimedia.org https://en.wikipedia.org https://raw.githubusercontent.com https://api.github.com https://translate.googleapis.com https://api.dictionaryapi.dev https://api.artic.edu https://www.artic.edu https://www.loc.gov https://tile.loc.gov https://cdn.loc.gov; object-src \'none\'; base-uri \'none\'; form-action \'none\'"'
    )
    .replace(
      '<script src="app.js"></script>',
      BRIDGE_CORE.concat(BRIDGE).map((f) => `<script src="${f}"></script>`).join('\n    ') + '\n    <script src="app.js"></script>'
    );
  fs.writeFileSync(path.join(OUT, 'index.html'), html);
  copy(path.join(SRC, 'styles.css'), path.join(OUT, 'styles.css'));
  // The notices window (opened from the rolling notice on Home).
  copy(path.join(SRC, 'notices.css'), path.join(OUT, 'notices.css'));
  copy(path.join(SRC, 'notices.js'), path.join(OUT, 'notices.js'));
  copy(path.join(SRC, 'app.js'), path.join(OUT, 'app.js'));
  // The notification lines and schedule (index.html loads it before app.js)
  // and the patch manifest check.
  copy(path.join(SRC, 'notify-core.js'), path.join(OUT, 'notify-core.js'));
  for (const f of BRIDGE_CORE) copy(path.join(SRC, f), path.join(OUT, f));
  if (fs.existsSync(path.join(SRC, 'logo.png'))) copy(path.join(SRC, 'logo.png'), path.join(OUT, 'logo.png'));
  // The cover shown on the tutorial video before it plays, and the guided tour
  // with its voice clips (tour/*.mp3).
  copy(path.join(SRC, 'tutorial-poster.jpg'), path.join(OUT, 'tutorial-poster.jpg'));
  copy(path.join(SRC, 'tour.js'), path.join(OUT, 'tour.js'));
  // Military pictures for the Home grid and the menu.
  copy(path.join(SRC, 'icons.js'), path.join(OUT, 'icons.js'));
  // The weapon scene on the opening sheet.
  copy(path.join(SRC, 'boot-anim.js'), path.join(OUT, 'boot-anim.js'));
  if (fs.existsSync(path.join(SRC, 'tour'))) copyDir(path.join(SRC, 'tour'), path.join(OUT, 'tour'));
  for (const f of BRIDGE) copy(path.join(ROOT, 'mobile', f), path.join(OUT, f));

  // The newspaper analyser engine and Mozilla pdf.js (Apache-2.0), shared with
  // the desktop renderer: newspaper PDFs are read on the device, offline.
  copy(path.join(SRC, 'paper.js'), path.join(OUT, 'paper.js'));
  copyDir(path.join(SRC, 'lib'), path.join(OUT, 'lib'));

  // Phone-only data: the News Timeline's starting events, and the app version
  // that the update check compares with the latest GitHub release.
  if (fs.existsSync(path.join(ROOT, 'mobile', 'data'))) copyDir(path.join(ROOT, 'mobile', 'data'), path.join(OUT, 'data'));
  // A phone patch (tools/make-patch.js) passes its own version: it is what the
  // patched app reports, and what the next patch has to be newer than.
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const vArg = process.argv.indexOf('--version');
  const version = vArg > 0 ? String(process.argv[vArg + 1] || '') : pkg.version;
  if (!/^\d+(\.\d+){1,3}$/.test(version)) throw new Error('bad --version: ' + version);
  fs.mkdirSync(path.join(OUT, 'data'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'data', 'version.json'), JSON.stringify({ version: version }));

  // Practice data. The 19 MB dictionary is included so the Word library is
  // whole on the phone; it is fetched on first use, not at boot.
  const dataFiles = [
    'wat.json',
    'srt.json',
    'tat.json',
    'connectors.json',
    'tat-classic.json',
    'dictionary.json',
    'lectures.json',
    'lecturettes.json',
    // Bundled reference edition for the phone's News Digest tab: twelve
    // sections of standing context, so the tab still shows a real edition with
    // no connection and no saved copy.
    'digest-offline.json',
    'wat-hints/set-1.json',
    'wat-hints/set-2.json',
    'wat-hints/set-3.json',
    'wat-hints/set-4.json',
    'wat-hints/set-5.json',
    'wat-hints/set-6.json',
    // Words from the WAT coaching videos that were not in the bank (2026-12-15).
    'wat-hints/set-7.json',
    'lecture-notes.json',
    'wat-meanings.json',
    'tat-stories.json'
  ];
  for (const f of dataFiles) {
    const from = path.join(ROOT, 'data', f);
    if (fs.existsSync(from)) copy(from, path.join(OUT, 'data', f));
  }

  // The news-digest engine's own word lists (glossary, hard words, exam facts,
  // war timelines): the phone edition (mobile/edition.js) writes its pages from them.
  for (const f of ['glossary.json', 'hardwords.json', 'facts.json', 'wars.json']) {
    copy(path.join(ROOT, 'digest-tool', 'newsdigest', 'data', f), path.join(OUT, 'data', 'digest', f));
  }

  // The browser cannot list a folder, so the hint files are named in a manifest.
  const hintFiles = fs
    .readdirSync(path.join(ROOT, 'data', 'wat-hints'))
    .filter((f) => /\.json$/i.test(f) && f !== 'index.json')
    .sort();
  fs.writeFileSync(path.join(OUT, 'data', 'wat-hints', 'index.json'), JSON.stringify(hintFiles, null, 2));

  // TAT plates: only the files named in the manifest, so the build never ships
  // a picture the manifest does not describe.
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tat-classic.json'), 'utf8'));
  fs.mkdirSync(path.join(OUT, 'data', 'tat-classic'), { recursive: true });
  let plates = 0;
  for (const rec of manifest) {
    const from = path.join(ROOT, 'data', 'tat-classic', rec.file);
    if (fs.existsSync(from)) {
      copy(from, path.join(OUT, 'data', 'tat-classic', rec.file));
      plates++;
    }
  }

  // PPDT pictures, the same way: only what data/ppdt.json names, plus the
  // model stories written ahead and the prompt the "write 5 stories" button uses.
  const ppdt = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'ppdt.json'), 'utf8'));
  let ppdtPics = 0;
  for (const rec of ppdt) {
    const from = path.join(ROOT, 'data', 'ppdt', rec.file);
    if (fs.existsSync(from)) {
      copy(from, path.join(OUT, 'data', 'ppdt', rec.file));
      ppdtPics++;
    }
  }
  for (const f of ['ppdt.json', 'ppdt-stories.json', 'ppdt-prompt.txt']) {
    if (fs.existsSync(path.join(ROOT, 'data', f))) copy(path.join(ROOT, 'data', f), path.join(OUT, 'data', f));
  }

  const size = (() => {
    let total = 0;
    (function walk(dir) {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(p);
        else total += fs.statSync(p).size;
      }
    })(OUT);
    return total;
  })();

  console.log('mobile bundle:', OUT);
  console.log('version:', version);
  console.log('plates:', plates, 'of', manifest.length, 'in the manifest');
  console.log('PPDT pictures:', ppdtPics, 'of', ppdt.length);
  console.log('hint files:', hintFiles.length);
  console.log('size:', (size / 1048576).toFixed(1), 'MB');
}

main();
