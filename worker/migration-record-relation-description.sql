-- 保留既有关联及修订号，为关联补充说明。
ALTER TABLE record_relations ADD COLUMN description TEXT NOT NULL DEFAULT '';
