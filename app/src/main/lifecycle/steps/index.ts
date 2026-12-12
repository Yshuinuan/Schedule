import { createDataDirs } from './dirs'
import { createDatabaseStep } from './database'
import { createFileGcStep } from './fileGc'
import { createSettleStep } from './settle'

/** 启动步骤共享上下文；后续阶段（如数据库）可在此挂接所需资源。 */
export interface LifecycleContext {
  /** Electron `app.getPath('userData')` 的绝对路径。 */
  userDataPath: string
}

export interface LifecycleStep {
  /** 步骤名，用于日志与定位失败阶段。 */
  readonly name: string
  run(context: LifecycleContext): void | Promise<void>
}

/**
 * 启动步骤登记点（D-004）。
 *
 * 数组顺序即执行顺序，步骤抛错即中断启动并交给 bootstrap 处理。
 * P1 在数组末尾登记「打开数据库 / 执行迁移」步骤；本文件登记权在阶段 0 交付后归 P1。
 */
export const steps: readonly LifecycleStep[] = [
  {
    name: 'create-data-dirs',
    run: (context) => {
      const created = createDataDirs(context.userDataPath)
      console.log(`[lifecycle] 数据目录就绪：${created.join(' | ')}`)
    },
  },
  // 阶段 1：打开 SQLite 并执行编号迁移；失败会中断启动并交给 bootstrap 的失败分支。
  createDatabaseStep(),
  // 阶段 2 子波 8：跨日整理（覆盖「整天没打开白板」；幂等）。
  createSettleStep(),
  // 阶段 4 波 4：资源副本回收队列（失败保留、不阻塞启动）。
  createFileGcStep(),
]

/** 依次执行全部启动步骤；任一步骤 throw 时向调用方冒泡。 */
export async function runLifecycleSteps(context: LifecycleContext): Promise<void> {
  for (const step of steps) {
    await step.run(context)
  }
}

export type { DataDirName } from './dirs'
export { DATA_DIR_NAMES, createDataDirs } from './dirs'
export { createFileGcStep, FILE_GC_STEP_NAME } from './fileGc'
export { createSettleStep, SETTLE_STEP_NAME } from './settle'
