import assert from "node:assert/strict";
import { brotliCompressSync, gzipSync } from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputRoot = path.join(projectRoot, "dist");
const budgetPath = path.join(projectRoot, "performance-budget.json");
const reportOnly = process.argv[2] === "--report";
const budget = reportOnly ? null : JSON.parse(fs.readFileSync(budgetPath, "utf8"));
if (!reportOnly) assert.equal(budget.status, "frozen", "performance budget must be based on the checked-in baseline report");

function filesIn(directory, relative = "") {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const child = path.join(relative, entry.name);
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return filesIn(absolute, child);
    assert.ok(entry.isFile(), `unsupported artifact entry: ${child}`);
    return [child.split(path.sep).join("/")];
  }).sort();
}

function compressionSizes(buffer) {
  return {
    rawBytes: buffer.byteLength,
    gzipBytes: gzipSync(buffer, { level: 9 }).byteLength,
    brotliBytes: brotliCompressSync(buffer).byteLength,
  };
}

const artifactFiles = filesIn(outputRoot);
const html = fs.readFileSync(path.join(outputRoot, "index.html"), "utf8");
const references = new Set();
for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
  const reference = match[1];
  if (!reference || /^(?:https?:|data:|\/\/)/i.test(reference)) continue;
  references.add(decodeURIComponent(reference.split(/[?#]/, 1)[0]).replace(/^\//, ""));
}
const initialFiles = [...references].filter(file => artifactFiles.includes(file));
assert.ok(initialFiles.some(file => /\.js$/i.test(file)), "index.html must load a JavaScript entry");

const initial = { html: compressionSizes(Buffer.from(html)), javascript: { rawBytes: 0, gzipBytes: 0, brotliBytes: 0 }, css: { rawBytes: 0, gzipBytes: 0, brotliBytes: 0 } };
for (const file of initialFiles) {
  const sizes = compressionSizes(fs.readFileSync(path.join(outputRoot, file)));
  const target = /\.css$/i.test(file) ? initial.css : /\.js$/i.test(file) ? initial.javascript : null;
  if (target) {
    target.rawBytes += sizes.rawBytes;
    target.gzipBytes += sizes.gzipBytes;
    target.brotliBytes += sizes.brotliBytes;
  }
}

const entryScripts = new Set(initialFiles.filter(file => /\.js$/i.test(file)));
const asyncScripts = artifactFiles.filter(file => /\.js$/i.test(file) && !entryScripts.has(file));
const largestAsyncChunk = asyncScripts.reduce((largest, file) => {
  const sizes = compressionSizes(fs.readFileSync(path.join(outputRoot, file)));
  return {
    rawBytes: Math.max(largest.rawBytes, sizes.rawBytes),
    gzipBytes: Math.max(largest.gzipBytes, sizes.gzipBytes),
    brotliBytes: Math.max(largest.brotliBytes, sizes.brotliBytes),
  };
}, { rawBytes: 0, gzipBytes: 0, brotliBytes: 0 });
const totalOutputBytes = artifactFiles.reduce((sum, file) => sum + fs.statSync(path.join(outputRoot, file)).size, 0);

const actual = {
  initialHtmlRawBytes: initial.html.rawBytes,
  initialHtmlGzipBytes: initial.html.gzipBytes,
  initialHtmlBrotliBytes: initial.html.brotliBytes,
  initialJavaScriptRawBytes: initial.javascript.rawBytes,
  initialJavaScriptGzipBytes: initial.javascript.gzipBytes,
  initialJavaScriptBrotliBytes: initial.javascript.brotliBytes,
  initialCssRawBytes: initial.css.rawBytes,
  initialCssGzipBytes: initial.css.gzipBytes,
  initialCssBrotliBytes: initial.css.brotliBytes,
  largestAsyncChunkRawBytes: largestAsyncChunk.rawBytes,
  largestAsyncChunkGzipBytes: largestAsyncChunk.gzipBytes,
  largestAsyncChunkBrotliBytes: largestAsyncChunk.brotliBytes,
  totalOutputBytes,
};

if (budget) {
  for (const [metric, maximum] of Object.entries(budget.artifact)) {
    assert.ok(Number.isInteger(maximum) && maximum >= 0, `budget.artifact.${metric} must be a frozen non-negative integer`);
    assert.ok(actual[metric] <= maximum, `${metric} ${actual[metric]} exceeds frozen budget ${maximum}`);
  }
}

process.stdout.write(`${JSON.stringify({ actual, budgets: budget?.artifact || null, initial, asyncScripts }, null, 2)}\n`);
