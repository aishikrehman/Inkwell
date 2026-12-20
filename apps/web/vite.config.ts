import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const api = process.env.WI_API || 'http://127.0.0.1:5100';

export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'wi-login-callback',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const url = req.url || '';
          const host = String(req.headers.host || '');
          if (/^localhost(:|$)/i.test(host)) {
            res.statusCode = 302;
            res.setHeader('Location', `http://127.0.0.1${host.slice('localhost'.length)}${url}`);
            res.end();
            return;
          }
          if (url.startsWith('/?') && ((/[?&]oauth_verifier=/.test(url) && /[?&]oauth_token=/.test(url)) || (/[?&]code=/.test(url) && /[?&]state=/.test(url)))) req.url = '/auth/callback' + url.slice(1);
          next();
        });
      },
    },
  ],
  resolve: {
    extensions: ['.ts', '.mts', '.mjs', '.js', '.json', '.vue'],
    alias: {
      '@wi/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      '@dict': fileURLToPath(new URL('../../packages/shared/i18n', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5000,
    strictPort: true,
    proxy: Object.fromEntries(['/api', '/login', '/auth', '/logout', '/gadget'].map((p) => [p, { target: api, changeOrigin: false }])),
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
