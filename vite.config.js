import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // GitHub Pages serves this project from /bib-photo-finder/.
  // Other hosting environments keep the root path by default.
  base: process.env.GITHUB_ACTIONS === 'true' ? '/bib-photo-finder/' : '/',
  plugins: [react()],
});
