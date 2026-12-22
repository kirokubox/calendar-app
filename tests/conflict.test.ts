import assert from "node:assert/strict";
import { test } from "node:test";
import { needsRelations, relationsChanged, sameValue } from "../src/conflict.js";
import { eventDefaults } from "../src/migrate.js";
import type { CalendarEvent, Nagara } from "../src/types.js";

const STAMP = "2026-12-01T00:00:00.000Z";
const ev = (id: string, p: Partial<CalendarEvent> = {}): CalendarEvent => ({
  ...eventDefaults(), id, title: "架空", start: "2026-12-01T08:00", end: "2026-12-01T10:00", allDay: false, colorId: null, kind: "actual", createdAt: STAMP, updatedAt: STAMP, ...p,
});
const ng = (id: string, eventId: string | null, p: Partial<Nagara> = {}): Nagara => ({ id, label: "音楽", type: "nagara", eventId, start: null, end: null, createdAt: STAMP, updatedAt: STAMP, ...p });
const side = (events: CalendarEvent[], nagara: Nagara[] = []) => ({ events: new Map(events.map((e) => [e.id, e])), nagara: new Map(nagara.map((n) => [n.id, n])) });
const put = (e: CalendarEvent) => ({ id: e.id, value: e });

test("内容の比較：更新日時が同じでも中身の違いを見つける", () => {
  assert.equal(sameValue(ev("a"), ev("a")), true);
  assert.equal(sameValue(ev("a"), ev("a", { end: "2026-12-01T09:00" })), false);
  assert.equal(sameValue(ev("a"), ev("a", { photoIds: ["p"] })), false);
  assert.equal(sameValue(ev("a"), undefined), false);
  assert.equal(sameValue(undefined, undefined), true);
});

test("内容の比較：項目の順番と、値の無い項目の有無は違いにしない", () => {
  assert.equal(sameValue({ a: 1, b: undefined }, { a: 1 }), true);
  assert.equal(sameValue({ a: 1, b: [2, { c: 3 }] }, { b: [2, { c: 3 }], a: 1 }), true);
  assert.equal(sameValue([1, 2], [2, 1]), false);
  assert.equal(sameValue([], {}), false);
  assert.equal(sameValue(null, {}), false);
  assert.equal(sameValue({ a: null }, { a: undefined }), false);
});

test("関連の確認が要るのは、今ある記録・ひもづけ・取り込みのときだけ", () => {
  const known = side([ev("a")]).events;
  assert.equal(needsRelations([put(ev("new"))], known), false);
  assert.equal(needsRelations([put(ev("a"))], known), true);
  assert.equal(needsRelations([{ id: "a" }], known), true);
  assert.equal(needsRelations([put(ev("new", { planId: "p" }))], known), true);
  assert.equal(needsRelations([put(ev("new", { googleEventId: "g" }))], known), true);
});

test("変わっていなければ保存できる", () => {
  const s = side([ev("a"), ev("p", { kind: "plan" }), ev("x", { planId: "p" })], [ng("n", "a")]);
  assert.equal(relationsChanged([put(ev("a")), put(ev("new", { planId: "p" }))], s, side([...s.events.values()], [...s.nagara.values()])), false);
  assert.equal(relationsChanged([{ id: "p" }], s, s), false);
});

test("付いている同時行動が、別に足された・消えた・直されたら止める", () => {
  const known = side([ev("a"), ev("b")], [ng("n", "a")]);
  const events = [...known.events.values()];
  assert.equal(relationsChanged([put(ev("a"))], known, side(events, [ng("n", "a"), ng("n2", "a")])), true);
  assert.equal(relationsChanged([put(ev("a"))], known, side(events, [])), true);
  assert.equal(relationsChanged([put(ev("a"))], known, side(events, [ng("n", "a", { label: "動画" })])), true);
  assert.equal(relationsChanged([put(ev("a"))], known, side(events, [ng("other", "a")])), true);
  // ほかの記録や独立したセッションの変更では止めない
  assert.equal(relationsChanged([put(ev("a"))], known, side(events, [ng("n", "a"), ng("n3", "b"), ng("s", null)])), false);
});

test("その予定に実績が別に足されていたら止める（削除・種別の変更・作り直し）", () => {
  const plan = ev("p", { kind: "plan" });
  const known = side([plan]);
  const stored = side([plan, ev("x", { planId: "p" })]);
  assert.equal(relationsChanged([{ id: "p" }], known, stored), true);
  assert.equal(relationsChanged([put({ ...plan, kind: "actual" })], known, stored), true);
  assert.equal(relationsChanged([put(ev("new"))], known, stored), false);
});

