import assert from "node:assert/strict";
import test from "node:test";
import { allDayEventsOn, clipToDay, layoutColumns, segmentsForDay, splitWeekClusters, weekBlockBox, weekBlockGeometry, WEEK_MIN_BLOCK_PX } from "../src/layout.js";
import { eventDefaults } from "../src/migrate.js";
import type { CalendarEvent } from "../src/types.js";

function ev(id: string, start: string, end: string, allDay = false): CalendarEvent {
  return { id, title: id, start, end, allDay, colorId: null, kind: "actual", createdAt: "x", updatedAt: "x", ...eventDefaults() };
}

test("その日に収まるイベントはそのまま", () => {
  const s = clipToDay(ev("a", "2026-10-08T10:00", "2026-10-08T11:30"), "2026-10-08");
  assert.deepEqual([s?.startMin, s?.endMin, s?.continuesFromPrev, s?.continuesToNext], [600, 690, false, false]);
});

test("日跨ぎ（睡眠23:30〜6:00）：前日側は翌日へ続く、当日側は前日から続く", () => {
  const sleep = ev("s", "2026-10-07T23:30", "2026-10-08T06:00");
  const d7 = clipToDay(sleep, "2026-10-07");
  assert.deepEqual([d7?.startMin, d7?.endMin, d7?.continuesFromPrev, d7?.continuesToNext], [1410, 1440, false, true]);
  const d8 = clipToDay(sleep, "2026-10-08");
  assert.deepEqual([d8?.startMin, d8?.endMin, d8?.continuesFromPrev, d8?.continuesToNext], [0, 360, true, false]);
  assert.equal(clipToDay(sleep, "2026-10-09"), null);
});

test("24:00ちょうどで終わるイベントは翌日に出ない", () => {
  const e = ev("a", "2026-10-08T22:00", "2026-10-09T00:00");
  assert.equal(clipToDay(e, "2026-10-09"), null);
  assert.equal(clipToDay(e, "2026-10-08")?.continuesToNext, false);
});

test("3日にまたがるイベントは中日が全日を占める", () => {
  const e = ev("a", "2026-10-07T20:00", "2026-10-09T08:00");
  const mid = clipToDay(e, "2026-10-08");
  assert.deepEqual([mid?.startMin, mid?.endMin, mid?.continuesFromPrev, mid?.continuesToNext], [0, 1440, true, true]);
});

test("終日イベントは時間軸に出ず、帯に出る（終端は排他的）", () => {
  const trip = ev("t", "2026-10-08T00:00", "2026-10-10T00:00", true);
  assert.equal(clipToDay(trip, "2026-10-08"), null);
  assert.equal(allDayEventsOn([trip], "2026-10-08").length, 1);
  assert.equal(allDayEventsOn([trip], "2026-10-09").length, 1);
  assert.equal(allDayEventsOn([trip], "2026-10-10").length, 0);
  assert.equal(allDayEventsOn([trip], "2026-10-07").length, 0);
});

test("列分割：重ならないものは1列", () => {
  const segs = segmentsForDay([ev("a", "2026-10-08T09:00", "2026-10-08T10:00"), ev("b", "2026-10-08T10:00", "2026-10-08T11:00")], "2026-10-08");
  const placed = layoutColumns(segs);
  assert.deepEqual(placed.map((p) => [p.col, p.cols]), [[0, 1], [0, 1]]);
});

test("列分割：重なる2件は2列", () => {
  const segs = segmentsForDay([ev("a", "2026-10-08T09:00", "2026-10-08T11:00"), ev("b", "2026-10-08T10:00", "2026-10-08T12:00")], "2026-10-08");
  const placed = layoutColumns(segs);
  assert.deepEqual(placed.map((p) => [p.event.id, p.col, p.cols]), [["a", 0, 2], ["b", 1, 2]]);
});

test("列分割：クラスタごとに列数が決まる（連鎖して重なるA-B、B-C）", () => {
  // A 9-11, B 10-13, C 12-14 : A と C は重ならないので C は列0を再利用、クラスタ全体で2列
  // D 15-16 は別クラスタで1列
  const segs = segmentsForDay([
    ev("a", "2026-10-08T09:00", "2026-10-08T11:00"),
    ev("b", "2026-10-08T10:00", "2026-10-08T13:00"),
    ev("c", "2026-10-08T12:00", "2026-10-08T14:00"),
    ev("d", "2026-10-08T15:00", "2026-10-08T16:00"),
  ], "2026-10-08");
  const m = Object.fromEntries(layoutColumns(segs).map((p) => [p.event.id, [p.col, p.cols]]));
  assert.deepEqual(m, { a: [0, 2], b: [1, 2], c: [0, 2], d: [0, 1] });
});

test("列分割：3件が同時に重なると3列", () => {
  const segs = segmentsForDay([
    ev("a", "2026-10-08T09:00", "2026-10-08T12:00"),
    ev("b", "2026-10-08T09:30", "2026-10-08T12:00"),
    ev("c", "2026-10-08T10:00", "2026-10-08T12:00"),
  ], "2026-10-08");
  assert.deepEqual(layoutColumns(segs).map((p) => p.cols), [3, 3, 3]);
});

test("列分割：短い(15分)イベントの直後に始まる記録は1列（実際の時刻で判定）", () => {
  // 10/14 アニメ 7:10-7:25 → 仮眠 7:25- が半分の幅になっていた例
  const segs = segmentsForDay([ev("a", "2026-10-08T07:10", "2026-10-08T07:25"), ev("b", "2026-10-08T07:25", "2026-10-08T08:25")], "2026-10-08");
  assert.deepEqual(layoutColumns(segs).map((p) => p.cols), [1, 1]);
});

