/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { generateServiceWorkerScript } from './src/offline/swScript.ts';

function collectDistPrecacheUrls(distDir: string): string[] {
  const urls: string[] = ['/', '/index.html'];

  if (existsSync(join(distDir, 'sample-test-image.png'))) {
    urls.push('/sample-test-image.png');
  }

  const assetsDir = join(distDir, 'assets');
  if (existsSync(assetsDir)) {
    const entries = readdirSync(assetsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) {
        continue;
      }
      const name = entry.name;
      // Skip the optional on-device ML worker so users who do not opt in
      // never precache the Transformers.js runtime during normal offline setup.
      if (name.startsWith('mlInference.worker-')) {
        continue;
      }
      // Precache all JS chunks (including lazy screens & Web Workers), CSS,
      // modern woff2 fonts, and static mascot image. Skip redundant .woff fallbacks.
      if (/\.(?:js|mjs|css|woff2|png|jpg|jpeg|webp|svg)$/i.test(name)) {
        urls.push(`/assets/${name}`);
      }
    }
  }

  return Array.from(new Set(urls)).sort();
}

function vyraOfflineSwPlugin(): Plugin {
  return {
    name: 'vyra-offline-sw',
    apply: 'build',
    closeBundle() {
      const distDir = resolve(process.cwd(), 'dist');
      if (!existsSync(join(distDir, 'index.html'))) {
        return;
      }
      const precacheUrls = collectDistPrecacheUrls(distDir);
      const hash = createHash('sha256');
      for (const url of precacheUrls) {
        const diskPath =
          url === '/' ? join(distDir, 'index.html') : join(distDir, url.slice(1));
        hash.update(url);
        hash.update('\0');
        if (existsSync(diskPath)) {
          hash.update(readFileSync(diskPath));
        }
        hash.update('\n');
      }
      const version = hash.digest('hex').slice(0, 12);
      const swContent = generateServiceWorkerScript({
        version,
        precacheUrls,
        coreUrls: ['/', '/index.html'],
      });
      writeFileSync(join(distDir, 'sw.js'), swContent, 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), vyraOfflineSwPlugin()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: true,
  },
});
