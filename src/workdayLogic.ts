// 仕事の日・休みの日と、細分類の役目（休み・通勤）の判定（v1.3.0。05側 00_共通/39 の G1・G2）。
// 一般の人向けに、名前の決め打ち（「休暇」「通勤」）と土日祝の前提を設定で変えられるようにした。
// 既定は今までと同じ（月〜金が仕事、祝日は休み、細分類「休暇」が休み、「通勤」が通勤）なので、本人の動きは変わらない。
import { addDays, parseDateKey } from "./dateUtils.js";
import { isHoliday } from "./holidays.js";
import { colorKeyOf, parentOf } from "./reviewLogic.js";
import { workParentOf } from "./parentLogic.js";
import type { CalendarEvent, Settings } from "./types.js";

export const DEFAULT_WORK_WEEKDAYS = [1, 2, 3, 4, 5];
export const DEFAULT_LEAVE_SUBCATEGORIES = ["休暇"];
export const DEFAULT_COMMUTE_SUBCATEGORIES = ["通勤"];

export function workWeekdaysOf(s: Settings): number[] {
  return s.workWeekdays ?? DEFAULT_WORK_WEEKDAYS;
}
export function holidaysOffOf(s: Settings): boolean {
  return s.holidaysOff !== false;
}
export function leaveSubcategoriesOf(s: Settings): string[] {
  return s.leaveSubcategories ?? DEFAULT_LEAVE_SUBCATEGORIES;
}
export function commuteSubcategoriesOf(s: Settings): string[] {
  return s.commuteSubcategories ?? DEFAULT_COMMUTE_SUBCATEGORIES;
}

/** 曜日と祝日だけで見た、仕事の日か */
export function isWorkWeekday(dayKey: string, s: Settings): boolean {
  if (!workWeekdaysOf(s).includes(parseDateKey(dayKey).getDay())) return false;
  return !(holidaysOffOf(s) && isHoliday(dayKey));
}

/**
 * 記録が役目の名前（休み・通勤）に当たるか。細分類（「・」区切り）か題名のどちらかが名前と同じなら当たり
 * （v1.14.0。細分類を入れない人にも働くように、題名でも見る）
 */
export function matchesRoleName(e: Pick<CalendarEvent, "title" | "subcategory">, names: readonly string[]): boolean {
  const subs = (e.subcategory ?? "").split("・").map((x) => x.trim()).filter((x) => x !== "");
  const title = (e.title ?? "").trim();
  return names.some((n) => subs.includes(n) || title === n);
}

/** 休みの役目の名前（有休など）の、仕事のカテゴリの記録か */
export function isLeaveEvent(e: CalendarEvent, s: Settings): boolean {
  return matchesRoleName(e, leaveSubcategoriesOf(s)) && parentOf(colorKeyOf(e), s) === workParentOf(s);
}

/** 通勤の役目の名前の記録か（細分類か題名） */
export function isCommuteEvent(e: CalendarEvent, s: Settings): boolean {
  return matchesRoleName(e, commuteSubcategoriesOf(s));
}

/**
 * その日が休みか。
 * 既定：仕事の曜日でない日・祝日・休みの細分類の記録がある日は休み。
 * 「仕事の予定で決める」がオン（シフト勤務・不定期休みの人）：仕事の色の記録（休みの細分類を除く）が無い日は休み。
 */
export function isOffDay(dayKey: string, events: CalendarEvent[], s: Settings): boolean {
  const onDay = events.filter((e) => e.start.slice(0, 10) === dayKey && e.status !== "cancelled");
  if (onDay.some((e) => isLeaveEvent(e, s))) return true;
  if (s.workByPlan === true) return !onDay.some((e) => parentOf(colorKeyOf(e), s) === workParentOf(s));
  return !isWorkWeekday(dayKey, s);
}

/** 明日が休みか（就寝予定の「休日前」を使うか） */
export function isOffTomorrow(nightKey: string, events: CalendarEvent[], s: Settings): boolean {
  return isOffDay(addDays(nightKey, 1), events, s);
}

/** 細分類（「・」区切りの文字）に、通勤の役目の名前が入っているか */
export function hasCommuteSubcategory(subcategories: string, s: Settings): boolean {
  const names = subcategories.split("・");
  return commuteSubcategoriesOf(s).some((n) => names.includes(n));
}

/** 曜日を整える（0〜6の整数・重なりなし・小さい順）。形が違えば undefined */
export function cleanWeekdays(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || !v.every((d) => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6)) return undefined;
  return [...new Set(v as number[])].sort((a, b) => a - b);
}

/** 名前の一覧を整える（前後の空白を除き、空と重なりを除く）。形が違えば undefined */
export function cleanNames(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return undefined;
  return [...new Set((v as string[]).map((x) => x.trim()).filter((x) => x !== ""))];
}
