import { deflateRawSync } from "node:zlib";

// Independent, synthetic OpenXML fixture. Deflated data and shared strings
// mirror actual Excel exports, rather than reusing the production writer.
export function syntheticRosterWorkbook(
  unsafe?: "formula" | "external" | "macro",
) {
  const rn = "http://schemas.openxmlformats.org/package/2006/relationships";
  const on =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const sn = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const files = {
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    "_rels/.rels": `<Relationships xmlns="${rn}"><Relationship Id="rId1" Type="${on}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${sn}" xmlns:r="${on}"><sheets><sheet name="合成测试" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${rn}"><Relationship Id="rId1" Type="${on}/worksheet" Target="worksheets/sheet1.xml"/>${unsafe === "external" ? '<Relationship Id="rId2" Type="' + on + '/externalLink" TargetMode="External" Target="https://invalid.example/spreadsheet.xlsx"/>' : ""}</Relationships>`,
    "xl/sharedStrings.xml": `<sst xmlns="${sn}"><si><t>考号</t></si><si><t>姓名</t></si><si><t>0424251501</t></si><si><t>合成甲</t></si><si><t>0424251502</t></si><si><t>合成乙</t></si></sst>`,
    ...(unsafe === "macro"
      ? { "xl/vbaProject.bin": "synthetic rejected macro-like attachment" }
      : {}),
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${sn}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s">${unsafe === "formula" ? "<f>1+1</f>" : ""}<v>3</v></c></row><row r="3"><c r="A3" t="s"><v>4</v></c><c r="B3" t="s"><v>5</v></c></row></sheetData></worksheet>`,
  };
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    for (let bit = 0; bit < 8; bit++)
      n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  let offset = 0;
  const body: Buffer[] = [],
    central: Buffer[] = [];
  for (const [name, text] of Object.entries(files)) {
    const path = Buffer.from(name),
      bytes = Buffer.from(text),
      compressed = deflateRawSync(bytes);
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
    crc = (crc ^ 0xffffffff) >>> 0;
    const file = Buffer.alloc(30);
    file.writeUInt32LE(0x04034b50);
    file.writeUInt16LE(20, 4);
    file.writeUInt16LE(8, 8);
    file.writeUInt32LE(crc, 14);
    file.writeUInt32LE(compressed.length, 18);
    file.writeUInt32LE(bytes.length, 22);
    file.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(compressed.length, 20);
    entry.writeUInt32LE(bytes.length, 24);
    entry.writeUInt16LE(path.length, 28);
    entry.writeUInt32LE(offset, 42);
    body.push(file, path, compressed);
    central.push(entry, path);
    offset += file.length + path.length + compressed.length;
  }
  const directory = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, directory, end]);
}
