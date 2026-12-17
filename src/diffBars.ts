import type { DiffRow } from "./reviewLogic.js";

/** 前期間との差の横棒の1本（v1.10.0、集計の役割整理 00 §3-3 決定1） */
export interface DiffBar {
  name: string;
  now: number;
  prev: number;
  diff: number;
  /** 枠（前期）の幅。いちばん長い値を100とした割合 */
  prevPct: number;
  /** 塗り（今期のうち前期までの分）の幅 */
  fillPct: number;
  /** 斜線（前期を超えて増えた分）の幅。減ったときは0 */
  overPct: number;
  /** カテゴリの行の色キー */
  key?: string;
  /** 細分類の行のキー（v2.8.0。時間構成と同じ色を引く） */
  detailKey?: string;
  /** 大分類の棒の中のカテゴリの棒（v1.15.0。押すと開く）、カテゴリの棒の中の細分類の棒（v2.3.0）。同じ物差し・時間構成と同じ順 */
  children: DiffBar[];
}

const EPS = 0.5;

/**
 * 区分（親カテゴリと未記録）ごとに1本。両方の期間で0の区分は出さない。
 * 並びは buildDiffRows の順のまま＝時間構成と同じ順（v2.8.0。以前は変化の大きい順）：大分類は設定の順、
 * カテゴリ・細分類は今期の多い順、前期にしかない行は同じ親の中の最後、未記録は最後。長さは全部の棒で同じ物差し（今期・前期でいちばん長い値）。
 */
export function diffBars(rows: readonly DiffRow[]): DiffBar[] {
  const live = (r: DiffRow) => r.now > EPS || r.prev > EPS;
  const top = rows.filter((r) => r.depth === 0 && live(r));
  const max = Math.max(0, ...top.map((r) => Math.max(r.now, r.prev)));
  const pct = (v: number) => (max > 0 ? (v / max) * 100 : 0);
  const bar = (r: DiffRow, children: DiffBar[]): DiffBar => ({
    name: r.name,
    now: r.now,
    prev: r.prev,
    diff: r.diff,
    prevPct: pct(r.prev),
    fillPct: pct(Math.min(r.now, r.prev)),
    overPct: pct(Math.max(0, r.now - r.prev)),
    ...(r.key ? { key: r.key } : {}),
    ...(r.detailKey ? { detailKey: r.detailKey } : {}),
    children,
  });
  return top.map((r) => bar(r, rows.filter((c) => c.depth === 1 && c.parent === r.name && live(c))
    .map((c) => bar(c, rows.filter((d) => d.depth === 2 && d.category !== undefined && d.category === c.key && live(d)).map((d) => bar(d, []))))));
}
