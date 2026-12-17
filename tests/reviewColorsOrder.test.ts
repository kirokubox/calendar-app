import assert from "node:assert/strict";
import test from "node:test";
import { COLOR_HEX, defaultSettings } from "../src/constants.js";
import { diffBars } from "../src/diffBars.js";
import { eventDefaults } from "../src/migrate.js";
import { buildBreakdown, buildDiffRows, computeReview, detailColors, stackedBarSeries } from "../src/reviewLogic.js";
import type { CalendarEvent, Settings } from "../src/types.js";

// v2.8.0：振り返りのカテゴリは設定色、細分類はカテゴリの中の名前の順の色、前期間との差は時間構成と同じ順（架空データ）

const T = "2026-12-01T00:00:00.000Z";
function ev(id: string, colorId: string | null, subcategory: string | null, start: string, end: string): CalendarEvent {
  return { id, title: "架空", start, end, allDay: false, colorId, kind: "actual", createdAt: T, updatedAt: T, ...eventDefaults(), subcategory, source: "app", googleEventId: null, importedAt: null } as CalendarEvent;
}
const CUR = { start: "2026-12-08", end: "2026-12-14" } as never;
const PREV = { start: "2026-12-01", end: "2026-12-07" } as never;
const review = (events: CalendarEvent[], period: never, s: Settings = defaultSettings()) => computeReview(events, [], period, true, undefined, s);
const at = (day: string, h: number, len: number) => [`${day}T${String(h).padStart(2, "0")}:00`, `${day}T${String(h + len).padStart(2, "0")}:00`] as const;

test("カテゴリの色はカレンダー本体の設定色（時間の順位に関係しない）", () => {
  // 自由時間（既定）＝ default・2・5・9。時間の多い順は 9 > 2 > default
  const evs = [ev("a", "9", null, ...at("2026-12-08", 9, 3)), ev("b", "2", null, ...at("2026-12-08", 13, 2)), ev("c", null, null, ...at("2026-12-08", 16, 1))];
  const s = defaultSettings();
  const b = buildBreakdown(review(evs, CUR), s);
  const free = b.parents.find((p) => p.name === "自由時間")!;
  assert.deepEqual(free.children.map((c) => [c.key, c.color]), [["9", COLOR_HEX["9"]], ["2", COLOR_HEX["2"]], ["default", COLOR_HEX.default]]);
  // 積み上げも同じ色
  const day = stackedBarSeries(review(evs, CUR), { type: "parent", name: "自由時間" }, s).find((d) => d.date === "2026-12-08")!;
  assert.deepEqual(Object.fromEntries(day.segments.map((g) => [g.key, g.color])), { "9": COLOR_HEX["9"], "2": COLOR_HEX["2"], default: COLOR_HEX.default });
});

test("細分類の色はカテゴリの中の名前の順。2つの期間で時間の順位が入れ替わっても同じ色", () => {
  const s = defaultSettings();
  // 今週は「読書」が多く、先週は「散歩」が多い
  const cur = review([ev("a", "2", "読書", ...at("2026-12-08", 9, 3)), ev("b", "2", "散歩", ...at("2026-12-08", 13, 1))], CUR);
  const prev = review([ev("c", "2", "読書", ...at("2026-12-01", 9, 1)), ev("d", "2", "散歩", ...at("2026-12-01", 13, 3))], PREV);
  const colorsOf = (st: ReturnType<typeof review>) => {
    const cat = buildBreakdown(st, s).parents.flatMap((p) => p.children).find((c) => c.key === "2")!;
    return Object.fromEntries(cat.details.map((d) => [d.name, d.color]));
  };
  assert.deepEqual(colorsOf(cur), colorsOf(prev));
  // 行の並びは時間の多い順のまま（色の順とは別）
  const curCat = buildBreakdown(cur, s).parents.flatMap((p) => p.children).find((c) => c.key === "2")!;
  assert.deepEqual(curCat.details.map((d) => d.name), ["読書", "散歩"]);
});

test("時間構成・積み上げ・差の棒で、同じ細分類は同じ色。前期にしかない細分類は今期の細分類のあとの色", () => {
  const s = defaultSettings();
  const cur = review([ev("a", "2", "読書", ...at("2026-12-08", 9, 3)), ev("b", "2", "散歩", ...at("2026-12-08", 13, 1)), ev("x", "9", null, ...at("2026-12-08", 15, 1))], CUR);
  // 前期にしかない「あみもの」は名前の順なら先頭だが、今期の色をずらさないように後ろに付く
  const prev = review([ev("c", "2", "読書", ...at("2026-12-01", 9, 1)), ev("d", "2", "あみもの", ...at("2026-12-01", 13, 2))], PREV);
  const breakdownColors = new Map(buildBreakdown(cur, s).parents.flatMap((p) => p.children).find((c) => c.key === "2")!.details.map((d) => [d.key, d.color]));
  const stacked = stackedBarSeries(cur, { type: "color", key: "2" }, s).find((d) => d.date === "2026-12-08")!;
  for (const g of stacked.segments) assert.equal(g.color, breakdownColors.get(g.key));
  const diffColors = detailColors(cur, prev);
  for (const [k, c] of breakdownColors) assert.equal(diffColors.get(k), c);
  const bars = diffBars(buildDiffRows(cur, prev, s));
  const cat = bars.find((b) => b.name === "自由時間")!.children.find((c) => c.key === "2")!;
  assert.deepEqual(cat.children.map((d) => d.name), ["読書", "散歩", "あみもの"]);
  const amimono = cat.children[2].detailKey!;
  assert.ok(diffColors.get(amimono));
  assert.ok(![...breakdownColors.values()].includes(diffColors.get(amimono)!));
});

