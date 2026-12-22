import assert from "node:assert/strict";
import test from "node:test";
import { actualDraftFromPlan, actualRangeOf, clipPlanNagara, copyDraft, copyRange, draftFrom, draftRange, judgeKind, mergeClippedNagara, sameDraft } from "../src/entryDraft.js";
import { eventDefaults } from "../src/migrate.js";
import type { NagaraDraft } from "../src/nagaraLogic.js";
import { asksRecurrenceScope, kindChangeBlockReason } from "../src/planLogic.js";
import { isProtectedOccurrence, newRuleDefaults, reconcileRule, splitRuleFrom, ruleContentFromEvent } from "../src/recurrence.js";
import type { CalendarEvent } from "../src/types.js";

const T0 = "2026-12-01T00:00:00.000Z";
const D = "2026-12-22T";
function ev(extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return { ...eventDefaults(), id: "p", title: "通院", start: `${D}10:00`, end: `${D}11:00`, allDay: false, colorId: "5", kind: "plan", createdAt: T0, updatedAt: T0, ...extra };
}
const key = () => { let n = 0; return () => `k${++n}`; };
const music: NagaraDraft = { key: "m", id: "m", label: "音楽", start: `${D}10:30`, end: `${D}11:00` };

test("予定の途中で実績にすると今まで。元の予定は変わらず、同時行動は実績の時間に収まる", () => {
  const plan = ev();
  const before = structuredClone(plan);
  const a = actualDraftFromPlan(draftFrom(plan, plan, [music]), plan, [plan], `${D}10:45`, key());
  assert.deepEqual(draftRange(a), { start: `${D}10:00`, end: `${D}10:45` });
  assert.deepEqual(clipPlanNagara(a.nagara, draftRange(a)).map((n) => [n.id, n.start, n.end]), [[null, `${D}10:30`, `${D}10:45`]]);
  // 時刻を延ばすと元の時間に戻る
  assert.deepEqual(clipPlanNagara(a.nagara, { start: `${D}10:00`, end: `${D}11:00` })[0].end, `${D}11:00`);
  assert.deepEqual(plan, before);
});

test("予定で直した内容を引き継ぎ、手で直した時刻は自動の時刻より優先する", () => {
  const plan = ev();
  const d = { ...draftFrom(plan, plan), title: "歯医者" };
  assert.equal(actualDraftFromPlan(d, plan, [plan], `${D}10:45`, key()).title, "歯医者");
  assert.deepEqual(draftRange(actualDraftFromPlan(d, plan, [plan], `${D}10:45`, key())).end, `${D}10:45`);
  const moved = { ...d, endTime: "10:50" };
  assert.deepEqual(draftRange(actualDraftFromPlan(moved, plan, [plan], `${D}10:45`, key())), { start: `${D}10:00`, end: `${D}10:50` });
});

test("全部記録済みなら、最後の実績の終わりから始める。一部なら残り", () => {
  const plan = ev();
  const done = ev({ id: "a", kind: "actual", planId: "p" });
  assert.deepEqual(actualRangeOf(plan, [plan, done], `${D}11:32`), { start: `${D}11:00`, end: `${D}11:30` });
  const half = ev({ id: "a", kind: "actual", planId: "p", end: `${D}10:20` });
  assert.deepEqual(actualRangeOf(plan, [plan, half], `${D}12:00`), { start: `${D}10:20`, end: `${D}11:00` });
  const allDay = ev({ allDay: true, start: `${D}00:00`, end: "2026-12-23T00:00" });
  assert.deepEqual(actualRangeOf(allDay, [allDay, done], `${D}12:00`), { start: allDay.start, end: allDay.end });
});

test("収めた表示で直しても、触っていない物は元の時間を保ち、直した物はその時間になる", () => {
  const original: NagaraDraft[] = [{ ...music, fromPlan: true }, { key: "v", id: null, label: "動画", start: `${D}10:50`, end: `${D}11:00`, fromPlan: true }];
  const shown = clipPlanNagara(original, { start: `${D}10:00`, end: `${D}10:45` });
  assert.equal(shown.length, 1);
  const added = mergeClippedNagara(original, shown, [...shown, { key: "x", id: null, label: "ラジオ", start: null, end: null }]);
  assert.deepEqual(added.map((n) => [n.label, n.end]), [["音楽", `${D}11:00`], ["ラジオ", null], ["動画", `${D}11:00`]]);
  const edited = mergeClippedNagara(original, shown, [{ ...shown[0], end: `${D}10:40` }]);
  assert.deepEqual([edited[0].end, edited[0].fromPlan], [`${D}10:40`, false]);
  assert.deepEqual(mergeClippedNagara(original, shown, []).map((n) => n.label), ["動画"]);
});

test("下書きの比較は保存される内容だけを見る", () => {
  const d = draftFrom(ev(), ev(), [music]);
  assert.equal(sameDraft(d, { ...d, endDateTouched: true, lastDate: "2030-01-01" }), true);
  assert.equal(sameDraft(d, { ...d, colorId: "1" }), false);
  assert.equal(sameDraft(d, { ...d, nagara: [] }), false);
});

