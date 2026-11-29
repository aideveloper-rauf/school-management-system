import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative base lets the static build live in any cPanel folder or subdomain.
  base: './',
  server: {
    port: 5173,
    // API_PORT: when 4000 is taken by something else, run the API with PORT=<n> and the web with API_PORT=<n>.
    proxy: { '/api': `http://127.0.0.1:${process.env.API_PORT ?? 4000}` },
  },
  build: {
    target: 'es2020',
    sourcemap: false,
  },
});
