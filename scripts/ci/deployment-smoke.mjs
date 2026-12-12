#!/usr/bin/env node
import assert from "node:assert/strict";

const pagesUrl = process.env.PAGES_URL;
const apiUrl = process.env.API_URL;
const expectedVersion = process.env.EXPECTED_VERSION;
assert.ok(
  pagesUrl && apiUrl && expectedVersion,
  "PAGES_URL, API_URL, and EXPECTED_VERSION are required for read-only deployment validation",
);
const validateHttpUrl = (value) => {
  const url = new URL(value);
  assert.ok(
    ["http:", "https:"].includes(url.protocol),
    `unsupported scheme for ${value}`,
  );
  return url;
};
const pages = validateHttpUrl(pagesUrl);
const api = validateHttpUrl(apiUrl);
const get = async (url) => {
  const response = await fetch(url, {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(15000),
  });
  assert.ok(response.ok, `GET ${url} returned HTTP ${response.status}`);
  return response;
};

const pagesResponse = await get(new URL("/", pages));
const pagesVersionResponse = await get(new URL("/VERSION.txt", pages));
const pagesVersion = (await pagesVersionResponse.text()).trim();
assert.equal(
  pagesVersion,
  expectedVersion,
  `Pages version ${pagesVersion || "(empty)"} does not match ${expectedVersion}`,
);

const healthResponse = await get(new URL("/api/health", api));
const health = await healthResponse.json();
assert.equal(
  health.status,
  "ok",
  "Worker health response must report status=ok",
);
const apiVersion =
  health.version ||
  health.releaseVersion ||
  healthResponse.headers.get("x-release-version");
assert.equal(
  apiVersion,
  expectedVersion,
  "Worker health must expose the expected release version",
);
process.stdout.write(
  `Read-only deployment smoke passed: Pages ${pagesResponse.status}, API ${healthResponse.status}, version ${expectedVersion}. No write requests were sent.\n`,
);
