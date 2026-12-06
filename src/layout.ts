import { addDays, datePart, joinLocal, parseDateKey } from "./dateUtils.js";
import type { CalendarEvent } from "./types.js";

export interface DaySegment {
  event: CalendarEvent;
  /** 元イベントの一部だけを表示するときの表示上の開始・終了 */
  displayStart?: string;
  displayEnd?: string;
  /** その日の0:00からの分 */
  startMin: number;
  endMin: number;
  continuesFromPrev: boolean;
  continuesToNext: boolean;
}

export type Placed<T> = T & { col: number; cols: number; /** 重なりの塊の番号（layoutColumns が付ける） */ cluster?: number };
export type PlacedSegment = Placed<DaySegment>;

function minutesBetween(fromLocal: string, toLocal: string): number {
  const a = new Date(`${fromLocal}:00`).getTime();
  const b = new Date(`${toLocal}:00`).getTime();
  return Math.round((b - a) / 60000);
}

export interface DayRange {
  startMin: number;
  endMin: number;
  continuesFromPrev: boolean;
  continuesToNext: boolean;
}

/** 期間（start〜end）のうち、その日にかかる部分だけを切り出す。かからなければ null（ながらのセッションにも使う） */
export function clipRangeToDay(start: string, end: string, dayKey: string): DayRange | null {
  const dayStart = joinLocal(dayKey, "00:00");
  const dayEnd = joinLocal(addDays(dayKey, 1), "00:00");
  if (!(start < dayEnd && end > dayStart)) return null;
  const continuesFromPrev = start < dayStart;
  const continuesToNext = end > dayEnd;
  return {
    startMin: continuesFromPrev ? 0 : minutesBetween(dayStart, start),
    endMin: continuesToNext ? 1440 : minutesBetween(dayStart, end),
    continuesFromPrev,
    continuesToNext,
  };
}

/** 時間指定イベントのうち、その日にかかる部分だけを切り出す。かからなければ null */
export function clipToDay(event: CalendarEvent, dayKey: string): DaySegment | null {
  if (event.allDay) return null;
  const r = clipRangeToDay(event.start, event.end, dayKey);
  return r ? { event, ...r } : null;
}

export function segmentsForDay(events: CalendarEvent[], dayKey: string): DaySegment[] {
  const result: DaySegment[] = [];
  for (const event of events) {
    const seg = clipToDay(event, dayKey);
    if (seg) result.push(seg);
  }
  return result.sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
}

/** その日にかかる終日イベント（end は排他的終端） */
export function allDayEventsOn(events: CalendarEvent[], dayKey: string): CalendarEvent[] {
  return events.filter((e) => e.allDay && datePart(e.start) <= dayKey && dayKey < datePart(e.end));
}

/**
 * 重なり判定の許容幅（分）。前の記録の終わりと次の記録の始まりが、この分数までしか重ならなければ
 * 重なりとみなさない（6:31終わりと6:30始まりのような入力のずれで、長い睡眠まで半分の幅にならないように）
 */
export const OVERLAP_TOLERANCE_MINUTES = 5;

/**
 * 重なりのクラスタごとに列数を決める標準的な列分割。
 * クラスタ＝推移的に重なり合うイベントの塊。クラスタ内で最小の空き列へ貼り、列数はクラスタ内の最大列数。
 * 判定は実際の時刻で行う。短いイベントは見た目の高さが実際より長くなるが、そのぶんは後のイベントが上に重なって描かれる
 * （以前は最低20分ぶんの場所を取るとみなしていたため、15分のイベントの直後が半分の幅になっていた）。
 */
