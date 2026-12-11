// schemaVersion 1 → 2 の移行。IndexedDBの読み込み・バックアップの復元の両方で使う純粋ロジック。
import { cleanNames, cleanWeekdays } from "./workdayLogic.js";
import { isRecordItems } from "./recordItems.js";
import { COLOR_KEYS, defaultCategoryParents, defaultSettings } from "./constants.js";
import { defaultParentDefs, readParentDefs } from "./parentLogic.js";
import { readNagaraOrder } from "./nagaraLabelLogic.js";
import { readSubcategoryOrder } from "./subcategoryLogic.js";
import type { CalendarEvent, LastItem, MarkerPair, ParentCategory, Settings } from "./types.js";

type Rec = Record<string, unknown>;

function isRecord(v: unknown): v is Rec {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function strArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function timeOrNull(v: unknown): string | null {
  return typeof v === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null;
}

/** v2で追加した項目の既定値 */
export function eventDefaults(): Pick<
  CalendarEvent,
  "people" | "places" | "memo" | "subcategory" | "planId" | "status" | "cancelReason" | "recurrenceId" | "recurrenceDate" | "source" | "googleEventId" | "original" | "importedAt"
> {
  return {
    people: [], places: [], memo: "", subcategory: null, planId: null, status: "active", cancelReason: "",
    recurrenceId: null, recurrenceDate: null, source: "app", googleEventId: null, original: null, importedAt: null,
  };
}

/** v1のイベント（またはv2の一部欠けたイベント）に既定値を付けてv2にする。v1の項目は検証済みの前提 */
export function migrateEvent(raw: Rec): CalendarEvent {
  const d = eventDefaults();
  return {
    id: raw.id as string,
    title: raw.title as string,
    start: raw.start as string,
    end: raw.end as string,
    allDay: raw.allDay as boolean,
    colorId: raw.colorId as string | null,
    kind: raw.kind as CalendarEvent["kind"],
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
    people: strArray(raw.people),
    places: strArray(raw.places),
    memo: typeof raw.memo === "string" ? raw.memo : d.memo,
    subcategory: strOrNull(raw.subcategory),
    planId: strOrNull(raw.planId),
    status: raw.status === "cancelled" ? "cancelled" : "active",
    cancelReason: typeof raw.cancelReason === "string" ? raw.cancelReason : d.cancelReason,
    recurrenceId: strOrNull(raw.recurrenceId),
    recurrenceDate: strOrNull(raw.recurrenceDate),
    source: raw.source === "google" || raw.source === "ics" ? raw.source : "app",
    googleEventId: strOrNull(raw.googleEventId),
    original: isRecord(raw.original) ? raw.original : null,
    importedAt: strOrNull(raw.importedAt),
    ...(raw.photoIds !== undefined ? { photoIds: strArray(raw.photoIds) } : {}),
  };
}

/** 保存済みの設定（v1・v2・空）をv2にする。足りない項目は既定値 */
/** 場所の種類の設定（v2.0.0）。形の違う値は捨てる（捨てると起動時に移行し直す） */
export function placeSettingsOf(raw: Record<string, unknown>): Pick<Settings, "placeKinds" | "placeKindMap" | "placeReviewHidden"> {
  const out: Pick<Settings, "placeKinds" | "placeKindMap" | "placeReviewHidden"> = {};
  if (isStringArray(raw.placeKinds)) out.placeKinds = [...new Set(raw.placeKinds.map((k) => k.trim()).filter((k) => k !== ""))];
  if (isRecord(raw.placeKindMap) && Object.values(raw.placeKindMap).every((v) => typeof v === "string")) out.placeKindMap = { ...(raw.placeKindMap as Record<string, string>) };
  if (isStringArray(raw.placeReviewHidden)) out.placeReviewHidden = [...raw.placeReviewHidden];
  return out;
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((x) => typeof x === "string");
}

/** マーカーの区間の一覧（v1.9.0）：id・始まり・終わり・名前が文字列の物の配列 */
export function isMarkerPairList(value: unknown): value is MarkerPair[] {
  return Array.isArray(value) && value.every((p) => isRecord(p) && typeof p.id === "string" && typeof p.start === "string" && typeof p.end === "string" && typeof p.name === "string");
}

export function migrateSettings(raw: unknown): Settings {
  const base = defaultSettings();
  if (!isRecord(raw)) return base;
  const colorLabels = { ...base.colorLabels };
  if (isRecord(raw.colorLabels)) {
    for (const [k, v] of Object.entries(raw.colorLabels)) if (typeof v === "string") colorLabels[k] = v;
  }
  const weekStartDay =
    typeof raw.weekStartDay === "number" && Number.isInteger(raw.weekStartDay) && raw.weekStartDay >= 0 && raw.weekStartDay <= 6
      ? raw.weekStartDay
      : base.weekStartDay;
  const parentDefs = readParentDefs(raw.parentCategories);
  const parentNames = (parentDefs ?? defaultParentDefs()).map((p) => p.name);
  const categoryParents: Record<string, ParentCategory> = defaultCategoryParents();
  if (isRecord(raw.categoryParents)) {
    for (const key of COLOR_KEYS) {
      const v = raw.categoryParents[key];
      if (typeof v === "string" && parentNames.includes(v)) categoryParents[key] = v;
    }
  }
  // 廃止した4日表示の設定・バックアップは、読めなくせず日表示へ移す。
  const startView = raw.startView === "fourDay"
    ? "day"
    : raw.startView === "day" || raw.startView === "week" || raw.startView === "month" ? raw.startView : base.startView;
  return {
    schemaVersion: 2, colorLabels, weekStartDay, categoryParents, startView,
    weekdayBedtime: timeOrNull(raw.weekdayBedtime),
    holidayBedtime: timeOrNull(raw.holidayBedtime),
    lastItems: migrateLastItems(raw.lastItems),
    planOnly: raw.planOnly === true,
    ...(Array.isArray(raw.hiddenReviewSections) && raw.hiddenReviewSections.every((key) => typeof key === "string")
      ? { hiddenReviewSections: raw.hiddenReviewSections as string[] } : {}),
    ...(Array.isArray(raw.reviewSectionOrder) && raw.reviewSectionOrder.every((key) => typeof key === "string")
      ? { reviewSectionOrder: raw.reviewSectionOrder as string[] } : {}),
    ...(Array.isArray(raw.markerLabels) && raw.markerLabels.every((label) => typeof label === "string")
      ? { markerLabels: raw.markerLabels as string[] } : {}),
    ...(isStringArray(raw.markerHidden) ? { markerHidden: raw.markerHidden } : {}),
    ...(isStringArray(raw.markerReviewHidden) ? { markerReviewHidden: raw.markerReviewHidden } : {}),
    ...(isMarkerPairList(raw.markerPairs) ? { markerPairs: raw.markerPairs.map((p) => ({ id: p.id, start: p.start, end: p.end, name: p.name })) } : {}),
    ...workSettingsOf(raw),
    ...(isRecordItems(raw.recordItems) ? { recordItems: { ...raw.recordItems } } : {}),
    ...placeSettingsOf(raw),
    ...parentSettingsOf(raw),
    ...subcategorySettingsOf(raw),
    ...nagaraOrderSettingsOf(raw),
  };
}

/** 細分類の並び（v2.3.0）。形の違う値は捨てる */
export function nagaraOrderSettingsOf(raw: Record<string, unknown>): Pick<Settings, "nagaraOrder"> {
  const order = readNagaraOrder(raw.nagaraOrder);
  return order ? { nagaraOrder: order } : {};
}

export function subcategorySettingsOf(raw: Record<string, unknown>): Pick<Settings, "subcategoryOrder"> {
  const order = readSubcategoryOrder(raw.subcategoryOrder);
  return order ? { subcategoryOrder: order } : {};
}

/** 大分類とGoogleの色の対応（v2.2.0）。形の違う値は捨てる */
export function parentSettingsOf(raw: Record<string, unknown>): Pick<Settings, "parentCategories" | "googleColorMap"> {
  const out: Pick<Settings, "parentCategories" | "googleColorMap"> = {};
  const defs = readParentDefs(raw.parentCategories);
  if (defs) out.parentCategories = defs;
  if (isRecord(raw.googleColorMap)) {
    const keys = COLOR_KEYS as readonly string[];
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.googleColorMap)) if (keys.includes(k) && typeof v === "string" && keys.includes(v)) map[k] = v;
    out.googleColorMap = map;
  }
  return out;
}

