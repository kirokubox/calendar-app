// 予定と実績の純粋ロジック（リンク判定・未確定判定・種別の変更・変更履歴）。繰り返しは recurrence.ts。
import { colorDisplayName } from "./colors.js";
import { addMinutes, datePart, diffMinutes, localFromMinutes, roundTo, timePart, timeToMinutes } from "./dateUtils.js";
import { clipRangeToDay, clipToDay, layoutColumns, segmentsForDay, type DaySegment, type PlacedSegment } from "./layout.js";
import type { CalendarEvent, PlanRevision, PlanSnapshot } from "./types.js";

/** 実績から参照されている予定のid（planIdで指されている予定） */
export function linkedPlanIds(events: CalendarEvent[]): Set<string> {
  const ids = new Set<string>();
  for (const e of events) if (e.planId !== null) ids.add(e.planId);
  return ids;
}

/** 実績がリンクされた予定か（予定であり、実績から参照されている） */
export function isLinkedPlan(event: CalendarEvent, linked: Set<string>): boolean {
  return event.kind === "plan" && linked.has(event.id);
}

/** 過ぎた予定（終了が現在より前・有効・リンクされた実績なし）か */
export function isUnconfirmed(event: CalendarEvent, linked: Set<string>, now: string): boolean {
  return event.kind === "plan" && event.status === "active" && event.end < now && !linked.has(event.id);
}

/** 表示の区分：linked＝背面に薄い枠線／cancelled＝背面に取り消し線／unconfirmed＝実績と重なる未確定の予定を背面に（v0.10.0）／normal＝通常（列分割に参加） */
export type PlanVariant = "normal" | "linked" | "cancelled" | "unconfirmed";

export function planVariant(event: CalendarEvent, linked: Set<string>): PlanVariant {
  if (event.kind !== "plan") return "normal";
  if (event.status === "cancelled") return "cancelled";
  return linked.has(event.id) ? "linked" : "normal";
}

export interface PlanRange {
  start: string;
  end: string;
}

/**
 * 元予定から、その予定にひも付いた実績の時間を差し引いた未消化範囲。
 * 元予定のデータは変えず、カレンダー表示と次の実績入力の初期範囲にだけ使う。
 */
export function remainingPlanRanges(plan: CalendarEvent, events: CalendarEvent[]): PlanRange[] {
  const actuals = events
    .filter((event) => event.planId === plan.id)
    .sort((a, b) => a.start.localeCompare(b.start));
  if (actuals.length === 0) return [{ start: plan.start, end: plan.end }];
  // 終日予定には「何時から何時まで残り」という概念がないため、実績ができたら表示上は消化済み。
  if (plan.allDay) return [];

  let ranges: PlanRange[] = [{ start: plan.start, end: plan.end }];
  for (const actual of actuals) {
    if (actual.allDay) return [];
    const next: PlanRange[] = [];
    for (const range of ranges) {
      if (actual.end <= range.start || actual.start >= range.end) {
        next.push(range);
        continue;
      }
      if (actual.start > range.start) next.push({ start: range.start, end: actual.start < range.end ? actual.start : range.end });
      if (actual.end < range.end) next.push({ start: actual.end > range.start ? actual.end : range.start, end: range.end });
    }
    ranges = next.filter((range) => range.start < range.end);
  }
  return ranges;
}

export interface PlacedBackground {
  seg: DaySegment;
  variant: PlanVariant;
  /** 手前の実績と時間が重なっている（v0.10.0）。重なっている背面の予定は文字を出さず、枠だけにする */
  covered: boolean;
}

/** 実績（予定以外）のうち、その区間と5分を超えて重なるものがあるか */
function overlapsActual(seg: DaySegment, actualSegs: DaySegment[]): boolean {
  return actualSegs.some((a) => Math.min(a.endMin, seg.endMin) - Math.max(a.startMin, seg.startMin) > 5);
}

