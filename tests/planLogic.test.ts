import assert from "node:assert/strict";
import test from "node:test";
import { monthCellItems } from "../src/eventLogic.js";
import { eventDefaults } from "../src/migrate.js";
import {
  applyCancel, applyUncancel, buildRevision, continueRange, diffSnapshots, isLinkedPlan, isUnconfirmed,
  layoutDayWithPlans, linkedPlanIds, planLabel, planVariant, recordActualRange, remainingPlanRanges, revisionsOfPlan, shouldRecordRevision, snapshotOf, unlinkActuals,
} from "../src/planLogic.js";
import type { CalendarEvent } from "../src/types.js";

function ev(id: string, title: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, title, start, end, allDay: false, colorId: null, kind: "plan", createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z", ...eventDefaults(), ...extra };
}

function idMaker(): () => string {
  let n = 0;
  return () => `id${++n}`;
}

test("リンク判定：planIdで参照された予定がリンク済み", () => {
  const events = [
    ev("p1", "会議", "2026-10-08T10:00", "2026-10-08T11:00"),
    ev("p2", "散歩", "2026-10-08T12:00", "2026-10-08T13:00"),
    ev("a1", "会議", "2026-10-08T10:05", "2026-10-08T11:00", { kind: "actual", planId: "p1" }),
  ];
  const linked = linkedPlanIds(events);
  assert.deepEqual([...linked], ["p1"]);
  assert.equal(isLinkedPlan(events[0], linked), true);
  assert.equal(isLinkedPlan(events[1], linked), false);
  assert.equal(isLinkedPlan(events[2], linked), false);
  assert.equal(planVariant(events[0], linked), "linked");
  assert.equal(planVariant(events[1], linked), "normal");
  assert.equal(planVariant(ev("c", "x", "2026-10-08T10:00", "2026-10-08T11:00", { status: "cancelled" }), linked), "cancelled");
});

test("未確定判定：過ぎた・有効・リンクなしの予定だけ", () => {
  const now = "2026-10-08T12:00";
  const none = new Set<string>();
  assert.equal(isUnconfirmed(ev("a", "x", "2026-10-08T10:00", "2026-10-08T11:00"), none, now), true);
  assert.equal(isUnconfirmed(ev("a", "x", "2026-10-08T10:00", "2026-10-08T12:00"), none, now), false, "終了＝現在はまだ過ぎていない");
  assert.equal(isUnconfirmed(ev("a", "x", "2026-10-08T13:00", "2026-10-08T14:00"), none, now), false, "未来");
  assert.equal(isUnconfirmed(ev("a", "x", "2026-10-08T10:00", "2026-10-08T11:00"), new Set(["a"]), now), false, "リンク済み");
  assert.equal(isUnconfirmed(ev("a", "x", "2026-10-08T10:00", "2026-10-08T11:00", { status: "cancelled" }), none, now), false, "キャンセル");
  assert.equal(isUnconfirmed(ev("a", "x", "2026-10-08T10:00", "2026-10-08T11:00", { kind: "actual" }), none, now), false, "実績");
});

test("日の切り分け：終了した実績化済み予定とキャンセルは背面", () => {
  const events = [
    ev("p1", "会議", "2026-10-08T10:00", "2026-10-08T11:00"),
    ev("a1", "会議", "2026-10-08T10:00", "2026-10-08T11:00", { kind: "actual", planId: "p1" }),
    ev("c1", "中止", "2026-10-08T10:00", "2026-10-08T11:00", { status: "cancelled" }),
    ev("n1", "別件", "2026-10-08T10:30", "2026-10-08T11:30", { kind: "actual" }),
  ];
  const { front, back } = layoutDayWithPlans(events, "2026-10-08", linkedPlanIds(events));
  assert.deepEqual(front.map((s) => s.event.id).sort(), ["a1", "n1"]);
  assert.equal(front[0].cols, 2, "前面の2件だけで2列");
  assert.deepEqual(back.map((b) => [b.seg.event.id, b.variant]), [["p1", "linked"], ["c1", "cancelled"]]);
});

