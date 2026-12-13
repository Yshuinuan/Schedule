import type { BrowserWindow } from 'electron'
import { powerMonitor } from 'electron'

import { TIMER_CHANGED } from '../../shared/channels'
import { getCurrentDatabase } from '../db/connection'
import { createProductionTimerClocks } from '../services/timerClock'
import { setTimerService } from '../services/timerInstance'
import { createSqliteTimerPersistence } from '../services/timerPersistence'
import { createTimerRuntime, type TimerRuntime } from '../services/timerRuntime'
import { createTimerService } from '../services/timerService'
import { getMainWindow } from './window'

/**
 * 番茄钟宿主接线（阶段 5）：
 * - 启动时创建唯一计时服务（读回设置与当天已落库累计；初始 `focus/idle`）；
 * - 500ms tick：结算 + 跨午夜拆分 + 检查点；`timer.changed` 推送**节流**（tick ≥250ms 一次，状态变化立即推）；
 * - `powerMonitor` suspend：结算并停表；resume：回专注待开始（不补算睡眠）；
 * - before-quit / 窗口 `session-end` 共用 `settleTimerOnQuit()`（停表 + 结算 + 落库）；
 * - 重开一律 `phase='focus'`、`state='idle'`（服务创建时的初始状态）。
 */

const MIN_TICK_BROADCAST_INTERVAL_MS = 250

let runtime: TimerRuntime | null = null
let powerMonitorAttached = false

function broadcastSnapshot(snapshot: Parameters<BrowserWindow['webContents']['send']>[1]): void {
  const window = getMainWindow()
  if (!window || window.isDestroyed()) return
  window.webContents.send(TIMER_CHANGED, snapshot)
}

/** 初始化计时宿主（每次 startApplication 调用；重试启动时先结算旧运行实例）。 */
export function initializeTimerHost(window: BrowserWindow): void {
  disposeTimerHost()
  const { db } = getCurrentDatabase()
  const clocks = createProductionTimerClocks()
  let lastTickPushMs = Number.NEGATIVE_INFINITY

  const service = createTimerService({
    monotonic: clocks.monotonic,
    localDay: clocks.localDay,
    persistence: createSqliteTimerPersistence(db),
    onChanged: (snapshot, reason) => {
      if (reason === 'tick') {
        const nowMs = clocks.monotonic.nowMs()
        if (nowMs - lastTickPushMs < MIN_TICK_BROADCAST_INTERVAL_MS) return
        lastTickPushMs = nowMs
      }
      broadcastSnapshot(snapshot)
    },
  })
  setTimerService(service)
  runtime = createTimerRuntime({ service })

  powerMonitor.on('suspend', () => {
    runtime?.suspend()
  })
  powerMonitor.on('resume', () => {
    runtime?.resume()
  })
  powerMonitorAttached = true
  // Windows 注销/关机：与 before-quit 走同一结算函数。
  window.on('session-end', () => {
    settleTimerOnQuit()
  })

  runtime.start()
}

/** before-quit / session-end 共用：停表 + 结算 + 落库（幂等，可多次调用）。 */
export function settleTimerOnQuit(): void {
  runtime?.settleAndStop()
}

/** 清掉定时器与运行时（重试启动/退出时防止重复 tick）。 */
export function disposeTimerHost(): void {
  runtime?.stop()
  runtime = null
  setTimerService(null)
  if (powerMonitorAttached) {
    // Electron 的 powerMonitor 监听在进程内持续；重试启动时应避免重复挂监听。
    powerMonitor.removeAllListeners('suspend')
    powerMonitor.removeAllListeners('resume')
    powerMonitorAttached = false
  }
}
