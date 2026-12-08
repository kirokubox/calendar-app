import assert from "node:assert/strict";
import test from "node:test";
import { defaultSettings } from "../src/constants.js";
import { eventDefaults } from "../src/migrate.js";
import { assignPlaceKind, deletePlaceKind, formatPlace, migratePlaceSettings, parsePlace, placeKindNameError, placeKindOf, placeShortName, renamePlaceKind, unassignedPlaces } from "../src/placeLogic.js";
import { isRoutinePlace } from "../src/yearLogic.js";
import { buildReviewMarkdown } from "../src/reviewMarkdown.js";
import { computeReview, periodOf } from "../src/reviewLogic.js";
import type { CalendarEvent, Nagara } from "../src/types.js";

const STAMP = "2026-10-01T00:00:00.000Z";
const WEEK = periodOf("week", "2026-10-08", 1);

function ev(id: string, title: string, start: string, end: string, places: string[]): CalendarEvent {
  return { id, title, start, end, allDay: false, colorId: null, kind: "actual", createdAt: STAMP, updatedAt: STAMP, ...eventDefaults(), places };
}
function placeSession(id: string, label: string, start: string, end: string): Nagara {
  return { id, label, type: "place", eventId: null, start, end, createdAt: STAMP, updatedAt: STAMP };
}

test("場所：入力の大分類と名前から1件を作る（どちらか一方だけでもよい）", () => {
  assert.equal(formatPlace("飲食店", " サイゼリヤ "), "飲食店＞サイゼリヤ");
  assert.equal(formatPlace("家", ""), "家");
  assert.equal(formatPlace(null, "ドトール"), "ドトール");
  assert.equal(formatPlace(null, " "), "");
});

test("場所：1件を大分類と名前に分ける。区切りの前が大分類でなければ全体が名前", () => {
  assert.deepEqual(parsePlace("作業場＞ドトール"), { kind: "作業場", detail: "ドトール" });
  assert.deepEqual(parsePlace("移動"), { kind: "移動", detail: "" });
  assert.deepEqual(parsePlace("カフェ＞ドトール"), { kind: null, detail: "カフェ＞ドトール" });
  assert.deepEqual(parsePlace("サイゼリヤ"), { kind: null, detail: "サイゼリヤ" });
});

test("場所の種類：選んだ種類を使い、名前からは当てない。移るときに前の当て方どおり1回だけ付ける（v2.0.0）", () => {
  assert.equal(placeKindOf("外出先＞映画館"), "外出先");
  assert.equal(placeKindOf("家"), "家");
  assert.equal(placeKindOf("自宅"), null);
  assert.equal(placeKindOf("電車"), null);
  const events = [ev("e1", "a", "2026-10-08T10:00", "2026-10-08T11:00", ["自宅", "会社", "電車", "ドトール", "飲食店＞サイゼ"])];
  const s = migratePlaceSettings(defaultSettings(), events, [placeSession("s", "バス", "2026-10-08T12:00", "2026-10-08T13:00")]);
  assert.deepEqual(s.placeKindMap, { 自宅: "家", 会社: "職場", 電車: "移動", バス: "移動" });
  assert.deepEqual(s.placeReviewHidden, ["家", "職場", "移動"]);
  assert.equal(placeKindOf("自宅", s), "家");
  assert.equal(placeKindOf("ドトール", s), null);
  // 2回目は何もしない（移った後に付け替えたものを上書きしない）
  assert.equal(migratePlaceSettings({ ...s, placeKindMap: {} }, events, []).placeKindMap?.["自宅"], undefined);
  assert.deepEqual(unassignedPlaces(events, [], [], s).map((p) => p.name), ["ドトール"]);
});

