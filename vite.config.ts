import { defineConfig } from 'vitest/config';

// base 用相对路径：dev 与静态托管（含 GitHub Pages 子路径）都能跑。
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
  },
  server: {
    watch: {
      // 编辑器/工具写文件时会造 `.xxx.ts.<pid>.<uuid>.tmpdir/` 这类临时目录，
      // Windows 上 watcher 撞上去会 EBUSY 把 dev server 直接带崩，这里一律忽略。
      ignored: ['**/.*.tmpdir/**', '**/.*.tmp', '**/*.tmp'],
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
