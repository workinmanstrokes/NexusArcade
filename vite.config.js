import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5189,
    proxy: {
      '/api': 'http://127.0.0.1:4790',
      '/play': 'http://127.0.0.1:4790',
      '/icon': 'http://127.0.0.1:4790',
      '/ws': {
        target: 'ws://127.0.0.1:4790',
        ws: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
