import { initialTrendDate } from "../src/yearLogic.js";
// v1.5.0：推移グラフを押して内訳を見る・目盛りの線
import assert from "node:assert/strict";
import test from "node:test";
import { gridValue, monthlyTrend, stackedDetail, trendHeading } from "../src/yearLogic.js";

test("押した日の内訳：多い順、0分は出さない、同じ区分はまとめる、合計", () => {
  const detail = stackedDetail({
    date: "2026-12-02",
    segments: [
      { key: "a", label: "睡眠", minutes: 420, color: "#111" },
      { key: "b", label: "仕事", minutes: 480, color: "#222" },
      { key: "c", label: "生活", minutes: 0, color: "#333" },
      { key: "d", label: "自由時間", minutes: 0.2, color: "#444" },
      { key: "a", label: "睡眠", minutes: 90, color: "#111" },
    ],
  });
  assert.deepEqual(detail.rows.map((r) => [r.label, r.minutes]), [["睡眠", 510], ["仕事", 480]]);
  assert.equal(detail.total, 990);
});

test("月の推移で押した月の内訳は、その月の日を足したもの", () => {
  const months = monthlyTrend([
    { date: "2026-11-01", segments: [{ key: "w", label: "仕事", minutes: 60, color: "#1" }] },
    { date: "2026-11-30", segments: [{ key: "w", label: "仕事", minutes: 30, color: "#1" }, { key: "f", label: "自由時間", minutes: 120, color: "#2" }] },
  ]);
  const detail = stackedDetail(months[0]);
  assert.deepEqual(detail.rows.map((r) => [r.label, r.minutes]), [["自由時間", 120], ["仕事", 90]]);
});

test("見出し：日は「12/2(水)」、月は「11月」", () => {
  assert.equal(trendHeading("2026-12-02", false), "12/2(水)");
  assert.equal(trendHeading("2026-11-01", true), "11月");
});

test("目盛りの線：最大の半分あたり。2時間以上は時間に丸める", () => {
  assert.equal(gridValue(60), 30);
  assert.equal(gridValue(178 * 60), 89 * 60);
  assert.equal(gridValue(179 * 60), 90 * 60);
  assert.equal(gridValue(150), 60);
});

test("推移の最初の選択は今期が今日または今月、過去は右端、未来は未選択", () => {
  const days = [
    { date: "2026-12-09", segments: [] },
    { date: "2026-12-10", segments: [] },
    { date: "2026-12-11", segments: [] },
  ];
  const week = { kind: "week" as const, start: "2026-12-07", end: "2026-12-14" };
  assert.equal(initialTrendDate(days, week, "2026-12-10"), "2026-12-10");
  assert.equal(initialTrendDate(days, week, "2026-12-14"), "2026-12-11");
  assert.equal(initialTrendDate(days, week, "2026-12-06"), null);
  const year = { kind: "year" as const, start: "2026-01-01", end: "2027-01-01" };
  assert.equal(initialTrendDate(monthlyTrend(days), year, "2026-12-10"), "2026-12-01");
});