test("予定の未消化範囲：実績化した部分だけを引き、残りを時刻順に返す", () => {
  const plan = ev("p1", "午後有休", "2026-10-08T13:00", "2026-10-08T17:30");
  const events = [
    plan,
    ev("a1", "昼食", "2026-10-08T13:00", "2026-10-08T14:00", { kind: "actual", planId: "p1" }),
    ev("a2", "散歩", "2026-10-08T15:00", "2026-10-08T16:30", { kind: "actual", planId: "p1" }),
  ];
  assert.deepEqual(remainingPlanRanges(plan, events), [
    { start: "2026-10-08T14:00", end: "2026-10-08T15:00" },
    { start: "2026-10-08T16:30", end: "2026-10-08T17:30" },
  ]);
  const { front, back } = layoutDayWithPlans(events, "2026-10-08", linkedPlanIds(events), "2026-10-08T16:45");
  const remains = front.filter((segment) => segment.event.id === "p1");
  assert.deepEqual(remains.map((segment) => [segment.startMin, segment.endMin]), [[840, 900], [990, 1050]]);
  assert.equal(back.length, 0);
});

test("終了した予定は遅れ・早上がり・分割実績でも元予定を背面に1つだけ出す", () => {
  const plan = ev("p1", "遊び", "2026-11-03T14:00", "2026-11-03T17:00");
  const cases = [
    [ev("a1", "遊び", "2026-11-03T14:30", "2026-11-03T17:00", { kind: "actual", planId: "p1" })],
    [ev("a1", "遊び", "2026-11-03T14:00", "2026-11-03T16:30", { kind: "actual", planId: "p1" })],
    [
      ev("a1", "遊び1", "2026-11-03T14:15", "2026-11-03T15:00", { kind: "actual", planId: "p1" }),
      ev("a2", "遊び2", "2026-11-03T15:30", "2026-11-03T16:45", { kind: "actual", planId: "p1" }),
    ],
  ];
  for (const actuals of cases) {
    const events = [plan, ...actuals];
    const { front, back } = layoutDayWithPlans(events, "2026-11-03", linkedPlanIds(events), "2026-11-03T18:00");
    assert.equal(front.some((segment) => segment.event.id === plan.id), false, "予定の残りは前面へ出さない");
    assert.deepEqual(back.map((item) => [item.seg.event.id, item.variant]), [["p1", "linked"]]);
    assert.equal(front.filter((segment) => segment.event.kind === "actual").length, actuals.length);
  }
});

test("まだ終わっていないリンク済み予定は残りを前面に出す", () => {
  const plan = ev("p1", "作業", "2026-11-03T14:00", "2026-11-03T17:00");
  const actual = ev("a1", "作業", "2026-11-03T14:00", "2026-11-03T15:00", { kind: "actual", planId: "p1" });
  const events = [plan, actual];
  const { front, back } = layoutDayWithPlans(events, "2026-11-03", linkedPlanIds(events), "2026-11-03T15:30");
  assert.deepEqual(front.filter((segment) => segment.event.id === "p1").map((segment) => [segment.startMin, segment.endMin]), [[900, 1020]]);
  assert.equal(back.length, 0);
});

test("予定の未消化範囲：予定通りの実績と終日予定は消化済みになる", () => {
  const timed = ev("p1", "会議", "2026-10-08T10:00", "2026-10-08T11:00");
  const actual = ev("a1", "会議", "2026-10-08T10:00", "2026-10-08T11:00", { kind: "actual", planId: "p1" });
  assert.deepEqual(remainingPlanRanges(timed, [timed, actual]), []);
  const allDay = ev("p2", "デート", "2026-10-08T00:00", "2026-10-09T00:00", { allDay: true });
  const allDayActual = ev("a2", "映画", "2026-10-08T14:00", "2026-10-08T16:00", { kind: "actual", planId: "p2" });
  assert.deepEqual(remainingPlanRanges(allDay, [allDay, allDayActual]), []);
});

test("月表示：リンク済みの予定とキャンセルは出さない", () => {
  const events = [
    ev("p1", "会議", "2026-10-08T10:00", "2026-10-08T11:00"),
    ev("a1", "会議", "2026-10-08T10:00", "2026-10-08T11:00", { kind: "actual", planId: "p1" }),
    ev("c1", "中止", "2026-10-08T12:00", "2026-10-08T13:00", { status: "cancelled" }),
    ev("p2", "未確定", "2026-10-08T14:00", "2026-10-08T15:00"),
  ];
  const cell = monthCellItems(events, "2026-10-08", 3, linkedPlanIds(events));
  assert.deepEqual(cell.shown.map((e) => e.id), ["a1", "p2"]);
});

