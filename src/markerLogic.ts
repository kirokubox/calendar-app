// マーカー（時刻だけの記録）の純粋ロジック：検証・並べ替え・経過時間・候補。
import { addDays, datePart, diffMinutes, isLocalDateTime, joinLocal, timeToMinutes, timePart } from "./dateUtils.js";
import { colorKeyOf, parentOf } from "./reviewLogic.js";
import { sleepParentOf } from "./parentLogic.js";
import type { ActiveSleep, CalendarEvent, Marker, MarkerPair, Settings } from "./types.js";

/** 時刻の線は動かさず、表示タグだけ下へずらして重なりを避ける。 */
export function layoutMarkerTags(minutes: number[], hourHeight: number, tagHeight: number): number[] {
  let previousBottom = -Infinity;
  return minutes.map((minute) => {
    const y = minute / 60 * hourHeight;
    const top = Math.max(y - tagHeight / 2, previousBottom + 1);
    previousBottom = top + tagHeight;
    return top - y + tagHeight / 2;
  });
}

/** 区間の終わりに使う「就寝」（睡眠の始まり）の印（v1.9.0） */
export const SLEEP_END = "__sleep__";
/** 区間の始まりから終わりまでの上限（分）。押し忘れで金曜と土曜の点が組にならないように */
export const PAIR_LIMIT_MINUTES = 24 * 60;
/** 勧めに出す、続けて打った回数（直近90日） */
export const PAIR_SUGGEST_MIN_COUNT = 5;
/** 勧めに出す数 */
export const PAIR_SUGGEST_MAX = 3;

/** 名前の見せ方：就寝の印は「就寝」 */
export function pairEndLabel(end: string): string {
  return end === SLEEP_END ? "就寝" : end;
}

/** 区間の見せ方：名前があれば名前、無ければ「始まり → 終わり」 */
export function pairDisplayName(pair: Pick<MarkerPair, "start" | "end" | "name">): string {
  return pair.name.trim() !== "" ? pair.name.trim() : `${pair.start} → ${pairEndLabel(pair.end)}`;
}

/**
 * 就寝として読む時刻（v1.9.0、04 §12-5）：親カテゴリ「睡眠」の実績・不明のイベントで、題が「仮眠」でない物の始まり。
 * 記録中の睡眠（仮眠でない物）の始まりも入れる。時刻順。
 */
export function sleepStarts(events: CalendarEvent[], settings: Settings, activeSleep: ActiveSleep | null = null): string[] {
  const out = events
    .filter((e) => e.kind !== "plan" && !e.allDay && e.title.trim() !== "仮眠" && parentOf(colorKeyOf(e), settings) === sleepParentOf(settings))
    .map((e) => e.start);
  if (activeSleep && !activeSleep.nap) out.push(activeSleep.start);
  return [...new Set(out)].sort();
}

interface Point { label: string; at: string; marker: Marker | null }

/** マーカーと就寝の点を時刻順に（同じ時刻はマーカーが先） */
function timeline(markers: Marker[], sleeps: readonly string[]): Point[] {
  const points: Point[] = [
    ...sortMarkers(markers).map((m) => ({ label: m.label.trim(), at: m.at, marker: m })),
    ...sleeps.map((at) => ({ label: SLEEP_END, at, marker: null })),
  ];
  return points.sort((a, b) => a.at.localeCompare(b.at) || (a.marker ? 0 : 1) - (b.marker ? 0 : 1));
}

export interface PairRun {
  pairId: string;
  start: Marker;
  /** 終わりのマーカー。就寝のときは null */
  end: Marker | null;
  endAt: string;
  minutes: number;
}

/**
 * 1つの区間の回を数える（v1.9.0、04 §10-4・§12-2）。
 * 始まりの名前が来たら始まりにする（同じ始まりがもう一度来たら、あとの方に置き換える）。
 * そのあと最初に来た終わりと組む。間に別の名前があってもよい（寄り道）。24時間を超えたら組まない。
 */
export function pairRuns(markers: Marker[], pair: MarkerPair, sleeps: readonly string[] = []): PairRun[] {
  if (pair.start.trim() === "" || pair.start === pair.end) return [];
  const out: PairRun[] = [];
  let pending: Marker | null = null;
  for (const p of timeline(markers, pair.end === SLEEP_END ? sleeps : [])) {
    if (p.marker && p.label === pair.start) {
      pending = p.marker;
      continue;
    }
    if (p.label !== pair.end || !pending) continue;
    const minutes = diffMinutes(pending.at, p.at);
    if (minutes >= 0 && minutes <= PAIR_LIMIT_MINUTES) out.push({ pairId: pair.id, start: pending, end: p.marker, endAt: p.at, minutes });
    pending = null;
  }
  return out;
}

