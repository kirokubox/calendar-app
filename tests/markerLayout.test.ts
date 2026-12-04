import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutMarkerTags } from "../src/markerLogic.js";

test("離れたマーカーは時刻どおりに置く", () => {
  assert.deepEqual(layoutMarkerTags([0, 60, 120], 56, 18), [0, 0, 0]);
});

test("近いマーカーは順番を保って下へずらす", () => {
  const minutes = [5, 10, 15];
  const offsets = layoutMarkerTags(minutes, 56, 18);
  const tops = minutes.map((minute, index) => minute / 60 * 56 - 9 + offsets[index]);
  assert.ok(tops[1] >= tops[0] + 19);
  assert.ok(tops[2] >= tops[1] + 19);
});
