import assert from "node:assert/strict";
import test from "node:test";
import { defaultSettings } from "../src/constants.js";
import { googleColorsIn, mapGoogleColor, parseGoogleImport, planGoogleImport } from "../src/googleImport.js";
import { migrateSettings } from "../src/migrate.js";
import {
  addParent, deleteParent, moveParent, parentColorOf, parentNameError, parentNamesOf, parentOf, readParentDefs, renameParent, sleepParentOf, workParentOf,
} from "../src/parentLogic.js";
import { buildBreakdown, computeReview, parseBarTarget } from "../src/reviewLogic.js";
import { isRoutineEvent } from "../src/yearLogic.js";
import { eventDefaults } from "../src/migrate.js";
import type { CalendarEvent } from "../src/types.js";

const T = "2026-12-01T00:00:00.000Z";
function ev(id: string, colorId: string | null, start: string, end: string): CalendarEvent {
  return { id, title: "架空", start, end, allDay: false, colorId, kind: "actual", createdAt: T, updatedAt: T, ...eventDefaults(), source: "app", googleEventId: null, importedAt: null } as CalendarEvent;
}

test("大分類：初めは前と同じ5つ・睡眠と仕事が役割", () => {
  const s = defaultSettings();
  assert.deepEqual(parentNamesOf(s), ["睡眠", "生活", "仕事", "自由時間", "その他"]);
  assert.equal(sleepParentOf(s), "睡眠");
  assert.equal(workParentOf(s), "仕事");
  assert.equal(parentOf("11", s), "仕事");
  assert.equal(parentColorOf("睡眠", s), "#5C6BC0");
});

test("大分類：足す・名前を変える（役割と入れ先もついていく）・並べ替え", () => {
  let s = addParent(defaultSettings(), "  学び ");
  assert.deepEqual(parentNamesOf(s).slice(-1), ["学び"]);
  assert.equal(parentColorOf("学び", s), "#AB47BC");
  s = renameParent(s, "仕事", "はたらく");
  assert.equal(workParentOf(s), "はたらく");
  assert.equal(parentOf("11", s), "はたらく");
  const work = ev("w", "11", "2026-12-01T09:00", "2026-12-01T10:00");
  assert.equal(isRoutineEvent(work, { kind: "week", start: "2026-12-01", end: "2026-12-07" } as never, "2026-12-08T00:00", s), true);
  s = moveParent(s, 0, 1);
  assert.deepEqual(parentNamesOf(s).slice(0, 2), ["生活", "睡眠"]);
  assert.equal(parentNameError("未記録", parentNamesOf(s)), "「未記録」は振り返りで使うので、ほかの名前にしてください");
  assert.equal(parentNameError("生活", parentNamesOf(s)), "同じ名前の大分類があります");
  assert.equal(parentNameError("生活", parentNamesOf(s), "生活"), null);
});

test("大分類：消すと中のカテゴリは移す先へ。役割の大分類は消せない", () => {
  const base = defaultSettings();
  const s = deleteParent(base, "自由時間", "生活");
  assert.equal(parentNamesOf(s).includes("自由時間"), false);
  assert.equal(parentOf("default", s), "生活");
  assert.equal(parentOf("2", s), "生活");
  assert.equal(deleteParent(base, "睡眠", "その他"), base);
  // その他も消すと、割り当ての無いカテゴリは最後の大分類へ
  const t = deleteParent(s, "その他", "生活");
  assert.equal(parentOf("4", t), "生活");
});

test("大分類：振り返りは自分の並び・名前で集計し、棒グラフの初めは睡眠の役割", () => {
  const s = renameParent(addParent(defaultSettings(), "学び"), "睡眠", "ねむり");
  s.categoryParents = { ...s.categoryParents, "9": "学び" };
  const events = [ev("a", "9", "2026-12-01T10:00", "2026-12-01T12:00"), ev("b", "1", "2026-12-01T00:00", "2026-12-01T07:00")];
  const stats = computeReview(events, [], { kind: "week", start: "2026-12-01", end: "2026-12-02" }, true, undefined, s);
  const b = buildBreakdown(stats, s);
  assert.deepEqual(b.parents.map((p) => [p.name, p.minutes]), [["ねむり", 420], ["学び", 120]]);
  assert.deepEqual(parseBarTarget("parent:無い", s), { type: "parent", name: "ねむり" });
});

test("大分類：保存の読み直し・壊れた値は初めの5つに戻す", () => {
  const s = addParent(defaultSettings(), "学び");
  s.categoryParents = { ...s.categoryParents, "9": "学び" };
  const back = migrateSettings(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(parentNamesOf(back), parentNamesOf(s));
  assert.equal(parentOf("9", back), "学び");
  assert.equal(readParentDefs([{ name: "a", color: "#000" }]), undefined); // 役割が無い
  const broken = migrateSettings({ ...JSON.parse(JSON.stringify(s)), parentCategories: "x" });
  assert.equal(broken.parentCategories, undefined);
  assert.equal(parentOf("9", broken), "自由時間"); // 無い大分類の割り当ては初めの値へ
});

test("Googleの色の対応表：取り込みのときだけ色を読み替える", () => {
  assert.equal(mapGoogleColor("7", { "7": "3" }), "3");
  assert.equal(mapGoogleColor(null, { default: "5" }), "5");
  assert.equal(mapGoogleColor("4", { "4": "default" }), null);
  assert.equal(mapGoogleColor("8", { "7": "3" }), "8");
  const r = parseGoogleImport({ app: "calendar-app", format: "google-import", version: 1, createdAt: T, events: [
    { googleEventId: "g1", title: "架空1", start: "2026-12-01T10:00", end: "2026-12-01T11:00", allDay: false, colorId: "7", location: null, description: null, original: {} },
    { googleEventId: "g2", title: "架空2", start: "2026-12-01T12:00", end: "2026-12-01T13:00", allDay: false, colorId: null, location: null, description: null, original: {} },
  ] });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(googleColorsIn(r.items), [{ key: "default", count: 1 }, { key: "7", count: 1 }]);
  let n = 0;
  const plan = planGoogleImport(r.items, [], T, () => `id${++n}`, { "7": "3" });
  assert.deepEqual(plan.create.map((e) => e.colorId), ["3", null]);
  // 対応を変えると、アプリで編集していない取り込み済みの予定は更新になる
  const again = planGoogleImport(r.items, plan.create, T, () => `x${++n}`, {});
  assert.equal(again.update.length, 1);
  assert.equal(again.update[0].colorId, "7");
});
