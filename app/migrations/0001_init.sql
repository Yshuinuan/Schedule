-- ============================================================================
-- 0001_init.sql · 阶段 1 初始结构（作者 P1，2026-12-10）
--
-- 约定：
-- - 迁移文件按 NNNN_name.sql 编号，一经交付只读；结构调整一律新增迁移文件。
-- - 主键 id 使用应用生成的 UUID TEXT；日期使用本地 YYYY-MM-DD；审计时间 *_at
--   使用 UTC ISO 8601（应用写入，迁移只定义列）。
-- - 布尔用 INTEGER CHECK IN (0,1)；枚举、非负、非空与互斥字段由 CHECK/外键封住。
-- - 本迁移只建阶段 1 需要的表（决策 D-003）：schema_migration、series、item、
--   board、board_card。task_change / work_log / fixed_event / plan_block /
--   document / resource / asset / chat_* / ai_* / settings / focus_today 等
--   业务表留后续阶段，各自新增迁移。
-- - board_card 本轮没有 doc_id：阶段 4 新增迁移补 document 外键，并把
--   「item_id 与 doc_id 两个目标恰一非空」的互斥约束改成 CHECK。
-- - 跨表规则（父必须是 book、便签本不可上板、坐标语义）本轮在应用服务事务内
--   校验（见 src/main/services/boardService.ts），后续阶段如需封死数据库层，
--   以新迁移补触发器，不回改本文件。
-- ============================================================================

-- 迁移登记表。迁移引擎在执行任何迁移前会先用 CREATE TABLE IF NOT EXISTS 引导出
-- 同结构表以便读取版本；本文件再次 IF NOT EXISTS 是空库首次迁移的正式建表位置。
CREATE TABLE IF NOT EXISTS schema_migration (
  version    INTEGER PRIMARY KEY NOT NULL,
  checksum   TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

-- 重复定义（阶段 3 使用）。首版支持每日、每 N 日及每 N 周选星期；
-- frequency 的枚举词表由阶段 3 业务设计确定，本轮不做 CHECK，避免冻结未定枚举。
CREATE TABLE IF NOT EXISTS series (
  id            TEXT PRIMARY KEY NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('task', 'event')),
  start_day     TEXT NOT NULL CHECK (start_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  until_day     TEXT CHECK (until_day IS NULL OR until_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  frequency     TEXT NOT NULL,
  interval_n    INTEGER NOT NULL DEFAULT 1 CHECK (interval_n >= 1),
  weekdays      TEXT,
  template_json TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

-- 统一事项：普通便签 / 独立任务 / 子任务 / 重复任务实例 / 便签本。
-- version 属于「所有可编辑聚合根」的版本字段（契约 DTO 的 ItemDto.version）。
-- priority 本轮恒为 0（决策 D-002）。
CREATE TABLE IF NOT EXISTS item (
  id                TEXT PRIMARY KEY NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('plain', 'task', 'child', 'repeat', 'book')),
  title             TEXT NOT NULL DEFAULT '',
  body_md           TEXT NOT NULL DEFAULT '',
  parent_id         TEXT REFERENCES item (id),
  series_id         TEXT REFERENCES series (id),
  origin_day        TEXT NOT NULL CHECK (origin_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  due_day           TEXT CHECK (due_day IS NULL OR due_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  priority          INTEGER NOT NULL DEFAULT 0 CHECK (priority >= 0),
  estimate_min      INTEGER CHECK (estimate_min IS NULL OR estimate_min >= 0),
  completion_rule   TEXT,
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'done', 'cancelled')),
  archived          INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  tray_order        INTEGER NOT NULL DEFAULT 0 CHECK (tray_order >= 0),
  returned_from_day TEXT CHECK (returned_from_day IS NULL OR returned_from_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  child_order       INTEGER CHECK (child_order IS NULL OR child_order >= 0),
  version           INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),

  -- 仅子任务必有父事项；「父必须是 book」跨表规则在服务事务内校验（阶段 2 补触发器）。
  CHECK ((kind = 'child') = (parent_id IS NOT NULL)),
  -- 仅重复实例挂系列；同系列同原发生日唯一（一次重复只生成一行）。
  CHECK (kind = 'repeat' OR series_id IS NULL),
  UNIQUE (series_id, origin_day)
);

-- 某日的白板。day 主键；首次访问由 board.get 幂等建行。
CREATE TABLE IF NOT EXISTS board (
  day        TEXT PRIMARY KEY NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_at TEXT NOT NULL,
  closed_at  TEXT
);

-- 某日白板上的摆放记录。坐标是固定逻辑画布的相对值：左上角 x, y ∈ [0,1]，
-- 宽高 w, h > 0，卡边不出板（x+w <= 1、y+h <= 1，留 1e-9 容差给浮点）。
-- UNIQUE(board_day, item_id) 保证同日同事项只可能有一张卡（place 幂等）。
-- version 为 D-001 追加，move 用 WHERE id=? AND version=? 做乐观并发。
CREATE TABLE IF NOT EXISTS board_card (
  id        TEXT PRIMARY KEY NOT NULL,
  board_day TEXT NOT NULL REFERENCES board (day) ON DELETE CASCADE,
  item_id   TEXT NOT NULL REFERENCES item (id),
  x         REAL NOT NULL,
  y         REAL NOT NULL,
  w         REAL NOT NULL,
  h         REAL NOT NULL,
  z_order   INTEGER NOT NULL DEFAULT 0 CHECK (z_order >= 0),
  version   INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),

  UNIQUE (board_day, item_id),
  CHECK (x >= 0.0 AND x <= 1.0 AND y >= 0.0 AND y <= 1.0),
  CHECK (w > 0.0 AND h > 0.0),
  CHECK (x + w <= 1.0 + 1e-9 AND y + h <= 1.0 + 1e-9)
);

-- 交付检查要求的索引：白板按层序读、便签本内子任务排序、截止投影。
-- UNIQUE(series_id, origin_day) 已由 SQLite 自动建索引，覆盖 item(series_id, origin_day)。
CREATE INDEX IF NOT EXISTS idx_board_card_board_day_z_order ON board_card (board_day, z_order);
CREATE INDEX IF NOT EXISTS idx_item_parent_id_child_order ON item (parent_id, child_order);
CREATE INDEX IF NOT EXISTS idx_item_due_day ON item (due_day);
