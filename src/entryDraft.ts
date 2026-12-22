// 予定・実績の入力の下書き（v3.0.0）。予定と実績の下書きを別々に持ち、切り替え・複製・訂正の初期値を決める純粋ロジック。
import { addDays, datePart, diffDays, joinLocal, timePart } from "./dateUtils.js";
import { allDayLastDate, autoKind, buildAllDayRange, deriveEndDate, shiftEnd, type Range } from "./eventLogic.js";
import type { NagaraDraft } from "./nagaraLogic.js";
import { continueRange, recordActualRange, remainingPlanRanges } from "./planLogic.js";
import type { CalendarEvent, ColorId, EventKind } from "./types.js";

export interface EntryDraft {
  title: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  /** 終日の最終日（含む） */
  lastDate: string;
  /** 終了日を自分で決めたか（決めるまでは時刻から自動で決まる） */
  endDateTouched: boolean;
  colorId: ColorId;
  subcategory: string;
  people: string[];
  places: string[];
  memo: string;
  nagara: NagaraDraft[];
  photoIds: string[];
}

type Source = Partial<Pick<CalendarEvent, "title" | "allDay" | "colorId" | "subcategory" | "people" | "places" | "memo" | "photoIds">>;

type TimeFields = Pick<EntryDraft, "allDay" | "startDate" | "startTime" | "endDate" | "endTime" | "lastDate" | "endDateTouched">;

export function timeFields(range: Range, allDay: boolean): TimeFields {
  const startDate = datePart(range.start);
  if (allDay) {
    return { allDay, startDate, startTime: "09:00", endDate: startDate, endTime: "10:00", lastDate: allDayLastDate(range.end), endDateTouched: true };
  }
  const startTime = timePart(range.start);
  const endTime = timePart(range.end);
  const endDate = datePart(range.end);
  return { allDay, startDate, startTime, endDate, endTime, lastDate: startDate, endDateTouched: endDate !== deriveEndDate(startDate, startTime, endTime) };
}

export function draftFrom(source: Source | null, range: Range, nagara: NagaraDraft[] = []): EntryDraft {
  return {
    ...timeFields(range, source?.allDay ?? false),
    title: source?.title ?? "",
    colorId: source?.colorId ?? null,
    subcategory: source?.subcategory ?? "",
    people: [...(source?.people ?? [])],
    places: [...(source?.places ?? [])],
    memo: source?.memo ?? "",
    nagara,
    photoIds: [...(source?.photoIds ?? [])],
  };
}

export function draftRange(d: TimeFields): Range {
  return d.allDay ? buildAllDayRange(d.startDate, d.lastDate) : { start: joinLocal(d.startDate, d.startTime), end: joinLocal(d.endDate, d.endTime) };
}

/** 保存される内容が同じか（画面の中だけの状態は比べない） */
export function sameDraft(a: EntryDraft, b: EntryDraft): boolean {
  const pick = (d: EntryDraft) => JSON.stringify([
    d.title.trim(), d.allDay, draftRange(d), d.colorId, d.subcategory.trim(), d.people, d.places, d.memo, d.photoIds,
    d.nagara.map((n) => `${n.label.trim()}|${n.start ?? ""}|${n.end ?? ""}`).sort(),
  ]);
  return pick(a) === pick(b);
}

/** 予定に実績を足すときの時刻。未記録の範囲（途中なら今まで）、残りが無ければ「続きを記録」と同じ起点 */
export function actualRangeOf(plan: CalendarEvent, events: CalendarEvent[], now: string): Range {
  if (!plan.allDay && remainingPlanRanges(plan, events).length === 0) return continueRange(events.filter((e) => e.planId === plan.id), plan, now);
  return recordActualRange(plan, events, now);
}

/**
 * 予定の下書きから実績の下書きを作る。予定で直した内容を引き継ぎ、元の予定は変えない。
 * 日時を手で直していればその日時、直していなければ actualRangeOf。
 */
