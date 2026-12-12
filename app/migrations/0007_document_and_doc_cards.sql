-- ============================================================================
-- 0007_document_and_doc_cards.sql · 阶段 4 波 1 白板文档与共享正文（作者 P1m，2026-12-13）
--
-- 1) 新增 document（正文唯一真源 + 版本号 + 归档标记与所属白板日）与
--    document_revision（每次保存把「旧版本」留档，主键 (doc_id, version)）。
-- 2) board_card 改造：SQLite 不能改列定义，只能「建新表 → 复制 → 删旧 → 改名」。
--    - item_id 允许 NULL；新增 doc_id REFERENCES document(id)；
--    - CHECK ((item_id IS NULL) <> (doc_id IS NULL))：一张卡的目标**恰一非空**（数据库底线）；
--    - 保留原 UNIQUE(board_day, item_id)；
--    - 新增 UNIQUE(board_day, doc_id) WHERE doc_id IS NOT NULL（同日同文档只一张卡）与 doc_id 索引。
--
-- 幂等/重入：迁移引擎把每个迁移包在事务里执行，失败整体回滚到 0006 结构；脚本内全部用
-- CREATE TABLE IF NOT EXISTS / INSERT OR IGNORE / DROP TABLE IF EXISTS 守卫，
-- 从 0006 结构重试安全，既有卡片数据通过 INSERT ... SELECT 原样复制（不丢卡）。
-- ============================================================================

CREATE TABLE IF NOT EXISTS document (
  id       TEXT PRIMARY KEY NOT NULL,
  home_day TEXT NOT NULL CHECK (home_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  title    TEXT NOT NULL DEFAULT '',
  body_md  TEXT NOT NULL DEFAULT '',
  version  INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

-- 历史版本：document.save 时把旧 title/bodyMd 写入（主键保证每次保存一个版本）。
-- 正文只存 Markdown 源文；渲染在渲染器（主进程不存 HTML）。
CREATE TABLE IF NOT EXISTS document_revision (
  doc_id   TEXT NOT NULL REFERENCES document (id),
  version  INTEGER NOT NULL,
  title    TEXT NOT NULL,
  body_md  TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  PRIMARY KEY (doc_id, version)
);

-- ---------------------------------------------------------------------------
-- board_card 重建（旧表：item_id NOT NULL；新表：item_id 可空 + doc_id + 恰一非空）。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS board_card_new (
  id        TEXT PRIMARY KEY NOT NULL,
  board_day TEXT NOT NULL REFERENCES board (day) ON DELETE CASCADE,
  item_id   TEXT REFERENCES item (id),
  doc_id    TEXT REFERENCES document (id),
  x         REAL NOT NULL,
  y         REAL NOT NULL,
  w         REAL NOT NULL,
  h         REAL NOT NULL,
  z_order   INTEGER NOT NULL DEFAULT 0 CHECK (z_order >= 0),
  version   INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),

  -- 保留原事项卡唯一约束（文档卡 item_id 为 NULL，SQLite 的 UNIQUE 允许多个 NULL）。
  UNIQUE (board_day, item_id),
  -- 一张卡的目标恰一非空：事项卡 or 文档卡。
  CHECK ((item_id IS NULL) <> (doc_id IS NULL)),
  CHECK (x >= 0.0 AND x <= 1.0 AND y >= 0.0 AND y <= 1.0),
  CHECK (w > 0.0 AND h > 0.0),
  CHECK (x + w <= 1.0 + 1e-9 AND y + h <= 1.0 + 1e-9)
);

-- 既有事项卡原样复制（旧结构没有 doc_id 列，复制时置 NULL）；OR IGNORE 允许重入。
INSERT OR IGNORE INTO board_card_new
  (id, board_day, item_id, doc_id, x, y, w, h, z_order, version)
SELECT id, board_day, item_id, NULL, x, y, w, h, z_order, version
FROM board_card;

DROP TABLE IF EXISTS board_card;
ALTER TABLE board_card_new RENAME TO board_card;

-- 重建 0001 的层序索引（随旧表一起被删掉）。
CREATE INDEX IF NOT EXISTS idx_board_card_board_day_z_order ON board_card (board_day, z_order);
-- 同日同文档只一张卡（只约束文档卡；事项卡由 UNIQUE(board_day, item_id) 约束）。
CREATE UNIQUE INDEX IF NOT EXISTS idx_board_card_day_doc
  ON board_card (board_day, doc_id)
  WHERE doc_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_board_card_doc ON board_card (doc_id);
