import type { Database as SqliteDatabase } from 'better-sqlite3'

import type {
  AiPlanDto,
  AiStepDto,
  AiToolName,
  ChatMessageDto,
  DailyBriefDto,
  Day,
  MemoryCandidateDto,
  MemoryDto,
} from '../../../shared/api'

/**
 * AI 域仓储：会话消息/计划/步骤/已执行操作记录/记忆/候选/简报。
 * 业务规则（预览版本锁、幂等判定、调用既有服务）在 services/aiService。
 */

/* --------------------------------- 消息 --------------------------------- */

interface MessageRow {
  readonly seq: number
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly body: string
  readonly request_state: 'done' | 'failed' | 'pending'
  readonly plan_id: string | null
  readonly created_at: string
  readonly actions: string
}

const MESSAGE_COLUMNS = 'seq, id, role, body, request_state, plan_id, created_at, actions'

function mapMessageRow(row: MessageRow): ChatMessageDto {
  const actions = row.actions === 'plan' || row.actions === 'query' || row.actions === 'none' ? row.actions : undefined
  return {
    id: row.id,
    seq: row.seq,
    role: row.role,
    body: row.body,
    requestState: row.request_state,
    createdAt: row.created_at,
    planId: row.plan_id,
    ...(actions === undefined ? {} : { actions }),
  }
}

export interface InsertMessageParams {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly body: string
  readonly requestState: 'done' | 'failed' | 'pending'
  readonly createdAt: string
  /** 系统事实标记（仅助手消息）：plan / query / none。 */
  readonly actions?: 'plan' | 'query' | 'none'
}

export function insertAiMessage(db: SqliteDatabase, params: InsertMessageParams): ChatMessageDto {
  db.prepare(
    `INSERT INTO ai_message (id, role, body, request_state, created_at, actions)
     VALUES (@id, @role, @body, @requestState, @createdAt, @actions)`,
  ).run({ ...params, actions: params.actions ?? '' })
  const created = findAiMessageById(db, params.id)
  if (created === null) throw new Error('写入 AI 消息后未能读回，数据库状态异常')
  return created
}

export function findAiMessageById(db: SqliteDatabase, messageId: string): ChatMessageDto | null {
  const row = db
    .prepare(`SELECT ${MESSAGE_COLUMNS} FROM ai_message WHERE id = ?`)
    .get(messageId) as MessageRow | undefined
  return row === undefined ? null : mapMessageRow(row)
}

export function listAiMessages(db: SqliteDatabase): ChatMessageDto[] {
  const rows = db
    .prepare(`SELECT ${MESSAGE_COLUMNS} FROM ai_message ORDER BY seq ASC`)
    .all() as MessageRow[]
  return rows.map(mapMessageRow)
}

export function updateAiMessageState(
  db: SqliteDatabase,
  messageId: string,
  requestState: 'done' | 'failed' | 'pending',
  planId: string | null,
): void {
  db.prepare('UPDATE ai_message SET request_state = ?, plan_id = ? WHERE id = ?').run(
    requestState,
    planId,
    messageId,
  )
}

/* --------------------------------- 计划 --------------------------------- */

interface PlanRow {
  readonly id: string
  readonly message_id: string
  readonly state: AiPlanDto['state']
  readonly created_at: string
}

interface StepRow {
  readonly id: string
  readonly plan_id: string
  readonly ordinal: number
  readonly tool: AiToolName
  readonly args_json: string
  readonly args_preview: string
  readonly preview_json: string
  readonly state: AiStepDto['state']
  readonly error_message: string | null
}

const STEP_COLUMNS =
  'id, plan_id, ordinal, tool, args_json, args_preview, preview_json, state, error_message'

function mapStepRow(row: StepRow): AiStepDto {
  return {
    id: row.id,
    planId: row.plan_id,
    ordinal: row.ordinal,
    tool: row.tool,
    argsPreview: row.args_preview,
    preview: JSON.parse(row.preview_json) as Record<string, unknown>,
    state: row.state,
    errorMessage: row.error_message,
  }
}

