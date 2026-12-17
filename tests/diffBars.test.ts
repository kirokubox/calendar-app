import test from "node:test";
import assert from "node:assert/strict";
import { diffBars } from "../src/diffBars.js";
import type { DiffRow } from "../src/reviewLogic.js";

const row = (name: string, now: number, prev: number, depth: 0 | 1 = 0, parent?: DiffRow["parent"], key?: string): DiffRow => ({ name, now, prev, diff: now - prev, depth, ...(parent ? { parent } : {}), ...(key ? { key } : {}) });

test("前期間との差の横棒：区分ごとに1本、並びは行の順（時間構成と同じ。v2.8.0）、同じ物差し", () => {
  const bars = diffBars([
    row("睡眠", 2400, 2500), row("└", 100, 0, 1),
    row("仕事", 3000, 2400),
    row("自由時間", 600, 600),
    row("その他", 0, 0),
    row("未記録", 1200, 1500),
  ]);
  assert.deepEqual(bars.map((b) => b.name), ["睡眠", "仕事", "自由時間", "未記録"]);
  const work = bars[1];
  // いちばん長いのは仕事の今期 3000 → 100%
  assert.deepEqual([work.prevPct, work.fillPct, work.overPct], [80, 80, 20]);
  // 減ったときは斜線なし、塗りが枠より短い
  const sleep = bars.find((b) => b.name === "睡眠")!;
  assert.equal(Math.round(sleep.prevPct * 100) / 100, 83.33);
  assert.deepEqual([sleep.fillPct, sleep.overPct], [80, 0]);
});

test("前期が0の区分は、全部が増えた分", () => {
  const [b] = diffBars([row("自由時間", 300, 0)]);
  assert.deepEqual([b.prevPct, b.fillPct, b.overPct], [0, 0, 100]);
  assert.deepEqual(diffBars([]), []);
});

test("大分類の棒の中に、カテゴリの棒（同じ物差し・行の順のまま・0は出さない。v1.15.0／v2.8.0）", () => {
  const bars = diffBars([
    row("自由時間", 600, 300),
    row("人と過ごす", 100, 200, 1, "自由時間", "2"),
    row("学び", 500, 100, 1, "自由時間", "9"),
    row("空", 0, 0, 1, "自由時間", "5"),
    row("仕事", 1000, 1000),
    row("未記録", 400, 400),
  ]);
  const free = bars.find((b) => b.name === "自由時間")!;
  assert.deepEqual(free.children.map((c) => [c.name, c.key]), [["人と過ごす", "2"], ["学び", "9"]]);
  // 物差しは大分類と同じ（いちばん長いのは仕事 1000）
  assert.deepEqual([free.children[1].fillPct, free.children[1].overPct], [10, 40]);
  assert.deepEqual(bars.find((b) => b.name === "未記録")!.children, []);
});
