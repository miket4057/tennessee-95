/* Tenn95 Plate Manager — local server.
   Edits data/plates.json and assets/img/plates/ directly. Listens on
   localhost only; no cloud services, no accounts, no cost. */

const express = require('express');
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DATA_PATH = path.join(ROOT, 'data', 'plates.json');
const PHOTO_DIR = path.join(ROOT, 'assets', 'img', 'plates');
const PHOTO_WEB_PATH = 'assets/img/plates';
const BACKUP_DIR = path.join(__dirname, 'backups');
const MAX_BACKUPS = 50;
const MAX_PHOTO_EDGE = 1600;
const PORT = Number(process.env.PORT) || 4173;

fs.mkdirSync(PHOTO_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const app = express();

// Local-only guard. The server already binds to 127.0.0.1, but a website open
// in your browser could still send requests to localhost (CSRF) or point a
// hostname at 127.0.0.1 (DNS rebinding). Only accept requests whose Host and
// Origin are this app on localhost.
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
app.use((req, res, next) => {
  if (!ALLOWED_HOSTS.has(req.headers.host)) return res.status(403).json({ error: 'Forbidden host.' });
  const origin = req.headers.origin;
  if (origin) {
    let ok = false;
    try { ok = ALLOWED_HOSTS.has(new URL(origin).host); } catch (_) { /* malformed */ }
    if (!ok) return res.status(403).json({ error: 'Forbidden origin.' });
  } else if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(403).json({ error: 'Missing origin.' });
  }
  next();
});

// ---------- helpers ----------

function git(args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: ROOT, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.message = (stderr || stdout || err.message).trim();
        return reject(err);
      }
      resolve(stdout.trim());
    });
  });
}

const str = v => (v === null || v === undefined ? null : String(v).trim() || null);

// Forces every record into the exact shape the public site expects.
function normalizePlate(p) {
  const year = Number.parseInt(p.year, 10);
  return {
    id: str(p.id) || 'new' + crypto.randomBytes(7).toString('hex'),
    year: Number.isFinite(year) ? year : null,
    countyNumber: str(p.countyNumber),
    countyName: str(p.countyName),
    colors: str(p.colors),
    fontColor: str(p.fontColor),
    type: str(p.type),
    serial: str(p.serial),
    lowSerialNumber: p.lowSerialNumber === true || String(p.lowSerialNumber).toUpperCase() === 'TRUE',
    photoUrl: str(p.photoUrl),
    dateAdded: str(p.dateAdded) || new Date().toISOString(),
  };
}

function readPlates() {
  if (!fs.existsSync(DATA_PATH)) return [];
  return JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
}

function backupPlates() {
  if (!fs.existsSync(DATA_PATH)) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(DATA_PATH, path.join(BACKUP_DIR, `plates-${stamp}.json`));
  const old = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('plates-')).sort().slice(0, -MAX_BACKUPS);
  old.forEach(f => fs.unlinkSync(path.join(BACKUP_DIR, f)));
}

function writePlates(plates) {
  const tmp = DATA_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(plates, null, 2) + '\n');
  fs.renameSync(tmp, DATA_PATH);
}

// ---------- API ----------

app.get('/api/plates', (req, res) => {
  try {
    res.json(readPlates());
  } catch (e) {
    res.status(500).json({ error: 'Could not read plates.json: ' + e.message });
  }
});

app.put('/api/plates', express.json({ limit: '50mb' }), (req, res) => {
  if (!Array.isArray(req.body)) return res.status(400).json({ error: 'Expected an array of plates.' });
  try {
    const plates = req.body.map(normalizePlate);
    const ids = new Set();
    for (const p of plates) {
      if (ids.has(p.id)) return res.status(400).json({ error: `Duplicate id ${p.id}.` });
      ids.add(p.id);
      if (p.photoUrl && !p.photoUrl.startsWith(PHOTO_WEB_PATH + '/')) {
        return res.status(400).json({ error: `Bad photo path on plate ${p.id}.` });
      }
    }
    backupPlates();
    writePlates(plates);
    res.json({ ok: true, count: plates.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// One photo per request: raw image bytes in the body. Resized + re-encoded
// as JPEG (EXIF rotation applied) so the repo stays small.
function resizeToJpeg(input, dest) {
  return sharp(input)
    .rotate()
    .resize({ width: MAX_PHOTO_EDGE, height: MAX_PHOTO_EDGE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 80, mozjpeg: true })
    .toFile(dest);
}

// sharp can't decode HEIC/HEIF (iPhone photos); macOS's built-in sips can.
async function convertWithSips(buffer) {
  const tmpIn = path.join(os.tmpdir(), `pm-${crypto.randomBytes(6).toString('hex')}.heic`);
  const tmpOut = tmpIn.replace(/\.heic$/, '.jpg');
  fs.writeFileSync(tmpIn, buffer);
  try {
    await new Promise((resolve, reject) => {
      execFile('sips', ['-s', 'format', 'jpeg', tmpIn, '--out', tmpOut], err => (err ? reject(err) : resolve()));
    });
    return fs.readFileSync(tmpOut);
  } finally {
    fs.rmSync(tmpIn, { force: true });
    fs.rmSync(tmpOut, { force: true });
  }
}

app.post('/api/photos', express.raw({ type: () => true, limit: '60mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'No image received.' });
  const name = `p-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}.jpg`;
  const dest = path.join(PHOTO_DIR, name);
  try {
    try {
      await resizeToJpeg(req.body, dest);
    } catch (firstErr) {
      await resizeToJpeg(await convertWithSips(req.body), dest);
    }
    res.json({ photoUrl: `${PHOTO_WEB_PATH}/${name}` });
  } catch (e) {
    fs.rmSync(dest, { force: true });
    res.status(415).json({ error: 'Could not read that image. Try exporting it as a JPEG.' });
  }
});

app.get('/api/git/status', async (req, res) => {
  try {
    const changed = (await git(['status', '--porcelain', '--', 'data/plates.json', 'assets/img/plates']))
      .split('\n').filter(Boolean).length;
    let unpushed = 0;
    try {
      unpushed = Number(await git(['rev-list', '--count', '@{u}..HEAD'])) || 0;
    } catch (_) { /* no upstream configured */ }
    res.json({ changed, unpushed });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/git/publish', express.json(), async (req, res) => {
  try {
    await git(['add', '--', 'data/plates.json', 'assets/img/plates']);
    let committed = false;
    try {
      await git(['diff', '--cached', '--quiet', '--', 'data/plates.json', 'assets/img/plates']);
    } catch (_) {
      await git(['commit', '-m', 'Update plates', '-m', 'Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>',
        '--', 'data/plates.json', 'assets/img/plates']);
      committed = true;
    }
    await git(['pull', '--rebase', '--autostash']);
    await git(['push']);
    res.json({ ok: true, committed });
  } catch (e) {
    res.status(500).json({ error: 'Publish failed: ' + e.message });
  }
});

// ---------- static ----------

app.use('/assets/img/plates', express.static(PHOTO_DIR, { maxAge: 0 }));
app.use('/vendor/tabulator', express.static(path.join(__dirname, 'node_modules', 'tabulator-tables', 'dist')));
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Plate Manager running at http://localhost:${PORT}  (Ctrl+C to stop)`);
}).on('error', e => {
  console.error(e.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use — is the Plate Manager already running?`
    : e.message);
  process.exit(1);
});
