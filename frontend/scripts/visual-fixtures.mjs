// 仅供本地浏览器验收使用。此文件不会进入 Vite 生产产物。
const records = [
  [1, 'zhengshi', '开篇记', '八上', '2026-09-04'],
  [2, 'zhengshi', '秋日班会', '八上', '2026-10-12'],
  [3, 'waishi', '教室里的小事', '七下', '2026-03-18'],
  [4, 'xishi', '课间见闻', '七上', '2025-11-09'],
].map(([id, type, title, grade, date]) => ({ id, type, title, grade, date,
  status: 'approved', access_level: 0, related_character_ids: [1],
  content: '新学期的故事从这里开始。班级同学共同记录了这一天的见闻。', honorific: '',
}));
const people = [
  { id: 1, name: '林同学', nicknames: ['小林'], desc: '参与班级活动与史事整理。' },
  { id: 2, name: '陈同学', nicknames: [], desc: '记录班级日常。' },
  { id: 3, name: '周同学', nicknames: [], desc: '参与班级资料整理。' },
  { id: 4, name: '许同学', nicknames: [], desc: '参与班级活动。' },
];

export function visualResponse(path) {
  const url = new URL(path, 'http://localhost');
  if (url.pathname === '/api/records') return records.filter((row) => row.type === url.searchParams.get('type'));
  if (url.pathname === '/api/characters') return people;
  if (url.pathname === "/api/announcements/important") return { items: [] };
  if (url.pathname === '/api/config/public') return { defaultGrade: '八上' };
  if (url.pathname === '/api/timeline') return [{ id: 1, source_type: 'record', source_id: 1, event_date: '2026-09-04', summary: '新学期开始', display_order: 0, access_level: 0 }];
  if (['/api/topics', '/api/biographies', '/api/committee-history', '/api/commemorations/today'].includes(url.pathname)) return [];
  return undefined;
}
