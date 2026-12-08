import type { CalendarEvent, RecurrenceRule, Settings } from "./types.js";
import { commuteSubcategoriesOf, leaveSubcategoriesOf } from "./workdayLogic.js";

/** 色キー（色なしは "default"。reviewLogic の colorKeyOf と同じ） */
const colorKeyOf = (e: { colorId: string | null }): string => e.colorId ?? "default";

/**
 * 細分類の管理（v2.3.0。2026-12-08 本人「そこがブレるのが嫌で自分で作れるようにしたかった」）。
 * 細分類はカテゴリ（色）ごとの一覧で持つ。一覧＝設定に入れた並び＋記録で使っている名前（設定に無い物は、使った回数の多い順に後ろへ）。
 * 入力で新しい名前を入れても、使った時点でこの一覧に出る（保存のたびに設定を書き換えない）。
 * 名前を変える・まとめる・消すは、これまでの記録（予定・実績・繰り返し）も書き換える（前の期間との比べがずれないように）。
 */

export interface SubcategoryRow {
  name: string;
  /** そのカテゴリで、この細分類を使っている記録の数（繰り返しのルールは数えない） */
  count: number;
}

export interface SubcategoryChange {
  settings: Settings;
  events: CalendarEvent[];
  rules: RecurrenceRule[];
}

function usage(events: readonly CalendarEvent[], key: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const e of events) {
    if (colorKeyOf(e) !== key) continue;
    const name = e.subcategory?.trim() ?? "";
    if (name !== "") counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/** カテゴリの細分類の一覧（並びどおり） */
export function subcategoryRows(settings: Settings, events: readonly CalendarEvent[], rules: readonly RecurrenceRule[], key: string): SubcategoryRow[] {
  const counts = usage(events, key);
  for (const r of rules) {
    if (colorKeyOf(r) !== key) continue;
    const name = r.subcategory?.trim() ?? "";
    if (name !== "" && !counts.has(name)) counts.set(name, 0);
  }
  const saved = settings.subcategoryOrder?.[key] ?? [];
  const rest = [...counts.entries()].filter(([name]) => !saved.includes(name)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"));
  return [...saved.map((name) => ({ name, count: counts.get(name) ?? 0 })), ...rest.map(([name, count]) => ({ name, count }))];
}

export function subcategoryNamesOf(settings: Settings, events: readonly CalendarEvent[], rules: readonly RecurrenceRule[], key: string): string[] {
  return subcategoryRows(settings, events, rules, key).map((r) => r.name);
}

export function subcategoryNameError(raw: string, names: readonly string[], current?: string): string | null {
  const name = raw.trim();
  if (name === "") return "名前を入れてください";
  if (name !== current && names.includes(name)) return "同じ名前の細分類があります";
  return null;
}

function withOrder(settings: Settings, key: string, names: string[]): Settings {
  return { ...settings, subcategoryOrder: { ...(settings.subcategoryOrder ?? {}), [key]: names } };
}

/** 新しい細分類を一覧の最後に足す（記録はまだ無くてよい） */
export function addSubcategory(settings: Settings, events: readonly CalendarEvent[], rules: readonly RecurrenceRule[], key: string, raw: string): Settings {
  const names = subcategoryNamesOf(settings, events, rules, key);
  const name = raw.trim();
  if (name === "" || names.includes(name)) return settings;
  return withOrder(settings, key, [...names, name]);
}

export function moveSubcategory(settings: Settings, events: readonly CalendarEvent[], rules: readonly RecurrenceRule[], key: string, index: number, delta: -1 | 1): Settings {
  const names = subcategoryNamesOf(settings, events, rules, key);
  const j = index + delta;
  if (j < 0 || j >= names.length) return settings;
  [names[index], names[j]] = [names[j], names[index]];
  return withOrder(settings, key, names);
}

/** 記録の細分類を書き換える（そのカテゴリの物だけ）。to が null なら「細分類なし」にする */
function rewrite(events: readonly CalendarEvent[], rules: readonly RecurrenceRule[], key: string, from: string, to: string | null, stamp: string): { events: CalendarEvent[]; rules: RecurrenceRule[] } {
  const changedEvents: CalendarEvent[] = [];
  for (const e of events) {
    if (colorKeyOf(e) === key && (e.subcategory?.trim() ?? "") === from) changedEvents.push({ ...e, subcategory: to, updatedAt: stamp });
  }
  const changedRules: RecurrenceRule[] = [];
  for (const r of rules) {
    if (colorKeyOf(r) === key && (r.subcategory?.trim() ?? "") === from) changedRules.push({ ...r, subcategory: to });
  }
  return { events: changedEvents, rules: changedRules };
}

/**
 * 「仕事と休み」の休み・通勤の名前を合わせる：変える前の名前が入っていれば新しい名前を足し、
 * 変える前の名前がどのカテゴリでも使われなくなったら外す
 */
function followWorkNames(settings: Settings, events: readonly CalendarEvent[], changed: readonly CalendarEvent[], from: string, to: string | null): Settings {
  const changedIds = new Set(changed.map((e) => e.id));
  const stillUsed = events.some((e) => !changedIds.has(e.id) && (e.subcategory?.trim() ?? "") === from);
  const follow = (list: string[]): string[] | null => {
    if (!list.includes(from)) return null;
    let next = to !== null && !list.includes(to) ? [...list, to] : [...list];
    if (!stillUsed) next = next.filter((n) => n !== from);
    return next;
  };
  const leave = follow(leaveSubcategoriesOf(settings));
  const commute = follow(commuteSubcategoriesOf(settings));
  return {
    ...settings,
    ...(leave ? { leaveSubcategories: leave } : {}),
    ...(commute ? { commuteSubcategories: commute } : {}),
  };
}

/**
 * 名前を変える。もう一覧にある名前にすると、その細分類へまとめる。
 * これまでの記録（予定・実績・繰り返し）も書き換える。返す記録は変わった物だけ。
 */
export function renameSubcategory(settings: Settings, events: readonly CalendarEvent[], rules: readonly RecurrenceRule[], key: string, from: string, raw: string, stamp: string): SubcategoryChange {
  const to = raw.trim();
  const names = subcategoryNamesOf(settings, events, rules, key);
  if (to === "" || to === from || !names.includes(from)) return { settings, events: [], rules: [] };
  const order = names.includes(to) ? names.filter((n) => n !== from) : names.map((n) => (n === from ? to : n));
  const changed = rewrite(events, rules, key, from, to, stamp);
  const next = followWorkNames(withOrder(settings, key, order), events, changed.events, from, to);
  return { settings: next, ...changed };
}

/** 消す。使っている記録は moveTo の細分類へ移すか、null なら「細分類なし」にする */
export function deleteSubcategory(settings: Settings, events: readonly CalendarEvent[], rules: readonly RecurrenceRule[], key: string, name: string, moveTo: string | null, stamp: string): SubcategoryChange {
  const names = subcategoryNamesOf(settings, events, rules, key);
  if (!names.includes(name) || moveTo === name || (moveTo !== null && !names.includes(moveTo))) return { settings, events: [], rules: [] };
  const changed = rewrite(events, rules, key, name, moveTo, stamp);
  const next = followWorkNames(withOrder(settings, key, names.filter((n) => n !== name)), events, changed.events, name, moveTo);
  return { settings: next, ...changed };
}

/** 保存・バックアップの値を読む。形の違う値は捨てる（捨てると、記録から作った並びになる） */
export function readSubcategoryOrder(raw: unknown): Record<string, string[]> | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) continue;
    out[k] = [...new Set(v.map((x) => x.trim()).filter((x) => x !== ""))];
  }
  return out;
}