export interface InsertPlanParams {
  readonly id: string
  readonly messageId: string
  readonly state: AiPlanDto['state']
  readonly createdAt: string
}

export function insertAiPlan(db: SqliteDatabase, params: InsertPlanParams): void {
  db.prepare(
    'INSERT INTO ai_plan (id, message_id, state, created_at) VALUES (@id, @messageId, @state, @createdAt)',
  ).run(params)
}

export interface InsertStepParams {
  readonly id: string
  readonly planId: string
  readonly ordinal: number
  readonly tool: AiToolName
  readonly argsJson: string
  readonly argsPreview: string
  readonly previewJson: string
  readonly state: AiStepDto['state']
  readonly createdAt: string
}

export function insertAiStep(db: SqliteDatabase, params: InsertStepParams): void {
  db.prepare(
    `INSERT INTO ai_step
       (id, plan_id, ordinal, tool, args_json, args_preview, preview_json, state, created_at)
     VALUES
       (@id, @planId, @ordinal, @tool, @argsJson, @argsPreview, @previewJson, @state, @createdAt)`,
  ).run(params)
}

export function listAiPlans(db: SqliteDatabase): AiPlanDto[] {
  const rows = db.prepare('SELECT id, message_id, state, created_at FROM ai_plan ORDER BY rowid').all() as PlanRow[]
  const steps = db.prepare(`SELECT ${STEP_COLUMNS} FROM ai_step ORDER BY plan_id, ordinal`).all() as StepRow[]
  const grouped = new Map<string, AiStepDto[]>()
  for (const step of steps) {
    const group = grouped.get(step.plan_id) ?? []
    group.push(mapStepRow(step))
    grouped.set(step.plan_id, group)
  }
  return rows.map(row => ({
    id: row.id, messageId: row.message_id, state: row.state, steps: grouped.get(row.id) ?? [],
  }))
}

export function findAiPlanById(db: SqliteDatabase, planId: string): AiPlanDto | null {
  const row = db
    .prepare('SELECT id, message_id, state, created_at FROM ai_plan WHERE id = ?')
    .get(planId) as PlanRow | undefined
  if (row === undefined) return null
  return { id: row.id, messageId: row.message_id, state: row.state, steps: listAiSteps(db, row.id) }
}

/** 当前会话里的最新计划（按创建顺序最后一条）；无则 null。 */
export function findLatestAiPlan(db: SqliteDatabase): AiPlanDto | null {
  const row = db
    .prepare(
      'SELECT id FROM ai_plan ORDER BY created_at DESC, rowid DESC LIMIT 1',
    )
    .get() as { readonly id: string } | undefined
  return row === undefined ? null : findAiPlanById(db, row.id)
}

export function listAiSteps(db: SqliteDatabase, planId: string): AiStepDto[] {
  const rows = db
    .prepare(`SELECT ${STEP_COLUMNS} FROM ai_step WHERE plan_id = ? ORDER BY ordinal ASC, id ASC`)
    .all(planId) as StepRow[]
  return rows.map(mapStepRow)
}

export interface StepWithArgs extends AiStepDto {
  readonly argsJson: string
}

export function findAiStepById(db: SqliteDatabase, stepId: string): StepWithArgs | null {
  const row = db
    .prepare(`SELECT ${STEP_COLUMNS}, args_json FROM ai_step WHERE id = ?`)
    .get(stepId) as (StepRow & { readonly args_json: string }) | undefined
  if (row === undefined) return null
  return { ...mapStepRow(row), argsJson: row.args_json }
}

export function updateAiStepState(
  db: SqliteDatabase,
  stepId: string,
  state: AiStepDto['state'],
  errorMessage: string | null,
): void {
  db.prepare('UPDATE ai_step SET state = ?, error_message = ? WHERE id = ?').run(
    state,
    errorMessage,
    stepId,
  )
}

