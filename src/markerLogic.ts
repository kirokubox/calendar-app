// マーカー（時刻だけの記録）の純粋ロジック：検証・並べ替え・経過時間・候補。
import { addDays, datePart, diffMinutes, isLocalDateTime, joinLocal, timeToMinutes, timePart } from "./dateUtils.js";
import { isHoliday } from "./holidays.js";
import type { Marker, Settings } from "./types.js";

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

/** 名前を変えたマーカーの、古い名前 → 今の名前（保存されている名前は書き換えず、数えるときだけ同じものとして扱う） */
export const MARKER_ALIASES: Readonly<Record<string, string>> = { 家を出た: "外出" };

/** 古い名前を今の名前へそろえる（前後の空白は除く） */
export function canonicalMarkerLabel(label: string): string {
  const trimmed = label.trim();
  return MARKER_ALIASES[trimmed] ?? trimmed;
}

export const TRAVEL_PAIRS = [
  { key: "toWork", name: "行きの通勤", start: "外出", end: "会社着" },
  { key: "fromWork", name: "帰りの通勤", start: "会社発", end: "帰宅" },
  { key: "outward", name: "外出の行き", start: "外出", end: "目的地着" },
  { key: "return", name: "外出の帰り", start: "目的地発", end: "帰宅" },
] as const;

export interface TravelPair { key: typeof TRAVEL_PAIRS[number]["key"]; name: string; start: Marker; end: Marker; minutes: number }

/** 始まりを直近のものに更新し、対応する最初の終わりだけを組にする。 */
export function pairTravelMarkers(markers: Marker[]): TravelPair[] {
  const pending = new Map<TravelPair["key"], Marker>();
  const result: TravelPair[] = [];
  for (const marker of sortMarkers(markers)) {
    const label = canonicalMarkerLabel(marker.label);
    if (TRAVEL_PAIRS.some((pair) => pair.start === label)) pending.clear();
    for (const pair of TRAVEL_PAIRS) {
      if (label === pair.start) pending.set(pair.key, marker);
      else if (label === pair.end) {
        const start = pending.get(pair.key);
        pending.delete(pair.key);
        if (!start) continue;
        const minutes = diffMinutes(start.at, marker.at);
        const sameDay = datePart(start.at) === datePart(marker.at);
        const nextMorning = datePart(marker.at) === addDays(datePart(start.at), 1) && marker.at.slice(11) < "05:00";
        if (minutes >= 0 && minutes <= 360 && (sameDay || nextMorning)) {
          result.push({ key: pair.key, name: pair.name, start, end: marker, minutes });
          for (const [key, other] of pending) if (other.id === start.id) pending.delete(key);
        }
      }
    }
  }
  return result;
}

/** 「ふだん」を決めるのに使う日数（期間の終わりから遡る） */
export const TRAVEL_USUAL_DAYS = 90;
/** 「ふだん」を決めるのに必要な回数。これより少なければ寄り道を分けない */
export const TRAVEL_USUAL_MIN_COUNT = 5;
/** ふだん（中央値）のこの倍を超えたら「寄り道あり」 */
export const TRAVEL_DETOUR_RATIO = 1.5;

