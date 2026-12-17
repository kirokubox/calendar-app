import assert from "node:assert/strict";
import test from "node:test";
import { defaultSettings } from "../src/constants.js";
import { diffBars } from "../src/diffBars.js";
import { eventDefaults, migrateSettings } from "../src/migrate.js";
import { buildDiffRows, computeReview } from "../src/reviewLogic.js";
import {
  addSubcategory, deleteSubcategory, moveSubcategory, renameSubcategory, subcategoryNameError, subcategoryNamesOf, subcategoryRows,
} from "../src/subcategoryLogic.js";
import type { CalendarEvent, RecurrenceRule } from "../src/types.js";

const T = "2026-12-01T00:00:00.000Z";
const S = "2026-12-08T00:00:00.000Z";
function ev(id: string, colorId: string | null, subcategory: string | null, start = "2026-12-01T09:00", end = "2026-12-01T10:00"): CalendarEvent {
  return { id, title: "架空", start, end, allDay: false, colorId, kind: "actual", createdAt: T, updatedAt: T, ...eventDefaults(), subcategory, source: "app", googleEventId: null, importedAt: null } as CalendarEvent;
}
function rule(id: string, colorId: string | null, subcategory: string | null): RecurrenceRule {
  return { id, title: "架空", colorId, startTime: "09:00", endTime: "10:00", weekdays: [1], startDate: "2026-12-01", endDate: null, active: true, generatedDates: [], people: [], places: [], subcategory, memo: "", nagaraLabels: [], excludeHolidays: false } as unknown as RecurrenceRule;
}

const events = [
  ev("a", "3", "食事"), ev("b", "3", "食事"), ev("c", "3", "通勤・移動"), ev("d", "3", "通勤"),
  ev("e", "11", "食事"), ev("f", null, "読書"), ev("g", "3", null),
];

test("細分類の一覧：カテゴリごと・設定の並び＋使っている名前（多い順）", () => {
  const s = defaultSettings();
  assert.deepEqual(subcategoryRows(s, events, [], "3"), [
    { name: "食事", count: 2 }, { name: "通勤", count: 1 }, { name: "通勤・移動", count: 1 },
  ]);
  assert.deepEqual(subcategoryNamesOf(s, events, [], "default"), ["読書"]);
  // 繰り返しだけで使っている名前も出る（記録の数は0）
  assert.deepEqual(subcategoryRows(s, events, [rule("r", "11", "定時")], "11"), [{ name: "食事", count: 1 }, { name: "定時", count: 0 }]);
});

test("細分類：足す・並べ替え・名前の間違い", () => {
  let s = addSubcategory(defaultSettings(), events, [], "3", " 家事 ");
  assert.deepEqual(subcategoryNamesOf(s, events, [], "3"), ["食事", "通勤", "通勤・移動", "家事"]);
  s = moveSubcategory(s, events, [], "3", 3, -1);
  assert.deepEqual(subcategoryNamesOf(s, events, [], "3"), ["食事", "通勤", "家事", "通勤・移動"]);
  // 設定に無い名前を新しく使うと、後ろに出る
  assert.deepEqual(subcategoryNamesOf(s, [...events, ev("h", "3", "病院")], [], "3"), ["食事", "通勤", "家事", "通勤・移動", "病院"]);
  assert.equal(subcategoryNameError("食事", ["食事"]), "同じ名前の細分類があります");
  assert.equal(subcategoryNameError(" ", []), "名前を入れてください");
  assert.equal(subcategoryNameError("食事", ["食事"], "食事"), null);
});

