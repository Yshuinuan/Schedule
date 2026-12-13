/**
 * 单调时钟：优先 `performance.now()`（Node/Electron 全局都有，不受墙钟校时影响）。
 * 作为独立模块便于测试注入替身；生产计时只认这里返回的毫秒。
 */
export function createMonotonicClockFallback(): number {
  return performance.now()
}
