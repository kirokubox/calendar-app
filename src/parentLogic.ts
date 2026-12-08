import type { ParentDef, Settings } from "./types.js";

/**
 * 大分類（v2.2.0、`14` C6〜C8・§5-1 問1）：名前・グラフの色・役割を設定に持つ。
 * 睡眠と仕事は「役割」（就寝・起床、仕事と休みが頼る）。名前は変えられるが消せない。
 */

/** 大分類のグラフの色の並び（評価を連想させない中立色）。初めの5つは前からの色 */
export const PARENT_PALETTE = ["#5C6BC0", "#26A69A", "#EF5350", "#FFB300", "#8D6E63", "#AB47BC", "#29B6F6", "#9CCC65", "#FF7043", "#78909C", "#EC407A", "#5D4037"];
export const UNRECORDED_COLOR = "#B0BEC5";
/** 振り返りで大分類と並べる「未記録」。大分類の名前には使えない */
export const UNRECORDED_NAME = "未記録";
export const PARENT_MAX = 12;

export function defaultParentDefs(): ParentDef[] {
  return [
    { name: "睡眠", color: PARENT_PALETTE[0], role: "sleep" },
    { name: "生活", color: PARENT_PALETTE[1] },
    { name: "仕事", color: PARENT_PALETTE[2], role: "work" },
    { name: "自由時間", color: PARENT_PALETTE[3] },
    { name: "その他", color: PARENT_PALETTE[4] },
  ];
}

export function parentDefsOf(settings: Settings): ParentDef[] {
  return settings.parentCategories ?? defaultParentDefs();
}

export function parentNamesOf(settings: Settings): string[] {
  return parentDefsOf(settings).map((p) => p.name);
}

function roleName(settings: Settings, role: "sleep" | "work", fallback: string): string {
  return parentDefsOf(settings).find((p) => p.role === role)?.name ?? fallback;
}
/** 睡眠の役割の大分類の名前 */
export function sleepParentOf(settings: Settings): string { return roleName(settings, "sleep", "睡眠"); }
/** 仕事の役割の大分類の名前 */
export function workParentOf(settings: Settings): string { return roleName(settings, "work", "仕事"); }

/** 割り当ての無いカテゴリが入る大分類：「その他」があればそれ、無ければ最後 */
export function fallbackParentOf(settings: Settings): string {
  const names = parentNamesOf(settings);
  return names.includes("その他") ? "その他" : names[names.length - 1];
}

/** カテゴリ（色キー）の大分類。割り当てが無い・消えた大分類なら fallbackParentOf */
export function parentOf(key: string, settings: Settings): string {
  const v = settings.categoryParents[key];
  return v !== undefined && parentNamesOf(settings).includes(v) ? v : fallbackParentOf(settings);
}

/** グラフの色。未記録は灰色 */
export function parentColorOf(name: string, settings: Settings): string {
  if (name === UNRECORDED_NAME) return UNRECORDED_COLOR;
  return parentDefsOf(settings).find((p) => p.name === name)?.color ?? PARENT_PALETTE[4];
}

export function parentNameError(raw: string, names: string[], current?: string): string | null {
  const name = raw.trim();
  if (name === "") return "名前を入れてください";
  if (name === UNRECORDED_NAME) return "「未記録」は振り返りで使うので、ほかの名前にしてください";
  if (name !== current && names.includes(name)) return "同じ名前の大分類があります";
  return null;
}

export function addParent(settings: Settings, raw: string): Settings {
  const defs = parentDefsOf(settings);
  const used = new Set(defs.map((p) => p.color));
  const color = PARENT_PALETTE.find((c) => !used.has(c)) ?? PARENT_PALETTE[defs.length % PARENT_PALETTE.length];
  return { ...settings, parentCategories: [...defs, { name: raw.trim(), color }] };
}

/** 名前を変える。カテゴリの割り当ても新しい名前へ（記録は色で持つので書き換え不要） */
export function renameParent(settings: Settings, from: string, raw: string): Settings {
  const to = raw.trim();
  const categoryParents: Record<string, string> = {};
  for (const [k, v] of Object.entries(settings.categoryParents)) categoryParents[k] = v === from ? to : v;
  return {
    ...settings,
    parentCategories: parentDefsOf(settings).map((p) => (p.name === from ? { ...p, name: to } : p)),
    categoryParents,
  };
}

/** 消す（役割の大分類は消せない）。中のカテゴリは moveTo へ移す */
export function deleteParent(settings: Settings, name: string, moveTo: string): Settings {
  const defs = parentDefsOf(settings);
  const target = defs.find((p) => p.name === name);
  if (!target || target.role || name === moveTo || !defs.some((p) => p.name === moveTo)) return settings;
  const categoryParents: Record<string, string> = {};
  for (const [k, v] of Object.entries(settings.categoryParents)) categoryParents[k] = v === name ? moveTo : v;
  return { ...settings, parentCategories: defs.filter((p) => p.name !== name), categoryParents };
}

export function moveParent(settings: Settings, index: number, delta: -1 | 1): Settings {
  const defs = [...parentDefsOf(settings)];
  const j = index + delta;
  if (j < 0 || j >= defs.length) return settings;
  [defs[index], defs[j]] = [defs[j], defs[index]];
  return { ...settings, parentCategories: defs };
}

/** 大分類に入っているカテゴリ（色キー）の数 */
export function parentCategoryCount(settings: Settings, name: string, keys: readonly string[]): number {
  return keys.filter((k) => parentOf(k, settings) === name).length;
}

/** 保存・バックアップの値を読む。形が崩れていれば undefined（初めの5つを使う） */
export function readParentDefs(raw: unknown): ParentDef[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > PARENT_MAX) return undefined;
  const out: ParentDef[] = [];
  for (const v of raw) {
    if (typeof v !== "object" || v === null) return undefined;
    const r = v as Record<string, unknown>;
    if (typeof r.name !== "string" || r.name.trim() === "" || r.name === UNRECORDED_NAME || typeof r.color !== "string") return undefined;
    if (out.some((p) => p.name === r.name)) return undefined;
    const def: ParentDef = { name: r.name, color: r.color };
    if (r.role === "sleep" || r.role === "work") def.role = r.role;
    out.push(def);
  }
  if (out.filter((p) => p.role === "sleep").length !== 1 || out.filter((p) => p.role === "work").length !== 1) return undefined;
  return out;
}
