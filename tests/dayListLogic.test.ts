import assert from "node:assert/strict";
import { test } from "node:test";
import { dayListGroups, dayListTime } from "../src/dayListLogic.js";
import { eventDefaults } from "../src/migrate.js";
import type { CalendarEvent } from "../src/types.js";

const DAY = "2026-10-08";
function ev(id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, title: id, start, end, allDay: false, colorId: null, kind: "plan", createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z", ...eventDefaults(), ...extra };
}
const shape = (events: CalendarEvent[], day = DAY) => dayListGroups(events, day).map((g) => [g.plan?.id ?? null, g.actuals.map((a) => a.id), g.recordedOn]);

test("月の一覧：予定だけ・対応する予定と実績・実績だけ・中止を、時刻順に1組ずつ出す", () => {
  const events = [
    ev("p-only", `${DAY}T18:00`, `${DAY}T19:00`),
    ev("p", `${DAY}T10:00`, `${DAY}T12:00`),
    ev("a2", `${DAY}T11:30`, `${DAY}T12:30`, { kind: "actual", planId: "p" }),
    ev("a1", `${DAY}T10:05`, `${DAY}T11:00`, { kind: "actual", planId: "p" }),
    ev("alone", `${DAY}T08:00`, `${DAY}T09:00`, { kind: "actual" }),
    ev("cancelled", `${DAY}T14:00`, `${DAY}T15:00`, { status: "cancelled" }),
    ev("other", "2026-10-09T00:00", "2026-10-09T01:00"),
  ];
  assert.deepEqual(shape(events), [
    [null, ["alone"], null],
    ["p", ["a1", "a2"], null],
    ["cancelled", [], null],
    ["p-only", [], null],
  ]);
  assert.deepEqual(shape(events, "2026-10-07"), []);
});

test("月の一覧：終日は先頭、日またぎは両方の日、実績が別の日なら予定にその日を添える", () => {
  const events = [
    ev("all", `${DAY}T00:00`, "2026-10-10T00:00", { allDay: true }),
    ev("sleep", "2026-10-07T23:00", `${DAY}T07:00`, { kind: "actual" }),
    ev("moved", `${DAY}T09:00`, `${DAY}T10:00`),
    ev("done", "2026-10-09T09:00", "2026-10-09T10:00", { kind: "actual", planId: "moved" }),
  ];
  assert.deepEqual(shape(events), [["all", [], null], [null, ["sleep"], null], ["moved", [], "2026-10-09"]]);
  assert.deepEqual(shape(events, "2026-10-07"), [[null, ["sleep"], null]]);
  // 実績の側の日には、対応する予定も添える
  assert.deepEqual(shape(events, "2026-10-09"), [["all", [], null], ["moved", ["done"], null]]);
});

test("月の一覧：消えた予定を指す実績は単独として出し、0分の記録も落とさない", () => {
  assert.deepEqual(shape([ev("a", `${DAY}T09:00`, `${DAY}T10:00`, { kind: "actual", planId: "gone" }), ev("zero", `${DAY}T00:00`, `${DAY}T00:00`, { kind: "unknown" })]),
    [[null, ["zero"], null], [null, ["a"], null]]);
});

test("月の一覧の時刻：日をまたぐ側だけ日付を付ける", () => {
  assert.equal(dayListTime(ev("a", `${DAY}T09:00`, `${DAY}T10:30`), DAY), "9:00–10:30");
  assert.equal(dayListTime(ev("a", "2026-10-07T23:00", `${DAY}T07:00`), DAY), "10/7 23:00–7:00");
  assert.equal(dayListTime(ev("a", `${DAY}T22:00`, "2026-10-09T00:00"), DAY), "22:00–24:00");
  assert.equal(dayListTime(ev("a", `${DAY}T22:00`, "2026-10-09T01:00"), DAY), "22:00–10/9 1:00");
  assert.equal(dayListTime(ev("a", `${DAY}T00:00`, "2026-10-09T00:00", { allDay: true }), DAY), "終日");
  assert.equal(dayListTime(ev("a", `${DAY}T00:00`, "2026-10-10T00:00", { allDay: true }), DAY), "終日（10/8〜10/9）");
});