/** 目安の日数：1以上の整数だけ残す。それ以外は目安なし */
export function normalizeTargetDays(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 9999 ? value : null;
}

/** 「前回」の一覧の項目。無ければ空。名前が空・idが重なるものは除く */
export function migrateLastItems(raw: unknown): LastItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: LastItem[] = [];
  for (const x of raw) {
    if (!isRecord(x) || typeof x.id !== "string" || x.id === "" || typeof x.name !== "string") continue;
    const name = x.name.trim();
    if (name === "" || seen.has(x.id)) continue;
    seen.add(x.id);
    items.push({ id: x.id, name, targetDays: normalizeTargetDays(x.targetDays) });
  }
  return items;
}

type WorkSettings = Pick<Settings, "workWeekdays" | "holidaysOff" | "workByPlan" | "leaveSubcategories" | "commuteSubcategories">;

/** 仕事と休みの設定（v1.3.0）。無い・形が違う項目は入れない（＝既定のまま） */
export function workSettingsOf(raw: Record<string, unknown>): WorkSettings {
  const out: WorkSettings = {};
  const weekdays = cleanWeekdays(raw.workWeekdays);
  if (weekdays) out.workWeekdays = weekdays;
  if (typeof raw.holidaysOff === "boolean") out.holidaysOff = raw.holidaysOff;
  if (typeof raw.workByPlan === "boolean") out.workByPlan = raw.workByPlan;
  const leave = cleanNames(raw.leaveSubcategories);
  if (leave) out.leaveSubcategories = leave;
  const commute = cleanNames(raw.commuteSubcategories);
  if (commute) out.commuteSubcategories = commute;
  return out;
}
