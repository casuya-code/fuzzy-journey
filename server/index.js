import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 8787;
const DATA_DIR = path.join(__dirname, 'data');
const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
const EXPORTS_DIR = path.join(DATA_DIR, 'exports');

for (const dir of [DATA_DIR, PROJECTS_DIR, EXPORTS_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const upload = multer({ dest: EXPORTS_DIR, limits: { fileSize: 200 * 1024 * 1024 } });

app.use(cors());
app.use(express.json({ limit: '25mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'dance-motion-studio-server', time: new Date().toISOString() });
});

app.get('/api/projects', (_req, res) => {
  const files = fs.readdirSync(PROJECTS_DIR).filter((f) => f.endsWith('.json'));
  const items = files.map((name) => {
    const full = path.join(PROJECTS_DIR, name);
    const stat = fs.statSync(full);
    return { name, size: stat.size, updatedAt: stat.mtime.toISOString() };
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ items });
});

app.get('/api/projects/:name', (req, res) => {
  const safe = path.basename(req.params.name);
  const full = path.join(PROJECTS_DIR, safe);
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'Not found' });
  const data = JSON.parse(fs.readFileSync(full, 'utf8'));
  res.json(data);
});

app.post('/api/projects/:name', (req, res) => {
  const safe = path.basename(req.params.name || 'project.json');
  const name = safe.endsWith('.json') ? safe : `${safe}.json`;
  const full = path.join(PROJECTS_DIR, name);
  fs.writeFileSync(full, JSON.stringify(req.body, null, 2), 'utf8');
  res.json({ ok: true, name });
});

// Optional: transcode uploaded webm to mp4 using system ffmpeg (if installed).
app.post('/api/export/mp4', upload.single('video'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Missing video file' });
  const input = req.file.path;
  const output = path.join(EXPORTS_DIR, `${req.file.filename}.mp4`);

  const args = ['-y', '-i', input, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', output];
  const ff = spawn('ffmpeg', args);

  let stderr = '';
  ff.stderr.on('data', (d) => { stderr += d.toString(); if (stderr.length > 8000) stderr = stderr.slice(-8000); });
  ff.on('error', (err) => {
    try { fs.unlinkSync(input); } catch {}
    res.status(500).json({ error: `ffmpeg not available: ${err.message}` });
  });
  ff.on('close', (code) => {
    try { fs.unlinkSync(input); } catch {}
    if (code !== 0 || !fs.existsSync(output)) {
      return res.status(500).json({ error: 'ffmpeg transcode failed', detail: stderr.slice(-2000) });
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', 'attachment; filename="dance-export.mp4"');
    const stream = fs.createReadStream(output);
    stream.on('close', () => { try { fs.unlinkSync(output); } catch {} });
    stream.pipe(res);
  });
});

// Serve built frontend if present.
const distDir = path.resolve(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`Dance Motion Studio server running on http://localhost:${PORT}`);
});
