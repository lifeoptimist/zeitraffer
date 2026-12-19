import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const API = process.env.API_URL ?? 'http://localhost:8787';

export default defineConfig({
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
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#14171C',
        theme_color: '#14171C',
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
});