test("月表示：一部だけ実績化した予定は残りがあるため表示する", () => {
  const events = [
    ev("p1", "午後有休", "2026-10-08T13:00", "2026-10-08T17:30"),
    ev("a1", "散歩", "2026-10-08T13:00", "2026-10-08T14:00", { kind: "actual", planId: "p1" }),
  ];
  const cell = monthCellItems(events, "2026-10-08", 3, linkedPlanIds(events));
  assert.deepEqual(cell.shown.map((e) => e.id).sort(), ["a1", "p1"]);
});

test("履歴差分判定：対象項目が変わったときだけ、予定の変更前を残す", () => {
  const before = ev("p1", "会議", "2026-10-08T10:00", "2026-10-08T11:00");
  assert.equal(shouldRecordRevision(before, { ...before, updatedAt: "later", kind: "plan" }), false, "updatedAtだけ変わっても残さない");
  assert.equal(shouldRecordRevision(before, { ...before, title: "会議2" }), true);
  assert.equal(shouldRecordRevision(before, { ...before, start: "2026-10-08T10:30" }), true);
  assert.equal(shouldRecordRevision(before, { ...before, people: ["A"] }), true);
  assert.equal(shouldRecordRevision(before, { ...before, status: "cancelled" }), true);
  assert.equal(shouldRecordRevision(before, { ...before, cancelReason: "雨" }), true);
  assert.equal(shouldRecordRevision(before, { ...before, colorId: "3" }), true);
  assert.equal(shouldRecordRevision(undefined, before), false, "新規は履歴なし");
  assert.equal(shouldRecordRevision({ ...before, kind: "actual" }, { ...before, title: "x", kind: "actual" }), false, "実績は対象外");

  const rev = buildRevision(before, "2026-10-08T00:00:00.000Z", idMaker());
  assert.equal(rev.planId, "p1");
  assert.equal(rev.snapshot.title, "会議");
  const diffs = diffSnapshots(rev.snapshot, snapshotOf({ ...before, title: "会議2", people: ["A"], status: "cancelled" }));
  assert.deepEqual(diffs.map((d) => [d.label, d.before, d.after]), [
    ["タイトル", "会議", "会議2"],
    ["人", "（なし）", "A"],
    ["状態", "有効", "中止"],
  ]);
  assert.deepEqual(diffSnapshots(rev.snapshot, snapshotOf(before)), []);
});

test("キャンセルと取り消し・履歴の取り出し・削除時のリンク解除", () => {
  const plan = ev("p1", "会議", "2026-10-08T10:00", "2026-10-08T11:00");
  const cancelled = applyCancel(plan, " 雨 ", "s1");
  assert.deepEqual([cancelled.status, cancelled.cancelReason], ["cancelled", "雨"]);
  const back = applyUncancel(cancelled, "s2");
  assert.deepEqual([back.status, back.cancelReason], ["active", ""]);

  const mk = idMaker();
  const revs = [buildRevision(plan, "2026-10-08T01:00:00.000Z", mk), buildRevision(plan, "2026-10-08T03:00:00.000Z", mk), buildRevision({ ...plan, id: "p2" }, "2026-10-08T02:00:00.000Z", mk)];
  assert.deepEqual(revisionsOfPlan(revs, "p1").map((r) => r.changedAt), ["2026-10-08T03:00:00.000Z", "2026-10-08T01:00:00.000Z"]);

  const events = [plan, ev("a1", "会議", "2026-10-08T10:00", "2026-10-08T11:00", { kind: "actual", planId: "p1" }), ev("a2", "別", "2026-10-08T12:00", "2026-10-08T13:00", { kind: "actual", planId: "p2" })];
  const unlinked = unlinkActuals(events, "p1", "s3");
  assert.deepEqual(unlinked.map((e) => [e.id, e.planId]), [["a1", null]]);
  assert.equal(planLabel(plan), "会議 10:00–11:00");
  assert.equal(planLabel(ev("p", "旅行", "2026-10-08T00:00", "2026-10-09T00:00", { allDay: true })), "旅行 終日");
});

