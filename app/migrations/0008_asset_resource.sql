-- ============================================================================
-- 0008_asset_resource.sql · 阶段 4 波 2 资源导入与资源库（作者 P1n，2026-12-13）
--
-- asset：文件内容的唯一副本登记（sha256 唯一 → 同内容只存一份；storage_key 是
--         副本在 userData/assets/ 下的文件名，= 哈希 + 原扩展名）。
-- resource：资源库条目；kind 决定有效字段，三个 CHECK 让「按 kind 取字段」在库里也成立：
--           file → asset_id 必填且 canonical_url/doc_id 为空；
--           url  → canonical_url 必填（仅 http/https，应用层校验）且 asset_id/doc_id 为空；
--           markdown → doc_id 必填且 asset_id/canonical_url 为空。
-- item_resource：资源 ↔ 事项的多对多关联（含归档事项；删除核对要靠它统计全部引用）。
--
-- 本迁移不改 0001–0007。
-- ============================================================================

CREATE TABLE IF NOT EXISTS asset (
  id          TEXT PRIMARY KEY NOT NULL,
  sha256      TEXT NOT NULL UNIQUE,
  storage_key TEXT NOT NULL UNIQUE,
  size_bytes  INTEGER NOT NULL CHECK (size_bytes >= 0),
  media_type  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS resource (
  id            TEXT PRIMARY KEY NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('file', 'url', 'markdown')),
  name          TEXT NOT NULL,
  asset_id      TEXT REFERENCES asset (id),
  canonical_url TEXT,
  doc_id        TEXT REFERENCES document (id),
  created_at    TEXT NOT NULL,

  -- 按 kind 取字段：三类资源各自恰好有对应的目标字段。
  CHECK ((kind = 'file') = (asset_id IS NOT NULL)),
  CHECK ((kind = 'url') = (canonical_url IS NOT NULL)),
  CHECK ((kind = 'markdown') = (doc_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS item_resource (
  item_id     TEXT NOT NULL REFERENCES item (id),
  resource_id TEXT NOT NULL REFERENCES resource (id),
  PRIMARY KEY (item_id, resource_id)
);

CREATE INDEX IF NOT EXISTS idx_resource_kind ON resource (kind);
CREATE INDEX IF NOT EXISTS idx_item_resource_resource ON item_resource (resource_id);
