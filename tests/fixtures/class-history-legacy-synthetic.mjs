// 完全合成，不从旧史事、真实名单或生产数据库提取。
export const syntheticCharacters = ["合成人物甲（虚构）", "合成人物乙（虚构）"];

const cases = [
  { date: "2000-01-01", content: "虚构测试正文\n第二段。", persons: [0] },
  { date: "", content: "", notes: "", honorific: "" },
  { date: "", content: null, notes: null, honorific: null },
  {
    date: "无效旧日期",
    content: "旧日期字段保持原样，不等于新 API 接受此格式。",
  },
  { grade: "外史", date: "2000-02-29", persons: [0, 1] },
  { grade: "戏史", date: "2000-02-29", persons: [1] },
  { status: "draft", content: "合成未公开草稿。" },
  { status: "pending_review", content: "合成待审核稿。" },
  { status: "rejected", content: "合成驳回稿。" },
  { content: "合成正文含字形𠮷与换行\n".repeat(1200) },
  { content: "合成 Unicode 🧪 和引号“测试”。", notes: "模拟备注 A" },
  { honorific: "模拟史评。", notes: "" },
  { grade: "八下", persons: [1, 0] },
  { content: "0", notes: "0", honorific: "0" },
  { date: "2000-12-31", persons: [1], status: "approved" },
  { date: "", grade: "外史", status: "pending_review" },
];

export const syntheticLegacyRecords = cases.map((item, index) => ({
  title: `合成史事夹具 ${index + 1}`,
  grade: "七上",
  content: "仅用于迁移测试的虚构正文。",
  honorific: "",
  notes: "",
  date: "2000-03-01",
  status: "approved",
  persons: [],
  ...item,
}));
