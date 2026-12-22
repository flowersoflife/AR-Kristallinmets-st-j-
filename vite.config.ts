import { defineConfig } from 'vite';

// base './' toimii sekä GitHub Pagesissa että paikallisesti.
export default defineConfig({
  base: './',
  // Versiotunniste (päivä + kellonaika UTC), näkyy pelin tilarivillä.
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(5, 16).replace('T', ' ')) },
  worker: { format: 'es' },
  server: { host: true },
  test: { include: ['tests/**/*.test.ts'] },
} as any);
