import { afterEach } from 'vitest'

import type { AiAdapter, AiAdapterInput, AiCompletion } from '../../../../src/main/services/ai/types'
import { createMockAdapter, type MockReply } from '../../../../src/main/services/ai/mockAdapter'
import { createMemorySecretStore, type SecretStore } from '../../../../src/main/services/ai/secretStore'
import { createAiService, type AiService } from '../../../../src/main/services/aiService'
import { createArchiveService, type ArchiveService } from '../../../../src/main/services/archiveService'
import { createBoardService, type BoardService } from '../../../../src/main/services/boardService'
import { createCalendarService, type CalendarService } from '../../../../src/main/services/calendarService'
import { createDocumentService, type DocumentService } from '../../../../src/main/services/documentService'
import { createEventNoteService, type EventNoteService } from '../../../../src/main/services/eventNoteService'
import { createItemService, type ItemService } from '../../../../src/main/services/itemService'
import { createResourceService, type ResourceService } from '../../../../src/main/services/resourceService'
import { createSchedulingService, type SchedulingService } from '../../../../src/main/services/schedulingService'
import {
  createItemActivityService,
  type ItemActivityService,
} from '../../../../src/main/services/transitionService'
import { createTempDatabase, type TempDatabase } from '../../helpers/database'

/**
 * AI 服务测试替身（全部离线 mockAdapter，不联网）：
 * - `pushReply` / `pushError` 排队确定性剧本；
 * - 记录每次适配器输入（用于断言工具定义与对话历史）。
 */

type Queued = { readonly kind: 'reply'; readonly reply: MockReply } | { readonly kind: 'error'; readonly message: string }

export interface AiHarness {
  readonly temp: TempDatabase
  readonly db: TempDatabase['db']
  readonly clock: TempDatabase['clock']
  readonly items: ItemService
  readonly activity: ItemActivityService
  readonly boards: BoardService
  readonly archives: ArchiveService
  readonly calendar: CalendarService
  readonly blocks: SchedulingService
  readonly documents: DocumentService
  readonly resources: ResourceService
  readonly eventNotes: EventNoteService
  readonly secrets: SecretStore
  readonly service: AiService
  readonly adapterInputs: AiAdapterInput[]
  pushReply(text: string, toolCalls?: Array<{ name: string; arguments?: Record<string, unknown> }>): void
  pushError(message: string): void
  cleanup(): void
}

export async function createAiHarness(options: {
  readonly adapter?: AiAdapter
  readonly requireApiKey?: boolean
  readonly initialKey?: string | null
} = {}): Promise<AiHarness> {
  const temp = await createTempDatabase()
  const items = createItemService({ db: temp.db, clock: temp.clock })
  const activity = createItemActivityService({ db: temp.db, clock: temp.clock })
  const boards = createBoardService({ db: temp.db, clock: temp.clock })
  const archives = createArchiveService({ db: temp.db, clock: temp.clock })
  const calendar = createCalendarService({ db: temp.db })
  const blocks = createSchedulingService({ db: temp.db })
  const documents = createDocumentService({ db: temp.db, clock: temp.clock })
  const resources = createResourceService({
    db: temp.db,
    clock: temp.clock,
    userDataPath: temp.root,
    pickFiles: async () => [],
  })
  const secrets = createMemorySecretStore(options.initialKey ?? null)
  const eventNotes = createEventNoteService({ db: temp.db, clock: temp.clock })
  const queue: Queued[] = []
  const adapterInputs: AiAdapterInput[] = []
  const adapter = createMockAdapter((input) => {
    adapterInputs.push(input)
    const next = queue.shift()
    if (next === undefined) return { text: '（脚本队列为空）', toolCalls: [] }
    if (next.kind === 'error') throw new Error(next.message)
    return next.reply
  })
  const service = createAiService({
    db: temp.db,
    clock: temp.clock,
    services: { items, activity, boards, archives, calendar, blocks, documents, resources, eventNotes },
    secretStore: secrets,
    getAdapter: () => options.adapter ?? adapter,
    model: 'deepseek-chat',
    requireApiKey: options.requireApiKey ?? false,
  })
  const harness: AiHarness = {
    temp,
    db: temp.db,
    clock: temp.clock,
    items,
    activity,
    boards,
    archives,
    calendar,
    blocks,
    documents,
    resources,
    eventNotes,
    secrets,
    service,
    adapterInputs,
    pushReply(text, toolCalls = []) {
      queue.push({
        kind: 'reply',
        reply: {
          text,
          toolCalls: toolCalls.map((call) => ({ name: call.name as never, arguments: call.arguments ?? {} })),
        },
      })
    },
    pushError(message) {
      queue.push({ kind: 'error', message })
    },
    cleanup() {
      temp.cleanup()
    },
  }
  return harness
}

/** 给测试统一注册 cleanup（避免每个用例手写 afterEach）。 */
export function trackHarness(harness: AiHarness): void {
  afterEach(() => {
    harness.cleanup()
  })
}

export type { AiCompletion }