export interface TravelRow extends TravelPair { detour: boolean }

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function stats(rows: TravelPair[]) {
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
 * 組ごとの集計。ふだん＝期間の終わりまでの直近90日の回の中央値。その1.5倍を超えた回は「寄り道あり」として分ける。
 * 直近90日の回が5回未満なら分けない（usual は null）。count〜longest はふだんの回だけ、detour* は寄り道ありの回。
 */
export function travelPairSummaries(markers: Marker[], from: string, to: string) {
  const all = pairTravelMarkers(markers);
  const usualFrom = `${addDays(to, -TRAVEL_USUAL_DAYS)}T00:00`;
  return TRAVEL_PAIRS.map((def) => {
    const ofPair = all.filter((p) => p.key === def.key);
    const recent = ofPair.filter((p) => p.start.at >= usualFrom && p.start.at < `${to}T00:00`).map((p) => p.minutes);
    const usual = recent.length >= TRAVEL_USUAL_MIN_COUNT ? median(recent) : null;
    const rows: TravelRow[] = ofPair
      .filter((p) => p.start.at >= `${from}T00:00` && p.start.at < `${to}T00:00`)
      .map((p) => ({ ...p, detour: usual !== null && p.minutes > usual * TRAVEL_DETOUR_RATIO }));
    const normal = stats(rows.filter((r) => !r.detour));
    const detour = stats(rows.filter((r) => r.detour));
    return { ...def, rows, usual, ...normal, detourCount: detour.count, detourAverage: detour.average };
  });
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
/** 「次の候補」を出すのに要る回数 */
export const NEXT_MARKER_MIN_COUNT = 3;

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
export function markerCandidates(fixed: string[], markers: Marker[], historyCount = 6, todayKey?: string): string[] {
  const out = [...fixed];
  const from = todayKey ? `${addDays(todayKey, -MARKER_HISTORY_DAYS)}T00:00` : "";
  const stats = new Map<string, { count: number; latest: string }>();
  for (const m of markers) {
    const label = m.label.trim();
    if (label === "" || m.at < from) continue;
    const s = stats.get(label) ?? { count: 0, latest: "" };
    s.count++;
    if (m.updatedAt > s.latest) s.latest = m.updatedAt;
    stats.set(label, s);
  }
  const ranked = [...stats].sort((a, b) => b[1].count - a[1].count || b[1].latest.localeCompare(a[1].latest));
  let added = 0;
  for (const [label] of ranked) {
    if (added >= historyCount) break;
    // 名前を変えた古い名前（家を出た）は、今の名前と二重にならないよう候補に出さない
    if (out.includes(label) || out.includes(canonicalMarkerLabel(label))) continue;
    out.push(label);
    added++;
  }
  return out;
}

function mostFrequent(counts: Map<string, { count: number; latest: string }>, min: number): string | null {
  let best: [string, { count: number; latest: string }] | null = null;
  for (const entry of counts) {
    if (entry[1].count < min) continue;
    if (!best || entry[1].count > best[1].count || (entry[1].count === best[1].count && entry[1].latest > best[1].latest)) best = entry;
  }
  return best ? best[0] : null;
}

function bump(counts: Map<string, { count: number; latest: string }>, label: string, at: string) {
  const c = counts.get(label) ?? { count: 0, latest: "" };
  c.count++;
  if (at > c.latest) c.latest = at;
  counts.set(label, c);
}

/**
 * 次に記録する候補を1つ、履歴から決める（v1.7.0。名前の決め打ちをやめた）。
 * 今日すでに記録があれば：直近90日で、最後の名前の直後に最も多く記録された名前（3回以上）。
 * 今日まだ無ければ：休みの日は出さない。仕事の日の最初のマーカーとして最も多かった名前（3回以上）。
 * 休みの判定は isOff（設定「仕事と休み」）。渡されなければ土日・祝日。
 */
export function nextMarkerCandidate(markers: Marker[], todayKey: string, isOff?: (dayKey: string) => boolean): string | null {
  const off = isOff ?? ((dayKey: string) => {
    const day = new Date(`${dayKey}T00:00:00`).getDay();
    return day === 0 || day === 6 || isHoliday(dayKey);
  });
  const from = `${addDays(todayKey, -MARKER_HISTORY_DAYS)}T00:00`;
  const today = `${todayKey}T00:00`;
  const byDay = new Map<string, Marker[]>();
  for (const m of sortMarkers(markers)) {
    if (m.at < from || m.at >= today) continue;
    const day = datePart(m.at);
    const list = byDay.get(day) ?? [];
    list.push(m);
    byDay.set(day, list);
  }
  const todays = sortMarkers(markers.filter((m) => datePart(m.at) === todayKey));
  const counts = new Map<string, { count: number; latest: string }>();
  if (todays.length === 0) {
    if (off(todayKey)) return null;
    for (const [day, list] of byDay) if (!off(day)) bump(counts, canonicalMarkerLabel(list[0].label), list[0].at);
    return mostFrequent(counts, NEXT_MARKER_MIN_COUNT);
  }
  const last = canonicalMarkerLabel(todays[todays.length - 1].label);
  for (const list of byDay.values()) {
    for (let i = 0; i + 1 < list.length; i++) {
      if (canonicalMarkerLabel(list[i].label) === last) bump(counts, canonicalMarkerLabel(list[i + 1].label), list[i + 1].at);
    }
  }
  return mostFrequent(counts, NEXT_MARKER_MIN_COUNT);
}

/** 表示用：当日なら時刻だけ、前日なら「前日 HH:mm」、それ以外は「M/D HH:mm」 */
export function markerTimeLabel(at: string, dayKey: string): string {
  const d = datePart(at);
  if (d === dayKey) return timePart(at);
  if (d === addDays(dayKey, -1)) return `前日 ${timePart(at)}`;
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))} ${timePart(at)}`;
}
