import {existsSync} from 'node:fs';
import {mkdir, cp} from 'node:fs/promises';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {defineConfig} from 'vite';

const tauriShim = path.resolve(import.meta.dirname, 'src/shims/tauri.ts');

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'copy-unbundled-src-assets',
      apply: 'build',
      async closeBundle(error?: Error) {
        if (error) return;
        const distDir = path.resolve(import.meta.dirname, 'dist');
        const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
        const distAssets = path.resolve(distDir, 'src/assets');
        if (existsSync(distDir) && existsSync(srcAssets)) {
          await mkdir(distAssets, {recursive: true});
          await cp(srcAssets, distAssets, {recursive: true, force: true});
        }
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
      '@tauri-apps/api/core': tauriShim,
      '@tauri-apps/api/app': tauriShim,
      '@tauri-apps/api/event': tauriShim,
      '@tauri-apps/api/window': tauriShim,
      '@tauri-apps/api/dpi': tauriShim,
      '@tauri-apps/plugin-notification': tauriShim,
      '@tauri-apps/plugin-updater': tauriShim,
      '@tauri-apps/plugin-process': tauriShim,
    },
  },
  server: {
    hmr: process.env.DISABLE_HMR !== 'true',
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
  },
});
