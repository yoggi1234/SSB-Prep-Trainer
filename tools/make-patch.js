/*
 * Builds a signed phone patch: the app's screens and features for phones that
 * already have an APK with the updater (1.0.29 or later), without a new APK.
 *
 *   node tools/make-patch.js --version 1.0.30 --notes "First note; Second note"
 *
 * Options:
 *   --version X       the patch version (default: package.json). Phones take it
 *                     only if it is newer than what they run.
 *   --min-apk X       the oldest APK that can run it (default: patchMinApk in
 *                     mobile/android.json). Raise it whenever the native side
 *                     changed: a new Capacitor plugin, permission or SDK.
 *   --notes "a; b"    what is new, one line each (";" separates). They show on
 *                     the news board ("Update X is ready: ...") and for 4 hours
 *                     after the update as "New in X" rows. Required.
 *   --key FILE        the private key (default from-claude\keys\ssb-patch-private.pem in the repo;
 *                     Freebuff 2027-01-01: was D:\Claude\keys\ssb-patch-private.pem)
 *   --out DIR         where to write (default from-claude\work\patches in the repo); the patch
 *                     goes in DIR\<version>\
 *   --url URL         where the zip will be downloaded from (default: the
 *                     GitHub release asset of the pre-release "patch-<version>")
 *   --force           overwrite DIR\<version>\ if it exists
 *
 * What it does: runs tools/build-mobile.js --version X (mobile/www), zips
 * mobile/www with the files at the root and forward slashes (what
 * @capgo/capacitor-updater unpacks), checks the zip by reading it back, takes
 * its SHA-256 and size, signs the manifest with ECDSA P-256 (the same canonical
 * string the phone checks, src/renderer/patch-core.js), checks the signature
 * with the public key built into the app (mobile/updates.js), and writes
 * patch.json + the zip. It uploads nothing: it prints the commands.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WWW = path.join(ROOT, 'mobile', 'www');
const PC = require(path.join(ROOT, 'src', 'renderer', 'patch-core.js'));
const REPO = 'yoggi1234/SSB-Prep-Trainer';

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] !== undefined ? String(process.argv[i + 1]) : fallback;
}

function fail(msg) {
  console.error('make-patch: ' + msg);
  process.exit(1);
}

/* ------------------------------------------------------------------- zip */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function walk(dir, base, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = base ? base + '/' + ent.name : ent.name;
    if (ent.isDirectory()) walk(full, rel, out);
    else out.push(rel);
  }
  return out;
}

