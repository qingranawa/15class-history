import assert from "node:assert/strict";
import test from "node:test";
import {
  accountReturnPath,
  publicOAuthCanonicalManagement,
} from "../src/features/account/return-url.ts";

const current = "https://history.example.test/login";

test("allows canonical account return paths and preserves query and hash", () => {
  for (const path of [
    "/account",
    "/guide",
    "/contribute",
    "/joinus",
    "/principle",
    "/submit",
  ]) {
    const destination = `${path}?source=old&tag=%E6%8C%87%E5%8D%97#section`;
    assert.equal(accountReturnPath(destination, current), destination);
  }
});

test("preserves established old return links during the route migration", () => {
  assert.equal(
    accountReturnPath("/history/account.html?source=old#profile", current),
    "/account?source=old#profile",
  );
  assert.equal(
    accountReturnPath("/history/index.html?view=waishi#reading", current),
    "/history/index.html?view=waishi#reading",
  );
});

test("retains only the own editorial mode after site sign-in", () => {
  for (const path of [
    "/editorial",
    "/editorial.html",
    "/history/editorial.html",
  ]) {
    const own = path + "?tab=biography&own=1#section";
    assert.equal(accountReturnPath(own, current), own);
    for (const query of [
      "",
      "?embedded=1",
      "?own=1&embedded=1",
      "?own=1&own=1",
      "?own=%221%22",
    ]) {
      assert.equal(accountReturnPath(path + query, current), "/");
    }
  }
});

test("keeps sign-in returns limited to explicit application pages", () => {
  for (const path of [
    "https://other.example.test/guide",
    "/api/auth/me",
    "/admin",
    "/login",
    "/history/login.html",
    "/unknown",
    "/guide/child",
  ]) {
    assert.equal(accountReturnPath(path, current), "/");
  }
});

test("returns to only a validated opaque Agent authorization request", () => {
  const value = "/authorize-agent?request=" + "a".repeat(64);
  assert.equal(accountReturnPath(value, current), value);
  for (const target of [
    value + "&next=https://evil.invalid",
    value + "#token",
    value + "&request=" + "b".repeat(64),
    "/authorize-agent?request=wrong",
    "https://other.example.test" + value,
  ])
    assert.equal(accountReturnPath(target, current), "/");
});

test("alternate production origin directs the user to canonical account without credentials", () => {
  assert.equal(
    publicOAuthCanonicalManagement("history.qing-ran.cn"),
    "https://history.qingran.vip/account",
  );
  for (const host of [
    "history.qingran.vip",
    "localhost",
    "history.qing-ran.cn.evil.invalid",
  ])
    assert.equal(publicOAuthCanonicalManagement(host), null);
});

test("recruitment center login returns remain same-origin and never retain detail credentials", () => {
  const id = "APP-12345678-1234-4234-8234-123456789012";
  assert.equal(
    accountReturnPath("/joinus/apply?position=collector", current),
    "/joinus/apply?position=collector",
  );
  assert.equal(
    accountReturnPath("/joinus/apply?view=mine", current),
    "/joinus/apply?view=mine",
  );
  assert.equal(
    accountReturnPath("/joinus/apply/" + id + "?token=secret#private", current),
    "/joinus/apply/" + id,
  );
  assert.equal(accountReturnPath("/joinus/apply/unknown", current), "/");
});
