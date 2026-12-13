/**
 * 自然到时的柔和单次提示音（约 0.45s）。
 * 手动结束/跳过不调用；静默失败，不因音频设备缺失打断界面。
 */
export function playTimerChime(): void {
  if (typeof window === 'undefined') return
  const AudioCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (AudioCtor === undefined) return
  try {
    const ctx = new AudioCtor()
    const now = ctx.currentTime
    const oscillator = ctx.createOscillator()
    const gain = ctx.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(660, now)
    oscillator.frequency.exponentialRampToValueAtTime(880, now + 0.42)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.09, now + 0.04)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45)
    oscillator.connect(gain)
    gain.connect(ctx.destination)
    oscillator.start(now)
    oscillator.stop(now + 0.46)
    oscillator.addEventListener('ended', () => {
      void ctx.close().catch(() => undefined)
    })
  } catch {
    // 音频不可用时静默；自然结束的视觉反馈仍保留。
  }
}
