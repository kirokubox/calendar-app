import type { Nagara, RecurrenceRule, Settings } from "./types.js";

/**
 * 同時行動（旧：ながら）の名前の管理（v2.6.0。2026-12-12 本人「ながらだけ設定できないの不自然」）。
 * 細分類と同じ形：一覧＝設定に入れた並び＋記録で使っている名前（設定に無い物は、使った回数の多い順に後ろへ）。
 * 設定がまだ無いときの並びは、はじめの候補（動画・音楽・ラジオ）。はじめの候補も消せる。
 * 名前を変える・まとめる・消すは、これまでの記録（同時行動・繰り返し）も書き換える。
 * 場所のセッション（type "place"）は数えない・書き換えない。
 */

/** 設定がまだ無いときの並び（前は入力に固定で出していた候補） */
export const DEFAULT_NAGARA_LABELS = ["動画", "音楽", "ラジオ"];

export interface NagaraLabelRow {
  name: string;
  /** この名前を使っている同時行動の記録の数（繰り返しのルールは数えない） */
  count: number;
}

export interface NagaraLabelChange {
  settings: Settings;
  /** 書き換えた記録 */
  nagara: Nagara[];
  /** 消す記録（まとめた結果、同じ予定に同じ名前が2つになるとき・記録から外すとき） */
  deleteNagaraIds: string[];
  rules: RecurrenceRule[];
}

const isActivity = (n: Nagara): boolean => n.type === "nagara";

export function nagaraLabelRows(settings: Settings, nagara: readonly Nagara[], rules: readonly RecurrenceRule[]): NagaraLabelRow[] {
  const counts = new Map<string, number>();
  for (const n of nagara) {
    if (!isActivity(n)) continue;
    const name = n.label.trim();
    if (name !== "") counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  for (const r of rules) {
    for (const raw of r.nagaraLabels) {
      const name = raw.trim();
      if (name !== "" && !counts.has(name)) counts.set(name, 0);
    }
  }
  const saved = settings.nagaraOrder ?? DEFAULT_NAGARA_LABELS;
  const rest = [...counts.entries()].filter(([name]) => !saved.includes(name)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"));
  return [...saved.map((name) => ({ name, count: counts.get(name) ?? 0 })), ...rest.map(([name, count]) => ({ name, count }))];
}

/** 入力の候補・「同時行動を始める」の並び（設定の一覧の順） */
export function nagaraLabelNames(settings: Settings, nagara: readonly Nagara[], rules: readonly RecurrenceRule[]): string[] {
  return nagaraLabelRows(settings, nagara, rules).map((r) => r.name);
}

export function nagaraLabelNameError(raw: string, names: readonly string[], current?: string): string | null {
  const name = raw.trim();
  if (name === "") return "名前を入れてください";
  if (name !== current && names.includes(name)) return "同じ名前があります";
  return null;
}

const withOrder = (settings: Settings, names: string[]): Settings => ({ ...settings, nagaraOrder: names });

export function addNagaraLabel(settings: Settings, nagara: readonly Nagara[], rules: readonly RecurrenceRule[], raw: string): Settings {
  const names = nagaraLabelNames(settings, nagara, rules);
  const name = raw.trim();
  if (name === "" || names.includes(name)) return settings;
  return withOrder(settings, [...names, name]);
}

export function moveNagaraLabel(settings: Settings, nagara: readonly Nagara[], rules: readonly RecurrenceRule[], index: number, delta: -1 | 1): Settings {
  const names = nagaraLabelNames(settings, nagara, rules);
  const j = index + delta;
  if (j < 0 || j >= names.length) return settings;
  [names[index], names[j]] = [names[j], names[index]];
  return withOrder(settings, names);
}

/** 同じ予定・同じ時間（または同じセッションの時間）なら同じ記録とみなす */
const slotKey = (n: Nagara): string => `${n.eventId ?? ""}|${n.start ?? ""}|${n.end ?? ""}`;

/** 記録の名前を from → to（null なら記録から外す）に書き換える */
function rewrite(nagara: readonly Nagara[], rules: readonly RecurrenceRule[], from: string, to: string | null, stamp: string): Omit<NagaraLabelChange, "settings"> {
  const changed: Nagara[] = [];
  const deleted: string[] = [];
  // まとめ先の名前がもう付いている枠（同じ予定に同じ名前を2つ付けない）
  const taken = new Set(to === null ? [] : nagara.filter((n) => isActivity(n) && n.label.trim() === to).map(slotKey));
  for (const n of nagara) {
    if (!isActivity(n) || n.label.trim() !== from) continue;
    if (to === null || taken.has(slotKey(n))) deleted.push(n.id);
    else {
      changed.push({ ...n, label: to, updatedAt: stamp });
      taken.add(slotKey(n));
    }
  }
  const changedRules: RecurrenceRule[] = [];
  for (const r of rules) {
    if (!r.nagaraLabels.some((l) => l.trim() === from)) continue;
    const labels = r.nagaraLabels.map((l) => l.trim()).flatMap((l) => (l === from ? (to === null ? [] : [to]) : [l]));
    changedRules.push({ ...r, nagaraLabels: [...new Set(labels)] });
  }
  return { nagara: changed, deleteNagaraIds: deleted, rules: changedRules };
}

const none = (settings: Settings): NagaraLabelChange => ({ settings, nagara: [], deleteNagaraIds: [], rules: [] });

/** 名前を変える。もう一覧にある名前にすると、その名前へまとめる */
export function renameNagaraLabel(settings: Settings, nagara: readonly Nagara[], rules: readonly RecurrenceRule[], from: string, raw: string, stamp: string): NagaraLabelChange {
  const to = raw.trim();
  const names = nagaraLabelNames(settings, nagara, rules);
  if (to === "" || to === from || !names.includes(from)) return none(settings);
  const order = names.includes(to) ? names.filter((n) => n !== from) : names.map((n) => (n === from ? to : n));
  return { settings: withOrder(settings, order), ...rewrite(nagara, rules, from, to, stamp) };
}

/** 消す。使っている記録は moveTo の名前へまとめるか、null なら記録から外す（予定・実績そのものは消えない） */
export function deleteNagaraLabel(settings: Settings, nagara: readonly Nagara[], rules: readonly RecurrenceRule[], name: string, moveTo: string | null, stamp: string): NagaraLabelChange {
  const names = nagaraLabelNames(settings, nagara, rules);
  if (!names.includes(name) || moveTo === name || (moveTo !== null && !names.includes(moveTo))) return none(settings);
  return { settings: withOrder(settings, names.filter((n) => n !== name)), ...rewrite(nagara, rules, name, moveTo, stamp) };
}

/** 保存・バックアップの値を読む。形の違う値は捨てる（捨てると、はじめの候補＋記録から作った並びになる） */
export function readNagaraOrder(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || !raw.every((x) => typeof x === "string")) return undefined;
  return [...new Set(raw.map((x) => x.trim()).filter((x) => x !== ""))];
}
