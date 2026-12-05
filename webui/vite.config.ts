import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// WebSpeak 插件前端跑在独立源的子路径下：必须相对路径 + esnext（顶层 await 可用）。
export default defineConfig({
  base: './',
  plugins: [vue()],
  build: {
    outDir: 'dist',
    target: 'esnext',
    chunkSizeWarningLimit: 3000,
  },
});