test("場所の種類を作る・名前を変える・消す・名前に付ける（v2.0.0）", () => {
  const events = [ev("e1", "a", "2026-10-08T10:00", "2026-10-08T11:00", ["飲食店＞サイゼ", "飲食店", "ドトール"])];
  const base = migratePlaceSettings(defaultSettings(), events, []);
  assert.equal(placeKindNameError("飲食店", base.placeKinds ?? []), "同じ名前の種類があります");
  assert.equal(placeKindNameError("a＞b", base.placeKinds ?? []), "「＞」は使えません");
  assert.equal(placeKindNameError(" ", base.placeKinds ?? []), "名前を入れてください");
  // 自分で作った種類で分けて数える
  const custom = { ...base, placeKinds: [...(base.placeKinds ?? []), "カフェ"] };
  assert.equal(placeKindOf("カフェ＞ドトール", custom), "カフェ");
  assert.equal(placeKindOf("カフェ＞ドトール", base), null);
  // 名前を変えると、記録の種類も書き換わる
  const r = renamePlaceKind({ ...base, placeKindMap: { ドトール: "飲食店" }, placeReviewHidden: ["飲食店"] }, events, [], [], "飲食店", "お店", "2026-12-08T00:00:00.000Z");
  assert.deepEqual(r.events[0].places, ["お店＞サイゼ", "お店", "ドトール"]);
  assert.equal(r.settings.placeKindMap?.["ドトール"], "お店");
  assert.deepEqual(r.settings.placeReviewHidden, ["お店"]);
  assert.ok(r.settings.placeKinds?.includes("お店") && !r.settings.placeKinds.includes("飲食店"));
  // 消しても記録は残り、種類の無い場所になる
  const del = deletePlaceKind(base, "飲食店");
  assert.equal(placeKindOf("飲食店＞サイゼ", del), null);
  assert.deepEqual(unassignedPlaces(events, [], [], del).map((p) => p.name).sort(), ["ドトール", "飲食店", "飲食店＞サイゼ"].sort());
  // 種類の無い名前に付ける・外す
  const assigned = assignPlaceKind(base, "ドトール", "作業場");
  assert.equal(placeKindOf("ドトール", assigned), "作業場");
  assert.equal(placeKindOf("ドトール", assignPlaceKind(assigned, "ドトール", null)), null);
  // 振り返りで外す種類は自分で選べる
  assert.equal(isRoutinePlace("作業場＞スタバ", base), false);
  assert.equal(isRoutinePlace("作業場＞スタバ", { ...base, placeReviewHidden: ["作業場"] }), true);
  assert.equal(placeShortName("お店＞サイゼ"), "サイゼ");
  assert.equal(placeShortName("家"), "家");
});

test("集計：大分類ごとの時間。場所が複数でも大分類が1つならその大分類だけ、未分類は最後", () => {
  const events = [
    ev("e1", "作業", "2026-10-08T10:00", "2026-10-08T12:00", ["作業場＞ドトール"]),
    ev("e2", "移動", "2026-10-08T12:00", "2026-10-08T13:00", ["移動＞電車", "移動＞徒歩"]),
    ev("e3", "昼食", "2026-10-08T13:00", "2026-10-08T14:00", ["サイゼリヤ"]),
    ev("e4", "帰宅", "2026-10-08T14:00", "2026-10-08T14:30", ["移動＞電車", "家"]),
  ];
  const nagara = [placeSession("s", "作業場＞スタバ", "2026-10-09T10:00", "2026-10-09T11:00")];
  const s = computeReview(events, nagara, WEEK);
  assert.deepEqual(
    s.placeKindTotals.map((p) => [p.label, p.minutes, p.sharedMinutes]),
    [["作業場", 180, 0], ["移動", 60, 30], ["家", 0, 30], ["未分類", 60, 0]],
  );
});

test("AI用Markdown：場所の書き方の説明、大分類の表、明細に「大分類＞名前」を出す", () => {
  const events = [ev("e1", "昼食", "2026-10-08T12:00", "2026-10-08T13:00", ["飲食店＞サイゼリヤ"])];
  const md = buildReviewMarkdown({ events, nagara: [], revisions: [], settings: defaultSettings(), period: WEEK, nowLocal: "2026-10-12T12:00" });
  assert.match(md, /場所欄の1件は「場所の種類＞詳しい名前」/);
  assert.match(md, /### 場所の種類ごとの時間/);
  assert.match(md, /\| 飲食店 \| 1時間 \|/);
  assert.match(md, /飲食店＞サイゼリヤ/);
});

test("場所の種類の設定はバックアップに入り、形の違う値は捨てる（v2.0.0）", async () => {
  const { buildBackup, validateBackup } = await import("../src/backup.js");
  const { migrateSettings } = await import("../src/migrate.js");
  const s = { ...defaultSettings(), placeKinds: ["家", "カフェ"], placeKindMap: { 自宅: "家" }, placeReviewHidden: ["家"] };
  const result = validateBackup(JSON.parse(JSON.stringify(buildBackup([], s, STAMP))));
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.backup.settings.placeKinds, ["家", "カフェ"]);
    assert.deepEqual(result.backup.settings.placeKindMap, { 自宅: "家" });
    assert.deepEqual(result.backup.settings.placeReviewHidden, ["家"]);
  }
  assert.equal(migrateSettings({ ...defaultSettings(), placeKinds: "家", placeKindMap: { a: 1 } }).placeKinds, undefined);
  assert.equal(migrateSettings({ ...defaultSettings(), placeKindMap: { a: 1 } }).placeKindMap, undefined);
});
