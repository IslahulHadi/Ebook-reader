import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/** External hosts the app talks to. Keep in sync with src/lookup/providers and src/ai. */
const CONNECT_HOSTS = [
  'https://api.dictionaryapi.dev',
  'https://en.wiktionary.org',
  'https://api.mymemory.translated.net',
  'https://api.tatoeba.org',
  'https://api.anthropic.com',
];

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "media-src 'self' https://api.dictionaryapi.dev",
  `connect-src 'self' ${CONNECT_HOSTS.join(' ')}`,
  "font-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join('; ');

/** The CSP goes into production builds only; the dev server needs inline scripts for HMR. */
function cspPlugin(): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      );
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    cspPlugin(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Baca & Belajar',
        short_name: 'Baca',
        description: 'Baca ebook bahasa Inggris sambil belajar kosakata.',
        lang: 'id',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '.',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        // The lemmatizer lexicon is a large chunk; without this it would be left out and offline use would break.
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
      },
    }),
  ],
  server: { port: 5316, strictPort: true },
  preview: { port: 5317, strictPort: true },
  build: { target: 'es2023', chunkSizeWarningLimit: 4000 },
});
