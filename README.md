# 2D Dance Motion Studio

Browser-based 2D dance motion studio (Vite + vanilla JS + MediaPipe + PixiJS). Runs locally in the browser (no server rendering).

## Features
- **Motion extraction:** upload a reference dance video, extract pose landmarks frame-by-frame (MediaPipe Pose Landmarker), smooth with One Euro filter, and compute retargetable joint angles.
- **Motion reuse:** download/import motion JSON and save/load project JSON (motion + trim + pins + settings).
- **Character rigging:** upload a photo, auto-detect pins or drag them manually, optional background removal (MediaPipe image segmentation).
- **Stage preview:** mesh-warp character rig on a PixiJS stage, multi-dancer support, drag/select/scale/flip/remove dancers, background color/image, aspect presets (9:16 / 16:9 / 1:1).
- **Export:** trim loop, export preset modal (TikTok/Reels/Shorts/YouTube), record stage to WebM/MP4 (browser-dependent) with best-effort decoded-audio muxing, and save a single PNG frame.

## Run locally (frontend)
```bash
npm install
npm run dev
```

## Run backend (optional project save/load API)
```bash
cd server
npm install
npm run dev
```
Frontend expects the backend at `http://localhost:8787` by default (set `VITE_API_BASE` to override).

## Build
```bash
npm run build
```

## Deploy
A GitHub Actions workflow (`.github/workflows/deploy.yml`) deploys the `dist/` build to GitHub Pages on pushes to `main`. Enable Pages in the repo settings (Source: GitHub Actions) after the first push.

## Notes
- Pose/segmentation models load from CDN on first use; processing happens in-browser.
- Export format/audio support depends on browser `MediaRecorder`/`captureStream` capabilities.
- Mesh warping is an MVP (LBS-style grid deformation) and may distort on extreme poses.
