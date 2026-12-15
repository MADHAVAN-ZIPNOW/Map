import { defineConfig } from 'vite';
import path from 'node:path';

// Dev + preview: serve the standalone download page at /get and /get/ (production hosting does this itself).
const getPage = () => {
  const mw = (req: any, _res: any, next: any) => { if (/^\/get\/?(\?.*)?$/.test(req.url ?? '')) req.url = '/get/index.html'; next(); };
  return { name: 'get-page', configureServer: (s: any) => { s.middlewares.use(mw); }, configurePreviewServer: (s: any) => { s.middlewares.use(mw); } };
};

export default defineConfig({
  plugins: [getPage()],
  root: __dirname,
  resolve: { alias: { '@dhisai/core': path.resolve(__dirname, '../../packages/core/src/index.ts') } },
  build: { target: 'esnext' },
  server: { port: 5200, strictPort: true },
});
