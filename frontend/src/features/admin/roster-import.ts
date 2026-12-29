export type RosterEntry = { examNo: string; legalName: string };
export type PreviewRow = RosterEntry & {
  line: number;
  error?: string | undefined;
};

const examNo = /^04242515(?:0[1-9]|[1-5][0-9]|60)$/;
export const rosterTemplate = "考号,姓名\r\n";

// Accept an Excel UTF-8 CSV export or the two-column tab-separated range copied
// from a spreadsheet. No workbook execution, formulas, macros or remote parsing.
export function previewRoster(source: string): {
  rows: PreviewRow[];
  error?: string;
} {
  const text = source.replace(/^\uFEFF/, "");
  if (!text.trim()) return { rows: [] };
  if (text.length > 32768) return { rows: [], error: "文件或文本过长。" };
  const delimiter = text.split(/\r?\n/, 1)[0]?.includes("\t") ? "\t" : ",";
  const records: { cells: string[]; line: number }[] = [];
  let cells: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  let line = 1,
    start = 1;
  function finishField() {
    cells.push(field);
    field = "";
    closed = false;
  }
  function finishRow() {
    finishField();
    if (cells.some((cell) => cell.trim())) records.push({ cells, line: start });
    cells = [];
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        field += ch;
        if (ch === "\n") line++;
      }
    } else if (ch === delimiter) finishField();
    else if (ch === "\n" || ch === "\r") {
      finishRow();
      if (ch === "\r" && text[i + 1] === "\n") i++;
      line++;
      start = line;
    } else if (ch === '"' && !field && !closed) quoted = true;
    else if (closed || ch === '"')
      return { rows: [], error: `第 ${line} 行引号格式不正确。` };
    else field += ch;
  }
  if (quoted) return { rows: [], error: `第 ${start} 行引号未结束。` };
  finishRow();
  const header = records.shift();
  const names = header?.cells.map((value) => value.trim());
  if (
    names?.length !== 2 ||
    !(
      ["考号", "examNo"].includes(names[0]!) &&
      ["姓名", "legalName"].includes(names[1]!)
    )
  )
    return { rows: [], error: "首行必须为两列：考号、姓名。可下载模板。" };
  if (records.length > 60)
    return { rows: [], error: "一次最多 60 条名册记录。" };
  const totals = new Map<string, number>();
  for (const { cells } of records) {
    const key = cells[0]?.trim() ?? "";
    totals.set(key, (totals.get(key) ?? 0) + 1);
  }
  const rows = records.map(({ cells, line }) => {
    const key = cells[0]?.trim() ?? "",
      name = cells[1]?.trim() ?? "";
    const error =
      cells.length !== 2
        ? "必须为两列"
        : !examNo.test(key)
          ? "考号格式不符合本班名册"
          : !name || name.length > 80 || /[\r\n\t]/.test(name)
            ? "姓名为必填项且不得换行，最多 80 字"
            : /^[=+\-@]/.test(name)
              ? "姓名不得使用表格公式"
              : (totals.get(key) ?? 0) > 1
                ? "考号在本次导入中重复"
                : undefined;
    return { examNo: key, legalName: name, line, error };
  });
  return { rows };
}

export function appendRosterEntry(source: string, entry: RosterEntry): string {
  const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
  const base = source.trim() ? source.trimEnd() : rosterTemplate.trimEnd();
  const delimiter = base.split(/\r?\n/, 1)[0]?.includes("\t") ? "\t" : ",";
  return base + "\n" + quote(entry.examNo) + delimiter + quote(entry.legalName);
}
