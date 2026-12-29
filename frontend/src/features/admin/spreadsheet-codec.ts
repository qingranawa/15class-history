// Deliberately narrow OpenXML spreadsheet reader: one worksheet, bounded ZIP
// expansion, plain text only. Never evaluate formulas, macros, links or scripts.
const MAX_FILE = 512 * 1024;
const MAX_ENTRY = 512 * 1024;
const MAX_TOTAL = 2 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const fail = () => {
  throw new Error("无效或不支持的 Excel 工作簿，请使用单工作表空白模板。");
};
const crc32 = (data: Uint8Array) => {
  let crc = -1;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
};
async function inflate(bytes: Uint8Array<ArrayBuffer>, limit: number) {
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const result = new Uint8Array(limit);
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (size + next.value.byteLength > limit) {
        await reader.cancel();
        return fail();
      }
      result.set(next.value, size);
      size += next.value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (size !== limit) return fail();
  return result;
}
async function unzip(buffer: ArrayBuffer) {
  if (buffer.byteLength < 22 || buffer.byteLength > MAX_FILE) return fail();
  const bytes = new Uint8Array(buffer),
    view = new DataView(buffer);
  const u16 = (i: number) => view.getUint16(i, true),
    u32 = (i: number) => view.getUint32(i, true);
  let end = bytes.length - 22;
  while (
    end >= Math.max(0, bytes.length - 65557) &&
    (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)
  )
    end--;
  if (end < 0 || u32(end) !== 0x06054b50 || u16(end + 4) || u16(end + 6))
    return fail();
  const count = u16(end + 10),
    centralSize = u32(end + 12),
    start = u32(end + 16);
  if (
    count < 5 ||
    count > 32 ||
    count !== u16(end + 8) ||
    start + centralSize !== end
  )
    return fail();
  let at = start,
    total = 0;
  const files = new Map<string, Uint8Array>();
  const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) return fail();
    const flags = u16(at + 8),
      method = u16(at + 10),
      checksum = u32(at + 16),
      packed = u32(at + 20),
      size = u32(at + 24);
    const nameLen = u16(at + 28),
      extra = u16(at + 30),
      comment = u16(at + 32),
      local = u32(at + 42);
    if (
      at + 46 + nameLen + extra + comment > end ||
      flags & ~0x080e ||
      ![0, 8].includes(method) ||
      packed > MAX_FILE ||
      size > MAX_ENTRY ||
      (total += size) > MAX_TOTAL ||
      local + 30 > start ||
      u32(local) !== 0x04034b50
    )
      return fail();
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    if (
      !/^[a-zA-Z0-9_./\[\]-]+$/.test(name) ||
      name.startsWith("/") ||
      name.includes("..") ||
      files.has(name) ||
      /vba|externalLinks|embeddings|activeX|connections/i.test(name)
    )
      return fail();
    const localNameLen = u16(local + 26),
      dataAt = local + 30 + localNameLen + u16(local + 28);
    if (
      dataAt + packed > start ||
      u16(local + 6) !== flags ||
      u16(local + 8) !== method ||
      decoder.decode(bytes.subarray(local + 30, local + 30 + localNameLen)) !==
        name ||
      ranges.some(([a, b]) => local < b && dataAt + packed > a)
    )
      return fail();
    ranges.push([local, dataAt + packed]);
    const compressed = bytes.slice(dataAt, dataAt + packed);
    const content = method === 0 ? compressed : await inflate(compressed, size);
    if (content.length !== size || crc32(content) !== checksum) return fail();
    files.set(name, content);
    at += 46 + nameLen + extra + comment;
  }
  if (at !== end) return fail();
  return files;
}
function xml(bytes: Uint8Array | undefined) {
  if (!bytes) return fail();
  const text = decoder.decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return fail();
  const parsed = new DOMParser().parseFromString(text, "application/xml");
  if (parsed.getElementsByTagName("parsererror").length) return fail();
  return parsed;
}
const elements = (root: Document | Element, name: string) =>
  Array.from(root.getElementsByTagNameNS("*", name));
const stringValue = (node: Element) =>
  elements(node, "t")
    .map((item) => item.textContent ?? "")
    .join("");
