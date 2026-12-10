import { parentNamesOf, workParentOf } from "./parentLogic.js";
import { isCommuteEvent } from "./workdayLogic.js";
import { addDays, addMinutes, datePart, formatShortDate } from "./dateUtils.js";
import { peopleInPeriod } from "./peopleLogic.js";
import { placeKindOf, placeReviewHiddenOf } from "./placeLogic.js";
import { colorKeyOf, computeReview, isMainEvent, parentOf, reviewNagaraInterval, type Period, type ReviewStats, type StackedDay, type StackedSegment } from "./reviewLogic.js";
import type { CalendarEvent, Nagara, ParentCategory, Settings } from "./types.js";

export type YearMonth = { month: string; total: number; parents: Record<ParentCategory, number>; unrecorded: number };

/** 日別の時間を月にまとめる。未来の月は分母0のままにする。 */
export function yearMonths(stats: ReviewStats, settings: Settings): YearMonth[] {
  const year = stats.perDay[0]?.date.slice(0, 4);
  const months = Array.from({ length: 12 }, (_, i): YearMonth => ({
    month: `${year}-${String(i + 1).padStart(2, "0")}`,
    total: 0,
    parents: Object.fromEntries(parentNamesOf(settings).map((p) => [p, 0])) as Record<ParentCategory, number>,
    unrecorded: 0,
  }));
  for (const day of stats.perDay) {
    const month = months[Number(day.date.slice(5, 7)) - 1];
    for (const [key, minutes] of Object.entries(day.byColor)) month.parents[parentOf(key, settings)] += minutes;
    month.unrecorded += day.unrecorded;
    month.total += day.unrecorded + Object.values(day.byColor).reduce((sum, n) => sum + n, 0);
  }
  return months;
}

export function monthlyTrend(days: StackedDay[]): StackedDay[] {
  const map = new Map<string, Map<string, StackedDay["segments"][number]>>();
  for (const day of days) {
    const month = day.date.slice(0, 7);
    const segments = map.get(month) ?? new Map();
    for (const s of day.segments) {
      const old = segments.get(s.key);
      segments.set(s.key, { ...s, minutes: (old?.minutes ?? 0) + s.minutes });
    }
    map.set(month, segments);
  }
  return [...map].map(([month, segments]) => ({ date: `${month}-01`, segments: [...segments.values()] }));
}

/** 今日を含む期間では今日の列、過去の期間では最後の列を初めに選ぶ。 */
export function initialTrendDate(days: StackedDay[], period: Period, today: string): string | null {
  if (today >= period.end) return days[days.length - 1]?.date ?? null;
  if (today < period.start) return null;
  const date = period.kind === "year" ? `${today.slice(0, 7)}-01` : today;
  return days.some((day) => day.date === date) ? date : null;
}

export function yearPeople(events: CalendarEvent[], period: Period, cutoff: string, nowLocal: string, includeRoutine: boolean, settings: Settings) {
  const selected = includeRoutine ? events : events.filter((e) => !isRoutineEvent(e, period, cutoff, settings));
  return peopleInPeriod(selected, period, cutoff, nowLocal);
}

/** 週・月にも使える、仕事・通勤の除外判定。 */
export function isRoutineEvent(event: CalendarEvent, period: Period, cutoff: string, settings: Settings): boolean {
  return parentOf(colorKeyOf(event), settings) === workParentOf(settings) || isCommuteEvent(event, settings);
}

/** 振り返りの「除く」で外す場所か：設定「場所の種類」で外すと決めた種類（初めは家・職場・移動。v2.0.0） */
export function isRoutinePlace(label: string, settings?: Settings): boolean {
  const kind = placeKindOf(label, settings);
  return kind !== null && placeReviewHiddenOf(settings).includes(kind);
}

/** 場所の時間は既存の「場所・移動ごとの時間」と同じ集計を使い、日数だけ区間から数える。 */
export function yearPlaces(stats: ReviewStats, events: CalendarEvent[], nagara: Nagara[], period: Period, cutoff: string, includeRoutine: boolean, settings: Settings) {
  const selectedEvents = includeRoutine ? events : events.filter((e) => !isRoutineEvent(e, period, cutoff, settings));
  const selectedIds = new Set(selectedEvents.map((e) => e.id));
  const selectedNagara = includeRoutine ? nagara : nagara.filter((n) => n.eventId === null || selectedIds.has(n.eventId));
  const placeStats = includeRoutine ? stats : computeReview(selectedEvents, selectedNagara, period, true, cutoff, settings);
  const days = new Map<string, Set<string>>();
  const mark = (label: string, start: string, end: string) => {
    const from = start > `${period.start}T00:00` ? start : `${period.start}T00:00`;
    const to = end < cutoff ? end : cutoff;
    if (from >= to) return;
    const set = days.get(label) ?? new Set<string>();
    for (let day = datePart(from), last = datePart(addMinutes(to, -1)); day <= last; day = addDays(day, 1)) set.add(day);
    days.set(label, set);
  };
  for (const e of selectedEvents) if (isMainEvent(e)) for (const label of new Set(e.places)) mark(label, e.start, e.end);
  const eventMap = new Map(selectedEvents.map((e) => [e.id, e]));
  for (const n of selectedNagara) if (n.type === "place") {
    const interval = reviewNagaraInterval(n, eventMap, cutoff);
    if (interval) mark(n.label, interval.start, interval.end);
  }
  return placeStats.placeTotals
    .filter((p) => includeRoutine || !isRoutinePlace(p.label, settings))
    .map((p) => ({ ...p, days: days.get(p.label)?.size ?? 0 }))
    .sort((a, b) => b.minutes + b.sharedMinutes - a.minutes - a.sharedMinutes || a.label.localeCompare(b.label, "ja"));
}

// ---------- 推移グラフを押して内訳を見る（v1.5.0） ----------

export interface StackedDetail {
  /** その日・月の合計（分） */
  total: number;
  /** 積み上げの色ごとの時間。多い順。0分（丸めて0分になるもの）は入れない */
  rows: StackedSegment[];
}

/** 押した日・月の内訳。同じ区分が2つあればまとめる */
export function stackedDetail(day: StackedDay): StackedDetail {
  const map = new Map<string, StackedSegment>();
  for (const s of day.segments) {
    const old = map.get(s.key);
    map.set(s.key, { ...s, minutes: (old?.minutes ?? 0) + s.minutes });
  }
  const rows = [...map.values()].filter((s) => Math.round(s.minutes) > 0).sort((a, b) => b.minutes - a.minutes || a.label.localeCompare(b.label, "ja"));
  return { total: rows.reduce((sum, s) => sum + s.minutes, 0), rows };
}

/** 押した棒の見出し：日は「12/2(水)」、月は「11月」 */
export function trendHeading(date: string, monthly: boolean): string {
  return monthly ? `${Number(date.slice(5, 7))}月` : formatShortDate(date);
}

/** 目盛りの線の値：最大の半分あたりを、2時間以上なら時間単位に丸める（線はこの値の高さに引く） */
export function gridValue(max: number): number {
  const half = max / 2;
  return max >= 120 ? Math.max(60, Math.round(half / 60) * 60) : Math.round(half);
}
