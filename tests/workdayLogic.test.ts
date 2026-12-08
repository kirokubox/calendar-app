import assert from "node:assert/strict";
import test from "node:test";
import { bedtimeSummary } from "../src/bedtimeLogic.js";
import { defaultSettings } from "../src/constants.js";
import { eventDefaults, migrateSettings } from "../src/migrate.js";
import type { CalendarEvent } from "../src/types.js";
import { hasCommuteSubcategory, isCommuteEvent, isOffDay, matchesRoleName } from "../src/workdayLogic.js";

const STAMP = "2026-12-01T00:00:00.000Z";

function ev(id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id, title: id, start, end, allDay: false, colorId: null, kind: "plan", createdAt: STAMP, updatedAt: STAMP, ...eventDefaults(), ...extra };
}

// 2026-12-05 土、12-07 月、12-08 火。11-23 は祝日（月）
test("既定は今までと同じ：月〜金が仕事、土日・祝日・「休暇」は休み（v1.3.0）", () => {
  const s = defaultSettings();
  assert.equal(isOffDay("2026-12-05", [], s), true);
  assert.equal(isOffDay("2026-12-07", [], s), false);
  assert.equal(isOffDay("2026-11-23", [], s), true);
  const leave = ev("有休", "2026-12-08T09:00", "2026-12-08T17:30", { colorId: "11", subcategory: "休暇" });
  assert.equal(isOffDay("2026-12-08", [leave], s), true);
  // キャンセルした休暇は数えない
  assert.equal(isOffDay("2026-12-08", [{ ...leave, status: "cancelled" }], s), false);
});

test("仕事の曜日・祝日・休みの細分類を設定で変えられる（v1.3.0）", () => {
  const s = { ...defaultSettings(), workWeekdays: [0, 3, 4, 5, 6], holidaysOff: false, leaveSubcategories: ["有休"] };
  assert.equal(isOffDay("2026-12-05", [], s), false); // 土曜も仕事
  assert.equal(isOffDay("2026-12-07", [], s), true); // 月曜は休み
  assert.equal(isOffDay("2026-11-26", [], s), false); // 木曜
  const yukyu = ev("有休", "2026-11-26T09:00", "2026-11-26T18:00", { colorId: "11", subcategory: "有休" });
  assert.equal(isOffDay("2026-11-26", [yukyu], s), true);
  // 「休暇」はもう休みの役目ではない
  assert.equal(isOffDay("2026-11-26", [{ ...yukyu, title: "仕事", subcategory: "休暇" }], s), false);
});

test("仕事の予定で決める：仕事の色の予定がある日だけ仕事の日（v1.3.0）", () => {
  const s = { ...defaultSettings(), workByPlan: true };
  const shift = ev("シフト", "2026-12-05T10:00", "2026-12-05T19:00", { colorId: "11" });
  const lunch = ev("ランチ", "2026-12-07T12:00", "2026-12-07T13:00", { colorId: "2" });
  assert.equal(isOffDay("2026-12-05", [shift], s), false); // 土曜でもシフトがあれば仕事
  assert.equal(isOffDay("2026-12-07", [lunch], s), true); // 月曜でも仕事の予定が無ければ休み
  const settings = { ...s, weekdayBedtime: "23:00", holidayBedtime: "01:00" };
  assert.equal(bedtimeSummary([shift], settings, "2026-12-04", "2026-12-04T20:00")?.bedtime, "2026-12-04T23:00");
  assert.equal(bedtimeSummary([], settings, "2026-12-06", "2026-12-06T20:00")?.bedtime, "2026-12-07T01:00");
});

test("通勤の役目の細分類（v1.3.0）", () => {
  const s = defaultSettings();
  assert.equal(hasCommuteSubcategory("移動・通勤", s), true);
  assert.equal(hasCommuteSubcategory("移動", s), false);
  assert.equal(hasCommuteSubcategory("出勤", { ...s, commuteSubcategories: ["出勤"] }), true);
});

test("仕事と休みの設定は、保存とバックアップで形を整えて読む（v1.3.0）", () => {
  const m = migrateSettings({ workWeekdays: [5, 1, 1, 9], holidaysOff: false, workByPlan: true, leaveSubcategories: [" 有休 ", "", "有休"], commuteSubcategories: "通勤" });
  assert.equal(m.workWeekdays, undefined); // 9 が混ざっているので既定のまま
  assert.equal(m.holidaysOff, false);
  assert.equal(m.workByPlan, true);
  assert.deepEqual(m.leaveSubcategories, ["有休"]);
  assert.equal(m.commuteSubcategories, undefined);
  assert.deepEqual(migrateSettings({ workWeekdays: [5, 1, 1] }).workWeekdays, [1, 5]);
  // 古い設定には項目が無い（＝既定）
  assert.equal("workWeekdays" in migrateSettings({}), false);
});

test("保存済みの色の名前は、一般向けの既定の名前で上書きされない（v1.3.0 G7）", () => {
  const saved = migrateSettings({ colorLabels: { default: "趣味・遊び", "2": "友達", "5": "自分の名前", "9": "発信・開発" } });
  assert.equal(saved.colorLabels["2"], "友達");
  assert.equal(saved.colorLabels["5"], "自分の名前");
  assert.equal(saved.colorLabels["9"], "発信・開発");
  const fresh = defaultSettings().colorLabels;
  assert.equal(fresh["2"], "人と過ごす");
  assert.equal(fresh["5"], "");
});

test("休み・通勤の名前は、細分類か題名のどちらかに当たればよい（v1.14.0）", () => {
  const s = defaultSettings();
  assert.equal(matchesRoleName({ title: "通勤", subcategory: "" }, ["通勤"]), true);
  assert.equal(matchesRoleName({ title: "電車", subcategory: "移動・通勤" }, ["通勤"]), true);
  assert.equal(matchesRoleName({ title: "通勤の本", subcategory: "" }, ["通勤"]), false, "題名は全体が同じときだけ");
  assert.equal(isCommuteEvent(ev("通勤", "2026-12-08T08:00", "2026-12-08T09:00"), s), true);
  // 細分類を入れない人：題名「休暇」の仕事のカテゴリの記録で、その日は休み
  const leave = ev("休暇", "2026-12-08T09:00", "2026-12-08T18:00", { colorId: "11", kind: "actual" });
  assert.equal(isOffDay("2026-12-08", [leave], s), true);
});