test("複製：項目を選んで写し、元の関連・写真・印は入らない", () => {
  const d = copyDraft(ev({ kind: "actual", memo: "診察券", photoIds: ["x"], planId: "q", places: ["家", "病院"], people: ["母"], subcategory: "内科" }), "2027-01-15");
  assert.deepEqual([d.title, d.colorId, d.subcategory, d.people, d.places, d.memo], ["通院", "5", "内科", ["母"], ["家", "病院"], "診察券"]);
  assert.deepEqual([d.photoIds, d.nagara], [[], []]);
  assert.ok(!("planId" in d) && !("id" in d) && !("recurrenceId" in d) && !("original" in d));
});

test("複製の日付：月末・年末・日またぎ・複数日の終日で日数を保つ", () => {
  assert.deepEqual(copyRange(ev({ start: "2026-12-31T23:30", end: "2027-01-01T06:00" }), "2027-02-28"), { start: "2027-02-28T23:30", end: "2027-03-01T06:00" });
  const trip = copyDraft(ev({ allDay: true, start: "2026-12-30T00:00", end: "2027-01-02T00:00" }), "2028-02-28");
  assert.deepEqual(draftRange(trip), { start: "2028-02-28T00:00", end: "2028-03-02T00:00" });
});

test("複製の種別：日時で判定し、今日の終日だけ元の種別。不明は通常の判定", () => {
  const now = `${D}15:00`;
  const today = { start: `${D}00:00`, end: "2026-12-23T00:00" };
  assert.equal(judgeKind(today, true, now, "plan"), "plan");
  assert.equal(judgeKind(today, true, now, "actual"), "actual");
  assert.equal(judgeKind(today, true, now, "unknown"), "actual");
  assert.equal(judgeKind({ start: `${D}16:00`, end: `${D}17:00` }, false, now, "actual"), "plan");
  assert.equal(judgeKind({ start: `${D}14:00`, end: `${D}15:00` }, false, now, "plan"), "actual");
  assert.equal(judgeKind({ start: "2026-12-23T00:00", end: "2026-12-24T00:00" }, true, now, "actual"), "plan");
});

test("種別の変更：写真つきは予定にできない。中止・実績ありは実績にできない。終日はできる", () => {
  const actual = ev({ kind: "actual", photoIds: ["x"] });
  assert.match(kindChangeBlockReason(actual, "plan", 0) ?? "", /写真/);
  assert.equal(kindChangeBlockReason(actual, "actual", 0), null);
  assert.equal(kindChangeBlockReason({ ...actual, photoIds: [] }, "plan", 0), null);
  assert.match(kindChangeBlockReason(ev({ status: "cancelled" }), "actual", 0) ?? "", /中止/);
  assert.match(kindChangeBlockReason(ev(), "actual", 2) ?? "", /実績/);
  assert.equal(kindChangeBlockReason(ev({ allDay: true }), "actual", 0), null);
});

test("繰り返し：「この日以降」は変更の前も後も予定のときだけ", () => {
  const p = ev({ recurrenceId: "r", recurrenceDate: "2026-12-22" });
  assert.equal(asksRecurrenceScope(p, "plan"), true);
  assert.equal(asksRecurrenceScope(p, "actual"), false);
  assert.equal(asksRecurrenceScope({ ...p, kind: "actual" }, "actual"), false);
  assert.equal(asksRecurrenceScope({ ...p, kind: "actual" }, "plan"), false);
  assert.equal(asksRecurrenceScope(ev(), "plan"), false);
});

test("実績に変更した繰り返しの記録は、ルールの反映で変わらず、同じ日の予定も作り直されない", () => {
  const rule = { ...newRuleDefaults("r", "2026-12-21"), title: "勤務", weekdays: [1, 2, 3, 4, 5], endDate: "2026-12-25", startTime: "09:00", endTime: "17:30" };
  const made = reconcileRule(rule, [], [], "2026-12-21", T0, key()).putEvents;
  // 更新日時が作成日時と同じでも（保護の印が無くても）、実績には触れない
  const events = made.map((e) => (e.recurrenceDate === "2026-12-22" ? { ...e, kind: "actual" as const, end: `${D}18:23` } : e));
  const actual = events.find((e) => e.kind === "actual")!;
  assert.equal(isProtectedOccurrence(actual, new Set()), true);
  const again = reconcileRule({ ...rule, title: "仕事" }, events, [], "2026-12-21", T0, key());
  assert.equal(again.created, 0);
  assert.ok(!again.putEvents.some((e) => e.id === actual.id) && !again.deleteEventIds.includes(actual.id));
  const next = events.find((e) => e.recurrenceDate === "2026-12-23")!;
  const split = splitRuleFrom(rule, "2026-12-23", ruleContentFromEvent(next, []), next, events, [], "2026-12-21", T0, key());
  assert.ok(!split.putEvents.some((e) => e.id === actual.id));
});
