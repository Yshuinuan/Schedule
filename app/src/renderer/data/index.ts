/**
 * 页面与 store 使用的数据源单例（D-005）。
 *
 * 运行期按环境选实现：preload 注入的 `window.api` 存在 → 真实 IPC + SQLite；
 * 不存在（单测、浏览器预览）→ 内存实现。页面/store 只依赖 `BoardDataSource`
 * 接口，不再区分实现。
 */
import type { AppApi, WindowApi } from '../../shared/api'
import type { AiDataSource } from './AiDataSource'
import type { BackgroundDataSource } from './BackgroundDataSource'
import type { BoardDataSource } from './BoardDataSource'
import type { CalendarDataSource } from './CalendarDataSource'
import type { DecorDataSource } from './DecorDataSource'
import type { ResourceDataSource } from './ResourceDataSource'
import type { TimerDataSource } from './TimerDataSource'
import { createIpcAiDataSource } from './aiIpcDataSource'
import { createMemoryAiDataSource } from './aiMemoryDataSource'
import { createIpcBackgroundDataSource } from './backgroundIpcDataSource'
import { createMemoryBackgroundDataSource } from './backgroundMemoryDataSource'
import { createIpcCalendarDataSource } from './calendarIpcDataSource'
import { createMemoryCalendarDataSource } from './calendarMemoryDataSource'
import { createIpcDecorDataSource } from './decorIpcDataSource'
import { createMemoryDecorDataSource } from './decorMemoryDataSource'
import { createIpcDataSource } from './ipcDataSource'
import { createMemoryDataSource } from './memoryDataSource'
import { createIpcResourceDataSource } from './resourceIpcDataSource'
import { createMemoryResourceDataSource } from './resourceMemoryDataSource'
import { createIpcTimerDataSource } from './timerIpcDataSource'
import { createMemoryTimerDataSource } from './timerMemoryDataSource'

/** 读取 preload 注入的 `window.api`；没有（单测/浏览器预览）返回 undefined。 */
export function readInjectedApi(): AppApi | undefined {
  const api = readInjectedWindowApi()
  return api
}

function readInjectedWindowApi(): WindowApi | undefined {
  if (typeof window === 'undefined') return undefined
  const api = window.api as WindowApi | undefined
  return api !== null && typeof api === 'object' ? api : undefined
}

/** 数据源工厂：有 `window.api` 用 IPC，没有回退 memory（单测与浏览器预览用）。 */
export function createBoardDataSource(api: AppApi | undefined = readInjectedApi()): BoardDataSource {
  return api ? createIpcDataSource(api) : createMemoryDataSource()
}

/** 页面与 store 实际使用的单例。 */
export const boardDataSource: BoardDataSource = createBoardDataSource()

/** 日历数据源工厂：有 `window.api` 走 IPC，否则内存实现（单测/浏览器预览）。 */
/** 背景（分区/预设/默认预设）数据源：有 window.api 走 IPC，否则内存兜底。 */
export function createBackgroundDataSource(
  api: AppApi | undefined = readInjectedApi(),
): BackgroundDataSource {
  return api ? createIpcBackgroundDataSource(api) : createMemoryBackgroundDataSource()
}

/** 白板背景编辑实际使用的单例。 */
export const backgroundDataSource: BackgroundDataSource = createBackgroundDataSource()

/** 装饰数据源：有 window.api 走 IPC，否则内存兜底。 */
export function createDecorDataSource(
  api: AppApi | undefined = readInjectedApi(),
): DecorDataSource {
  return api ? createIpcDecorDataSource(api) : createMemoryDecorDataSource()
}

/** 白板装饰实际使用的单例。 */
export const decorDataSource: DecorDataSource = createDecorDataSource()

export function createCalendarDataSource(
  api: AppApi | undefined = readInjectedApi(),
): CalendarDataSource {
  return api ? createIpcCalendarDataSource(api) : createMemoryCalendarDataSource(
    'itemsForCalendar' in boardDataSource ? boardDataSource as ReturnType<typeof createMemoryDataSource> : undefined,
  )
}

/** 日历页与 store 实际使用的单例。 */
export const calendarDataSource: CalendarDataSource = createCalendarDataSource()

/** 资源库数据源工厂：有 window.api 走 IPC，否则内存实现。 */
export function createResourceDataSource(
  api: AppApi | undefined = readInjectedApi(),
): ResourceDataSource {
  return api ? createIpcResourceDataSource(api) : createMemoryResourceDataSource()
}

/** 资源库页与 store 实际使用的单例。 */
export const resourceDataSource: ResourceDataSource = createResourceDataSource()

/** 番茄钟数据源工厂：有 window.api 走 IPC，否则内存兜底（浏览器预览/单测注入 fake）。 */
export function createTimerDataSource(
  api: WindowApi | undefined = readInjectedWindowApi(),
): TimerDataSource {
  return api ? createIpcTimerDataSource(api) : createMemoryTimerDataSource()
}

/** 计时字幕组件实际使用的单例。 */
export const timerDataSource: TimerDataSource = createTimerDataSource()

/** AI 数据源工厂：有 window.api 走 IPC，否则内存兜底（浏览器预览/单测注入 fake）。 */
export function createAiDataSource(api: AppApi | undefined = readInjectedApi()): AiDataSource {
  return api ? createIpcAiDataSource(api) : createMemoryAiDataSource()
}

/** AI 面板与 store 实际使用的单例。 */
export const aiDataSource: AiDataSource = createAiDataSource()