export function layoutColumns<T extends { startMin: number; endMin: number }>(segments: T[]): Array<Placed<T>> {
  const sorted = [...segments].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const placed: Array<Placed<T>> = [];
  let cluster: Array<Placed<T>> = [];
  let colEnds: number[] = [];
  let clusterEnd = -1;
  let clusterNo = 0;

  const flush = () => {
    const cols = colEnds.length;
    for (const p of cluster) { p.cols = cols; p.cluster = clusterNo; }
    clusterNo += 1;
    placed.push(...cluster);
    cluster = [];
    colEnds = [];
    clusterEnd = -1;
  };

  for (const seg of sorted) {
    // 許容幅ぶん終わりを手前に寄せて判定する。ただし長さ0にはしない
    const effEnd = Math.max(seg.endMin - OVERLAP_TOLERANCE_MINUTES, seg.startMin + 1);
    if (cluster.length > 0 && seg.startMin >= clusterEnd) flush();
    let col = colEnds.findIndex((end) => end <= seg.startMin);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(effEnd);
    } else {
      colEnds[col] = effEnd;
    }
    clusterEnd = Math.max(clusterEnd, effEnd);
    cluster.push({ ...seg, col, cols: 1 });
  }
  if (cluster.length > 0) flush();
  return placed;
}

/** 週表示（v1.7.0）：予定が読める最小の幅（px）。題名（0.65rem）が1行に2文字以上入る幅。Pixel 8の実機で26pxでは1文字ずつになったため28px */
export const WEEK_MIN_BLOCK_PX = 28;
/** 週表示（v1.7.0）：この列数以上重なった塊は「◯件」の1つのブロックにまとめる */
export const WEEK_SUMMARY_COLS = 4;

/**
 * 週表示の1件の左端と幅（px）。列の幅を cols で割って最小の幅を下回るときは、横に並べずに少しずつずらして重ねる。
 * CSS の weekBlockBox と同じ計算（テスト用に数で返す）
 */
export function weekBlockGeometry(col: number, cols: number, columnPx: number, minPx = WEEK_MIN_BLOCK_PX): { left: number; width: number } {
  if (cols <= 1) return { left: 0, width: columnPx };
  const even = columnPx / cols;
  const step = Math.min(even, Math.max(0, columnPx - minPx) / (cols - 1));
  return { left: col * step, width: Math.min(columnPx, Math.max(even, minPx)) };
}

/** 週表示の1件の left・width（CSS）。列の実際の幅が分からなくても weekBlockGeometry と同じになるよう min()/max() で書く */
export function weekBlockBox(col: number, cols: number, minPx = WEEK_MIN_BLOCK_PX): { left: string; width: string } {
  if (cols <= 1) return { left: "1px", width: "calc(100% - 3px)" };
  const even = `${100 / cols}%`;
  return {
    // 見える幅（枠の隙間3pxを引いた後）が最小の幅を下回らないようにする
    left: `calc(min(${even}, (100% - ${minPx + 3}px) / ${cols - 1}) * ${col} + 1px)`,
    width: `min(calc(100% - 3px), max(calc(${even} - 3px), ${minPx}px))`,
  };
}

/** 週表示の「+n」のまとめ（3列目以降に入った予定） */
export interface WeekSummary<T> { startMin: number; endMin: number; items: Array<Placed<T>> }

/**
 * 週表示：WEEK_SUMMARY_COLS 列以上重なった塊は、最初の2列だけを出し（2列として並べる）、3列目以降を「+n」にまとめる。
 * 塊ごとまとめると、長い予定（仕事など）まで隠れてしまうため（2026-12-06 画面で確認して切り替え）
 */
export function splitWeekClusters<T extends { startMin: number; endMin: number }>(placed: Array<Placed<T>>, summaryCols = WEEK_SUMMARY_COLS): { blocks: Array<Placed<T>>; summaries: Array<WeekSummary<T>> } {
  const blocks: Array<Placed<T>> = [];
  const byCluster = new Map<number, WeekSummary<T>>();
  for (const p of placed) {
    if (p.cols < summaryCols) { blocks.push(p); continue; }
    if (p.col < 2) { blocks.push({ ...p, cols: 2 }); continue; }
    const key = p.cluster ?? -1;
    const s = byCluster.get(key);
    if (s) {
      s.startMin = Math.min(s.startMin, p.startMin);
      s.endMin = Math.max(s.endMin, p.endMin);
      s.items.push(p);
    } else {
      byCluster.set(key, { startMin: p.startMin, endMin: p.endMin, items: [p] });
    }
  }
  return { blocks, summaries: [...byCluster.values()] };
}

/** 曜日確認用（テスト・表示補助） */
export function weekdayOf(dayKey: string): number {
  return parseDateKey(dayKey).getDay();
}