test("この予定の続きを記録：開始＝この予定から作った実績の最も遅い終了、終了＝現在（5分丸め）", () => {
  const plan = { ...eventDefaults(), id: "p", title: "仕事", start: "2026-10-14T12:45", end: "2026-10-14T17:30", allDay: false, colorId: "11", kind: "plan" as const, createdAt: "x", updatedAt: "x" };
  const a1 = { ...plan, id: "a1", kind: "actual" as const, planId: "p", start: "2026-10-14T12:45", end: "2026-10-14T15:15" };
  const a2 = { ...plan, id: "a2", kind: "actual" as const, planId: "p", start: "2026-10-14T15:15", end: "2026-10-14T17:30" };
  assert.deepEqual(continueRange([a1, a2], plan, "2026-10-14T18:42"), { start: "2026-10-14T17:30", end: "2026-10-14T18:40" });
  // 現在が開始より前なら開始+60分
  assert.deepEqual(continueRange([a1, a2], plan, "2026-10-14T17:20"), { start: "2026-10-14T17:30", end: "2026-10-14T18:30" });
});

test("日の切り分け（v0.10.0）：実績と重なる未確定の予定は背面、重ならない未確定は前面のまま", () => {
  const events = [
    ev("u1", "会議", "2026-11-18T13:00", "2026-11-18T15:00"),
    ev("a1", "仕事", "2026-11-18T13:20", "2026-11-18T16:40", { kind: "actual" }),
    ev("u2", "散歩", "2026-11-18T20:00", "2026-11-18T21:00"),
    ev("c1", "ジム", "2026-11-18T17:00", "2026-11-18T18:00", { status: "cancelled" }),
    ev("c2", "読書", "2026-11-18T22:00", "2026-11-18T23:00", { status: "cancelled" }),
    ev("a2", "カフェ", "2026-11-18T16:40", "2026-11-18T17:30", { kind: "actual" }),
  ];
  const { front, back } = layoutDayWithPlans(events, "2026-11-18", linkedPlanIds(events), "2026-11-19T00:00");
  assert.deepEqual(front.map((s) => s.event.id).sort(), ["a1", "a2", "u2"]);
  assert.ok(front.filter((s) => s.event.id === "a1").every((s) => s.cols === 1), "未確定の予定で実績が半分の幅にならない");
  assert.deepEqual(back.map((b) => [b.seg.event.id, b.variant, b.covered]), [
    ["u1", "unconfirmed", true],
    ["c1", "cancelled", true],
    ["c2", "cancelled", false],
  ]);
});

test("日の切り分け（v0.10.0）：まだ終わっていない予定は、実績と重なっても前面のまま", () => {
  const events = [
    ev("p1", "会議", "2026-11-18T13:00", "2026-11-18T15:00"),
    ev("a1", "仕事", "2026-11-18T13:20", "2026-11-18T14:00", { kind: "actual" }),
  ];
  const { front } = layoutDayWithPlans(events, "2026-11-18", linkedPlanIds(events), "2026-11-18T14:00");
  assert.deepEqual(front.map((s) => s.event.id).sort(), ["a1", "p1"]);
});

test("実績を入力の時刻：予定の途中なら終わりを今（5分に丸める）、前後は予定の残りのまま（v1.1.0）", () => {
  const plan = ev("p1", "作業", "2026-11-25T13:00", "2026-11-25T15:00");
  assert.deepEqual(recordActualRange(plan, [plan], "2026-11-25T14:22"), { start: "2026-11-25T13:00", end: "2026-11-25T14:20" });
  assert.deepEqual(recordActualRange(plan, [plan], "2026-11-25T12:30"), { start: "2026-11-25T13:00", end: "2026-11-25T15:00" });
  assert.deepEqual(recordActualRange(plan, [plan], "2026-11-25T16:00"), { start: "2026-11-25T13:00", end: "2026-11-25T15:00" });
  // 13:00〜13:30 がもう実績なら、残り 13:30〜 の途中で今まで
  const done = ev("a1", "作業", "2026-11-25T13:00", "2026-11-25T13:30", { kind: "actual", planId: "p1" });
  assert.deepEqual(recordActualRange(plan, [plan, done], "2026-11-25T14:00"), { start: "2026-11-25T13:30", end: "2026-11-25T14:00" });
  // 丸めると始まりと同じになるときは残りのまま
  assert.deepEqual(recordActualRange(plan, [plan], "2026-11-25T13:01"), { start: "2026-11-25T13:00", end: "2026-11-25T15:00" });
});
