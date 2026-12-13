-- ============================================================================
-- 0014_decor.sql · 验收修复 D2：白板装饰（图片贴纸）与版本
--
-- decor_version        装饰版本：按 effective_day 唯一（一天最多一版）；UNIQUE 兼作查询索引。
-- decor_entry          某版本的装饰条目（图片贴纸）：decor_id 跨版本稳定、用于识别"同一张图"；
--                      asset_id 指向库内副本（asset:// 协议显示），删版本/条目都**不删 asset**。
-- 本迁移不改 0001–0013。
-- ============================================================================

CREATE TABLE IF NOT EXISTS decor_version (
  id            TEXT PRIMARY KEY NOT NULL,
  effective_day TEXT NOT NULL UNIQUE,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decor_entry (
  version_id TEXT NOT NULL REFERENCES decor_version (id) ON DELETE CASCADE,
  decor_id   TEXT NOT NULL,
  asset_id   TEXT NOT NULL REFERENCES asset (id),
  x          REAL NOT NULL,
  y          REAL NOT NULL,
  w          REAL NOT NULL,
  h          REAL NOT NULL,
  z_order    INTEGER NOT NULL CHECK (z_order >= 0),

  PRIMARY KEY (version_id, decor_id),
  CHECK (w > 0 AND h > 0),
  CHECK (x >= 0 AND y >= 0 AND x + w <= 1 AND y + h <= 1)
);

CREATE INDEX IF NOT EXISTS idx_decor_entry_version_z_order
  ON decor_entry (version_id, z_order);
