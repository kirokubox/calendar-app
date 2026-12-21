// 月表示で日付を押したときの、その日の一覧（v2.9.0）。月のマスの絞り込みは使わず、その日の予定と実績を全部そろえる
import { addDays, datePart, joinLocal, timePart } from "./dateUtils.js";
import type { CalendarEvent } from "./types.js";

export interface DayListGroup {
  key: string;
  /** 対応する予定（実績だけなら null） */
  plan: CalendarEvent | null;
  /** その日にかかる実績（種別不明の記録も入る） */
  actuals: CalendarEvent[];
  /** その日に実績は無いが、別の日の実績がある予定：その実績の日 */
  recordedOn: string | null;
}

function byStart(a: CalendarEvent, b: CalendarEvent): number {
  return Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.title.localeCompare(b.title);
}

/** その日の予定と実績を、対応する予定と実績を1組にして時刻順に並べる。中止した予定も入れる */
export function dayListGroups(events: readonly CalendarEvent[], dayKey: string): DayListGroup[] {
  const dayStart = joinLocal(dayKey, "00:00");
  const dayEnd = joinLocal(addDays(dayKey, 1), "00:00");
  const onDay = events.filter((e) => e.start < dayEnd && (e.end > dayStart || e.start >= dayStart)).sort(byStart);
  const planById = new Map(events.filter((e) => e.kind === "plan").map((e) => [e.id, e]));
  const groups: DayListGroup[] = [];
  const byPlan = new Map<string, DayListGroup>();
  for (const e of onDay) {
    if (e.kind === "plan") continue;
    const plan = e.planId !== null ? planById.get(e.planId) ?? null : null;
    const group = plan ? byPlan.get(plan.id) : undefined;
    if (group) {
      group.actuals.push(e);
      continue;
    }
    const next: DayListGroup = { key: e.id, plan, actuals: [e], recordedOn: null };
    groups.push(next);
    if (plan) byPlan.set(plan.id, next);
  }
  for (const e of onDay) {
    if (e.kind !== "plan" || byPlan.has(e.id)) continue;
    const elsewhere = events.filter((a) => a.planId === e.id).sort(byStart)[0];
    groups.push({ key: e.id, plan: e, actuals: [], recordedOn: elsewhere ? datePart(elsewhere.start) : null });
  }
  return groups.sort((a, b) => byStart(a.actuals[0] ?? a.plan!, b.actuals[0] ?? b.plan!));
}

/** その日から見た時刻：「9:00–10:30」「終日」。日をまたぐ側には日付を付ける（終わりが翌日の0:00なら 24:00） */
export function dayListTime(e: Pick<CalendarEvent, "start" | "end" | "allDay">, dayKey: string): string {
  const md = (key: string) => `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
  if (e.allDay) {
    const last = addDays(datePart(e.end), -1);
    const first = datePart(e.start);
    return last > first ? `終日（${md(first)}〜${md(last)}）` : first === dayKey ? "終日" : `終日（${md(first)}）`;
  }
  const at = (value: string) => `${datePart(value) === dayKey ? "" : `${md(datePart(value))} `}${Number(value.slice(11, 13))}:${timePart(value).slice(3)}`;
  const end = e.end === joinLocal(addDays(dayKey, 1), "00:00") && datePart(e.start) <= dayKey ? "24:00" : at(e.end);
  return `${at(e.start)}–${end}`;
}
