import vue from '@vitejs/plugin-vue'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

// 主进程 / preload 只保留 node_modules 依赖为外部模块（本轮全部为纯 JS，实际全部打包）；
// renderer 由 Vite 正常打包 Vue 单文件组件。
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {
    plugins: [vue()],
  },
})