/** 「ふだん」を決めるのに使う日数（期間の終わりから遡る） */
export const TRAVEL_USUAL_DAYS = 90;
/** 「ふだん」を決めるのに必要な回数。これより少なければ寄り道を分けない */
export const TRAVEL_USUAL_MIN_COUNT = 5;
/** ふだん（中央値）のこの倍を超えたら「寄り道あり」 */
export const TRAVEL_DETOUR_RATIO = 1.5;
/** 寄り道ありの基準（ふだんのこの分を超えたら）。ふだんが決まらない（回数が足りない）ときは null（v1.15.0） */
export function detourThreshold(usual: number | null): number | null {
  return usual === null ? null : Math.round(usual * TRAVEL_DETOUR_RATIO);
}

export interface PairRow extends PairRun { detour: boolean }

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function runStats(rows: PairRun[]) {
  const total = rows.reduce((sum, p) => sum + p.minutes, 0);
  return {
    count: rows.length,
    total,
    average: rows.length ? total / rows.length : 0,
    shortest: rows.length ? Math.min(...rows.map((p) => p.minutes)) : 0,
    longest: rows.length ? Math.max(...rows.map((p) => p.minutes)) : 0,
  };
}

/**
 * 区間ごとの集計（期間 from〜to の日付キー。to は排他的）。始まりが期間の中にある回を数える。
 * ふだん＝期間の終わりまでの直近90日の回の中央値。その1.5倍を超えた回は「寄り道あり」として分ける。
 * 直近90日の回が5回未満なら分けない（usual は null）。count〜longest はふだんの回だけ、detour* は寄り道ありの回。
 */
export function pairSummaries(markers: Marker[], pairs: readonly MarkerPair[], sleeps: readonly string[], from: string, to: string) {
  const usualFrom = `${addDays(to, -TRAVEL_USUAL_DAYS)}T00:00`;
  const end = `${to}T00:00`;
  return pairs.map((pair) => {
    const runs = pairRuns(markers, pair, sleeps);
    const recent = runs.filter((p) => p.start.at >= usualFrom && p.start.at < end).map((p) => p.minutes);
    const usual = recent.length >= TRAVEL_USUAL_MIN_COUNT ? median(recent) : null;
    const rows: PairRow[] = runs
      .filter((p) => p.start.at >= `${from}T00:00` && p.start.at < end)
      .map((p) => ({ ...p, detour: usual !== null && p.minutes > usual * TRAVEL_DETOUR_RATIO }));
    const normal = runStats(rows.filter((r) => !r.detour));
    const detour = runStats(rows.filter((r) => r.detour));
    return { key: pair.id, name: pairDisplayName(pair), pair, rows, usual, ...normal, detourCount: detour.count, detourAverage: detour.average };
  });
}

export interface PairSuggestion { start: string; end: string; count: number }

/**
 * 区間の勧め（v1.9.0、04 §12-2）：時刻順で隣り合う2つ（間が24時間以内。日付の区切りは見ない）が、直近90日で5回以上。
 * 終わりには就寝（次のマーカーより先に睡眠が始まった）も入る。すでにある区間・同じ名前どうしは出さない。回数の多い順に3つ。
 */
export function suggestPairs(markers: Marker[], pairs: readonly MarkerPair[], sleeps: readonly string[], todayKey: string): PairSuggestion[] {
  const from = `${addDays(todayKey, -MARKER_HISTORY_DAYS)}T00:00`;
  const to = `${addDays(todayKey, 1)}T00:00`;
  const points = timeline(markers.filter((m) => m.at >= from && m.at < to), sleeps.filter((at) => at >= from && at < to));
  const counts = new Map<string, PairSuggestion>();
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!a.marker || a.label === "" || b.label === "" || a.label === b.label) continue;
    const gap = diffMinutes(a.at, b.at);
    if (gap < 0 || gap > PAIR_LIMIT_MINUTES) continue;
    const key = `${a.label}\u0000${b.label}`;
    const c = counts.get(key) ?? { start: a.label, end: b.label, count: 0 };
    c.count++;
    counts.set(key, c);
  }
  return [...counts.values()]
    .filter((c) => c.count >= PAIR_SUGGEST_MIN_COUNT && !pairs.some((p) => p.start === c.start && p.end === c.end))
    .sort((a, b) => b.count - a.count || a.start.localeCompare(b.start))
    .slice(0, PAIR_SUGGEST_MAX);
}