export function updateAiPlanState(db: SqliteDatabase, planId: string, state: AiPlanDto['state']): void {
  db.prepare('UPDATE ai_plan SET state = ? WHERE id = ?').run(state, planId)
}

/** 执行后按步骤状态汇总计划状态：全部 done → done；无 done 且全 cancelled → cancelled；否则 partial。 */
export function recomputeAiPlanState(db: SqliteDatabase, planId: string): AiPlanDto['state'] {
  const steps = listAiSteps(db, planId)
  let state: AiPlanDto['state']
  if (steps.length === 0) {
    state = 'pending'
  } else if (steps.every((step) => step.state === 'done')) {
    state = 'done'
  } else if (steps.every((step) => step.state === 'cancelled')) {
    state = 'cancelled'
  } else if (steps.some((step) => step.state === 'done')) {
    state = 'partial'
  } else {
    state = 'pending'
  }
  updateAiPlanState(db, planId, state)
  return state
}

/* ------------------------------ 已执行操作（幂等） ------------------------------ */

export interface StepOpRow {
  readonly stepId: string
  readonly payloadHash: string
  readonly resultJson: string
  readonly committedAt: string
}

export function findAiStepOp(db: SqliteDatabase, stepId: string): StepOpRow | null {
  const row = db
    .prepare(
      'SELECT step_id, payload_hash, result_json, committed_at FROM ai_step_op WHERE step_id = ?',
    )
    .get(stepId) as
    | {
        readonly step_id: string
        readonly payload_hash: string
        readonly result_json: string
        readonly committed_at: string
      }
    | undefined
  if (row === undefined) return null
  return {
    stepId: row.step_id,
    payloadHash: row.payload_hash,
    resultJson: row.result_json,
    committedAt: row.committed_at,
  }
}

export function insertAiStepOp(
  db: SqliteDatabase,
  stepId: string,
  payloadHash: string,
  resultJson: string,
  committedAt: string,
): void {
  db.prepare(
    `INSERT INTO ai_step_op (step_id, payload_hash, result_json, committed_at)
     VALUES (?, ?, ?, ?)`,
  ).run(stepId, payloadHash, resultJson, committedAt)
}

/* --------------------------------- 记忆 --------------------------------- */

function mapMemoryRow(row: {
  readonly id: string
  readonly text: string
  readonly topic: string
  readonly updated_at: string
}): MemoryDto {
  return { id: row.id, text: row.text, topic: row.topic, updatedAt: row.updated_at }
}

export function listMemories(db: SqliteDatabase): MemoryDto[] {
  const rows = db
    .prepare('SELECT id, text, topic, updated_at FROM memory ORDER BY updated_at DESC, id ASC')
    .all() as Array<{
    readonly id: string
    readonly text: string
    readonly topic: string
    readonly updated_at: string
  }>
  return rows.map(mapMemoryRow)
}

export function insertMemory(db: SqliteDatabase, memory: MemoryDto): void {
  db.prepare(
    'INSERT INTO memory (id, text, topic, updated_at) VALUES (@id, @text, @topic, @updatedAt)',
  ).run(memory)
}

export function findMemoryById(db: SqliteDatabase, memoryId: string): MemoryDto | null {
  const row = db
    .prepare('SELECT id, text, topic, updated_at FROM memory WHERE id = ?')
    .get(memoryId) as
    | { readonly id: string; readonly text: string; readonly topic: string; readonly updated_at: string }
    | undefined
  return row === undefined ? null : mapMemoryRow(row)
}

export function updateMemoryRow(
  db: SqliteDatabase,
  memoryId: string,
  text: string,
  topic: string,
  updatedAt: string,
): void {
  db.prepare('UPDATE memory SET text = ?, topic = ?, updated_at = ? WHERE id = ?').run(
    text,
    topic,
    updatedAt,
    memoryId,
  )
}

