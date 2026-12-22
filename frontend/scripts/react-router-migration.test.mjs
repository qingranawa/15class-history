import assert from "node:assert/strict";
import test from "node:test";
import {
  editorialEntryMode,
  getAppRouteRedirect,
} from "../src/app/legacy-routing.ts";
import { selectLegacyTokenKey } from "../src/session/browser-credentials.ts";
import {
  createRouteSearch,
  parseRouteSearch,
} from "../src/app/route-search.ts";

test("historic deep links preserve the raw query and fragment", () => {
  for (const [source, destination] of [
    ["index", "/"],
    ["login", "/login"],
    ["account", "/account"],
    ["submit", "/submit"],
    ["guide", "/guide"],
    ["joinus", "/joinus"],
    ["contribute", "/contribute"],
    ["admin", "/admin"],
  ]) {
    for (const prefix of ["/", "/history/"]) {
      assert.equal(
        getAppRouteRedirect(prefix + source + ".html", "?x=%2B&x=2", "#spot"),
        destination + "?x=%2B&x=2#spot",
      );
    }
  }
  assert.equal(
    getAppRouteRedirect("/history/", "?view=waishi", "#spot"),
    "/?view=waishi#spot",
  );
  assert.equal(
    getAppRouteRedirect("/history/disclaimer.html", "", ""),
    "/principle",
  );
  for (const path of [
    "/login",
    "/account",
    "/admin",
    "/submit",
    "/guide",
    "/joinus",
    "/contribute",
    "/principle",
  ]) {
    assert.equal(
      getAppRouteRedirect(path + "/", "?source=test", "#spot"),
      path + "?source=test#spot",
    );
  }
});

test("legacy and canonical editorial data scopes require exact native URL state", () => {
  for (const path of [
    "/editorial",
    "/editorial.html",
    "/history/editorial.html",
  ]) {
    assert.equal(editorialEntryMode(path, "?embedded=1"), "embedded");
    assert.equal(selectLegacyTokenKey(path, "?embedded=1"), "admin_token");
    assert.equal(editorialEntryMode(path, "?own=1"), "own");
    assert.equal(selectLegacyTokenKey(path, "?own=1"), "site_token");
    for (const query of [
      "",
      "?embedded=%221%22",
      "?embedded=1&embedded=1&own=1",
      "?own=1&own=1",
    ]) {
      assert.equal(editorialEntryMode(path, query), null);
      assert.equal(selectLegacyTokenKey(path, query), "site_token");
      assert.equal(getAppRouteRedirect(path, query, ""), "/");
    }
  }
  assert.equal(
    getAppRouteRedirect(
      "/history/editorial.html",
      "?embedded=1&tab=review",
      "#work",
    ),
    "/editorial?embedded=1&tab=review#work",
  );
  for (const path of [
    "/history/editorial",
    "/editorial/",
    "/%65ditorial",
    "/nested/editorial.html",
  ]) {
    assert.equal(editorialEntryMode(path, "?embedded=1"), null);
    assert.equal(selectLegacyTokenKey(path, "?embedded=1"), "site_token");
    assert.equal(getAppRouteRedirect(path, "?embedded=1", ""), null);
  }
});

test("discontinued relations tab is normalized without losing unrelated URL state", () => {
  assert.equal(
    getAppRouteRedirect(
      "/history/admin.html",
      "?tab=relations&action=edit&next=1",
      "#section",
    ),
    "/admin?tab=drafts&next=1#section",
  );
  assert.equal(
    getAppRouteRedirect(
      "/editorial",
      "?embedded=1&tab=relations&action=edit&next=1",
      "#section",
    ),
    "/editorial?embedded=1&tab=drafts&next=1#section",
  );
});

test("legacy typed bookmark query preserves values, strings, arrays, and opaque keys", () => {
  const original = {
    view: "grade",
    grade: "八上",
    readingId: 4,
    readingRecord: "004",
    tab: "false",
    tags: ["甲", "乙"],
    filters: { own: true },
    missing: undefined,
  };
  assert.deepEqual(
    { ...parseRouteSearch(createRouteSearch(original)) },
    {
      view: "grade",
      grade: "八上",
      readingId: 4,
      readingRecord: "004",
      tab: "false",
      tags: ["甲", "乙"],
      filters: { own: true },
    },
  );
  assert.deepEqual(parseRouteSearch("?r=1&r=2")["r"], [1, 2]);
  assert.equal(parseRouteSearch("?__proto__=safe")["__proto__"], "safe");
});
