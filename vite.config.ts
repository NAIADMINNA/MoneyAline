import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ command }) => {
  return {
    base: command === 'serve' ? '/' : './',
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'icon.svg'],
        manifest: {
          id: '/',
          name: 'ระบบบันทึกเงินหลักประกันคนต่างด้าว',
          short_name: 'หลักประกัน',
          description: 'ระบบบันทึกการชำระเงินค่าวางหลักประกันแรงงานต่างด้าว และเชื่อมต่อ Google Sheets',
          theme_color: '#173499',
          background_color: '#ffffff',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          navigateFallbackDenylist: [/^\/api\//, /^\/version\.json/],
        },
        devOptions: {
          // Avoid registerDevSW calling import.meta.hot.send() when HMR is disabled
          enabled: !(
            process.env.DISABLE_HMR === 'true' ||
            Boolean(process.env.K_SERVICE) ||
            Boolean(process.env.APP_URL)
          ),
          type: 'module',
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR / Cloud Run env vars.
      hmr: !(
        process.env.DISABLE_HMR === 'true' ||
        Boolean(process.env.K_SERVICE) ||
        Boolean(process.env.APP_URL)
      ),
      ws:
        process.env.DISABLE_HMR === 'true' ||
        Boolean(process.env.K_SERVICE) ||
        Boolean(process.env.APP_URL)
          ? false
          : undefined,
      watch:
        process.env.DISABLE_HMR === 'true' ||
        Boolean(process.env.K_SERVICE) ||
        Boolean(process.env.APP_URL)
          ? null
          : {},
    },
  };
});
