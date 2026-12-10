# 2D Dance Motion Studio

Browser-based 2D dance motion studio (Vite + vanilla JS + MediaPipe + PixiJS). Runs locally in the browser (no server rendering).

## What it does
- Upload a reference dance video and extract pose landmarks frame-by-frame (MediaPipe Pose Landmarker).
- Smooth motion (One Euro filter) and compute retargetable joint angles.
- Upload a character photo, auto-detect/drag joint pins, optionally remove background.
- Build a mesh-warp rig and preview motion on stage (supports multiple dancers).
- Export a trimmed clip (WebM/MP4 depending on browser support) with preset aspect ratios.

## Run locally
```bash
npm install
npm run dev
```

## Build
```bash
npm run build
```

## Deploy
A GitHub Actions workflow (`.github/workflows/deploy.yml`) deploys the `dist/` build to GitHub Pages on pushes to `main`. Enable Pages in the repo settings (Source: GitHub Actions) after the first push.

## Notes
- Pose/segmentation models load from CDN on first use; processing happens in-browser.
- Export audio muxing is best-effort (depends on browser `captureStream`/`MediaRecorder` support).