/** その日の表示用の切り分け：終了したリンク済み予定とキャンセル予定は背面へ、未終了の残りだけ前面へ分ける */
export function layoutDayWithPlans(events: CalendarEvent[], dayKey: string, linked: Set<string>, now = `${dayKey}T23:59`): { front: PlacedSegment[]; back: PlacedBackground[] } {
  const frontSegs: DaySegment[] = [];
  const back: PlacedBackground[] = [];
  const actualSegs = segmentsForDay(events.filter((e) => e.kind !== "plan" && e.status !== "cancelled"), dayKey);
  for (const e of events) {
    if (e.kind === "plan" && e.status !== "cancelled" && linked.has(e.id)) {
      if (e.end < now) {
        const seg = clipToDay(e, dayKey);
        if (seg) back.push({ seg, variant: "linked", covered: true });
        continue;
      }
      for (const range of remainingPlanRanges(e, events)) {
        const clipped = clipRangeToDay(range.start, range.end, dayKey);
        if (clipped) frontSegs.push({ event: e, ...clipped, displayStart: range.start, displayEnd: range.end });
      }
      continue;
    }
    const seg = clipToDay(e, dayKey);
    if (!seg) continue;
    const variant = planVariant(e, linked);
    // 過ぎたのに実績がひも付いていない予定（未確定）でも、その時間に別の実績があるなら、
    // 実績を主役にして予定は背面へ（v0.10.0。以前は列を分けて実績が半分の幅になっていた）
    if (variant === "normal" && isUnconfirmed(e, linked, now) && overlapsActual(seg, actualSegs)) {
      back.push({ seg, variant: "unconfirmed", covered: true });
    } else if (variant === "normal") frontSegs.push(seg);
    else back.push({ seg, variant, covered: overlapsActual(seg, actualSegs) });
  }
  return { front: layoutColumns(frontSegs), back };
}

/**
 * 「この予定の続きを記録」の範囲。開始＝この予定から作った実績のうち最も遅い終了、終了＝現在を5分に丸めたもの
 * （開始以下なら開始+60分）。残業・予定より長引いた時間を、同じ予定にひもづけたまま足すため。
 */
export function continueRange(actuals: CalendarEvent[], plan: CalendarEvent, now: string): { start: string; end: string } {
  let start = plan.start;
  for (const a of actuals) if (!a.allDay && a.end > start) start = a.end;
  let end = localFromMinutes(datePart(now), roundTo(timeToMinutes(timePart(now)), 5));
  if (end <= start) end = addMinutes(start, 60);
  return { start, end };
}

/** 写真が付いた実績を予定に変えようとしたときの理由 */
export const PHOTO_KIND_MESSAGE = "写真が付いているため、予定に変更できません。写真を外して保存すると変更できます";

/**
 * 元の1件を書き換える保存を止める理由（v3.0.0）。画面で防いでいても、保存の直前にもう一度確かめる。
 * 写真つきの実績を予定にすると写真の置き場がなくなる。中止した予定・実績がある予定を実績にすると、集計から外れたり時間が重なったりする。
 */
export function kindChangeBlockReason(before: CalendarEvent, nextKind: CalendarEvent["kind"], linkedActualCount: number): string | null {
  if (before.kind === nextKind) return null;
  if (nextKind === "plan") return (before.photoIds?.length ?? 0) > 0 ? PHOTO_KIND_MESSAGE : null;
  if (before.kind !== "plan") return null;
  if (before.status === "cancelled") return "中止した予定は、実績に変更できません";
  if (linkedActualCount > 0) return "この予定にはもう実績があるため、実績に変更できません";
  return null;
}

/** 繰り返しの「この日以降」を聞くか：変更の前も後も予定のときだけ */
export function asksRecurrenceScope(before: CalendarEvent, nextKind: CalendarEvent["kind"]): boolean {
  return before.recurrenceId !== null && before.kind === "plan" && nextKind === "plan";
}

/** 予定の変更履歴の対象項目 */
export function snapshotOf(e: CalendarEvent): PlanSnapshot {
  return {
    title: e.title, start: e.start, end: e.end, allDay: e.allDay, colorId: e.colorId,
    people: [...e.people], places: [...e.places], memo: e.memo, subcategory: e.subcategory, status: e.status, cancelReason: e.cancelReason,
  };
}

export const SNAPSHOT_LABELS: Record<keyof PlanSnapshot, string> = {
  title: "タイトル", start: "開始", end: "終了", allDay: "終日", colorId: "色", people: "人", places: "場所", memo: "メモ", subcategory: "細分類", status: "状態", cancelReason: "中止理由",
};

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface SnapshotDiff {
  field: keyof PlanSnapshot;
  label: string;
  before: string;
  after: string;
}

function show(field: keyof PlanSnapshot, v: unknown): string {
  if (Array.isArray(v)) return v.length > 0 ? v.join("、") : "（なし）";
  if (field === "allDay") return v ? "終日" : "終日でない";
  if (field === "colorId") return v === null ? "色なし" : colorDisplayName(String(v));
  if (field === "status") return v === "cancelled" ? "中止" : "有効";
  if (v === "" || v === null || v === undefined) return "（なし）";
  return String(v);
}