test("前期間との差は時間構成と同じ順：大分類は設定順、前期にしかない大分類も設定の位置、子は今期の多い順、前期のみの子は親の最後", () => {
  const s = defaultSettings();
  const cur = review([
    ev("w", "11", null, ...at("2026-12-08", 9, 1)),
    ev("a", "2", null, ...at("2026-12-08", 11, 1)), ev("b", "9", null, ...at("2026-12-08", 13, 3)),
  ], CUR);
  const prev = review([
    ev("s", "3", null, ...at("2026-12-01", 7, 1)), // 生活は前期だけ
    ev("w", "11", null, ...at("2026-12-01", 9, 8)),
    ev("c", "5", null, ...at("2026-12-01", 18, 2)), // 自由時間の「5」は前期だけ
  ], PREV);
  const breakdown = buildBreakdown(cur, s);
  const bars = diffBars(buildDiffRows(cur, prev, s));
  // 既定の大分類の並び：睡眠・生活・仕事・自由時間・その他。仕事の差が一番大きくても上に行かない
  assert.deepEqual(bars.map((b) => b.name), ["生活", "仕事", "自由時間", "未記録"]);
  assert.deepEqual(breakdown.parents.map((p) => p.name), ["仕事", "自由時間"]);
  const free = bars.find((b) => b.name === "自由時間")!;
  assert.deepEqual(free.children.map((c) => c.key), [...breakdown.parents.find((p) => p.name === "自由時間")!.children.map((c) => c.key), "5"]);
  assert.deepEqual(free.children.map((c) => c.key), ["9", "2", "5"]);
});

test("今期で同じ時間の2カテゴリは、時間構成と同じくキーの順", () => {
  const s = defaultSettings();
  const cur = review([ev("a", "9", null, ...at("2026-12-08", 9, 2)), ev("b", "2", null, ...at("2026-12-08", 12, 2))], CUR);
  const prev = review([ev("c", "9", null, ...at("2026-12-01", 9, 5))], PREV);
  const order = buildBreakdown(cur, s).parents.find((p) => p.name === "自由時間")!.children.map((c) => c.key);
  const free = diffBars(buildDiffRows(cur, prev, s)).find((b) => b.name === "自由時間")!;
  assert.deepEqual(free.children.map((c) => c.key), order);
  assert.deepEqual(order, ["2", "9"]);
});

test("カテゴリが1つの大分類：段を省いたまま、細分類の色は時間構成と同じ。前期に別のカテゴリがあればその行は最後", () => {
  const s = { ...defaultSettings(), colorLabels: { ...defaultSettings().colorLabels, "3": "生活の架空" } };
  const cur = review([ev("a", "3", "食事", ...at("2026-12-08", 9, 2)), ev("b", "3", "家事", ...at("2026-12-08", 12, 1))], CUR, s);
  // 前期は生活に「3」と、生活に入れた別のカテゴリ「6」
  const s2 = { ...s, categoryParents: { ...s.categoryParents, "6": "生活" } };
  const prev = review([ev("c", "3", "食事", ...at("2026-12-01", 9, 1)), ev("d", "6", null, ...at("2026-12-01", 12, 2))], PREV, s2);
  const life = buildBreakdown(cur, s2).parents.find((p) => p.name === "生活")!;
  assert.ok(life.directDetails);
  const bars = diffBars(buildDiffRows(cur, prev, s2));
  const lifeBar = bars.find((b) => b.name === "生活")!;
  assert.deepEqual(lifeBar.children.map((c) => c.name).slice(0, 2), ["食事", "家事"]);
  assert.equal(lifeBar.children.length, 3);
  assert.equal(lifeBar.children[2].key, "6");
  assert.equal(lifeBar.children[2].now, 0);
  const colors = detailColors(cur, prev);
  for (const d of life.directDetails!) {
    const bar = lifeBar.children.find((c) => c.detailKey === d.key)!;
    assert.equal(colors.get(bar.detailKey!), d.color);
  }
});

test("似た色の2カテゴリでも、項目名は残る（色に頼らない）", () => {
  // 1（ラベンダー）と9（こいあお）は近い青紫。9を自由時間、1を睡眠から自由時間へ移して同じ大分類に並べる
  const s = { ...defaultSettings(), categoryParents: { ...defaultSettings().categoryParents, "1": "自由時間" } };
  const cur = review([ev("a", "1", null, ...at("2026-12-08", 9, 2)), ev("b", "9", null, ...at("2026-12-08", 12, 1))], CUR, s);
  const free = buildBreakdown(cur, s).parents.find((p) => p.name === "自由時間")!;
  assert.deepEqual(free.children.map((c) => [c.name.length > 0, c.color]), [[true, COLOR_HEX["1"]], [true, COLOR_HEX["9"]]]);
});
