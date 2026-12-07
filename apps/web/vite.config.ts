import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  root: __dirname,
  resolve: { alias: { '@dhisai/core': path.resolve(__dirname, '../../packages/core/src/index.ts') } },
  build: { target: 'esnext' },
  server: { port: 5200, strictPort: true },
});
