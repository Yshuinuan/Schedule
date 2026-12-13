-- ============================================================================
-- 0011_ai_and_memory.sql · 阶段 6 AI 助手与记忆（作者 P1r，2026-12-13）
--
-- 会话：ai_message / ai_plan / ai_step / ai_step_op
--   - 写操作必须先有 pending 计划步骤（含 preview_json 锁定的 expectedVersion），
--     用户 confirm 后才执行；
--   - ai_step_op 以 step_id 为主键记录「已执行结果 + 载荷哈希」：
--     同一 step 重放直接返回已存结果（业务只发生一次），载荷哈希不同拒绝。
-- 记忆：memory（长期记忆）/ memory_candidate（待确认候选）
-- 简报：daily_brief（本地日期主键，当天幂等）
--
-- API Key 不落库：只用 safeStorage 加密存 userData/secrets/deepseek.bin。
-- 本迁移不改 0001–0010。
-- ============================================================================

CREATE TABLE IF NOT EXISTS ai_message (
  seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  id            TEXT NOT NULL UNIQUE,
  role          TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  body          TEXT NOT NULL,
  request_state TEXT NOT NULL CHECK (request_state IN ('done', 'failed', 'pending')),
  plan_id       TEXT,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_plan (
  id         TEXT PRIMARY KEY NOT NULL,
  message_id TEXT NOT NULL REFERENCES ai_message (id),
  state      TEXT NOT NULL CHECK (state IN ('pending', 'done', 'partial', 'cancelled')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_step (
  id           TEXT PRIMARY KEY NOT NULL,
  plan_id      TEXT NOT NULL REFERENCES ai_plan (id),
  ordinal      INTEGER NOT NULL CHECK (ordinal >= 0),
  tool         TEXT NOT NULL,
  args_json    TEXT NOT NULL,
  args_preview TEXT NOT NULL,
  preview_json TEXT NOT NULL,
  state        TEXT NOT NULL CHECK (state IN ('pending', 'running', 'done', 'failed', 'cancelled')),
  error_message TEXT,
  created_at   TEXT NOT NULL
);

-- 已执行操作记录（幂等）：step_id 主键，同一操作只落一行。
CREATE TABLE IF NOT EXISTS ai_step_op (
  step_id      TEXT PRIMARY KEY NOT NULL REFERENCES ai_step (id),
  payload_hash TEXT NOT NULL,
  result_json  TEXT NOT NULL,
  committed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memory (
  id         TEXT PRIMARY KEY NOT NULL,
  text       TEXT NOT NULL,
  topic      TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memory_candidate (
  id                TEXT PRIMARY KEY NOT NULL,
  summary           TEXT NOT NULL,
  topic             TEXT NOT NULL DEFAULT '',
  observation_count INTEGER NOT NULL DEFAULT 1 CHECK (observation_count >= 1),
  last_seen_at      TEXT NOT NULL,
  last_offered_at   TEXT,
  state             TEXT NOT NULL CHECK (state IN ('pending', 'accepted', 'skipped'))
);

CREATE TABLE IF NOT EXISTS daily_brief (
  day        TEXT PRIMARY KEY NOT NULL,
  state      TEXT NOT NULL CHECK (state IN ('pending', 'done', 'failed')),
  message_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_ai_plan_message ON ai_plan (message_id);
CREATE INDEX IF NOT EXISTS idx_ai_step_plan ON ai_step (plan_id, ordinal);
CREATE INDEX IF NOT EXISTS idx_memory_candidate_state ON memory_candidate (state);
