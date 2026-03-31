import express from 'express';
import { WebSocketServer } from 'ws';
import { createServer } from 'http';
import { spawn, execSync } from 'child_process';
import { mkdirSync, existsSync, writeFileSync, readFileSync, unlinkSync, readdirSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { tmpdir } from 'os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PORT = 9800;
const DAEMON_PORT = 19825;

// ─── State ───
const queue = [];       // { id, bvid, url, title, status, progress, speed, size, error, outputPath }
let currentTask = null;
let currentProcess = null;
const wsClients = new Set();

// ─── Cookie helpers ───
async function getCookiesFromDaemon() {
  try {
    const res = await fetch(`http://localhost:${DAEMON_PORT}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-OpenCLI': '1' },
      body: JSON.stringify({ id: `cookies-${Date.now()}`, action: 'cookies', domain: '.bilibili.com' }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    if (data.ok && Array.isArray(data.data)) {
      console.log(`[cookies] Got ${data.data.length} cookies from daemon`);
      return data.data.map(c => {
        const domain = c.domain || '';
        const isDomain = domain.startsWith('.') ? 'TRUE' : 'FALSE';
        const secure = c.secure ? 'TRUE' : 'FALSE';
        const expiry = c.expirationDate ? Math.floor(c.expirationDate) : '0';
        return `${domain}\t${isDomain}\t${c.path || '/'}\t${secure}\t${expiry}\t${c.name}\t${c.value}`;
      }).join('\n');
    }
    console.log('[cookies] Daemon returned no cookies:', JSON.stringify(data).slice(0, 200));
  } catch (e) {
    console.log('[cookies] Daemon fetch failed:', e.message);
  }
  return null;
}

async function writeCookieFile() {
  const cookies = await getCookiesFromDaemon();
  if (!cookies) return null;
  const path = join(tmpdir(), `bili-dl-cookies-${Date.now()}.txt`);
  writeFileSync(path, `# Netscape HTTP Cookie File\n${cookies}\n`);
  return path;
}

function hasCookiesFromBrowser() {
  // Check if --cookies-from-browser works
  try {
    execSync('which yt-dlp', { stdio: 'ignore' });
    return true;
  } catch { return false; }
}

// ─── BV parser ───
function parseBvid(input) {
  input = input.trim();
  const m = input.match(/BV[a-zA-Z0-9]+/);
  return m ? m[0] : null;
}

// ─── Broadcast ───
function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const ws of wsClients) {
    if (ws.readyState === 1) ws.send(data);
  }
}

function broadcastState() {
  broadcast({ type: 'state', queue: queue.map(t => ({ ...t })), current: currentTask?.id || null });
}

// ─── Fetch title and author before download ───
async function fetchVideoInfo(bvid) {
  try {
    const res = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://www.bilibili.com/' },
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json();
    if (data?.code === 0 && data?.data) {
      return { title: data.data.title || null, author: data.data.owner?.name || null };
    }
  } catch {}
  return { title: null, author: null };
}

// ─── Download engine ───
async function processQueue(outputDir) {
  if (currentTask) return;
  const next = queue.find(t => t.status === 'queued');
  if (!next) return;

  currentTask = next;

  // Fetch video info first
  const info = await fetchVideoInfo(next.bvid);
  if (info.author) next.author = info.author;
  if (info.title) next.title = info.author ? `${info.author} - ${info.title}` : info.title;
  next.status = 'downloading';
  broadcastState();

  const cookieFile = await writeCookieFile();
  const videoUrl = `https://www.bilibili.com/video/${next.bvid}`;

  const args = [
    videoUrl,
    '-f', 'bestvideo+bestaudio/best',
    '--merge-output-format', 'mp4',
    '--embed-thumbnail',
    '--no-playlist',
    '--newline',
    '--progress',
    '-o', join(outputDir, `%(uploader)s - %(title)s.%(ext)s`),
  ];
  // Use daemon cookies if available, otherwise fall back to browser cookies
  if (cookieFile) {
    args.push('--cookies', cookieFile);
    console.log(`[download] Using daemon cookies for ${next.bvid}`);
  } else {
    args.push('--cookies-from-browser', 'chrome');
    console.log(`[download] Falling back to --cookies-from-browser for ${next.bvid}`);
  }

  return new Promise(resolve => {
    const proc = spawn('yt-dlp', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    currentProcess = proc;
    const parseLine = (line) => {
      line = line.toString().trim();
      if (!line) return;
      // [download] Destination: ...
      if (line.includes('[download] Destination:')) {
        const dest = line.split('Destination:')[1]?.trim();
        if (dest) next.outputPath = dest;
      }
      // [download]  45.2% of ~2.80GiB at 12.34MiB/s ETA 01:23
      const m = line.match(/(\d+\.?\d*)%\s+of\s+~?([\d.]+\w+)\s+at\s+([\d.]+\w+\/s)/);
      if (m) {
        next.progress = parseFloat(m[1]);
        next.size = m[2];
        next.speed = m[3];
        broadcast({ type: 'progress', id: next.id, progress: next.progress, size: next.size, speed: next.speed });
      }
      // [Merger] Merging formats into ...
      if (line.includes('[Merger]') || line.includes('[FixupM4a]') || line.includes('[EmbedThumbnail]')) {
        next.status = 'merging';
        broadcast({ type: 'progress', id: next.id, status: 'merging' });
      }
      // Extract title from yt-dlp output if we don't have it yet
      if (next.title === next.bvid && line.includes('[download] Destination:')) {
        const fn = line.split('Destination:')[1]?.trim();
        if (fn) {
          const t = fn.replace(/\s*\[BV[^\]]+\].*$/, '').replace(/\.f\d+\..*$/, '').trim();
          if (t) { next.title = t; broadcastState(); }
        }
      }
      // Log errors
      if (line.includes('ERROR')) {
        console.log(`[yt-dlp] ${line}`);
        next.error = line;
      }
    };

    proc.stdout.on('data', d => d.toString().split('\n').forEach(parseLine));
    proc.stderr.on('data', d => d.toString().split('\n').forEach(parseLine));

    proc.on('close', code => {
      currentProcess = null;
      if (cookieFile) try { unlinkSync(cookieFile); } catch {}

      if (code === 0) {
        next.status = 'done';
        next.progress = 100;
      } else {
        next.status = 'failed';
        next.error = next.error || `yt-dlp exited with code ${code}`;
      }
      currentTask = null;
      broadcastState();
      resolve();
      processQueue(outputDir);
    });
  });
}

// ─── API ───
function createApp(outputDir) {
  const app = express();
  app.use(express.json());
  app.use(express.static(join(__dirname, 'public')));

  // Add download tasks
  app.post('/api/download', (req, res) => {
    const { urls, output } = req.body;
    const dir = output || outputDir;
    mkdirSync(dir, { recursive: true });

    const added = [];
    for (const raw of (Array.isArray(urls) ? urls : [urls])) {
      const bvid = parseBvid(raw);
      if (!bvid) continue;
      const task = {
        id: `${bvid}-${Date.now()}`,
        bvid,
        url: raw.trim(),
        title: bvid,
        author: '',
        status: 'queued',
        progress: 0,
        speed: '',
        size: '',
        error: null,
        outputPath: '',
      };
      queue.push(task);
      added.push(task);
    }

    broadcastState();
    processQueue(dir);
    res.json({ ok: true, added: added.length, tasks: added.map(t => t.id) });
  });

  // Browse directories
  app.get('/api/browse', (req, res) => {
    const { path: dirPath } = req.query;
    const target = dirPath || (process.platform === 'win32' ? 'C:\\' : '/');
    try {
      const entries = readdirSync(target, { withFileTypes: true })
        .filter(e => {
          if (e.name.startsWith('.')) return false;
          try { return e.isDirectory(); } catch { return false; }
        })
        .map(e => ({ name: e.name, path: join(target, e.name) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const parent = dirname(target);
      res.json({ ok: true, current: target, parent: parent !== target ? parent : null, dirs: entries });
    } catch (e) {
      res.json({ ok: false, error: e.message, current: target, parent: dirname(target), dirs: [] });
    }
  });

  // Quick paths (home, volumes, common dirs)
  app.get('/api/paths', (_req, res) => {
    const home = process.env.HOME || process.env.USERPROFILE || '/';
    const paths = [{ name: '主目录', path: home }];
    if (process.platform === 'darwin') {
      paths.push({ name: '桌面', path: join(home, 'Desktop') });
      paths.push({ name: '下载', path: join(home, 'Downloads') });
      try {
        readdirSync('/Volumes', { withFileTypes: true })
          .filter(e => e.isDirectory() && e.name !== 'Macintosh HD')
          .forEach(e => paths.push({ name: `💾 ${e.name}`, path: join('/Volumes', e.name) }));
      } catch {}
    } else if (process.platform === 'win32') {
      paths.push({ name: '桌面', path: join(home, 'Desktop') });
      paths.push({ name: '下载', path: join(home, 'Downloads') });
      'CDEFGH'.split('').forEach(d => {
        try { statSync(`${d}:\\`); paths.push({ name: `${d}:`, path: `${d}:\\` }); } catch {}
      });
    }
    res.json({ ok: true, paths });
  });

  // Get queue state
  app.get('/api/queue', (_req, res) => {
    res.json({ queue, current: currentTask?.id || null });
  });

  // Cancel task
  app.delete('/api/task/:id', (req, res) => {
    const task = queue.find(t => t.id === req.params.id);
    if (!task) return res.status(404).json({ error: 'not found' });
    if (task.status === 'downloading' || task.status === 'merging') {
      if (currentProcess) currentProcess.kill('SIGTERM');
      task.status = 'cancelled';
    } else if (task.status === 'queued') {
      task.status = 'cancelled';
    }
    broadcastState();
    res.json({ ok: true });
  });

  // Clear completed/failed
  app.post('/api/clear', (_req, res) => {
    const keep = queue.filter(t => t.status === 'queued' || t.status === 'downloading' || t.status === 'merging');
    queue.length = 0;
    queue.push(...keep);
    broadcastState();
    res.json({ ok: true });
  });

  return app;
}

// ─── Server ───
export function startServer(opts = {}) {
  const port = opts.port || DEFAULT_PORT;
  const outputDir = opts.output || './downloads';
  mkdirSync(outputDir, { recursive: true });

  const app = createApp(outputDir);
  const server = createServer(app);
  const wss = new WebSocketServer({ server });

  wss.on('connection', ws => {
    wsClients.add(ws);
    ws.send(JSON.stringify({ type: 'state', queue, current: currentTask?.id || null }));
    ws.on('close', () => wsClients.delete(ws));
  });

  server.listen(port, () => {
    console.log(`bili-dl server running at http://localhost:${port}`);
    console.log(`Output directory: ${outputDir}`);
  });

  return server;
}

// ─── CLI download (no server) ───
export async function cliDownload(urls, outputDir) {
  mkdirSync(outputDir, { recursive: true });
  for (const raw of urls) {
    const bvid = parseBvid(raw);
    if (!bvid) { console.error(`Invalid URL/BV: ${raw}`); continue; }
    const task = {
      id: `${bvid}-${Date.now()}`,
      bvid, url: raw.trim(), title: bvid,
      status: 'queued', progress: 0, speed: '', size: '', error: null, outputPath: '',
    };
    queue.push(task);
  }
  await processQueue(outputDir);
}
