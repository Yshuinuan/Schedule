import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

// 渲染器单测（P2 使用）需要 Vue 插件与 jsdom；主进程/共享纯函数测试也走同一 runner。
// 用 .mts 让 Vite 以 ESM 加载配置（package.json 未设 type: module，主进程构建产物是 CJS）。
export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
    passWithNoTests: false,
  },
})
