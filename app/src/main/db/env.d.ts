/**
 * Vite 构建期类型补充（仅主进程侧使用）。
 *
 * 迁移 SQL 通过 `import.meta.glob(..., { query: '?raw', import: 'default', eager: true })`
 * 内联进 main bundle，使打包后的 asar 里也能读到迁移源文本（`app/migrations/*.sql`
 * 是唯一真源，不进安装包文件列表）。tsconfig.node.json 只加载了 `@types/node`，
 * 这里补上 Vite 的 glob 与 `?raw` 模块声明，避免引入 vite/client 全局类型。
 */
interface ImportMeta {
  glob<T = unknown>(
    pattern: string,
    options?: {
      query?: string
      import?: string
      eager?: boolean
    },
  ): Record<string, T>
}

declare module '*?raw' {
  const content: string
  export default content
}
