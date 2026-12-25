import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base ensures the production bundle works cleanly on any GitHub Pages subpath.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://backend:8000',
        changeOrigin: true,
      },
    },
  },
});

