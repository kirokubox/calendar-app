import assert from "node:assert/strict";
import test from "node:test";
import { defaultSettings } from "../src/constants.js";
import { eventDefaults } from "../src/migrate.js";
import { detourThreshold, pairRuns, pairSummaries } from "../src/markerLogic.js";
import { computeReview, equivalentPreviousCutoff, periodOf, planOnlyReviewEvents, shiftPeriod } from "../src/reviewLogic.js";
import { isRoutineEvent, isRoutinePlace, yearPeople, yearPlaces, yearMonths } from "../src/yearLogic.js";
import { migratePlaceSettings } from "../src/placeLogic.js";
import type { CalendarEvent, Marker } from "../src/types.js";

const stamp = "2026-01-01T00:00:00.000Z";
const event = (id: string, title: string, start: string, end: string): CalendarEvent => ({
  ...eventDefaults(), id, title, start, end, allDay: false, colorId: null, kind: "actual", createdAt: stamp, updatedAt: stamp,
});
const marker = (id: string, label: string, at: string): Marker => ({ id, label, at, createdAt: stamp, updatedAt: stamp });

test("年の境目で切り、前年を今年と同じ経過時間で比べる", () => {
  const year = periodOf("year", "2026-11-23", 1);
  assert.deepEqual(year, { kind: "year", start: "2026-01-01", end: "2027-01-01" });
  assert.deepEqual(shiftPeriod(year, -1), { kind: "year", start: "2025-01-01", end: "2026-01-01" });
  const now = "2026-02-01T12:00";
  assert.equal(equivalentPreviousCutoff(year, shiftPeriod(year, -1), now), "2025-02-01T12:00");
  const stats = computeReview([event("a", "年またぎ", "2025-12-31T23:00", "2026-01-01T01:00")], [], year, true, now);
  assert.equal(stats.byColor.default, 60);
  const months = yearMonths(stats, defaultSettings());
  assert.equal(months.length, 12);
  assert.equal(months[0].total, 31 * 1440);
  assert.equal(months[1].total, 12 * 60);
  assert.equal(months[2].total, 0);
});

test("年の上位は通常の人・場所を除き、切り替えで含める", () => {
  const base = defaultSettings();
  base.categoryParents["1"] = "仕事";
  base.categoryParents["2"] = "自由時間";
  const period = periodOf("year", "2026-06-01", 1);
  const events = [
    { ...event("work", "勤務", "2026-01-02T09:00", "2026-01-02T17:00"), colorId: "1", people: ["同僚"], places: ["職場"] },
    { ...event("trip", "散歩", "2026-01-03T10:00", "2026-01-03T12:00"), colorId: "2", people: ["友人"], places: ["外出先＞公園", "移動＞電車", "自宅"] },
  ];
  // 種類の無い「自宅」は、移るときに前の当て方どおり家になる（v2.0.0）
  const settings = migratePlaceSettings(base, events, []);
  const cutoff = "2026-02-01T00:00";
  const stats = computeReview(events, [], period, true, cutoff);
  assert.deepEqual(yearPeople(events, period, cutoff, cutoff, false, settings).map((p) => p.name), ["友人"]);
  assert.deepEqual(yearPeople(events, period, cutoff, cutoff, true, settings).map((p) => p.name), ["同僚", "友人"]);
  assert.deepEqual(yearPlaces(stats, events, [], period, cutoff, false, settings).map((p) => p.label), ["外出先＞公園"]);
  assert.equal(yearPlaces(stats, events, [], period, cutoff, true, settings).length, 4);
  assert.equal(yearPlaces(stats, events, [], period, cutoff, false, settings)[0].days, 1);
});