test("ひもづける先の予定が消えた・実績に変わったら止める。前から無い予定なら止めない", () => {
  const plan = ev("p", { kind: "plan" });
  const add = [put(ev("new", { planId: "p" }))];
  assert.equal(relationsChanged(add, side([plan]), side([])), true);
  assert.equal(relationsChanged(add, side([plan]), side([ev("p")])), true);
  assert.equal(relationsChanged(add, side([plan]), side([{ ...plan, title: "直した" }])), false);
  assert.equal(relationsChanged(add, side([]), side([])), false);
});

test("同じ取り込み元の記録が先に入っていたら止める", () => {
  const add = [put(ev("new", { googleEventId: "g1", source: "google" }))];
  assert.equal(relationsChanged(add, side([]), side([ev("other", { googleEventId: "g1" })])), true);
  assert.equal(relationsChanged(add, side([]), side([ev("other", { googleEventId: "g2" })])), false);
});

// --- 予定から実績を足す（再レビュー08）。basePlanIds＝下書きの元にした予定 ---
const PLAN = ev("p", { kind: "plan", start: "2026-12-01T16:00", end: "2026-12-01T17:00" });
const FIRST = ev("x", { planId: "p", start: "2026-12-01T16:00", end: "2026-12-01T16:30" });
const addActual = [put(ev("new", { planId: "p", start: "2026-12-01T16:00", end: "2026-12-01T17:00" }))];

test("実績の追加：ほかの画面が先に実績を足していたら止める", () => {
  assert.equal(relationsChanged(addActual, side([PLAN]), side([PLAN, FIRST]), ["p"]), true);
  assert.equal(relationsChanged(addActual, side([PLAN, FIRST]), side([PLAN]), ["p"]), true);
});

test("実績の追加：元の予定が中止・日時や内容の変更・削除されていたら止める", () => {
  for (const p of [{ status: "cancelled" }, { start: "2026-12-01T15:00" }, { title: "直した" }] as Array<Partial<CalendarEvent>>) {
    assert.equal(relationsChanged(addActual, side([PLAN]), side([{ ...PLAN, ...p }]), ["p"]), true);
  }
  assert.equal(relationsChanged(addActual, side([PLAN]), side([]), ["p"]), true);
});

test("続きを記録：先の実績の始まり・終わり・終日が変わっていたら止める。メモだけなら止めない", () => {
  const known = side([PLAN, FIRST]);
  for (const p of [{ start: "2026-12-01T15:50" }, { end: "2026-12-01T16:45" }, { allDay: true }]) {
    assert.equal(relationsChanged(addActual, known, side([PLAN, { ...FIRST, ...p }]), ["p"]), true);
  }
  assert.equal(relationsChanged(addActual, known, side([PLAN, { ...FIRST, memo: "足した" }]), ["p"]), false);
});

test("実績の追加：予定から写した同時行動が変わっていたら止める", () => {
  const known = side([PLAN], [ng("n", "p")]);
  assert.equal(relationsChanged(addActual, known, side([PLAN], []), ["p"]), true);
  assert.equal(relationsChanged(addActual, known, side([PLAN], [ng("n", "p"), ng("n2", "p")]), ["p"]), true);
  assert.equal(relationsChanged(addActual, known, side([PLAN], [ng("n", "p", { label: "動画" })]), ["p"]), true);
});

test("実績の追加：最新の状態からなら、同じ時間の2件目・3件目も足せる", () => {
  const s = side([PLAN, FIRST, ev("y", { planId: "p" })], [ng("n", "p")]);
  assert.equal(relationsChanged(addActual, s, s, ["p"]), false);
});

test("実績の追加・分割：ほかの予定の変更には巻き込まれない", () => {
  const other = ev("q", { kind: "plan" });
  const known = side([PLAN, FIRST, other]);
  const stored = side([PLAN, FIRST, { ...other, status: "cancelled" }, ev("z", { planId: "q" })], [ng("n", "q")]);
  assert.equal(relationsChanged(addActual, known, stored, ["p"]), false);
  // 分割の後ろの区間は planId を持つが、予定から作った下書きではない
  const split = [put({ ...FIRST, end: "2026-12-01T16:10" }), put(ev("back", { planId: "p" }))];
  assert.equal(relationsChanged(split, known, side([{ ...PLAN, memo: "予定だけ直した" }, FIRST, other])), false);
});
