import assert from "node:assert/strict";
import test from "node:test";
import { diffMinutes } from "../src/dateUtils.js";
import { eventDefaults } from "../src/migrate.js";
import { buildIcs } from "../src/icsExport.js";
import { defaultSettings } from "../src/constants.js";
import { dayListGroups } from "../src/dayListLogic.js";
import { peopleInPeriod } from "../src/peopleLogic.js";
import { remainingPlanRanges } from "../src/planLogic.js";
import { computeReview, periodOf } from "../src/reviewLogic.js";
import { searchAll, summarizeHits } from "../src/searchLogic.js";
import { addCut, buildSplit, canSplit, cutDatesFor, cutLimits, distributeNagara, initialSplit, isValidCut, moveCut, partRange, removeCut, samePart } from "../src/splitLogic.js";
import type { CalendarEvent, Nagara } from "../src/types.js";

const T0 = "2026-12-01T00:00:00.000Z";
const STAMP = "2026-12-22T00:00:00.000Z";
function ev(start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return { ...eventDefaults(), id: "a", title: "友達と遊ぶ", start, end, allDay: false, colorId: "5", kind: "actual", createdAt: T0, updatedAt: T0, ...extra };
}
function ng(id: string, label: string, start: string | null, end: string | null, extra: Partial<Nagara> = {}): Nagara {
  return { id, label, type: "nagara", eventId: "a", start, end, createdAt: T0, updatedAt: T0, ...extra };
}
function ids() { let n = 0; return () => `n${++n}`; }
const D = "2026-12-20T";
const minutes = (list: Array<{ start: string | null; end: string | null }>) => list.reduce((s, x) => s + (x.start && x.end ? diffMinutes(x.start, x.end) : 0), 0);

test("分割できるのは、時刻のある実績・種別不明で1分より長いものだけ", () => {
  assert.equal(canSplit(ev(`${D}12:00`, `${D}12:02`)), true);
  assert.equal(canSplit(ev(`${D}12:00`, `${D}12:01`)), false);
  assert.equal(canSplit(ev(`${D}12:00`, `${D}13:00`, { kind: "unknown" })), true);
  assert.equal(canSplit(ev(`${D}12:00`, `${D}13:00`, { kind: "plan" })), false);
  assert.equal(canSplit(ev(`${D}00:00`, "2026-12-21T00:00", { allDay: true })), false);
});

test("外出の例：4件に分けて合計5時間30分。先頭が元の記録、後ろは写真・メモ・印を持たず予定との関連は残る", () => {
  const e = ev(`${D}12:00`, `${D}17:30`, {
    memo: "全体のメモ", photoIds: ["ph1", "ph2"], planId: "p1", people: ["友達"], places: ["駅前"],
    recurrenceId: "r1", recurrenceDate: "2026-12-20", source: "google", googleEventId: "g1", original: { id: "g1" }, importedAt: T0,
  });
  let d = initialSplit(e);
  // 選ぶ順は前後してよい
  d = addCut(d, `${D}14:00`, "x"); d = addCut(d, `${D}12:15`, "y"); d = addCut(d, `${D}12:40`, "z");
  d = { ...d, parts: d.parts.map((p, i) => ({ ...p, title: ["待ち合わせ", "移動", "外食", "買い物"][i] })) };
  const before = structuredClone(e);
  const { putEvents } = buildSplit(e, d, [], STAMP, ids());
  assert.deepEqual(putEvents.map((x) => [x.title, x.start.slice(11), x.end.slice(11)]), [
    ["待ち合わせ", "12:00", "12:15"], ["移動", "12:15", "12:40"], ["外食", "12:40", "14:00"], ["買い物", "14:00", "17:30"],
  ]);
  assert.equal(minutes(putEvents), 330);
  assert.equal(putEvents[0].id, "a");
  assert.deepEqual([putEvents[0].memo, putEvents[0].photoIds, putEvents[0].recurrenceId, putEvents[0].googleEventId, putEvents[0].createdAt], ["全体のメモ", ["ph1", "ph2"], "r1", "g1", T0]);
  for (const x of putEvents.slice(1)) {
    assert.deepEqual([x.memo, x.photoIds, x.recurrenceId, x.recurrenceDate, x.googleEventId, x.original, x.importedAt, x.source], ["", undefined, null, null, null, null, null, "app"]);
    assert.deepEqual(x.people, ["友達"]);
  }
  assert.ok(putEvents.every((x) => x.planId === "p1" && x.kind === "actual"));
  assert.equal(new Set(putEvents.map((x) => x.id)).size, 4);
  assert.deepEqual(e, before, "元の記録は書き換えない");
});