/** 2つの内容の差（before → after）。変わった項目だけ */
export function diffSnapshots(before: PlanSnapshot, after: PlanSnapshot): SnapshotDiff[] {
  const result: SnapshotDiff[] = [];
  for (const field of Object.keys(SNAPSHOT_LABELS) as Array<keyof PlanSnapshot>) {
    if (same(before[field], after[field])) continue;
    result.push({ field, label: SNAPSHOT_LABELS[field], before: show(field, before[field]), after: show(field, after[field]) });
  }
  return result;
}

/** 予定の保存で履歴を残すべきか：保存前が予定で、対象項目のいずれかが変わった */
export function shouldRecordRevision(before: CalendarEvent | undefined, after: CalendarEvent): boolean {
  if (!before || before.kind !== "plan") return false;
  return diffSnapshots(snapshotOf(before), snapshotOf(after)).length > 0;
}

export function buildRevision(before: CalendarEvent, changedAt: string, newId: () => string): PlanRevision {
  return { id: newId(), planId: before.id, changedAt, snapshot: snapshotOf(before) };
}

/** その予定の履歴（新しい順） */
export function revisionsOfPlan(revisions: PlanRevision[], planId: string): PlanRevision[] {
  return revisions.filter((r) => r.planId === planId).sort((a, b) => b.changedAt.localeCompare(a.changedAt));
}

/** 予定を削除するとき、その予定を指す実績の planId を null にした実績の一覧 */
export function unlinkActuals(events: CalendarEvent[], planId: string, stamp: string): CalendarEvent[] {
  return events.filter((e) => e.planId === planId).map((e) => ({ ...e, planId: null, updatedAt: stamp }));
}

/** キャンセルを適用した予定 */
export function applyCancel(plan: CalendarEvent, reason: string, stamp: string): CalendarEvent {
  return { ...plan, status: "cancelled", cancelReason: reason.trim(), updatedAt: stamp };
}

/** キャンセルを取り消した予定 */
export function applyUncancel(plan: CalendarEvent, stamp: string): CalendarEvent {
  return { ...plan, status: "active", cancelReason: "", updatedAt: stamp };
}

export interface PlanActualDiff {
  /** 実績の開始 − 予定の開始（分）。プラス＝遅い */
  startDelta: number;
  /** 実績の終了 − 予定の終了（分）。プラス＝遅い */
  endDelta: number;
  planMinutes: number;
  actualMinutes: number;
  /** 時刻以外で変わった項目（タイトル・人・場所など） */
  changes: SnapshotDiff[];
}

/** 実績と、そのもとになった予定との差。終日が絡むときは時刻の差を0にする */
export function planActualDiff(plan: CalendarEvent, actual: CalendarEvent): PlanActualDiff {
  const timed = !plan.allDay && !actual.allDay;
  const changes = diffSnapshots(snapshotOf(plan), snapshotOf(actual))
    .filter((d) => d.field !== "start" && d.field !== "end" && d.field !== "status" && d.field !== "cancelReason");
  return {
    startDelta: timed ? diffMinutes(plan.start, actual.start) : 0,
    endDelta: timed ? diffMinutes(plan.end, actual.end) : 0,
    planMinutes: diffMinutes(plan.start, plan.end),
    actualMinutes: diffMinutes(actual.start, actual.end),
    changes,
  };
}

/** 例：+15分／−30分／予定どおり */
export function formatDelta(minutes: number): string {
  if (minutes === 0) return "予定どおり";
  const m = Math.abs(minutes);
  const h = Math.floor(m / 60);
  const text = h === 0 ? `${m}分` : m % 60 === 0 ? `${h}時間` : `${h}時間${m % 60}分`;
  return `${minutes > 0 ? "+" : "−"}${text}`;
}

/** 「予定：<タイトル 時刻>」表示用 */
export function planLabel(plan: CalendarEvent): string {
  if (plan.allDay) return `${plan.title} 終日`;
  return `${plan.title} ${timePart(plan.start)}–${timePart(plan.end)}`;
}

/**
 * 予定を開いて「実績を入力」したときの時刻（v1.1.0）：まだ実績になっていない残りの範囲。
 * 今がその範囲の途中なら、終わりを今（5分に丸める）にする（本人 2026-11-25「予定内の時間内ならその時までの時間で初期時間にして欲しい」）。
 * 予定の前・あと、終日の予定は、今までどおり残りの範囲のまま。
 */
export function recordActualRange(plan: CalendarEvent, events: CalendarEvent[], now: string): { start: string; end: string } {
  const remaining = remainingPlanRanges(plan, events)[0] ?? { start: plan.start, end: plan.end };
  if (plan.allDay || !(remaining.start < now && now < remaining.end)) return remaining;
  const end = localFromMinutes(datePart(now), roundTo(timeToMinutes(timePart(now)), 5));
  return end > remaining.start && end < remaining.end ? { start: remaining.start, end } : remaining;
}
