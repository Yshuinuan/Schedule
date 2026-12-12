import { describe, expect, it } from 'vitest'

import { createIpcDataSource } from '../../src/renderer/data/ipcDataSource'
import { BoardDataError } from '../../src/renderer/data/errors'
import { TEST_DAY, fail, makeCard, makeDocument, makeMockApi, ok } from './testDoubles'

const DOC = makeDocument({
  id: 'doc-1',
  homeDay: TEST_DAY,
  title: '提纲',
  bodyMd: '# 标题',
  version: 2,
})

describe('ipcDataSource：Markdown 文档命令', () => {
  it('document.create/save/detail/archive 解包并透传入参', async () => {
    const { api, calls, state } = makeMockApi()
    const source = createIpcDataSource(api)
    const created = await source.documentCreate({
      homeDay: TEST_DAY,
      title: ' 提纲 ',
      bodyMd: '# 标题',
    })
    expect(calls.documentCreate).toBe(1)
    expect(state.lastCreateDocumentInput).toMatchObject({ homeDay: TEST_DAY, bodyMd: '# 标题' })
    expect(created.title).toBe('提纲')

    await source.documentSave({
      id: 'doc-1',
      homeDay: TEST_DAY,
      title: '新',
      bodyMd: '新正文',
      expectedVersion: 2,
    })
    expect(state.lastSaveDocumentInput).toMatchObject({ id: 'doc-1', expectedVersion: 2 })

    const detail = await source.documentDetail('doc-1')
    expect(calls.documentDetail).toBe(1)
    expect(detail.doc.id).toBe('doc-1')

    const archived = await source.documentArchive({ id: 'doc-1', expectedVersion: 2 })
    expect(state.lastArchiveDocumentInput).toEqual({ id: 'doc-1', expectedVersion: 2 })
    expect(archived.archived).toBe(true)
  })

  it('placeDocument/removeDocument 透传；未归档跨日等错误转 BoardDataError', async () => {
    const { api, calls, state } = makeMockApi()
    const source = createIpcDataSource(api)
    const card = await source.placeDocument({
      day: TEST_DAY,
      docId: 'doc-1',
      x: 0.1,
      y: 0.2,
      w: 0.24,
      h: 0.3,
    })
    expect(calls.placeDocument).toBe(1)
    expect(card.docId).toBe('doc-1')
    expect(state.lastPlaceDocumentInput).toMatchObject({ docId: 'doc-1' })

    await source.removeDocument({ day: TEST_DAY, docId: 'doc-1' })
    expect(calls.boardRemoveDocument).toBe(1)
    expect(state.lastRemoveDocumentInput).toEqual({ day: TEST_DAY, docId: 'doc-1' })

    api.document.save = async () => fail('STALE_VERSION', '文档已在别处更新')
    await expect(
      source.documentSave({
        id: 'doc-1',
        homeDay: TEST_DAY,
        title: 'x',
        bodyMd: 'y',
        expectedVersion: 1,
      }),
    ).rejects.toBeInstanceOf(BoardDataError)
  })

  it('getBoard 按文档卡 docId 批量读 detail，填充 documentsById', async () => {
    const { api } = makeMockApi()
    const card = makeCard({ id: 'card-doc', boardDay: TEST_DAY, itemId: null, docId: 'doc-1' })
    api.board.get = async () => ok({ day: TEST_DAY, cards: [card], items: [] })
    api.document.detail = async () => ok({ doc: DOC, revisions: [] })
    const source = createIpcDataSource(api)
    const board = await source.getBoard(TEST_DAY)
    expect(board.cards).toHaveLength(1)
    expect(board.documentsById?.['doc-1']?.title).toBe('提纲')
  })
})
