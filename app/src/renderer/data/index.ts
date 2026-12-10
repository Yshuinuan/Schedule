/**
 * 页面与 store 使用的数据源单例（D-005）。
 *
 * 波 3（P2b）只把这里换成基于 `window.api` 的 IPC 实现；`views/`、`stores/`、
 * `components/`、`composables/` 都不改。
 */
import type { BoardDataSource } from './BoardDataSource'
import { createMemoryDataSource } from './memoryDataSource'

export const boardDataSource: BoardDataSource = createMemoryDataSource()