export function actualDraftFromPlan(planDraft: EntryDraft, plan: CalendarEvent, events: CalendarEvent[], now: string, makeKey: () => string): EntryDraft {
  const edited = draftRange(planDraft);
  const timeEdited = planDraft.allDay !== plan.allDay || edited.start !== plan.start || edited.end !== plan.end;
  return {
    ...planDraft,
    ...timeFields(timeEdited ? edited : actualRangeOf(plan, events, now), planDraft.allDay),
    people: [...planDraft.people],
    places: [...planDraft.places],
    nagara: planDraft.nagara.map((n) => ({ ...n, key: makeKey(), id: null, fromPlan: true })),
    photoIds: [],
  };
}

/** 予定から写した時間指定の同時行動を、実績の時間に収める。重ならない物は外す。自分で足した・直した物は変えない */
export function clipPlanNagara(drafts: NagaraDraft[], range: Range): NagaraDraft[] {
  const out: NagaraDraft[] = [];
  for (const d of drafts) {
    if (!d.fromPlan || d.start === null || d.end === null) { out.push(d); continue; }
    const start = d.start > range.start ? d.start : range.start;
    const end = d.end < range.end ? d.end : range.end;
    if (start < end) out.push(start === d.start && end === d.end ? d : { ...d, start, end });
  }
  return out;
}

/** 画面（収めたあと）で直した結果を、収める前の下書きへ戻す。触っていない物は元の時間を保ち、時刻を延ばすと戻る */
export function mergeClippedNagara(original: NagaraDraft[], shown: NagaraDraft[], next: NagaraDraft[]): NagaraDraft[] {
  const byKey = new Map(original.map((d) => [d.key, d]));
  const shownByKey = new Map(shown.map((d) => [d.key, d]));
  const hidden = original.filter((d) => !shownByKey.has(d.key));
  return [
    ...next.map((d) => {
      const before = shownByKey.get(d.key);
      const same = before && before.label === d.label && before.start === d.start && before.end === d.end;
      return same ? byKey.get(d.key)! : { ...d, fromPlan: false };
    }),
    ...hidden,
  ];
}

/** 複製の時刻：開始日だけを選んだ日にし、時刻と日数は保つ */
export function copyRange(event: CalendarEvent, targetDate: string): Range {
  const days = diffDays(datePart(event.start), targetDate);
  const shift = (v: string) => joinLocal(addDays(datePart(v), days), timePart(v));
  return { start: shift(event.start), end: shift(event.end) };
}

/** 複製で引き継ぐ項目だけを選んだ下書き。写真・同時行動・中止・予定との関連・繰り返し・取り込みの印は入れない */
export function copyDraft(event: CalendarEvent, targetDate: string): EntryDraft {
  const { title, allDay, colorId, subcategory, people, places, memo } = event;
  return draftFrom({ title, allDay, colorId, subcategory, people, places, memo }, copyRange(event, targetDate));
}

/** 時刻からの種別の判定。複製した今日の終日は、午前0時で実績に変わらないよう元の種別を保つ */
export function judgeKind(range: Range, allDay: boolean, now: string, copiedKind: EventKind | null = null): EventKind {
  if (allDay && copiedKind !== null && copiedKind !== "unknown" && datePart(range.start) === datePart(now)) return copiedKind;
  return autoKind(range.start, now);
}

/** 終了時刻を変えたとき：終了日を自分で決めていなければ、開始より前の時刻は翌日にする */
export function withEndTime(d: EntryDraft, endTime: string): Partial<EntryDraft> {
  return { endTime, ...(d.endDateTouched ? {} : { endDate: deriveEndDate(d.startDate, d.startTime, endTime) }) };
}

/** 開始を変えたとき：長さを保って終了も動かす */
export function withStart(d: EntryDraft, startDate: string, startTime: string): Partial<EntryDraft> {
  const end = shiftEnd(joinLocal(d.startDate, d.startTime), joinLocal(startDate, startTime), joinLocal(d.endDate, d.endTime));
  return { startDate, startTime, endDate: datePart(end), endTime: timePart(end) };
}
