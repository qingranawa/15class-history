import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";

const baseline = JSON.parse(readFileSync(new URL("./phase4-business-alerts.baseline.json", import.meta.url), "utf8"));
const byteFields = ["raw", "gzip", "brotli"];
const isCounter = (value) => Number.isSafeInteger(value) && value >= 0;

function requireComparable(condition, reason) {
  if (!condition) throw new Error(reason);
}

function reportAlerts(path) {
  requireComparable(
    process.argv.length === 3,
    "usage: node scripts/report-phase4-business-alerts.mjs <surface-report.json>",
  );
  const json = readFileSync(path);
  const report = JSON.parse(json.toString("utf8"));
  const source = baseline.measurement;
  const archived =
    createHash("sha256").update(json).digest("hex") ===
    source.archivedReportSha256;
  requireComparable(
    report?.schemaVersion === source.reportSchemaVersion &&
      report.browser === source.browser &&
      report.node === source.node &&
      report.viewport?.width === source.viewport.width &&
      report.viewport?.height === source.viewport.height &&
      report.samplesPerScenario === source.coldSamplesPerScenario,
    "report schema, browser, Node, viewport or cold sample count differs from the baseline",
  );
  // Accept exactly one additive representation of the same historical fixture.
  // Reconstruct the historical digest and validate the added reader projection,
  // instead of overwriting the original measurement or accepting arbitrary pins.
  const revision = source.compatibleFixtureRevisions.readerProjection;
  let equivalentReaderFixture = false;
  if (report.fixtureSha256 === revision.fixtureSha256) {
    const fixtureBytes = readFileSync(
      new URL("./phase4-surfaces.synthetic.json", import.meta.url),
    );
    const fixture = JSON.parse(fixtureBytes.toString("utf8"));
    const added = fixture.api[revision.addedRoute];
    delete fixture.api[revision.addedRoute];
    const historical = Buffer.from(JSON.stringify(fixture, null, 2) + "\n");
    const oldRecord = fixture.api["GET /api/records/1"].json;
    const oldVersions = fixture.api["GET /api/records/1/versions"].json;
    const fields = [
      "id",
      "title",
      "date",
      "grade",
      "type",
      "status",
      "access_level",
      "related_character_ids",
    ];
    const projection = {
      json: {
        record: Object.fromEntries(
          fields.map((field) => [field, oldRecord[field]]),
        ),
        versions: oldVersions,
      },
    };
    equivalentReaderFixture =
      createHash("sha256").update(fixtureBytes).digest("hex") ===
        revision.fixtureSha256 &&
      createHash("sha256").update(historical).digest("hex") ===
        source.fixtureSha256 &&
      isDeepStrictEqual(added, projection);
  }
  requireComparable(
    report.fixtureSha256 === source.fixtureSha256 ||
      equivalentReaderFixture ||
      (archived && report.fixtureSha256 === undefined),
    "fixture SHA-256 differs or is missing from a non-archived report",
  );

  const groups = new Map(
    Object.keys(baseline.scenes).map((name) => [name, new Map()]),
  );
  requireComparable(
    Array.isArray(report.results) &&
      report.results.length === groups.size * source.coldSamplesPerScenario,
    "exactly seven complete scenario groups are required",
  );
  for (const row of report.results) {
    const group = groups.get(row?.name);
    const bytes = row?.action?.totals?.js;
    const readyMs = row?.action?.runtime?.browserReadyMs;
    requireComparable(
      group &&
        Number.isInteger(row.sample) &&
        row.sample >= 1 &&
        row.sample <= source.coldSamplesPerScenario &&
        !group.has(row.sample),
      "unexpected scene, sample number or duplicate sample",
    );
    requireComparable(
      byteFields.every((key) => isCounter(bytes?.[key])) && isCounter(readyMs),
      "action-JS bytes or browser ready time missing or invalid",
    );
    group.set(row.sample, { bytes, readyMs });
  }

  const scenes = {};
  let alertCount = 0;
  for (const [name, group] of groups) {
    requireComparable(
      group.size === source.coldSamplesPerScenario,
      "declared scene is missing samples",
    );
    const rows = [...group.values()];
    const value = Object.fromEntries(
      byteFields.map((key) => [
        key,
        Math.max(...rows.map((row) => row.bytes[key])),
      ]),
    );
    const times = rows.map((row) => row.readyMs).sort((a, b) => a - b);
    value.readyP75Ms = times[Math.ceil(times.length * 0.75) - 1];
    const warnAbove = baseline.scenes[name].warnAbove;
    const alerts = Object.entries(value)
      .filter(([key, actual]) => actual > warnAbove[key])
      .map(([metric, actual]) => ({
        metric,
        actual,
        warnAbove: warnAbove[metric],
      }));
    alertCount += alerts.length;
    scenes[name] = { samples: rows.length, value, warnAbove, alerts };
  }
  return {
    status: alertCount ? "alerts" : "within_alert_lines",
    alertCount,
    archived,
    fixtureRevision: equivalentReaderFixture
      ? "readerProjection"
      : "historical",
    scenes,
  };
}

let output;
try {
  output = reportAlerts(process.argv[2]);
} catch (error) {
  output = { status: "not_comparable", reason: error.code ?? error.message };
}
// This diagnostic never sets an exit code and never replaces the frozen gate.
console.log(JSON.stringify({ mode: baseline.mode, baselineCommit: baseline.measurement.sourceCommit, ...output }, null, 2));