/** 0:00〜4:59 を「24時のあと」として数える分（夜型の時刻の並びを崩さないため。日付の区切りは0時のまま。04 G5） */
export function nightMinutes(at: string): number {
  const m = timeToMinutes(timePart(at));
  return m < 300 ? m + 1440 : m;
}

/** nightMinutes の値を「0:15」のような時刻に戻す */
export function formatClock(minutes: number): string {
  const m = Math.round(minutes) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

export interface MarkerTimeRow {
  label: string;
  count: number;
  /** ふだんの時刻（中央値。nightMinutes の値） */
  usual: number;
  earliest: number;
  latest: number;
  markers: Marker[];
}

/**
 * 振り返りの「時刻」（v1.9.0、04 M3・G5・G6）：期間に使った名前のうち、振り返りに出す物。
 * 並びは、ふだんの時刻の早い順（1日の流れ。5時が始まり）。同じ時刻なら管理画面の名前の並び。
 */
export function markerTimeRows(markers: Marker[], settings: Settings, from: string, to: string, todayKey: string): MarkerTimeRow[] {
  const inRange = markersInRange(markers, from, to);
  const hidden = new Set(settings.markerReviewHidden ?? []);
  const byLabel = new Map<string, Marker[]>();
  for (const m of inRange) {
    const label = m.label.trim();
    if (label === "" || hidden.has(label)) continue;
    const list = byLabel.get(label) ?? [];
    list.push(m);
    byLabel.set(label, list);
  }
  const order = markerNameOrder(markers, settings, todayKey);
  return [...byLabel.entries()]
    .map(([label, list]) => {
      const mins = list.map((m) => nightMinutes(m.at));
      return { label, count: list.length, usual: median(mins), earliest: Math.min(...mins), latest: Math.max(...mins), markers: list };
    })
    .sort((a, b) => a.usual - b.usual || order.indexOf(a.label) - order.indexOf(b.label));
}

export interface MarkerNameRow {
  label: string;
  /** 直近90日の回数 */
  count: number;
  /** 最後に使った日（YYYY-MM-DD）。記録が無ければ null */
  lastDate: string | null;
  /** 全部の記録の件数（名前を変えるときに聞く） */
  total: number;
}

/**
 * 管理画面の名前の一覧（v1.9.0）：自分で並べた名前（markerLabels）を先に、続けて直近90日の回数の多い順（同じなら新しい順）。
 * 記録のある名前と markerLabels の名前を合わせて出す。
 */
export function markerNameRows(markers: Marker[], settings: Settings, todayKey: string): MarkerNameRow[] {
  const from = `${addDays(todayKey, -MARKER_HISTORY_DAYS)}T00:00`;
  const stats = new Map<string, MarkerNameRow>();
  const get = (label: string) => {
    const row = stats.get(label) ?? { label, count: 0, lastDate: null, total: 0 };
    stats.set(label, row);
    return row;
  };
  for (const m of markers) {
    const label = m.label.trim();
    if (label === "") continue;
    const row = get(label);
    row.total++;
    if (m.at >= from) row.count++;
    const day = datePart(m.at);
    if (row.lastDate === null || day > row.lastDate) row.lastDate = day;
  }
  const fixed = (settings.markerLabels ?? []).map((l) => l.trim()).filter((l, i, all) => l !== "" && all.indexOf(l) === i);
  for (const l of fixed) get(l);
  const rest = [...stats.values()].filter((r) => !fixed.includes(r.label))
    .sort((a, b) => b.count - a.count || (b.lastDate ?? "").localeCompare(a.lastDate ?? "") || a.label.localeCompare(b.label));
  return [...fixed.map((l) => stats.get(l)!), ...rest];
}

/** 名前の並び（管理画面と同じ順） */
export function markerNameOrder(markers: Marker[], settings: Settings, todayKey: string): string[] {
  return markerNameRows(markers, settings, todayKey).map((r) => r.label);
}

function replaceName(list: readonly string[] | undefined, from: string, to: string): string[] | undefined {
  if (list === undefined) return undefined;
  const out: string[] = [];
  for (const x of list) {
    const v = x === from ? to : x;
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * 名前を変える（v1.9.0、04 M-Q6）。includePast なら、その名前のマーカーを全部書き換える（今ある名前にすれば「まとめる」）。
 * 設定の中の名前（候補・候補に出さない・振り返りに出さない・区間）も一緒に変える。同じ名前どうしになった区間は消し、同じ組の区間は1つにする。
 */
export function renameMarkerLabel(markers: Marker[], settings: Settings, from: string, to: string, includePast: boolean, nowIso: string): { markers: Marker[]; settings: Settings } {
  const src = from.trim();
  const dst = to.trim();
  if (src === "" || dst === "" || src === dst) return { markers: [], settings };
  const changed = includePast
    ? markers.filter((m) => m.label.trim() === src).map((m) => ({ ...m, label: dst, updatedAt: nowIso }))
    : [];
  const pairs: MarkerPair[] = [];
  for (const p of settings.markerPairs ?? []) {
    const next = { ...p, start: p.start === src ? dst : p.start, end: p.end === src ? dst : p.end };
    if (next.start === next.end) continue;
    if (pairs.some((q) => q.start === next.start && q.end === next.end)) continue;
    pairs.push(next);
  }
  const next: Settings = { ...settings };
  const labels = replaceName(settings.markerLabels, src, dst);
  const hidden = replaceName(settings.markerHidden, src, dst);
  const reviewHidden = replaceName(settings.markerReviewHidden, src, dst);
  if (labels !== undefined) next.markerLabels = labels;
  if (hidden !== undefined) next.markerHidden = hidden;
  if (reviewHidden !== undefined) next.markerReviewHidden = reviewHidden;
  if (settings.markerPairs !== undefined) next.markerPairs = pairs;
  return { markers: changed, settings: next };
}

/** v1.9.0 の移行で区間にする、今までの4組（名前の決め打ちをやめる前の「移動」の組） */
export const LEGACY_MARKER_PAIRS: MarkerPair[] = [
  { id: "legacy-toWork", start: "外出", end: "会社着", name: "行きの通勤" },
  { id: "legacy-fromWork", start: "会社発", end: "帰宅", name: "帰りの通勤" },
  { id: "legacy-outward", start: "外出", end: "目的地着", name: "外出の行き" },
  { id: "legacy-return", start: "目的地発", end: "帰宅", name: "外出の帰り" },
];
/** v1.9.0 の移行で書き換える、昔の名前 → 今の名前（v0.17.0 で「家を出た」を「外出」に変えた） */
const LEGACY_RENAMES: Record<string, string> = { 家を出た: "外出" };

/**
 * 本人前提をなくす移行（v1.9.0、04 G11）。markerPairs がまだ無い設定に1回だけ：
 * 昔の名前のマーカーを今の名前へ書き換え、マーカーを使ったことがある人には今までの4組を区間として入れる（初めての人は空）。
 * markerPairs を消せば、次の起動でまた同じ移行が走る。
 */
export function migrateMarkerPairs(settings: Settings, markers: Marker[], nowIso: string): { markers: Marker[]; settings: Settings } | null {
  if (settings.markerPairs !== undefined) return null;
  const changed = markers
    .filter((m) => LEGACY_RENAMES[m.label.trim()] !== undefined)
    .map((m) => ({ ...m, label: LEGACY_RENAMES[m.label.trim()], updatedAt: nowIso }));
  const labels = settings.markerLabels?.map((l) => LEGACY_RENAMES[l.trim()] ?? l).filter((l, i, all) => all.indexOf(l) === i);
  return {
    markers: changed,
    settings: { ...settings, ...(labels !== undefined ? { markerLabels: labels } : {}), markerPairs: markers.length > 0 ? LEGACY_MARKER_PAIRS.map((p) => ({ ...p })) : [] },
  };
}

/** 直前のマーカーからの経過時間を出す上限（これより離れていたら、つながりとして扱わない） */
export const MARKER_GAP_LIMIT_MINUTES = 24 * 60;

export function validateMarker(label: string, at: string): string | null {
  if (label.trim() === "") return "ラベルを入力してください";
  if (!isLocalDateTime(at)) return "時刻を入力してください";
  return null;
}

/** 時刻順（同じ時刻は作成順） */
export function sortMarkers(markers: Marker[]): Marker[] {
  return [...markers].sort((a, b) => a.at.localeCompare(b.at) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export interface MarkerWithGap {
  marker: Marker;
  /** 直前のマーカー（24時間以内）。無ければ null */
  prev: Marker | null;
  /** 直前のマーカーからの分。prev が null なら null */
  gapMinutes: number | null;
}

/**
 * 時刻順に並べ、直前のマーカーからの経過時間を付ける。
 * どの組み合わせが「移動」かは決めない。隣り合う2点の間だけを出すので、目的地がいくつあっても破綻しない。
 */
export function markersWithGaps(markers: Marker[]): MarkerWithGap[] {
  const sorted = sortMarkers(markers);
  return sorted.map((marker, i) => {
    const before = i > 0 ? sorted[i - 1] : null;
    const gap = before ? diffMinutes(before.at, marker.at) : null;
    if (before === null || gap === null || gap > MARKER_GAP_LIMIT_MINUTES) return { marker, prev: null, gapMinutes: null };
    return { marker, prev: before, gapMinutes: gap };
  });
}

/** その日のマーカー（時刻順）と、0:00からの分 */
export function markersForDay(markers: Marker[], dayKey: string): Array<{ marker: Marker; minute: number }> {
  return sortMarkers(markers.filter((m) => datePart(m.at) === dayKey)).map((marker) => ({ marker, minute: timeToMinutes(timePart(marker.at)) }));
}

/** 期間（start〜end の日付キー。end は排他的）にかかるマーカー */
export function markersInRange(markers: Marker[], startKey: string, endKey: string): Marker[] {
  const from = joinLocal(startKey, "00:00");
  const to = joinLocal(endKey, "00:00");
  return sortMarkers(markers.filter((m) => m.at >= from && m.at < to));
}

/** 候補を「よく使う」と数える期間（日） */
export const MARKER_HISTORY_DAYS = 90;

/** v1.7.0より前に決め打ちしていた候補。移行（migrateMarkerLabels）でだけ使う */
export const LEGACY_MARKER_LABELS = ["外出", "目的地着", "目的地発", "帰宅", "会社着", "会社発"];

/**
 * 本人前提をなくす移行（K11）。markerLabels がまだ無い設定に1回だけ値を入れる。
 * マーカーを使ったことがある人には今までの候補を「自分で入れた候補」として残し、初めての人は空にする。
 * markerLabels を消せば、次の起動でまた同じ移行が走る（戻し方）。
 */
export function migrateMarkerLabels(settings: Settings, markers: Marker[]): Settings {
  if (Array.isArray(settings.markerLabels) && settings.markerLabels.every((l) => typeof l === "string")) return settings;
  return { ...settings, markerLabels: markers.length > 0 ? [...LEGACY_MARKER_LABELS] : [] };
}

/**
 * ラベル候補：自分で入れた候補を先に、続けて直近90日でよく使った順（同じ回数なら新しい順）。重複なし。
 * todayKey が無ければ期間で絞らない。
 */
export function markerCandidates(fixed: string[], markers: Marker[], historyCount = 6, todayKey?: string, hidden: readonly string[] = []): string[] {
  const out = fixed.filter((l) => !hidden.includes(l.trim()));
  const from = todayKey ? `${addDays(todayKey, -MARKER_HISTORY_DAYS)}T00:00` : "";
  const stats = new Map<string, { count: number; latest: string }>();
  for (const m of markers) {
    const label = m.label.trim();
    if (label === "" || m.at < from || hidden.includes(label)) continue;
    const s = stats.get(label) ?? { count: 0, latest: "" };
    s.count++;
    if (m.updatedAt > s.latest) s.latest = m.updatedAt;
    stats.set(label, s);
  }
  const ranked = [...stats].sort((a, b) => b[1].count - a[1].count || b[1].latest.localeCompare(a[1].latest));
  let added = 0;
  for (const [label] of ranked) {
    if (added >= historyCount) break;
    if (out.includes(label)) continue;
    out.push(label);
    added++;
  }
  return out;
}

/** 表示用：当日なら時刻だけ、前日なら「前日 HH:mm」、それ以外は「M/D HH:mm」 */
export function markerTimeLabel(at: string, dayKey: string): string {
  const d = datePart(at);
  if (d === dayKey) return timePart(at);
  if (d === addDays(dayKey, -1)) return `前日 ${timePart(at)}`;
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))} ${timePart(at)}`;
}
