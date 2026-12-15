import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const baseline = JSON.parse(readFileSync(new URL("./phase4-business-alerts.baseline.json", import.meta.url), "utf8"));
const byteFields = ["raw", "gzip", "brotli"];
const isCounter = (value) => Number.isSafeInteger(value) && value >= 0;

function requireComparable(condition, reason) {
  if (!condition) throw new Error(reason);
}

function reportAlerts(path) {
  requireComparable(process.argv.length === 3, "usage: node scripts/report-phase4-business-alerts.mjs <surface-report.json>");
  const json = readFileSync(path);
  const report = JSON.parse(json.toString("utf8"));
  const source = baseline.measurement;
  const archived = createHash("sha256").update(json).digest("hex") === source.archivedReportSha256;
  requireComparable(report?.schemaVersion === source.reportSchemaVersion &&
    report.browser === source.browser && report.node === source.node &&
    report.viewport?.width === source.viewport.width && report.viewport?.height === source.viewport.height &&
    report.samplesPerScenario === source.coldSamplesPerScenario,
    "report schema, browser, Node, viewport or cold sample count differs from the baseline");
  requireComparable(report.fixtureSha256 === source.fixtureSha256 ||
    (archived && report.fixtureSha256 === undefined),
    "fixture SHA-256 differs or is missing from a non-archived report");

  const groups = new Map(Object.keys(baseline.scenes).map((name) => [name, new Map()]));
  requireComparable(Array.isArray(report.results) &&
    report.results.length === groups.size * source.coldSamplesPerScenario,
    "exactly seven complete scenario groups are required");
  for (const row of report.results) {
    const group = groups.get(row?.name);
    const bytes = row?.action?.totals?.js;
    const readyMs = row?.action?.runtime?.browserReadyMs;
    requireComparable(group && Number.isInteger(row.sample) && row.sample >= 1 &&
      row.sample <= source.coldSamplesPerScenario && !group.has(row.sample),
      "unexpected scene, sample number or duplicate sample");
    requireComparable(byteFields.every((key) => isCounter(bytes?.[key])) && isCounter(readyMs),
      "action-JS bytes or browser ready time missing or invalid");
    group.set(row.sample, { bytes, readyMs });
  }

  const scenes = {};
  let alertCount = 0;
  for (const [name, group] of groups) {
    requireComparable(group.size === source.coldSamplesPerScenario, "declared scene is missing samples");
    const rows = [...group.values()];
    const value = Object.fromEntries(byteFields.map((key) => [
      key, Math.max(...rows.map((row) => row.bytes[key])),
    ]));
    const times = rows.map((row) => row.readyMs).sort((a, b) => a - b);
    value.readyP75Ms = times[Math.ceil(times.length * 0.75) - 1];
    const warnAbove = baseline.scenes[name].warnAbove;
    const alerts = Object.entries(value).filter(([key, actual]) => actual > warnAbove[key])
      .map(([metric, actual]) => ({ metric, actual, warnAbove: warnAbove[metric] }));
    alertCount += alerts.length;
    scenes[name] = { samples: rows.length, value, warnAbove, alerts };
  }
  return { status: alertCount ? "alerts" : "within_alert_lines", alertCount, archived, scenes };
}

let output;
try {
  output = reportAlerts(process.argv[2]);
} catch (error) {
  output = { status: "not_comparable", reason: error.code ?? error.message };
}
// This diagnostic never sets an exit code and never replaces the frozen gate.
console.log(JSON.stringify({ mode: baseline.mode, baselineCommit: baseline.measurement.sourceCommit, ...output }, null, 2));
