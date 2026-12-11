import assert from "node:assert/strict";
import test from "node:test";
import { defaultSettings } from "../src/constants.js";
import { migrateSettings } from "../src/migrate.js";
import {
  addNagaraLabel, deleteNagaraLabel, DEFAULT_NAGARA_LABELS, moveNagaraLabel, nagaraLabelNames, nagaraLabelRows, readNagaraOrder, renameNagaraLabel,
} from "../src/nagaraLabelLogic.js";
import { renamePlaceKind } from "../src/placeLogic.js";
import type { Nagara, RecurrenceRule } from "../src/types.js";

const T = "2026-12-01T00:00:00.000Z";
const S = "2026-12-12T00:00:00.000Z";
function n(id: string, label: string, eventId: string | null = "e1", type: "nagara" | "place" = "nagara", start: string | null = null, end: string | null = null): Nagara {
  return { id, label, type, eventId, start, end, createdAt: T, updatedAt: T };
}
function rule(id: string, nagaraLabels: string[]): RecurrenceRule {
  return { id, title: "架空", colorId: null, startTime: "09:00", endTime: "10:00", weekdays: [1], startDate: "2026-12-01", endDate: null, active: true, generatedDates: [], people: [], places: [], subcategory: null, memo: "", nagaraLabels, excludeHolidays: false } as unknown as RecurrenceRule;
}

const records = [
  n("a", "音楽", "e1"), n("b", "音楽", "e2"), n("c", "ゲーム", "e1"), n("d", "ポッドキャスト", null, "nagara", "2026-12-01T09:00", "2026-12-01T10:00"),
  n("p", "家", "e1", "place"),
];

test("同時行動の一覧：設定が無ければはじめの候補（動画・音楽・ラジオ）＋使っている名前。場所は数えない", () => {
  const s = defaultSettings();
  assert.deepEqual(nagaraLabelRows(s, records, [rule("r", ["散歩"])]), [
    { name: "動画", count: 0 }, { name: "音楽", count: 2 }, { name: "ラジオ", count: 0 },
    { name: "ゲーム", count: 1 }, { name: "ポッドキャスト", count: 1 }, { name: "散歩", count: 0 },
  ]);
  assert.deepEqual(DEFAULT_NAGARA_LABELS, ["動画", "音楽", "ラジオ"]);
});

test("足す・並べ替える：設定の並びとして保存し、候補はこの順", () => {
  let s = addNagaraLabel(defaultSettings(), records, [], "読書");
  assert.deepEqual(s.nagaraOrder, ["動画", "音楽", "ラジオ", "ゲーム", "ポッドキャスト", "読書"]);
  s = moveNagaraLabel(s, records, [], 5, -1);
  assert.deepEqual(nagaraLabelNames(s, records, []).slice(4), ["読書", "ポッドキャスト"]);
  assert.equal(addNagaraLabel(s, records, [], "音楽"), s, "同じ名前は足さない");
});

test("はじめの候補も消せる（記録が無ければ一覧から消えるだけ）", () => {
  const c = deleteNagaraLabel(defaultSettings(), records, [], "ラジオ", null, S);
  assert.ok(!nagaraLabelNames(c.settings, records, []).includes("ラジオ"));
  assert.equal(c.nagara.length + c.deleteNagaraIds.length, 0);
});

test("名前を変える：記録と繰り返しも書き換える", () => {
  const c = renameNagaraLabel(defaultSettings(), records, [rule("r", ["音楽", "ゲーム"])], "音楽", "BGM", S);
  assert.deepEqual(c.nagara.map((x) => [x.id, x.label, x.updatedAt]), [["a", "BGM", S], ["b", "BGM", S]]);
  assert.deepEqual(c.rules[0].nagaraLabels, ["BGM", "ゲーム"]);
  assert.equal(nagaraLabelNames(c.settings, records, [])[1], "BGM", "並びの位置はそのまま");
});

test("もうある名前にするとまとめる：同じ予定に同じ名前が2つにならない", () => {
  const c = renameNagaraLabel(defaultSettings(), records, [rule("r", ["ゲーム", "音楽"])], "ゲーム", "音楽", S);
  assert.deepEqual(c.deleteNagaraIds, ["c"], "e1 にはもう音楽があるので、ゲームの記録は消す");
  assert.equal(c.nagara.length, 0);
  assert.deepEqual(c.rules[0].nagaraLabels, ["音楽"]);
  const after = records.filter((x) => !c.deleteNagaraIds.includes(x.id));
  assert.ok(!nagaraLabelNames(c.settings, after, []).includes("ゲーム"));
});

test("消す：記録から外す／別の名前にまとめる。予定・場所には触れない", () => {
  const off = deleteNagaraLabel(defaultSettings(), records, [rule("r", ["音楽"])], "音楽", null, S);
  assert.deepEqual(off.deleteNagaraIds, ["a", "b"]);
  assert.deepEqual(off.rules[0].nagaraLabels, []);
  const merged = deleteNagaraLabel(defaultSettings(), records, [], "ポッドキャスト", "ラジオ", S);
  assert.deepEqual(merged.nagara.map((x) => [x.id, x.label]), [["d", "ラジオ"]]);
  assert.equal(deleteNagaraLabel(defaultSettings(), records, [], "音楽", "無い名前", S).settings.nagaraOrder, undefined, "無い先は何もしない");
});

test("保存・バックアップの読み込み：形が違えば捨てる", () => {
  assert.deepEqual(readNagaraOrder([" 動画 ", "動画", "", "音楽"]), ["動画", "音楽"]);
  assert.equal(readNagaraOrder("動画"), undefined);
  assert.deepEqual(migrateSettings({ schemaVersion: 2, nagaraOrder: ["音楽"] } as never).nagaraOrder, ["音楽"]);
});

test("場所の種類：もうある種類にするとまとめる（種類の一覧に重ならない）", () => {
  const s = { ...defaultSettings(), placeKinds: ["家", "飲食店", "お店"], placeReviewHidden: ["家"] };
  const r = renamePlaceKind(s, [], [n("q", "飲食店＞架空食堂", null, "place")], [], "飲食店", "お店", S);
  assert.deepEqual(r.settings.placeKinds, ["家", "お店"]);
  assert.equal(r.nagara[0].label, "お店＞架空食堂");
});
