export interface BackgroundRect {
  x: number
  y: number
  w: number
  h: number
}

export const resizeDirections = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const
export type ResizeDirection = typeof resizeDirections[number]

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

// 保留极窄图片和旧分区的原尺寸，移动只限制位置。
function fitAxis(start: number, size: number, position?: number, length?: number) {
  const nextSize = length === undefined ? size
    : clamp(length, Math.min(size, 0.05), position === undefined ? 1 - start : 1)
  return { start: clamp(position ?? start, 0, 1 - nextSize), size: nextSize }
}

// 装饰可越过边缘，至少留出一小片可重新拖动；分区仍限制在画布内。
export function fitDecor(rect: BackgroundRect, patch: Partial<BackgroundRect>): BackgroundRect {
  const w = clamp(patch.w ?? rect.w, Math.min(rect.w, .025), 3)
  const h = clamp(patch.h ?? rect.h, Math.min(rect.h, .025), 3)
  const fit = (pos: number, size: number) => {
    const grip = Math.min(.035, size / 2)
    return clamp(pos, grip - size, 1 - grip)
  }
  return { x: fit(patch.x ?? rect.x, w), y: fit(patch.y ?? rect.y, h), w, h }
}

export function resizeDecor(r: BackgroundRect, dir: ResizeDirection, dx: number, dy: number) {
  const left = dir.includes('w'), top = dir.includes('n')
  let w = r.w + (left ? -dx : dir.includes('e') ? dx : 0)
  let h = r.h + (top ? -dy : dir.includes('s') ? dy : 0)
  if (dir.length === 2) {
    const scale = clamp((w * r.w + h * r.h) / (r.w ** 2 + r.h ** 2),
      Math.min(1, .025 / Math.min(r.w, r.h)), 3 / Math.max(r.w, r.h))
    w = scale * r.w
    h = scale * r.h
  }
  w = clamp(w, Math.min(.025, r.w), 3)
  h = clamp(h, Math.min(.025, r.h), 3)
  return fitDecor(r, { x: r.x + (left ? r.w - w : 0), y: r.y + (top ? r.h - h : 0), w, h })
}

export function fitBackgroundRect(rect: BackgroundRect, patch: Partial<BackgroundRect>): BackgroundRect {
  const x = fitAxis(rect.x, rect.w, patch.x, patch.w)
  const y = fitAxis(rect.y, rect.h, patch.y, patch.h)
  return { x: x.start, y: y.start, w: x.size, h: y.size }
}

// 每帧都相对按下时的矩形计算。拖动左/上边界时保留右/下边界，越过锚点时停止缩小。
export function resizeBackgroundRect(
  rect: BackgroundRect, direction: ResizeDirection, dx: number, dy: number,
): BackgroundRect {
  const next = { x: rect.x, y: rect.y, w: rect.w, h: rect.h }
  if (direction.includes('w')) {
    next.w = clamp(rect.w - dx, Math.min(rect.w, 0.05), rect.x + rect.w)
    next.x = rect.x + rect.w - next.w
  } else if (direction.includes('e')) {
    next.w = clamp(rect.w + dx, Math.min(rect.w, 0.05), 1 - rect.x)
  }
  if (direction.includes('n')) {
    next.h = clamp(rect.h - dy, Math.min(rect.h, 0.05), rect.y + rect.h)
    next.y = rect.y + rect.h - next.h
  } else if (direction.includes('s')) {
    next.h = clamp(rect.h + dy, Math.min(rect.h, 0.05), 1 - rect.y)
  }
  return next
}
