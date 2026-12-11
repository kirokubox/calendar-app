import type { CalendarEvent, Marker, Nagara, RecordItems, Settings } from "./types.js";

export type RecordItemKey = keyof RecordItems;

/** 設定の画面に並べる順と名前 */
export const RECORD_ITEMS: { key: RecordItemKey; label: string; hint: string }[] = [
  { key: "subcategory", label: "細分類", hint: "カテゴリの中をもう1段分ける（例：食事・家事）" },
  { key: "people", label: "人", hint: "誰と過ごしたか" },
  { key: "places", label: "場所", hint: "どこにいたか" },
  { key: "nagara", label: "同時行動", hint: "記録と同時にしていたこと（動画・音楽など）" },
  { key: "markers", label: "マーカー", hint: "時間の幅のない、時刻だけの記録（開場・外出など）" },
];

const ALL_ON: RecordItems = { subcategory: true, people: true, places: true, nagara: true, markers: true };

/**
 * まだ決めていない端末の初めの値：今あるデータで使っている項目だけオン。
 * 何も入っていない（初めて使う）人は全部オフで、タイトル・時刻・カテゴリ・メモだけで始まる。
 */
export function deriveRecordItems(events: CalendarEvent[], nagara: Nagara[], markers: Marker[]): RecordItems {
  return {
    subcategory: events.some((e) => (e.subcategory ?? "").trim() !== ""),
    people: events.some((e) => e.people.length > 0),
    places: events.some((e) => e.places.length > 0),
    nagara: nagara.length > 0,
    markers: markers.length > 0,
  };
}

/** 設定に保存したオン・オフ（まだ決めていなければ全部オン） */
export function savedRecordItems(settings: Settings): RecordItems {
  return settings.recordItems ?? ALL_ON;
}

/** 画面で使う、今のオン・オフ。予定だけモードでは、細分類・ながら・マーカーは前から出していない */
export function recordItemsOf(settings: Settings): RecordItems {
  const base = savedRecordItems(settings);
  if (!settings.planOnly) return base;
  return { ...base, subcategory: false, nagara: false, markers: false };
}

/** 設定の行に出す要約（オンの項目の名前） */
export function recordItemsSummary(items: RecordItems): string {
  const on = RECORD_ITEMS.filter(({ key }) => items[key]).map(({ label }) => label);
  return on.length === 0 ? "基本だけ" : on.length === RECORD_ITEMS.length ? "すべて" : on.join("・");
}

export function isRecordItems(value: unknown): value is RecordItems {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return RECORD_ITEMS.every(({ key }) => typeof v[key] === "boolean");
}
