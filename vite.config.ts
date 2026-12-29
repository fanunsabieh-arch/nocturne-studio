import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Modern browser loader for kuromoji replacing zlibjs with native DecompressionStream('gzip').
 * - Eliminates zlibjs strict-mode `this === undefined` crashes under Vite/Rollup ESM builds.
 * - Checks gzip magic bytes (0x1f 0x8b) before inflating, so servers/CDNs that auto-decompress
 *   .dat.gz responses never trigger "invalid file signature" errors.
 */
const MODERN_KUROMOJI_BROWSER_LOADER = `
"use strict";
var DictionaryLoader = require("./DictionaryLoader");

function BrowserDictionaryLoader(dic_path) {
  DictionaryLoader.apply(this, [dic_path]);
}
BrowserDictionaryLoader.prototype = Object.create(DictionaryLoader.prototype);

BrowserDictionaryLoader.prototype.loadArrayBuffer = function (url, callback) {
  fetch(url)
    .then(function (res) {
      if (!res.ok) {
        throw new Error("Dictionary file HTTP " + res.status + ": " + url);
      }
      return res.arrayBuffer();
    })
    .then(function (buf) {
      var bytes = new Uint8Array(buf);
      if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
        return buf;
      }
      if (typeof DecompressionStream !== "undefined") {
        var ds = new DecompressionStream("gzip");
        var stream = new Blob([bytes]).stream().pipeThrough(ds);
        return new Response(stream).arrayBuffer();
      }
      throw new Error("Browser does not support DecompressionStream('gzip')");
    })
    .then(function (decompressed) {
      callback(null, decompressed);
    })
    .catch(function (err) {
      callback(err, null);
    });
};

module.exports = BrowserDictionaryLoader;
`;

function kuromojiCompatPlugin(): Plugin {
  const serveRawDict = (dir: string) => (
    req: { url?: string },
    res: {
      statusCode: number;
      setHeader: (k: string, v: string | number) => void;
      removeHeader?: (k: string) => void;
      end: (buf: Buffer) => void;
    },
    next: () => void,
  ) => {
    const cleanUrl = (req.url || '').split('?')[0];
    const match = cleanUrl.match(/\/dict\/([^/]+\.dat\.gz)$/);
    if (!match) {
      next();
      return;
    }
    const filePath = resolve(dir, match[1]);
    if (!existsSync(filePath)) {
      next();
      return;
    }
    const buf = readFileSync(filePath);
    res.removeHeader?.('Content-Encoding');
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', buf.length);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(buf);
  };

  return {
    name: 'kuromoji-compat',
    enforce: 'pre',
    load(id) {
      const normalized = id.replace(/\\/g, '/').split('?')[0];
      if (
        normalized.endsWith('/kuromoji/src/loader/BrowserDictionaryLoader.js') ||
        normalized.endsWith('/kuromoji/src/loader/NodeDictionaryLoader.js')
      ) {
        return MODERN_KUROMOJI_BROWSER_LOADER;
      }
      return null;
    },
    configureServer(server) {
      server.middlewares.use(serveRawDict(resolve(__dirname, 'public/dict')));
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveRawDict(resolve(__dirname, 'dist/dict')));
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    kuromojiCompatPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'Nocturne · 多语种写词与作曲工作台',
        short_name: 'Nocturne',
        description: '本地优先的沉浸式多语种写词、日韩自动注音、和弦进行试听与段落哼唱备忘工作台',
        theme_color: '#14161C',
        background_color: '#0D0E12',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: 'icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//, /^\/sw\.js$/, /^\/dict\//],
        runtimeCaching: [
          {
            // Permanently cache kuromoji dictionary slices on first load for 100% offline iOS usage
            urlPattern: /\/dict\/.*\.dat\.gz$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'kuromoji-dict-v1',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      path: resolve(__dirname, 'src/shims/path.ts'),
    },
  },
  optimizeDeps: {
    include: ['kuromoji', 'wanakana', 'tone', 'dexie', 'docx', 'file-saver'],
    esbuildOptions: {
      plugins: [
        {
          name: 'kuromoji-esbuild-loader',
          setup(build) {
            build.onLoad(
              { filter: /kuromoji[\\/]src[\\/]loader[\\/](Browser|Node)DictionaryLoader\.js$/ },
              () => ({
                contents: MODERN_KUROMOJI_BROWSER_LOADER,
                loader: 'js',
              }),
            );
          },
        },
      ],
    },
  },
});
