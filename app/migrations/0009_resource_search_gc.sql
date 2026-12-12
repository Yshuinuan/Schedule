-- ============================================================================
-- 0009_resource_search_gc.sql · 阶段 4 波 3+4 资源检索与副本回收（作者 P1o，2026-12-13）
--
-- resource_search：FTS5 虚表（unicode61）。中文不会被 unicode61 自动切分，
--   因此应用层先把文本切成「CJK 二元组 / 单字 / 拉丁词」后以空格连接写入；
--   查询串用同一套切分再 MATCH，保证写入与查询口径一致。
-- index_state：已索引资源的版本指纹（文件=sha256，markdown=document.version，
--   url=名称+规范化网址），用于增量刷新、避免重复索引。
-- file_gc：磁盘副本回收队列（后台启动步骤清理；删除 resource 时只入队，不立即删文件）。
--
-- 本迁移不改 0001–0008；FTS5 在应用启动/测试前会做可用性探测，不可用直接报错不降级。
-- ============================================================================

CREATE VIRTUAL TABLE IF NOT EXISTS resource_search USING fts5(
  resource_id UNINDEXED,
  name_norm,
  content,
  tokenize = 'unicode61'
);

CREATE TABLE IF NOT EXISTS index_state (
  resource_id        TEXT PRIMARY KEY NOT NULL,
  indexed_at         TEXT NOT NULL,
  source_fingerprint TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS file_gc (
  storage_key TEXT PRIMARY KEY NOT NULL,
  queued_at   TEXT NOT NULL,
  last_error  TEXT
);