export function deleteMemoryRow(db: SqliteDatabase, memoryId: string): void {
  db.prepare('DELETE FROM memory WHERE id = ?').run(memoryId)
}

export function clearMemories(db: SqliteDatabase): void {
  db.prepare('DELETE FROM memory').run()
}

/* ------------------------------- 记忆候选 ------------------------------- */

function mapCandidateRow(row: {
  readonly id: string
  readonly summary: string
  readonly topic: string
  readonly observation_count: number
  readonly last_offered_at: string | null
}): MemoryCandidateDto {
  return {
    id: row.id,
    summary: row.summary,
    topic: row.topic,
    observationCount: row.observation_count,
    lastOfferedAt: row.last_offered_at,
  }
}

export function listPendingMemoryCandidates(db: SqliteDatabase): MemoryCandidateDto[] {
  const rows = db
    .prepare(
      `SELECT id, summary, topic, observation_count, last_offered_at
       FROM memory_candidate WHERE state = 'pending'
       ORDER BY last_seen_at DESC, id ASC`,
    )
    .all() as Array<{
    readonly id: string
    readonly summary: string
    readonly topic: string
    readonly observation_count: number
    readonly last_offered_at: string | null
  }>
  return rows.map(mapCandidateRow)
}

export function findMemoryCandidateById(
  db: SqliteDatabase,
  candidateId: string,
): MemoryCandidateDto | null {
  const row = db
    .prepare(
      `SELECT id, summary, topic, observation_count, last_offered_at
       FROM memory_candidate WHERE id = ?`,
    )
    .get(candidateId) as
    | {
        readonly id: string
        readonly summary: string
        readonly topic: string
        readonly observation_count: number
        readonly last_offered_at: string | null
      }
    | undefined
  return row === undefined ? null : mapCandidateRow(row)
}

export function deleteMemoryCandidateRow(db: SqliteDatabase, candidateId: string): void {
  db.prepare('DELETE FROM memory_candidate WHERE id = ?').run(candidateId)
}

export function clearMemoryCandidates(db: SqliteDatabase): void {
  db.prepare('DELETE FROM memory_candidate').run()
}

/* -------------------------------- 简报 -------------------------------- */

export function findDailyBriefRow(db: SqliteDatabase, day: Day): {
  state: DailyBriefDto['state']
  messageId: string | null
} | null {
  const row = db
    .prepare('SELECT state, message_id FROM daily_brief WHERE day = ?')
    .get(day) as { readonly state: DailyBriefDto['state']; readonly message_id: string | null } | undefined
  return row === undefined ? null : { state: row.state, messageId: row.message_id }
}

export function upsertDailyBrief(
  db: SqliteDatabase,
  day: Day,
  state: DailyBriefDto['state'],
  messageId: string | null,
): void {
  db.prepare(
    `INSERT INTO daily_brief (day, state, message_id) VALUES (@day, @state, @messageId)
     ON CONFLICT (day) DO UPDATE SET state = excluded.state, message_id = excluded.message_id`,
  ).run({ day, state, messageId })
}

/* ------------------------------ 清空会话 ------------------------------ */

/**
 * 清空会话：操作记录 → 步骤 → 计划 → 消息。
 * **不碰** memory / memory_candidate / daily_brief；且**保留被 `daily_brief.message_id`
 * 引用的那条消息**（当日简报正文）——否则"简报标记还在、内容没了"，`brief()` 会返回
 * `message=null`（P1t 修）。
 */
export function clearAiSession(db: SqliteDatabase): void {
  db.prepare('DELETE FROM ai_step_op').run()
  db.prepare('DELETE FROM ai_step').run()
  db.prepare('DELETE FROM ai_plan').run()
  db.prepare(
    `DELETE FROM ai_message
      WHERE NOT EXISTS (
        SELECT 1 FROM daily_brief WHERE daily_brief.message_id = ai_message.id
      )`,
  ).run()
}
