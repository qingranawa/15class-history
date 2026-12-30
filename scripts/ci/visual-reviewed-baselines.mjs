import assert from "node:assert/strict";

// Preserve the reviewed migration baseline for every unrelated page.
// The explicit revisions are the separately authorized content refresh,
// administration redesign, account connection-management review, and the
// reviewed home volume-cover design and independent information-page updates.
export const historicalBaseline = "1e683f8115e61322626e9aa77bf2064f31d35244";
export const reviewedBaselines = Object.freeze({
  // PR #87 authorized editorial contents controls; home-only Chromium evidence
  // run 52754904630 / artifact 18243452088; exact candidate source tree.
  home: "165319916650b48151e9266d3c42bce931a7590d",
  guide: "f4df58eaa7f9bef4b29d32650a194d26d7a7639b",
  contribute: "f4df58eaa7f9bef4b29d32650a194d26d7a7639b",
  // Independently reviewed deployed PR #76 main; authorized joinus-only calibration.
  joinus: "e9cc5e60ef061cb935e41eb4975a189d4dfb86f7",
  // PR #88 selected editorial account entry; approved login-only Chromium evidence
  // run 52741338484 / artifact 18237131902; exact candidate source tree.
  login: "2b0934fc253246c49fcd7f8cfce9b345a646f336",
  // Deployed ticket/notice redesign in PRs #75–#76; account-only calibration.
  account: "e9cc5e60ef061cb935e41eb4975a189d4dfb86f7",
  // Reviewed grouped public footer: 320px light/dark changes are footer-only.
  submit: "79e9a62c2c761522ca4a9a3877b4995963a27676",
  admin: "87613ad3a3560213bf2ab974abf8c421f254baa6",
  editorial: historicalBaseline,
  // Reviewed return-home entry and responsive PDF toolbar; document unchanged.
  principle: "f4df58eaa7f9bef4b29d32650a194d26d7a7639b",
});

export function visualPages(raw = "all") {
  const selected = [
    ...new Set(
      raw
        .split(",")
        .map((page) => page.trim())
        .filter(Boolean)
        .map((page) => (page === "disclaimer" ? "principle" : page)),
    ),
  ];
  const pages =
    selected.length === 1 && selected[0] === "all"
      ? Object.keys(reviewedBaselines)
      : selected;
  assert.ok(
    pages.length &&
      pages.every((page) => Object.hasOwn(reviewedBaselines, page)),
    "invalid VISUAL_PAGES",
  );
  return pages;
}

export function localOrigin(value, label) {
  const url = new URL(value ?? "invalid:");
  assert.equal(url.protocol, "http:", `${label} must use local HTTP`);
  assert.ok(
    ["127.0.0.1", "[::1]"].includes(url.hostname) && url.port,
    `${label} must be an explicit loopback socket`,
  );
  assert.equal(
    url.pathname + url.search + url.hash + url.username + url.password,
    "/",
  );
  return url.origin;
}

export function baselineOrigins(pages, raw) {
  const origins = JSON.parse(raw ?? "null");
  assert.ok(origins && typeof origins === "object" && !Array.isArray(origins));
  const required = [
    ...new Set(pages.map((name) => reviewedBaselines[name])),
  ].sort();
  assert.deepEqual(
    Object.keys(origins).sort(),
    required,
    "exact reviewed baseline origins required",
  );
  return Object.fromEntries(
    required.map((commit) => [commit, localOrigin(origins[commit], commit)]),
  );
}

export function verifyBaselineProvenance(approval, commit) {
  assert.ok(Object.values(reviewedBaselines).includes(commit));
  const lines = approval.split(/\r?\n/);
  assert.deepEqual(
    lines.filter((line) => line.startsWith("source-commit=")),
    ["source-commit=" + commit],
  );
  assert.deepEqual(
    lines.filter((line) => line.startsWith("production-approval=")),
    ["production-approval=not-granted"],
  );
}

// A nested npm script must not resolve the checkout's workspace or package.
export function isolatedArchiveNpmEnv(env) {
  const inheritedLocation =
    /^(?:npm_config_(?:local_prefix|prefix|workspace|workspaces|include_workspace_root)|npm_package_json|init_cwd)$/i;
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !inheritedLocation.test(name)),
  );
}