test("古い電車と通勤の寄り道を除き、含めると戻す", () => {
  const settings = defaultSettings();
  const period = periodOf("year", "2026-06-01", 1);
  const events = [
    { ...event("commute", "通勤", "2026-01-02T08:00", "2026-01-02T09:00"), colorId: "3", subcategory: "通勤", people: ["同僚"], places: ["外出先＞売店"] },
    { ...event("trip", "散歩", "2026-01-03T10:00", "2026-01-03T11:00"), places: ["電車", "外出先＞公園"] },
  ];
  const cutoff = "2026-02-01T00:00";
  const stats = computeReview(events, [], period, true, cutoff);
  // 名前からは当てない（v2.0.0）。移るときに前の当て方どおり移動を付けた端末では外れる
  assert.equal(isRoutinePlace("電車"), false);
  const migrated = migratePlaceSettings(settings, events, []);
  assert.equal(isRoutinePlace("電車", migrated), true);
  assert.equal(isRoutineEvent(events[0], period, cutoff, settings), true);
  assert.deepEqual(yearPlaces(stats, events, [], period, cutoff, false, migrated).map((place) => place.label), ["外出先＞公園"]);
  assert.deepEqual(yearPlaces(stats, events, [], period, cutoff, true, migrated).map((place) => place.label).sort(), ["外出先＞公園", "外出先＞売店", "電車"].sort());
  assert.deepEqual(yearPeople(events, period, cutoff, cutoff, false, settings).map((person) => person.name), []);
});

test("週・月でも人と場所を除外でき、10件を超える行は一覧用に残る", () => {
  const settings = defaultSettings();
  settings.categoryParents["1"] = "仕事";
  const events = [
    { ...event("work", "仕事", "2026-11-02T09:00", "2026-11-02T10:00"), colorId: "1", people: ["同僚"], places: ["職場"] },
    ...Array.from({ length: 12 }, (_, i) => ({ ...event(`friend-${i}`, "散歩", "2026-11-03T10:00", "2026-11-03T11:00"), people: [`友人${i}`], places: [`外出先＞公園${i}`] })),
  ];
  const cutoff = "2026-11-08T00:00";
  for (const kind of ["week", "month"] as const) {
    const period = periodOf(kind, "2026-11-03", 1);
    const stats = computeReview(events, [], period, true, cutoff);
    assert.equal(yearPeople(events, period, cutoff, cutoff, false, settings).length, 12);
    assert.equal(yearPeople(events, period, cutoff, cutoff, true, settings).length, 13);
    assert.equal(yearPlaces(stats, events, [], period, cutoff, false, settings).length, 12);
    assert.equal(yearPlaces(stats, events, [], period, cutoff, true, settings).length, 13);
  }
});

test("区間は途中の再開始・日またぎ・24時間超え・未対を処理する（v1.9.0）", () => {
  const go = { id: "go", start: "出発", end: "到着", name: "行き" };
  const back = { id: "back", start: "退出", end: "帰着", name: "帰り" };
  const markers = [
    marker("a", "出発", "2026-01-02T08:00"),
    marker("b", "出発", "2026-01-02T08:10"),
    marker("c", "到着", "2026-01-02T09:00"),
    marker("d", "退出", "2026-01-02T23:50"),
    marker("e", "帰着", "2026-01-03T00:20"),
    marker("f", "出発", "2026-01-03T09:00"),
    marker("g", "退出", "2026-01-04T22:00"),
    marker("h", "帰着", "2026-01-06T05:00"),
  ];
  const runs = pairRuns(markers, go);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].start.id, "b");
  assert.equal(runs[0].minutes, 50);
  const backRuns = pairRuns(markers, back);
  assert.deepEqual(backRuns.map((r) => r.minutes), [30]);
  const summary = pairSummaries(markers, [go, back], [], "2026-01-01", "2026-02-01");
  assert.equal(summary[0].average, 50);
  assert.equal(summary[1].count, 1);
});

test("予定専用の振り返りは有効な予定だけを数え、元データを変えない", () => {
  const plan = { ...event("p", "予定", "2026-01-02T10:00", "2026-01-02T11:00"), kind: "plan" as const };
  const cancel = { ...event("c", "中止", "2026-01-02T11:00", "2026-01-02T12:00"), kind: "plan" as const, status: "cancelled" as const };
  const actual = event("a", "実績", "2026-01-02T12:00", "2026-01-02T13:00");
  const input = [plan, cancel, actual];
  const mapped = planOnlyReviewEvents(input);
  assert.deepEqual(mapped.map((e) => e.id), ["p"]);
  assert.equal(mapped[0].kind, "actual");
  assert.equal(plan.kind, "plan");
  assert.equal(computeReview(mapped, [], periodOf("month", "2026-01-02", 1)).byColor.default, 60);
});

test("寄り道の基準：ふだんの1.5倍（分に丸める）。ふだんが決まらなければ null（v1.15.0）", () => {
  assert.equal(detourThreshold(52), 78);
  assert.equal(detourThreshold(45), 68);
  assert.equal(detourThreshold(null), null);
});