test("細分類：まとめると、そのカテゴリの記録と繰り返しだけ書き換える", () => {
  const rules = [rule("r1", "3", "通勤・移動"), rule("r2", "11", "通勤・移動")];
  const s = { ...defaultSettings(), commuteSubcategories: ["通勤", "通勤・移動"] };
  const c = renameSubcategory(s, events, rules, "3", "通勤・移動", "通勤", S);
  assert.deepEqual(c.events.map((e) => [e.id, e.subcategory, e.updatedAt]), [["c", "通勤", S]]);
  assert.deepEqual(c.rules.map((r) => r.id), ["r1"]);
  assert.deepEqual(subcategoryNamesOf(c.settings, events.map((e) => c.events.find((x) => x.id === e.id) ?? e), [], "3"), ["食事", "通勤"]);
  // 通勤として扱う名前：古い名前はもうどこにも無いので外れる
  assert.deepEqual(c.settings.commuteSubcategories, ["通勤"]);
});

test("細分類：名前を変える（ほかのカテゴリで同じ名前を使っていれば、休み・通勤の名前は残して足す）", () => {
  const s = { ...defaultSettings(), leaveSubcategories: ["食事"] };
  const c = renameSubcategory(s, events, [], "3", "食事", "ごはん", S);
  assert.deepEqual(c.events.map((e) => e.id), ["a", "b"]);
  assert.deepEqual(subcategoryNamesOf(c.settings, events, [], "3").slice(0, 1), ["ごはん"]);
  assert.deepEqual(c.settings.leaveSubcategories, ["食事", "ごはん"]);
  // 同じ名前・空の名前は何もしない
  assert.equal(renameSubcategory(s, events, [], "3", "食事", " ", S).events.length, 0);
});

test("細分類：消す（細分類なしへ・ほかの細分類へ）", () => {
  const s = defaultSettings();
  const none = deleteSubcategory(s, events, [], "3", "通勤・移動", null, S);
  assert.deepEqual(none.events.map((e) => [e.id, e.subcategory]), [["c", null]]);
  assert.equal(subcategoryNamesOf(none.settings, events, [], "3").includes("通勤・移動"), true, "書き換える前の記録ではまだ使っている");
  const moved = deleteSubcategory(s, events, [], "3", "通勤・移動", "通勤", S);
  assert.deepEqual(moved.events.map((e) => [e.id, e.subcategory]), [["c", "通勤"]]);
  // 一覧に無い先へは移さない
  assert.equal(deleteSubcategory(s, events, [], "3", "通勤・移動", "架空の名前", S).events.length, 0);
});

test("細分類の並びは設定・バックアップで読める（形の違う値は捨てる）", () => {
  const s = migrateSettings({ subcategoryOrder: { "3": [" 食事 ", "食事", "", "通勤"], "9": "壊れた値" } });
  assert.deepEqual(s.subcategoryOrder, { "3": ["食事", "通勤"] });
  assert.equal(migrateSettings({}).subcategoryOrder, undefined);
});

test("前期間との差：1カテゴリなら大分類の棒の中に細分類の棒", () => {
  const s = { ...defaultSettings(), colorLabels: { ...defaultSettings().colorLabels, "3": "生活の架空" } };
  const cur = computeReview([ev("a", "3", "食事", "2026-12-08T09:00", "2026-12-08T11:00"), ev("b", "3", null, "2026-12-08T12:00", "2026-12-08T12:30")], [], { start: "2026-12-08", end: "2026-12-15" } as never, true, undefined, s);
  const prev = computeReview([ev("c", "3", "食事", "2026-12-01T09:00", "2026-12-01T10:00"), ev("d", "3", "通勤", "2026-12-01T12:00", "2026-12-01T13:00")], [], { start: "2026-12-01", end: "2026-12-08" } as never, true, undefined, s);
  const bars = diffBars(buildDiffRows(cur, prev, s));
  const parent = bars.find((b) => b.children.some((c) => c.name === "食事"))!;
  // v2.8.0：時間構成と同じ順（今期の多い順。前期にしかない通勤は最後）
  assert.deepEqual(parent.children.map((d) => [d.name, d.now, d.prev]), [["食事", 120, 60], ["生活の架空（細分類なし）", 30, 0], ["通勤", 0, 60]]);
});
