import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const API = process.env.API_URL ?? 'http://localhost:8787';
/** Unterpfad für GitHub Pages, z. B. /zeitraffer/ (Standard: /) */
const BASE = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base: BASE,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Dresden Live',
        short_name: 'Dresden Live',
        description: 'Straßenbahnen und Busse der DVB live auf der Karte',
        lang: 'de',
        start_url: BASE,
        scope: BASE,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#121417',
        theme_color: '#121417',
        categories: ['travel', 'navigation'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [/^\/api\//],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            // Handy-Version: Stand des Exports – kurz aufs Netz warten, sonst Cache
            urlPattern: ({ url }) =>
              url.origin === self.location.origin && url.pathname.endsWith('/data/version.json'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'dl-version',
              networkTimeoutSeconds: 3,
              expiration: { maxEntries: 2 },
            },
          },
          {
            // Versionierte Fahrplandateien (?v=Stand) ändern sich nie → sofort aus dem Cache
            urlPattern: ({ url }) =>
              url.origin === self.location.origin &&
              /\/data\/[a-z]+\.json$/.test(url.pathname) &&
              url.searchParams.has('v'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'dl-data-v',
              expiration: { maxEntries: 9, maxAgeSeconds: 21 * 86400 },
            },
          },
          {
            // ohne Version (offline gestartet): Netz, sonst Cache
            urlPattern: ({ url }) =>
              url.origin === self.location.origin && /\/data\/[a-z]+\.json$/.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'dl-data',
              networkTimeoutSeconds: 8,
              expiration: { maxEntries: 8, maxAgeSeconds: 14 * 86400 },
            },
          },
          {
            urlPattern: ({ url }) =>
              url.pathname === '/api/meta' || url.pathname === '/api/network',
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'dl-api-static',
              expiration: { maxEntries: 4, maxAgeSeconds: 7 * 86400 },
            },
          },
          {
            urlPattern: ({ url }) => url.hostname === 'tiles.openfreemap.org',
            handler: 'CacheFirst',
            options: {
              cacheName: 'dl-tiles',
              expiration: { maxEntries: 1500, maxAgeSeconds: 14 * 86400 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    host: true,
    proxy: { '/api': { target: API, changeOrigin: true } },
  },
  preview: { port: 4173, proxy: { '/api': { target: API, changeOrigin: true } } },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1200 },
  worker: { format: 'es' },
});
