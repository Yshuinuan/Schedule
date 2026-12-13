import type { TimerService } from './timerService'

/**
 * 计时服务单例：生命周期（宿主接线）创建并登记，IPC handler 通过 getter 取用。
 * 单独成模块避免 handlers 与 lifecycle 的循环依赖。
 */
let currentService: TimerService | null = null

export function setTimerService(service: TimerService | null): void {
  currentService = service
}

export function getTimerService(): TimerService {
  if (currentService === null) {
    throw new Error('计时服务尚未初始化：请先完成生命周期启动（initializeTimerHost）')
  }
  return currentService
}

export function hasTimerService(): boolean {
  return currentService !== null
}
