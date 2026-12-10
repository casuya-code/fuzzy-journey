import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 5173,
  },
  optimizeDeps: {
    // MediaPipe ships as ESM; let Vite prebundle it.
    include: ['@mediapipe/tasks-vision'],
  },
});
