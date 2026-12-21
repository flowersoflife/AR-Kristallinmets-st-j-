import { defineConfig } from 'vite';

// base './' toimii sekä GitHub Pagesissa että paikallisesti.
export default defineConfig({
  base: './',
  server: { host: true },
  test: { include: ['tests/**/*.test.ts'] },
} as any);
