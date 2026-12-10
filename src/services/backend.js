const DEFAULT_BASE = (import.meta.env.VITE_API_BASE || 'http://localhost:8787').replace(/\/$/, '');

export async function apiHealth(base = DEFAULT_BASE) {
  const res = await fetch(`${base}/api/health`);
  if (!res.ok) throw new Error(`Health check failed: ${res.status}`);
  return await res.json();
}

export async function saveProjectToServer(project, name = 'project.json', base = DEFAULT_BASE) {
  const res = await fetch(`${base}/api/projects/${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(project),
  });
  if (!res.ok) throw new Error(`Save failed: ${res.status}`);
  return await res.json();
}

export async function loadProjectFromServer(name = 'project.json', base = DEFAULT_BASE) {
  const res = await fetch(`${base}/api/projects/${encodeURIComponent(name)}`);
  if (!res.ok) throw new Error(`Load failed: ${res.status}`);
  return await res.json();
}

export async function listProjects(base = DEFAULT_BASE) {
  const res = await fetch(`${base}/api/projects`);
  if (!res.ok) throw new Error(`List failed: ${res.status}`);
  return await res.json();
}

export async function transcodeExportToMp4(blob, base = DEFAULT_BASE) {
  const form = new FormData();
  form.append('video', blob, 'export.webm');
  const res = await fetch(`${base}/api/export/mp4`, { method: 'POST', body: form });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json()).error || ''; } catch {}
    throw new Error(detail || `Transcode failed: ${res.status}`);
  }
  return await res.blob();
}
