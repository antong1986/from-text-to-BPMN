import test from "node:test";
import assert from "node:assert/strict";
import { isAdminRoutePath } from "../src/utils/adminRoute.ts";

test("matches direct admin paths with or without a trailing slash", () => {
  assert.equal(isAdminRoutePath("/admin-panel"), true);
  assert.equal(isAdminRoutePath("/admin-panel/"), true);
  assert.equal(isAdminRoutePath("/admin"), true);
  assert.equal(isAdminRoutePath("/admin/"), true);
});

test("does not treat unrelated routes as admin routes", () => {
  assert.equal(isAdminRoutePath("/"), false);
  assert.equal(isAdminRoutePath("/admin-panel/child"), false);
});
