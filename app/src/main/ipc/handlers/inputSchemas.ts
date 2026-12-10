import { z } from 'zod'

import { daySchema } from '../../../shared/validation'

/**
 * IPC 入参 schema（Zod）。
 *
 * 只做「类型/格式/范围」校验；业务规则（存在性、整本不可上板、坐标夹紧、
 * 版本冲突）在 services 层处理并返回契约错误码。校验失败由 router 统一转成
 * `INVALID_INPUT`，不泄漏 Zod 内部结构。
 */

/** 便签正文上限（字符），防止异常大 payload 经 IPC 进入主进程。 */
export const MAX_BODY_MD_LENGTH = 200_000

const idSchema = z.string().min(1, 'ID 不能为空').max(100, 'ID 过长')

const finiteNumber = z.number().refine((value) => Number.isFinite(value), {
  message: '必须是有限数字',
})

/** `item.createPlainNote` 入参。 */
export const createPlainNoteSchema = z.object({
  bodyMd: z.string().max(MAX_BODY_MD_LENGTH, `正文不能超过 ${MAX_BODY_MD_LENGTH} 字符`),
})

/** `board.place` 入参：允许超界坐标，服务层夹紧后返回最终值。 */
export const placeCardSchema = z.object({
  day: daySchema,
  itemId: idSchema,
  x: finiteNumber,
  y: finiteNumber,
  w: finiteNumber,
  h: finiteNumber,
})

/** `board.move` 入参：只改位置，尺寸沿用原卡。 */
export const moveCardSchema = z.object({
  cardId: idSchema,
  x: finiteNumber,
  y: finiteNumber,
  expectedVersion: z.number().int().min(1, '版本号必须为正整数'),
})

/** `board.remove` 入参。 */
export const removeCardSchema = z.object({
  day: daySchema,
  itemId: idSchema,
})