// A plain zip (no zip64, no data descriptors, UTF-8 names with "/"). Files that
// do not shrink (pictures, audio) are stored as they are.
function makeZip(dir, when) {
  const files = walk(dir, '', []).sort();
  const time = ((when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)) & 0xffff;
  const date = (((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()) & 0xffff;
  const parts = [];
  const central = [];
  let offset = 0;
  for (const rel of files) {
    if (rel.includes('\\')) fail('a file name holds a backslash: ' + rel);
    const data = fs.readFileSync(path.join(dir, rel));
    const crc = crc32(data);
    let method = 8;
    let body = zlib.deflateRawSync(data, { level: 9 });
    if (body.length >= data.length * 0.98) {
      method = 0;
      body = data;
    }
    const name = Buffer.from(rel, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt16LE(time, 12);
    c.writeUInt16LE(date, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  if (files.length > 65535 || offset > 0xffffffff) fail('too big for a plain zip');
  return { zip: Buffer.concat(parts.concat([cd, end])), files };
}

// Reads the zip back through its central directory and unpacks every entry:
// the CRC and size of each must match, or the patch is not written.
function checkZip(zip) {
  const endAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) fail('zip check: no end record');
  const count = zip.readUInt16LE(endAt + 10);
  let at = zip.readUInt32LE(endAt + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) fail('zip check: bad central entry ' + i);
    const method = zip.readUInt16LE(at + 10);
    const crc = zip.readUInt32LE(at + 16);
    const csize = zip.readUInt32LE(at + 20);
    const usize = zip.readUInt32LE(at + 24);
    const nlen = zip.readUInt16LE(at + 28);
    const xlen = zip.readUInt16LE(at + 30);
    const clen = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.slice(at + 46, at + 46 + nlen).toString('utf8');
    const lnlen = zip.readUInt16LE(local + 26);
    const lxlen = zip.readUInt16LE(local + 28);
    const body = zip.slice(local + 30 + lnlen + lxlen, local + 30 + lnlen + lxlen + csize);
    const data = method === 8 ? zlib.inflateRawSync(body) : body;
    if (data.length !== usize || crc32(data) !== crc) fail('zip check: ' + name + ' does not unpack to what was packed');
    names.push(name);
    at += 46 + nlen + xlen + clen;
  }
  return names;
}

/* ------------------------------------------------------------------ main */

function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const android = JSON.parse(fs.readFileSync(path.join(ROOT, 'mobile', 'android.json'), 'utf8').replace(/^\uFEFF/, ''));
  const version = arg('version', pkg.version);
  const minApk = arg('min-apk', android.patchMinApk || '');
  const notes = String(arg('notes', '')).split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  // Freebuff (2027-01-01): the key and patches now live in the project's from-claude folder.
  const keyFile = arg('key', path.join(ROOT, 'from-claude', 'keys', 'ssb-patch-private.pem'));
  const outRoot = arg('out', path.join(ROOT, 'from-claude', 'work', 'patches'));
  const url = arg('url', `https://github.com/${REPO}/releases/download/patch-${version}/ssb-patch-${version}.zip`);

  if (!/^\d+(\.\d+){1,3}$/.test(version)) fail('--version must look like 1.0.30 (got "' + version + '")');
  if (!/^\d+(\.\d+){1,3}$/.test(minApk)) fail('--min-apk must look like 1.0.29 (got "' + minApk + '")');
  if (PC.compare(version, minApk) < 0) fail('the patch version ' + version + ' is older than its own minimum APK ' + minApk);
  if (!notes.length) fail('--notes "What is new; Another line" is required: it is what phones show');
  if (notes.length > 12 || notes.some((n) => n.length > 200)) fail('at most 12 notes of up to 200 characters');
  if (!fs.existsSync(keyFile)) fail('private key not found: ' + keyFile);

  // The key must be the one whose public half is built into the app.
  const updatesJs = fs.readFileSync(path.join(ROOT, 'mobile', 'updates.js'), 'utf8');
  const appKey = (/var PUBLIC_KEY = '([A-Za-z0-9+/=]+)'/.exec(updatesJs) || [])[1];
  const privateKey = crypto.createPrivateKey(fs.readFileSync(keyFile));
  const publicKey = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
  if (!appKey || appKey !== publicKey) fail('this private key does not match PUBLIC_KEY in mobile/updates.js; phones would refuse the patch');

  const outDir = path.join(outRoot, version);
  if (fs.existsSync(outDir) && !process.argv.includes('--force')) fail(outDir + ' exists (use --force to replace it)');

  // 1. mobile/www, reporting this version.
  console.log('building mobile/www for ' + version + ' …');
  execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build-mobile.js'), '--version', version], { stdio: 'inherit' });
  const built = JSON.parse(fs.readFileSync(path.join(WWW, 'data', 'version.json'), 'utf8'));
  if (built.version !== version) fail('mobile/www reports ' + built.version + ', not ' + version);
  const index = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  for (const need of ['patch-core.js', 'updates.js', 'notify.js', 'notify-core.js', 'app.js']) {
    if (!index.includes('src="' + need + '"')) fail('mobile/www/index.html does not load ' + need);
  }

  // 2. the zip, checked by reading it back.
  const published = new Date();
  const { zip, files } = makeZip(WWW, published);
  const names = checkZip(zip);
  if (names.indexOf('index.html') < 0) fail('the zip has no index.html at its root');
  const sha256 = crypto.createHash('sha256').update(zip).digest('hex');

  // 3. the signed manifest.
  const manifest = { version, minApk, url, sha256, size: zip.length, notes, published: published.toISOString() };
  manifest.signature = crypto.sign('sha256', Buffer.from(PC.canonical(manifest), 'utf8'), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');

  // 4. the phone's own check, with the app's public key, must pass.
  PC.check(manifest, { publicKey: appKey, native: minApk, running: '0.0.0' }).then((res) => {
    if (!res.ok) fail('the phone check refuses this manifest: ' + res.error);
    fs.mkdirSync(outDir, { recursive: true });
    const zipName = `ssb-patch-${version}.zip`;
    const zipPath = path.join(outDir, zipName);
    const manPath = path.join(outDir, 'patch.json');
    fs.writeFileSync(zipPath, zip);
    fs.writeFileSync(manPath, JSON.stringify(manifest, null, 2) + '\n');
    const mb = (zip.length / 1048576).toFixed(1);
    const notesText = notes.join('; ').replace(/"/g, "'");
    console.log('');
    console.log(`patch ${version} (runs on APK ${minApk} and later): ${files.length} files, ${mb} MB`);
    console.log('  zip       ' + zipPath);
    console.log('  sha256    ' + sha256);
    console.log('  manifest  ' + manPath + ' (signed, checked with the app key)');
    console.log('');
    console.log('Nothing was uploaded. To publish, in PowerShell (gh logged in to ' + REPO + '):');
    console.log('');
    console.log('# 1. The zip, as a PRE-release: a pre-release never counts as "latest", so the');
    console.log('#    PC and APK update checks (releases/latest) do not see it.');
    console.log(`gh release create patch-${version} "${zipPath}" --repo ${REPO} --prerelease --title "Phone patch ${version}" --notes "${notesText}"`);
    console.log('');
    console.log('# 2. The download answers 200 with exactly ' + zip.length + ' bytes:');
    console.log(`curl.exe -sSL -o NUL -w "%{http_code} %{size_download}\`n" "${url}"`);
    console.log('');
    console.log('# 3. Only then the manifest, on the content branch (phones read it from there):');
    console.log(`$sha = gh api "repos/${REPO}/contents/patch.json?ref=content" --jq .sha 2>$null`);
    console.log(`$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes("${manPath}"))`);
    console.log(`$put = @('-X','PUT','repos/${REPO}/contents/patch.json','-f','message=Phone patch ${version}','-f','branch=content','-f',"content=$b64")`);
    console.log('if ($sha) { $put += @(\'-f\',"sha=$sha") }');
    console.log('gh api @put --jq .commit.sha');
    console.log('');
    console.log('# 4. Check what phones will read:');
    console.log(`gh api "repos/${REPO}/contents/patch.json?ref=content" -H "Accept: application/vnd.github.raw+json" --jq .version`);
  }).catch((err) => fail(err.message));
}

main();
