// 別のタブとの保存の競合を見つける純粋ロジック（v3.0.0）。
// known＝このタブが最後に読んだ・書いた内容、stored＝保存先の今の内容。storage.ts が書き込みと同じトランザクションの中で照らす。
import type { CalendarEvent, Nagara } from "./types.js";

export const CONFLICT_MESSAGE = "ほかの画面で記録が変わったため、保存していません。読み込み直してください";

/** ほかの画面（タブ・アプリ）が先に保存していた。何も書き込んでいない */
export class ConflictError extends Error {
  constructor() {
    super(CONFLICT_MESSAGE);
    this.name = "ConflictError";
  }
}

/** 値の入っていない項目（undefined）は、項目が無いのと同じに扱う */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameValue(x[k], y[k]));
}

/** 書き込もうとしている予定・実績。value が無いものは削除 */
export interface EventWrite {
  id: string;
  value?: CalendarEvent;
}

type ById<T> = ReadonlyMap<string, T>;

/** 予定・実績の保存の前に、関連する記録の今の内容まで要るか（新しい記録だけなら要らない） */
export function needsRelations(writes: EventWrite[], knownEvents: ById<CalendarEvent>): boolean {
  return writes.some((w) => knownEvents.has(w.id) || Boolean(w.value?.planId) || Boolean(w.value?.googleEventId));
}

/**
 * 予定・実績そのものは同じでも、関連する記録がほかの画面で変わっていないか。
 * 1. 付いている同時行動（足す・消す・直すは、元の記録の更新日時を変えないことがある）
 * 2. その予定を元にした実績の増減（種別の変更・削除・繰り返しの作り直しの判定に使う）
 * 3. ひもづける先の予定が、消えたり予定でなくなったりしていないか
 * 4. 同じ取り込み元の記録が、先に取り込まれていないか
 * 5. 予定から実績を足すとき（basePlanIds）、下書きの元にした予定・写した同時行動・もうある実績の時間が変わっていないか。
 *    1つの予定に実績がいくつあってもよく、時間の重なりも止めない。変わったことを知らずに足すのだけを止める
 */
export function relationsChanged(
  writes: EventWrite[],
  known: { events: ById<CalendarEvent>; nagara: ById<Nagara> },
  stored: { events: ById<CalendarEvent>; nagara: ById<Nagara> },
  basePlanIds: string[] = [],
): boolean {
  if (basePlanIds.some((id) => !sameValue(known.events.get(id), stored.events.get(id)))) return true;
  const times = (all: ById<CalendarEvent>) => [...all.values()].filter((e) => e.planId && basePlanIds.includes(e.planId))
    .map((e) => `${e.planId} ${e.id} ${e.start} ${e.end} ${e.allDay}`).sort();
  if (basePlanIds.length > 0 && !sameValue(times(known.events), times(stored.events))) return true;

  const touched = new Set([...basePlanIds, ...writes.filter((w) => known.events.has(w.id)).map((w) => w.id)]);
  const attached = (all: ById<Nagara>) => [...all.values()].filter((n) => n.eventId !== null && touched.has(n.eventId));
  const knownAttached = attached(known.nagara);
  if (attached(stored.nagara).length !== knownAttached.length || knownAttached.some((n) => !sameValue(n, stored.nagara.get(n.id)))) return true;

  const links = (all: ById<CalendarEvent>) => [...all.values()].filter((e) => e.planId && touched.has(e.planId)).map((e) => `${e.planId} ${e.id}`).sort();
  if (!sameValue(links(known.events), links(stored.events))) return true;

  for (const { value } of writes) {
    if (!value) continue;
    if (value.planId && known.events.get(value.planId)?.kind === "plan" && stored.events.get(value.planId)?.kind !== "plan") return true;
  }
  const imported = new Set(writes.filter((w) => w.value?.googleEventId && !known.events.has(w.id)).map((w) => w.value?.googleEventId));
  return imported.size > 0 && [...stored.events.values()].some((e) => e.googleEventId && imported.has(e.googleEventId) && !known.events.has(e.id));
}