export async function readRosterWorkbook(buffer: ArrayBuffer): Promise<string> {
  const files = await unzip(buffer);
  const contentTypes = decoder.decode(files.get("[Content_Types].xml"));
  if (
    !contentTypes.includes("spreadsheetml.sheet.main+xml") ||
    /macroEnabled|vbaProject/i.test(contentTypes)
  )
    return fail();
  for (const [name, content] of files)
    if (name.endsWith(".rels")) {
      for (const relation of elements(xml(content), "Relationship")) {
        const target = relation.getAttribute("Target") ?? "";
        if (
          relation.getAttribute("TargetMode")?.toLowerCase() === "external" ||
          /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target.trim())
        )
          return fail();
      }
    }
  const workbook = xml(files.get("xl/workbook.xml")),
    sheets = elements(workbook, "sheet");
  if (sheets.length !== 1) return fail();
  const relationId = sheets[0]!.getAttributeNS(
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "id",
  );
  const relationship = elements(
    xml(files.get("xl/_rels/workbook.xml.rels")),
    "Relationship",
  ).find((rel) => rel.getAttribute("Id") === relationId);
  const target = relationship?.getAttribute("Target");
  if (
    !target ||
    !relationship?.getAttribute("Type")?.endsWith("/worksheet") ||
    !/^(?:\/xl\/)?worksheets\/sheet[1-9]\d{0,3}\.xml$/.test(target)
  )
    return fail();
  const sheet = xml(
    files.get(target.startsWith("/xl/") ? target.slice(1) : "xl/" + target),
  );
  if (
    elements(sheet, "f").length ||
    elements(sheet, "hyperlink").length ||
    elements(sheet, "oleObject").length
  )
    return fail();
  const shared = files.has("xl/sharedStrings.xml")
    ? elements(xml(files.get("xl/sharedStrings.xml")), "si").map(stringValue)
    : [];
  if (shared.length > 512) return fail();
  const rows = elements(sheet, "row"),
    result: string[][] = [];
  let prior = 0;
  for (const row of rows) {
    const nr = Number(row.getAttribute("r"));
    if (!Number.isInteger(nr) || nr <= prior || nr > 61) return fail();
    prior = nr;
    const values = ["", ""],
      seen = new Set<number>();
    for (const cell of elements(row, "c")) {
      const m = /^([AB])([1-9][0-9]*)$/.exec(cell.getAttribute("r") ?? "");
      const blank = !elements(cell, "v").length && !elements(cell, "is").length;
      if (!m) {
        if (blank) continue;
        return fail();
      }
      const i = m[1] === "A" ? 0 : 1;
      if (Number(m[2]) !== nr || seen.has(i)) return fail();
      seen.add(i);
      const type = cell.getAttribute("t") ?? "n",
        raw = elements(cell, "v")[0]?.textContent ?? "";
      if (type === "s") {
        if (!/^\d+$/.test(raw) || Number(raw) >= shared.length) return fail();
        values[i] = shared[Number(raw)]!;
      } else if (type === "inlineStr") values[i] = stringValue(cell);
      else if (type === "str" || type === "n") values[i] = raw;
      else return fail();
    }
    result.push(values);
  }
  return result
    .map((row) =>
      row.map((value) => '"' + value.replaceAll('"', '""') + '"').join(","),
    )
    .join("\n");
}
const xmlStart = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const mainNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const relNs = "http://schemas.openxmlformats.org/package/2006/relationships";
const officeRel =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const templateFiles: Record<string, string> = {
  "[Content_Types].xml":
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
  "_rels/.rels": `<Relationships xmlns="${relNs}"><Relationship Id="rId1" Type="${officeRel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  "xl/workbook.xml": `<workbook xmlns="${mainNs}" xmlns:r="${officeRel}"><sheets><sheet name="名册" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${relNs}"><Relationship Id="rId1" Type="${officeRel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${officeRel}/styles" Target="styles.xml"/></Relationships>`,
  "xl/styles.xml": `<styleSheet xmlns="${mainNs}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  "xl/worksheets/sheet1.xml": `<worksheet xmlns="${mainNs}"><cols><col min="1" max="1" style="1"/></cols><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>考号</t></is></c><c r="B1" t="inlineStr"><is><t>姓名</t></is></c></row></sheetData></worksheet>`,
};
export function rosterWorkbookTemplate(): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array<ArrayBuffer>[] = [],
    directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0,
    directorySize = 0;
  const header = (size: number) => {
    const data = new Uint8Array(size);
    return { data, view: new DataView(data.buffer) };
  };
  for (const [path, text] of Object.entries(templateFiles)) {
    const name = encoder.encode(path),
      content = encoder.encode(xmlStart + text),
      crc = crc32(content);
    const local = header(30);
    local.view.setUint32(0, 0x04034b50, true);
    local.view.setUint16(4, 20, true);
    local.view.setUint32(14, crc, true);
    local.view.setUint32(18, content.length, true);
    local.view.setUint32(22, content.length, true);
    local.view.setUint16(26, name.length, true);
    chunks.push(local.data, name, content);
    const central = header(46);
    central.view.setUint32(0, 0x02014b50, true);
    central.view.setUint16(4, 20, true);
    central.view.setUint16(6, 20, true);
    central.view.setUint32(16, crc, true);
    central.view.setUint32(20, content.length, true);
    central.view.setUint32(24, content.length, true);
    central.view.setUint16(28, name.length, true);
    central.view.setUint32(42, offset, true);
    directory.push(central.data, name);
    directorySize += 46 + name.length;
    offset += 30 + name.length + content.length;
  }
  const end = header(22);
  end.view.setUint32(0, 0x06054b50, true);
  end.view.setUint16(8, Object.keys(templateFiles).length, true);
  end.view.setUint16(10, Object.keys(templateFiles).length, true);
  end.view.setUint32(12, directorySize, true);
  end.view.setUint32(16, offset, true);
  const result = new Uint8Array(offset + directorySize + 22);
  let at = 0;
  for (const chunk of [...chunks, ...directory, end.data]) {
    result.set(chunk, at);
    at += chunk.length;
  }
  return result;
}
