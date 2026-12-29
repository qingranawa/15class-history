
-- Project-owner-specified initial category names; never overwrite existing names, IDs, status or revisions.
INSERT OR IGNORE INTO publication_categories (id,kind,name,active,revision,last_mutation) VALUES
  ('CAT-67c5441d-62be-56b8-ac2a-2105fc95009f','announcement','委员会公告',1,1,'initial-categories-v1'),
  ('CAT-04d84fbf-8946-53f1-ab03-3b52ebc0c2b4','announcement','编纂公告',1,1,'initial-categories-v1'),
  ('CAT-a93702e5-b281-5c20-8730-31ceeaf54a16','announcement','人事公告',1,1,'initial-categories-v1'),
  ('CAT-b5e65d4a-68f3-55f0-936a-002a677bbfb2','announcement','制度公告',1,1,'initial-categories-v1'),
  ('CAT-94112aba-0aa5-561b-a220-3f12ea11723f','announcement','权利保障公告',1,1,'initial-categories-v1'),
  ('CAT-4faadd9e-0e8f-52e0-bbb4-197ad3dcf3c2','announcement','系统公告',1,1,'initial-categories-v1'),
  ('CAT-1df44980-f8a4-5893-b7d5-70f3262c993e','announcement','通知与公示',1,1,'initial-categories-v1'),
  ('CAT-7bad91b9-c2f0-5251-b199-0a6b7477a133','announcement','其他公告',1,1,'initial-categories-v1'),
  ('CAT-8d4df6fb-8219-5d5a-91bd-88e8958113fa','document','委员会决议',1,1,'initial-categories-v1'),
  ('CAT-5d6046a4-52b3-5a86-9e58-9cc0bca677a9','document','委员会决定',1,1,'initial-categories-v1'),
  ('CAT-5de6689c-c142-5ba7-9965-bac659f743be','document','委员会通知',1,1,'initial-categories-v1'),
  ('CAT-fb00bacc-128f-5fc4-a045-7d8458a3117e','document','编纂工作文件',1,1,'initial-categories-v1'),
  ('CAT-f4d8f4c9-0888-5213-815e-2f5f9fd3b03b','document','制度及规范性文件',1,1,'initial-categories-v1'),
  ('CAT-ea590163-9a58-5ed0-8832-2e2be7c8851b','document','人事任免文件',1,1,'initial-categories-v1'),
  ('CAT-5f04644f-66b1-56d2-ae16-14a7a809b2a2','document','工作计划',1,1,'initial-categories-v1'),
  ('CAT-b5b12811-aa44-5743-885e-e92f479b92d1','document','工作报告',1,1,'initial-categories-v1'),
  ('CAT-fb9a03f4-088c-59ac-b0a5-4d35bbeb5145','document','审查报告',1,1,'initial-categories-v1'),
  ('CAT-9eb714e4-54b5-59ce-a03a-78ec235cddf1','document','专项工作文件',1,1,'initial-categories-v1'),
  ('CAT-ee5ddfbf-b0fd-5185-bce5-3cadfe32357e','document','会议纪要',1,1,'initial-categories-v1'),
  ('CAT-13853635-57bc-583a-a9d1-8c7227231dd8','document','其他正式文件',1,1,'initial-categories-v1');