test("列分割：数分だけの重なり（入力のずれ）は重なり扱いしない", () => {
  // 10/13 睡眠 0:48-6:31 と 朝食 6:30- が1分重なり、睡眠まで半分の幅になっていた例
  const segs = segmentsForDay([ev("a", "2026-10-08T00:48", "2026-10-08T06:31"), ev("b", "2026-10-08T06:30", "2026-10-08T07:25")], "2026-10-08");
  assert.deepEqual(layoutColumns(segs).map((p) => p.cols), [1, 1]);
});

test("列分割：許容幅を超えて重なれば2列", () => {
  const segs = segmentsForDay([ev("a", "2026-10-08T09:00", "2026-10-08T10:10"), ev("b", "2026-10-08T10:00", "2026-10-08T11:00")], "2026-10-08");
  assert.deepEqual(layoutColumns(segs).map((p) => p.cols), [2, 2]);
});

test("列分割：短いイベント同士でも同時に始まれば2列", () => {
  const segs = segmentsForDay([ev("a", "2026-10-08T09:00", "2026-10-08T09:03"), ev("b", "2026-10-08T09:00", "2026-10-08T09:04")], "2026-10-08");
  assert.deepEqual(layoutColumns(segs).map((p) => p.cols), [2, 2]);
});

// v1.7.0 B1：週表示の重なり

test("週表示：広い列では横に均等に並べる", () => {
  assert.deepEqual(weekBlockGeometry(1, 3, 150), { left: 50, width: 50 });
  assert.deepEqual(weekBlockGeometry(0, 1, 53), { left: 0, width: 53 });
});

test("週表示：狭い列（53px・3件）は最小幅26pxを保ってずらして重ねる", () => {
  const boxes = [0, 1, 2].map((c) => weekBlockGeometry(c, 3, 53));
  for (const b of boxes) assert.equal(b.width, WEEK_MIN_BLOCK_PX);
  assert.deepEqual(boxes.map((b) => b.left), [0, 13.5, 27]);
  // 右端の予定も列からはみ出さない
  assert.ok(boxes[2].left + boxes[2].width <= 53);
});

test("週表示：横に並べるかずらすかの境は 列の幅＝列数×最小幅", () => {
  assert.deepEqual(weekBlockGeometry(1, 2, 52), { left: 26, width: 26 });
  assert.deepEqual(weekBlockGeometry(1, 2, 51), { left: 25, width: 26 });
});

test("週表示：CSSは min()/max() で同じ計算を書く", () => {
  assert.deepEqual(weekBlockBox(0, 1), { left: "1px", width: "calc(100% - 3px)" });
  const b = weekBlockBox(2, 3);
  assert.match(b.left, /min\(33\.3+\d*%, \(100% - 29px\) \/ 2\) \* 2/);
  assert.match(b.width, /max\(calc\(33\.3+\d*% - 3px\), 26px\)/);
});

test("週表示：4件以上重なった塊は、最初の2列だけ出して3列目以降を「+n」にまとめる", () => {
  const segs = segmentsForDay([
    ev("a", "2026-10-08T09:00", "2026-10-08T12:00"),
    ev("b", "2026-10-08T09:30", "2026-10-08T12:00"),
    ev("c", "2026-10-08T10:00", "2026-10-08T12:00"),
    ev("d", "2026-10-08T10:30", "2026-10-08T12:30"),
    ev("e", "2026-10-08T13:00", "2026-10-08T14:00"),
    ev("f", "2026-10-08T13:30", "2026-10-08T15:00"),
  ], "2026-10-08");
  const { blocks, summaries } = splitWeekClusters(layoutColumns(segs));
  assert.deepEqual(blocks.map((p) => [p.event.id, p.col, p.cols]), [["a", 0, 2], ["b", 1, 2], ["e", 0, 2], ["f", 1, 2]]);
  assert.equal(summaries.length, 1);
  assert.deepEqual(summaries[0].items.map((p) => p.event.id), ["c", "d"]);
  assert.equal(summaries[0].startMin, 10 * 60);
  assert.equal(summaries[0].endMin, 12 * 60 + 30);
});

test("週表示：3件の重なりはまとめない（ずらして重ねる）", () => {
  const segs = segmentsForDay([
    ev("a", "2026-10-08T09:00", "2026-10-08T12:00"),
    ev("b", "2026-10-08T09:30", "2026-10-08T12:00"),
    ev("c", "2026-10-08T10:00", "2026-10-08T12:00"),
  ], "2026-10-08");
  const { blocks, summaries } = splitWeekClusters(layoutColumns(segs));
  assert.equal(blocks.length, 3);
  assert.equal(summaries.length, 0);
});

test("週表示：列数が同じでも別の塊は別の「+n」になる", () => {
  const four = (h: number, p: string) => [0, 1, 2, 3].map((i) => ev(`${p}${i}`, `2026-10-08T${String(h).padStart(2, "0")}:0${i}`, `2026-10-08T${String(h + 1).padStart(2, "0")}:00`));
  const segs = segmentsForDay([...four(9, "x"), ...four(14, "y")], "2026-10-08");
  const { summaries } = splitWeekClusters(layoutColumns(segs));
  assert.equal(summaries.length, 2);
});
