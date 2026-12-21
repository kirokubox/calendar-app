import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsOriginOf, tabAction } from "../src/viewOrigin.js";

test("設定から戻る先は、開く直前の画面。設定の中から開き直しても変わらない", () => {
  assert.equal(settingsOriginOf("search", "calendar"), "search");
  assert.equal(settingsOriginOf("review", "calendar"), "review");
  assert.equal(settingsOriginOf("settings", "search"), "search");
  // 前に検索から開いていても、カレンダーから開けばカレンダーへ
  assert.equal(settingsOriginOf("calendar", "search"), "calendar");
});

test("確認や入力の画面が開いている間は、下部タブで裏の画面を動かさない", () => {
  assert.equal(tabAction("review", "search", true), "none");
  assert.equal(tabAction("review", "review", true), "none");
  assert.equal(tabAction("review", "search", false), "move");
  assert.equal(tabAction("review", "review", false), "reselect");
});