test("勤務と残業：17:30〜18:23は53分", () => {
  const d = addCut(initialSplit(ev(`${D}09:00`, `${D}18:23`)), `${D}17:30`, "x");
  const { putEvents } = buildSplit(ev(`${D}09:00`, `${D}18:23`), d, [], STAMP, ids());
  assert.equal(minutes([putEvents[1]]), 53);
  assert.equal(minutes(putEvents), 563);
});

test("種別不明は不明のまま分ける", () => {
  const e = ev(`${D}12:00`, `${D}13:00`, { kind: "unknown" });
  assert.deepEqual(buildSplit(e, addCut(initialSplit(e), `${D}12:30`, "x"), [], STAMP, ids()).putEvents.map((x) => x.kind), ["unknown", "unknown"]);
});

test("区切りの範囲：開始・終了・同じ時刻は不可。動かすときは隣を越えられない", () => {
  let d = initialSplit(ev(`${D}12:00`, `${D}13:00`));
  for (const t of ["12:00", "13:00", "11:59", "13:01"]) assert.equal(isValidCut(d, null, `${D}${t}`), false, t);
  assert.equal(isValidCut(d, null, `${D}12:01`), true);
  assert.equal(isValidCut(d, null, `${D}12:59`), true);
  d = addCut(addCut(d, `${D}12:20`, "x"), `${D}12:40`, "y");
  assert.equal(isValidCut(d, null, `${D}12:20`), false);
  assert.equal(addCut(d, `${D}12:20`, "z"), d);
  assert.deepEqual(cutLimits(d, 0), { min: `${D}12:01`, max: `${D}12:39` });
  assert.equal(moveCut(d, 0, `${D}12:40`), d);
  assert.equal(moveCut(d, 0, `${D}12:50`), d);
  assert.deepEqual(moveCut(d, 0, `${D}12:39`).cuts, [`${D}12:39`, `${D}12:40`]);
});

test("追加は内容を引き継ぎ、移動は内容を変えず、削除は前を残す", () => {
  let d = addCut(initialSplit(ev(`${D}12:00`, `${D}13:00`, { people: ["友達"] })), `${D}12:30`, "x");
  assert.equal(samePart(d.parts[0], d.parts[1]), true);
  d = { ...d, parts: [d.parts[0], { ...d.parts[1], title: "外食" }] };
  assert.equal(samePart(d.parts[0], d.parts[1]), false);
  assert.deepEqual(moveCut(d, 0, `${D}12:10`).parts, d.parts);
  const removed = removeCut(d, 0);
  assert.deepEqual([removed.cuts, removed.parts.map((p) => p.title)], [[], ["友達と遊ぶ"]]);
  // 後ろの区間をさらに分けると、その内容を引き継ぐ
  assert.deepEqual(addCut(d, `${D}12:45`, "y").parts.map((p) => p.title), ["友達と遊ぶ", "外食", "外食"]);
});

test("日またぎ：時刻から日を決め、24時間を超えると日付の候補が2つになる", () => {
  const night = initialSplit(ev(`${D}23:00`, "2026-12-21T02:00"));
  assert.deepEqual(cutDatesFor(cutLimits(night, null), "01:00"), ["2026-12-21"]);
  assert.deepEqual(cutDatesFor(cutLimits(night, null), "23:30"), ["2026-12-20"]);
  assert.deepEqual(cutDatesFor(cutLimits(night, null), "00:00"), ["2026-12-21"]);
  assert.deepEqual(cutDatesFor(cutLimits(night, null), "12:00"), []);
  assert.deepEqual(cutDatesFor(cutLimits(night, null), ""), []);
  const long = initialSplit(ev(`${D}10:00`, "2026-12-21T15:00"));
  assert.deepEqual(cutDatesFor(cutLimits(long, null), "12:00"), ["2026-12-20", "2026-12-21"]);
  const d = addCut(night, "2026-12-21T01:00", "x");
  assert.deepEqual(partRange(d, 1), { start: "2026-12-21T01:00", end: "2026-12-21T02:00" });
});

