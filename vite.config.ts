import { defineConfig } from 'vitest/config';

// base 用相对路径：dev 与静态托管（含 GitHub Pages 子路径）都能跑。
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
