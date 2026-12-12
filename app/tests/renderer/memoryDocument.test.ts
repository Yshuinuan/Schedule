import { describe, expect, it } from 'vitest'

import { createMemoryDataSource } from '../../src/renderer/data/memoryDataSource'

const HOME = '2026-12-10'
const OTHER = '2026-12-11'

function setup() {
  return createMemoryDataSource({ storage: null, today: () => HOME })
}

describe('memoryDataSource：Markdown 文档', () => {
  it('create + placeDocument：文档卡恰一目标（itemId=null）；getBoard 带 docs', async () => {
    const source = setup()
    const document = await source.documentCreate({
      homeDay: HOME,
      title: '提纲',
      bodyMd: '# 标题',
    })
    const card = await source.placeDocument({
      day: HOME,
      docId: document.id,
      x: 0.1,
      y: 0.2,
      w: 0.24,
      h: 0.3,
    })
    expect(card.itemId).toBeNull()
    expect(card.docId).toBe(document.id)
    const board = await source.getBoard(HOME)
    expect(board.cards).toHaveLength(1)
    expect(board.documentsById?.[document.id]?.title).toBe('提纲')
  })

  it('save 保留历史版本，version 递增；detail 按版本倒序', async () => {
    const source = setup()
    const document = await source.documentCreate({ homeDay: HOME, title: 't1', bodyMd: 'b1' })
    const saved = await source.documentSave({
      id: document.id,
      homeDay: HOME,
      title: 't2',
      bodyMd: 'b2',
      expectedVersion: 1,
    })
    expect(saved.version).toBe(2)
    const detail = await source.documentDetail(document.id)
    expect(detail.doc).toMatchObject({ title: 't2', bodyMd: 'b2', version: 2 })
    expect(detail.revisions.map((revision) => revision.version)).toEqual([1])
    expect(detail.revisions[0]).toMatchObject({ title: 't1', bodyMd: 'b1' })
  })

  it('版本过期拒绝；归档不删卡、之后可跨日引用', async () => {
    const source = setup()
    const document = await source.documentCreate({ homeDay: HOME, title: 't', bodyMd: 'b' })
    await expect(
      source.documentSave({
        id: document.id,
        homeDay: HOME,
        title: 'x',
        bodyMd: 'y',
        expectedVersion: 99,
      }),
    ).rejects.toThrow('别处更新')

    // 未归档不能放到其它日。
    await expect(
      source.placeDocument({ day: OTHER, docId: document.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }),
    ).rejects.toThrow('未归档文档只能放在所属白板')

    const archived = await source.documentArchive({ id: document.id, expectedVersion: 1 })
    expect(archived.archived).toBe(true)
    const otherCard = await source.placeDocument({
      day: OTHER,
      docId: document.id,
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.2,
    })
    expect(otherCard.docId).toBe(document.id)
    // 归档不删除原卡。
    expect((await source.getBoard(HOME)).cards).toHaveLength(0)
    expect((await source.getBoard(OTHER)).cards).toHaveLength(1)
  })

  it('removeDocument 只删该日卡；文档与其它日卡保留', async () => {
    const source = setup()
    const document = await source.documentCreate({ homeDay: HOME, title: 't', bodyMd: 'b' })
    await source.documentArchive({ id: document.id, expectedVersion: 1 })
    await source.placeDocument({ day: HOME, docId: document.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    await source.placeDocument({ day: OTHER, docId: document.id, x: 0.1, y: 0.1, w: 0.2, h: 0.2 })
    await source.removeDocument({ day: OTHER, docId: document.id })
    expect((await source.getBoard(OTHER)).cards).toHaveLength(0)
    expect((await source.getBoard(HOME)).cards).toHaveLength(1)
    expect((await source.documentDetail(document.id)).doc.id).toBe(document.id)
  })
})