test("同時行動：全体は全区間、時間指定は切り分け、はみ出しは両端に残り、合計が変わらない", () => {
  const e = ev(`${D}12:00`, `${D}14:00`);
  const list = [
    ng("whole", "音楽", null, null),
    ng("timed", "動画", `${D}12:30`, `${D}13:30`),
    ng("over", "ラジオ", `${D}11:00`, `${D}15:00`),
    ng("before", "散歩", `${D}10:00`, `${D}10:30`),
    ng("place", "カフェ", `${D}13:10`, `${D}13:40`, { type: "place" }),
    ng("session", "配信", `${D}12:00`, `${D}14:00`, { eventId: null }),
    ng("other", "別の記録", null, null, { eventId: "zzz" }),
  ];
  const d = addCut(addCut(initialSplit(e), `${D}13:00`, "x"), `${D}13:20`, "y");
  const { putEvents, putNagara } = buildSplit(e, d, list, STAMP, ids());
  const after = [...list.filter((n) => !putNagara.some((p) => p.id === n.id)), ...putNagara];
  const of = (label: string) => after.filter((n) => n.label === label);
  assert.equal(of("音楽").length, 3);
  assert.deepEqual(new Set(of("音楽").map((n) => n.eventId)), new Set(putEvents.map((x) => x.id)));
  assert.equal(minutes(of("動画")), 60);
  assert.equal(minutes(of("ラジオ")), 240);
  assert.equal(minutes(of("カフェ")), 30);
  assert.ok(of("カフェ").every((n) => n.type === "place" && n.eventId !== "a"));
  assert.deepEqual(of("散歩").map((n) => [n.id, n.eventId]), [["before", "a"]]);
  assert.ok(!putNagara.some((n) => n.id === "session" || n.id === "other"));
  assert.equal(new Set(after.map((n) => n.id)).size, after.length, "idは重ならない");
});

test("同時行動は区切りを動かすたびに元から配り直す", () => {
  const own = [ng("t", "動画", `${D}12:30`, `${D}13:30`)];
  let d = addCut(initialSplit(ev(`${D}12:00`, `${D}14:00`)), `${D}13:00`, "x");
  for (const t of ["12:10", "13:50", "12:45"]) {
    d = moveCut(d, 0, `${D}${t}`);
    assert.equal(minutes(distributeNagara(d, own).flat()), 60, t);
  }
  assert.equal(minutes(distributeNagara(removeCut(d, 0), own).flat()), 60);
});

test("集計・検索・書き出し：分けても時間と日数は同じで、人と検索の件数だけ増える", () => {
  const plan = ev(`${D}12:00`, `${D}17:30`, { id: "p1", kind: "plan" });
  const e = ev(`${D}12:00`, `${D}17:30`, { planId: "p1", people: ["友達"] });
  const own = [ng("t", "音楽", null, null)];
  let d = initialSplit(e);
  for (const t of ["12:15", "12:40", "14:00"]) d = addCut(d, `${D}${t}`, t);
  const r = buildSplit(e, d, own, STAMP, ids());
  const before = [plan, e];
  const after = [plan, ...r.putEvents];
  const ngAfter = [...own, ...r.putNagara];
  const week = periodOf("week", "2026-12-20", 1);
  const now = "2026-12-22T12:00";
  const cutoff = "2026-12-28T00:00";
  const review = (events: CalendarEvent[], n: Nagara[]) => { const s = computeReview(events, n, week, true, cutoff, defaultSettings()); return s.byColor; };
  assert.deepEqual(review(after, ngAfter), review(before, own));
  const person = (events: CalendarEvent[]) => peopleInPeriod(events, week, cutoff, now).map((x) => [x.minutes, x.days, x.count]);
  assert.deepEqual([person(before), person(after)], [[[330, 1, 1]], [[330, 1, 4]]]);
  const q = { text: "友達と遊ぶ", field: "title" as const, from: "", to: "", kind: "actual" as const };
  const find = (events: CalendarEvent[]) => { const hits = searchAll(events, [], [], defaultSettings(), q); return [hits.length, summarizeHits(hits, now).totalMinutes]; };
  assert.deepEqual([find(before), find(after)], [[1, 330], [4, 330]]);
  assert.equal(dayListGroups(after, "2026-12-20").length, 1);
  assert.deepEqual(remainingPlanRanges(plan, after), []);
  assert.equal(buildIcs(r.putEvents, { from: null, to: null, exportedAt: STAMP }).match(/BEGIN:VEVENT/g)?.length, 4);
});
