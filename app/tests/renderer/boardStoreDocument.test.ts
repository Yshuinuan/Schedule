import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { BoardDataError } from '../../src/renderer/data/errors'
import { useBoardStore } from '../../src/renderer/stores/board'
import { FakeBoardSource, TEST_DAY, makeCard, makeDocument } from './testDoubles'

const DOC = makeDocument({
  id: 'doc-1',
  homeDay: TEST_DAY,
  title: '复习提纲',
  bodyMd: '# 标题\n\n- 一',
  version: 2,
  archived: false,
})

const DOC_CARD = makeCard({
  id: 'card-doc-1',
  boardDay: TEST_DAY,
  itemId: null,
  docId: 'doc-1',
  x: 0.1,
  y: 0.1,
  w: 0.24,
  h: 0.3,
})

function setup(options: { archived?: boolean; homeDay?: string } = {}) {
  setActivePinia(createPinia())
  const store = useBoardStore()
  const source = new FakeBoardSource()
  const document = {
    ...DOC,
    homeDay: options.homeDay ?? DOC.homeDay,
    archived: options.archived ?? DOC.archived,
  }
  source.documentDetailResult = { doc: document, revisions: [] }
  source.board = {
    day: TEST_DAY,
    cards: [{ ...DOC_CARD, boardDay: TEST_DAY }],
    itemsById: {},
    documentsById: { [document.id]: document },
  }
  return { store, source, document }
}

describe('board store：文档卡与全文窗', () => {
  it('loadDay 合并文档正文；documentFor 按 docId 查', async () => {
    const { store, source } = setup()
    await store.init(source)
    expect(store.documentFor('doc-1')?.title).toBe('复习提纲')
    expect(store.cards).toHaveLength(1)
  })

  it('打开文档：未归档且不在 homeDay → 只读并给原因', async () => {
    const { store, source } = setup({ archived: false, homeDay: '2026-12-11' })
    await store.init(source)
    await store.openDocument('doc-1')
    expect(store.documentOpen).toBe(true)
    expect(store.documentReadonly).toBe(true)
    expect(store.documentReadonlyReason).toContain('未归档文档只能在所属白板')
  })

  it('已归档文档跨日可编辑（共享正文）', async () => {
    const { store, source } = setup({ archived: true, homeDay: '2026-12-11' })
    await store.init(source)
    await store.openDocument('doc-1')
    expect(store.documentReadonly).toBe(false)
    expect(store.documentReadonlyReason).toBe('')
  })

  it('保存：带 id + expectedVersion；成功后刷新详情', async () => {
    const { store, source } = setup()
    await store.init(source)
    await store.openDocument('doc-1')
    let captured: { id?: string; expectedVersion?: number; title: string } | null = null
    source.documentSave = async (input) => {
      captured = { id: input.id, expectedVersion: input.expectedVersion, title: input.title }
      return { ...DOC, title: input.title, bodyMd: input.bodyMd, version: 3 }
    }
    const saved = await store.saveDocumentSnapshot('新标题', '# 新正文')
    expect(saved).toBe(true)
    expect(captured).toEqual({ id: 'doc-1', expectedVersion: 2, title: '新标题' })
    expect(store.documentError).toBeNull()
    expect(store.documentStale).toBe(false)
  })

  it('保存 STALE：不关窗、不丢输入；覆盖保存用最新版本，放弃则刷新并重置', async () => {
    const { store, source } = setup()
    await store.init(source)
    await store.openDocument('doc-1')
    let attempts = 0
    const savedInputs: Array<{ expectedVersion?: number; title: string }> = []
    source.documentSave = async (input) => {
      attempts += 1
      savedInputs.push({ expectedVersion: input.expectedVersion, title: input.title })
      if (attempts === 1) {
        throw new BoardDataError({
          code: 'STALE_VERSION',
          message: '文档已在别处更新',
          retryable: false,
        })
      }
      return { ...DOC, title: input.title, bodyMd: input.bodyMd, version: 3 }
    }
    source.documentDetailResult = {
      doc: { ...DOC, version: 3, title: '别处标题' },
      revisions: [],
    }
    expect(await store.saveDocumentSnapshot('我的修改', '我的正文')).toBe(false)
    expect(store.documentOpen).toBe(true)
    expect(store.documentStale).toBe(true)
    expect(store.documentError).toBe('这篇文档已在别处更新，已刷新')

    expect(await store.overwriteDocument('我的修改', '我的正文')).toBe(true)
    expect(savedInputs[1]).toMatchObject({ expectedVersion: 3, title: '我的修改' })
    expect(store.documentStale).toBe(false)

    // 放弃：刷新 + resetToken 增加（对话框据此恢复服务端内容）。
    const tokenBefore = store.documentResetToken
    await store.discardDocumentChanges()
    expect(store.documentResetToken).toBe(tokenBefore + 1)
    expect(store.documentStale).toBe(false)
  })

  it('存入资源库：卡不清除、位置不变，只加归档态与提示', async () => {
    const { store, source } = setup()
    await store.init(source)
    const cardsBefore = [...store.cards]
    await store.openDocument('doc-1')
    expect(await store.archiveDocument()).toBe(true)
    expect(source.calls.documentArchive).toBe(1)
    expect(store.documentFor('doc-1')?.archived).toBe(true)
    expect(store.documentHint).toBe('已归档，可在其它日期引用')
    expect(store.cards).toEqual(cardsBefore)
    expect(store.documentOpen).toBe(true)
  })

  it('新建文档：document.create + placeDocument，落当前板日', async () => {
    const { store, source } = setup()
    await store.init(source)
    const cardsBefore = store.cards.length
    expect(await store.createDocument('新文档', '# 正文')).toBe(true)
    expect(source.calls.documentCreate).toBe(1)
    expect(source.calls.placeDocument).toBe(1)
    expect(source.lastPlaceDocumentInput?.day).toBe(TEST_DAY)
    expect(source.lastPlaceDocumentInput?.docId).toMatch(/^doc-/)
    expect(store.cards).toHaveLength(cardsBefore + 1)
    expect(store.documentFor(source.lastPlaceDocumentInput?.docId ?? '')?.title).toBe('新文档')
  })

  it('recycleCard（文档卡）：只调 removeDocument，不删文档', async () => {
    const { store, source } = setup()
    await store.init(source)
    const card = store.cards[0]
    if (!card) throw new Error('缺少文档卡')
    expect(await store.recycleCard(card)).toBe(true)
    expect(source.calls.removeDocument).toBe(1)
    expect(source.lastRemoveDocumentInput).toEqual({ day: TEST_DAY, docId: 'doc-1' })
    expect(store.cards).toHaveLength(0)
    expect(store.documentFor('doc-1')?.id).toBe('doc-1')
  })

  it('文档卡移动：走 board.move 且不动文档正文', async () => {
    const { store, source } = setup()
    await store.init(source)
    const card = store.cards[0]
    if (!card) throw new Error('缺少文档卡')
    source.move = async (input) => ({
      ...card,
      x: input.x,
      y: input.y,
      version: card.version + 1,
    })
    expect(await store.moveCard(card, { x: 0.5, y: 0.4 })).toBe(true)
    expect(store.cards[0]).toMatchObject({ x: 0.5, y: 0.4 })
    expect(store.documentFor('doc-1')?.bodyMd).toContain('# 标题')
  })
})
