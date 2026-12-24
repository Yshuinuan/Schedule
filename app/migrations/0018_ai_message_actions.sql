-- AI 消息的系统事实标记（actions）：
--   'plan'  = 这一轮生成了待确认计划（用户确认后才会执行写操作）
--   'query' = 这一轮只调用了查询工具，未生成计划（未修改任何数据）
--   'none'  = 这一轮只回复了文字，未调用任何工具（未修改任何数据）
-- 旧行为 ''（未知）；读侧对 '' 只按「有计划→plan，否则未知不显示标记」处理，不改写旧数据。
-- 本迁移不改 0001–0017。
ALTER TABLE ai_message ADD COLUMN actions TEXT NOT NULL DEFAULT '';
