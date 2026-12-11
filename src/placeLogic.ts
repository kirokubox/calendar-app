import { PLACE_KINDS, PLACE_SEP } from "./constants.js";
import type { CalendarEvent, Nagara, RecurrenceRule, Settings } from "./types.js";

/** 種類が分からない場所の表示名 */
export const UNCLASSIFIED = "未分類";

/** 初めに振り返りで外す種類（v2.0.0より前と同じ） */
export const DEFAULT_REVIEW_HIDDEN_KINDS = ["家", "職場", "移動"];

/** 場所の種類の並び。まだ決めていなければ初めの6つ */
export function placeKindsOf(settings?: Pick<Settings, "placeKinds">): string[] {
  return settings?.placeKinds ?? PLACE_KINDS;
}

/** 振り返りの「除く」で外す種類（今ある種類だけ） */
export function placeReviewHiddenOf(settings?: Pick<Settings, "placeKinds" | "placeReviewHidden">): string[] {
  const kinds = placeKindsOf(settings);
  return (settings?.placeReviewHidden ?? DEFAULT_REVIEW_HIDDEN_KINDS).filter((k) => kinds.includes(k));
}

export interface ParsedPlace {
  /** 種類。入力で選んでいない記録は null */
  kind: string | null;
  /** 詳しい名前（店名など）。種類だけのときは空 */
  detail: string;
}

/**
 * 場所欄の1件を分ける。「飲食店＞サイゼリヤ」→ 飲食店・サイゼリヤ、「家」→ 家・空。
 * 区切りの前が今ある種類でなければ（例：「カフェ＞ドトール」）、全体を詳しい名前として扱う。
 */
export function parsePlace(raw: string, kinds: readonly string[] = PLACE_KINDS): ParsedPlace {
  const text = raw.trim();
  if (kinds.includes(text)) return { kind: text, detail: "" };
  const i = text.indexOf(PLACE_SEP);
  if (i > 0) {
    const head = text.slice(0, i).trim();
    if (kinds.includes(head)) return { kind: head, detail: text.slice(i + PLACE_SEP.length).trim() };
  }
  return { kind: null, detail: text };
}

/** 狭い所に出す短い名前：「種類＞名前」は名前だけ、それ以外はそのまま（種類の設定に頼らない） */
export function placeShortName(raw: string): string {
  const t = raw.trim();
  const i = t.indexOf(PLACE_SEP);
  return i > 0 && t.slice(i + PLACE_SEP.length).trim() !== "" ? t.slice(i + PLACE_SEP.length).trim() : t;
}

/** 入力から場所欄の1件を作る。種類と名前の両方 →「種類＞名前」、どちらか一方 → それだけ。両方空なら空文字 */
export function formatPlace(kind: string | null, detail: string): string {
  const d = detail.trim();
  if (kind && d !== "") return `${kind}${PLACE_SEP}${d}`;
  return kind ?? d;
}

/**
 * 場所の種類。入力で選んだ種類を使い、種類の無い名前は設定で付けた種類（placeKindMap）を使う。
 * 名前から種類を当てることはしない（v2.0.0。前の「自宅→家」などの当て方は、移るときに1回だけ placeKindMap へ移した）。
 */
export function placeKindOf(raw: string, settings?: Pick<Settings, "placeKinds" | "placeKindMap">): string | null {
  const kinds = placeKindsOf(settings);
  const p = parsePlace(raw, kinds);
  if (p.kind) return p.kind;
  const mapped = settings?.placeKindMap?.[p.detail];
  return mapped !== undefined && kinds.includes(mapped) ? mapped : null;
}

/** v1.16.0まで名前から当てていた種類（移るときの1回だけ使う） */
const LEGACY_MOVING = /電車|徒歩|バス|タクシー|自転車|新幹線|飛行機|移動|^車$/;
export function legacyKindGuess(name: string): string | null {
  if (name === "自宅") return "家";
  if (name === "会社") return "職場";
  if (LEGACY_MOVING.test(name)) return "移動";
  return null;
}

/** 記録に出てくる場所の文字（重なりなし・使った回数つき） */
export function placeLabelCounts(events: CalendarEvent[], nagara: Nagara[], rules: RecurrenceRule[] = []): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (label: string) => {
    const t = label.trim();
    if (t !== "") counts.set(t, (counts.get(t) ?? 0) + 1);
  };
  for (const e of events) for (const p of new Set(e.places)) add(p);
  for (const n of nagara) if (n.type === "place") add(n.label);
  for (const r of rules) for (const p of new Set(r.places)) add(p);
  return counts;
}

/**
 * 場所の種類の設定がまだ無い端末（v1.16.0まで）に1回だけ入れる。種類は初めの6つ、振り返りで外すのは家・職場・移動。
 * 種類の無い名前は、前の当て方（自宅→家・会社→職場・電車など→移動）どおりに placeKindMap へ入れる（見え方を変えないため）。
 */
export function migratePlaceSettings(settings: Settings, events: CalendarEvent[], nagara: Nagara[]): Settings {
  if (settings.placeKinds !== undefined) return settings;
  const kinds = [...PLACE_KINDS];
  const map: Record<string, string> = { ...(settings.placeKindMap ?? {}) };
  for (const label of placeLabelCounts(events, nagara).keys()) {
    const p = parsePlace(label, kinds);
    if (p.kind || map[p.detail] !== undefined) continue;
    const guess = legacyKindGuess(p.detail);
    if (guess) map[p.detail] = guess;
  }
  return { ...settings, placeKinds: kinds, placeKindMap: map, placeReviewHidden: settings.placeReviewHidden ?? [...DEFAULT_REVIEW_HIDDEN_KINDS] };
}

/** 種類ごとに、その種類の場所を使った回数（入力で選んだもの・名前に付けたもの両方） */
export function placeKindUsage(events: CalendarEvent[], nagara: Nagara[], rules: RecurrenceRule[], settings: Settings): Map<string, number> {
  const usage = new Map<string, number>();
  for (const [label, count] of placeLabelCounts(events, nagara, rules)) {
    const kind = placeKindOf(label, settings);
    if (kind !== null) usage.set(kind, (usage.get(kind) ?? 0) + count);
  }
  return usage;
}

export interface UnassignedPlace {
  name: string;
  count: number;
}

/** 種類の無い場所（入力で種類を選ばず、設定でも付けていない名前）。使った回数の多い順 */
export function unassignedPlaces(events: CalendarEvent[], nagara: Nagara[], rules: RecurrenceRule[], settings: Settings): UnassignedPlace[] {
  const out: UnassignedPlace[] = [];
  for (const [label, count] of placeLabelCounts(events, nagara, rules)) {
    if (placeKindOf(label, settings) === null) out.push({ name: parsePlace(label, placeKindsOf(settings)).detail, count });
  }
  return out.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"));
}

/** 種類の名前として使えるか。使えなければ理由 */
export function placeKindNameError(name: string, kinds: readonly string[], current: string | null = null): string | null {
  const t = name.trim();
  if (t === "") return "名前を入れてください";
  if (t.includes(PLACE_SEP)) return `「${PLACE_SEP}」は使えません`;
  if (t !== current && kinds.includes(t)) return "同じ名前の種類があります";
  return null;
}

/** 1件の場所の文字の種類を from → to に書き換える（「飲食店＞サイゼ」→「お店＞サイゼ」）。変わらなければ同じ文字 */
function renameKindIn(label: string, from: string, to: string): string {
  const t = label.trim();
  if (t === from) return to;
  if (t.startsWith(`${from}${PLACE_SEP}`)) return `${to}${t.slice(from.length)}`;
  return label;
}

export interface PlaceKindRename {
  settings: Settings;
  events: CalendarEvent[];
  nagara: Nagara[];
  rules: RecurrenceRule[];
}

/**
 * 種類の名前を変える。これまでの記録（予定・実績・場所のセッション・繰り返し）の種類も一緒に書き換える
 * （書き換えないと、古い記録が種類の無い場所になるため）。返すのは変わったものだけ。
 */
export function renamePlaceKind(settings: Settings, events: CalendarEvent[], nagara: Nagara[], rules: RecurrenceRule[], from: string, to: string, stamp: string): PlaceKindRename {
  // もうある種類にすると、その種類へまとめる（v2.6.0）
  const kinds = [...new Set(placeKindsOf(settings).map((k) => (k === from ? to : k)))];
  const map = Object.fromEntries(Object.entries(settings.placeKindMap ?? {}).map(([name, kind]) => [name, kind === from ? to : kind]));
  const hidden = [...new Set(placeReviewHiddenOf(settings).map((k) => (k === from ? to : k)))];
  const changedEvents: CalendarEvent[] = [];
  for (const e of events) {
    const places = e.places.map((p) => renameKindIn(p, from, to));
    if (places.some((p, i) => p !== e.places[i])) changedEvents.push({ ...e, places, updatedAt: stamp });
  }
  const changedNagara: Nagara[] = [];
  for (const n of nagara) {
    if (n.type !== "place") continue;
    const label = renameKindIn(n.label, from, to);
    if (label !== n.label) changedNagara.push({ ...n, label, updatedAt: stamp });
  }
  const changedRules: RecurrenceRule[] = [];
  for (const r of rules) {
    const places = r.places.map((p) => renameKindIn(p, from, to));
    if (places.some((p, i) => p !== r.places[i])) changedRules.push({ ...r, places });
  }
  return { settings: { ...settings, placeKinds: kinds, placeKindMap: map, placeReviewHidden: hidden }, events: changedEvents, nagara: changedNagara, rules: changedRules };
}

/**
 * 種類を消す。記録は消さない（その種類の記録は、種類の無い場所として「種類の無い場所」の一覧に出る）。
 * その種類を付けた名前の対応と、振り返りで外す指定は外す。
 */
export function deletePlaceKind(settings: Settings, kind: string): Settings {
  const map = Object.fromEntries(Object.entries(settings.placeKindMap ?? {}).filter(([, k]) => k !== kind));
  return {
    ...settings,
    placeKinds: placeKindsOf(settings).filter((k) => k !== kind),
    placeKindMap: map,
    placeReviewHidden: placeReviewHiddenOf(settings).filter((k) => k !== kind),
  };
}

/** 種類の無い場所に種類を付ける（kind が null なら外す） */
export function assignPlaceKind(settings: Settings, name: string, kind: string | null): Settings {
  const map = { ...(settings.placeKindMap ?? {}) };
  if (kind === null) delete map[name];
  else map[name] = kind;
  return { ...settings, placeKindMap: map };
}
