import { useLayoutEffect, useMemo, useRef } from "react";
import { formatDayLabel, formatShortDate, weekendClass } from "./dateUtils";
import { dayListGroups, dayListTime } from "./dayListLogic";
import { eventStyle } from "./EventBlock";
import { displayTitle } from "./eventLogic";
import { holidayName } from "./holidays";
import { Icon } from "./Icon";
import { isUnconfirmed } from "./planLogic";
import type { CalendarEvent } from "./types";

interface Props {
  dayKey: string;
  events: CalendarEvent[];
  linked: Set<string>;
  nowLocal: string;
  planOnly: boolean;
  onOpenEvent: (e: CalendarEvent) => void;
  onOpenDay: () => void;
  onClose: () => void;
}

/** 月表示の下に開く、選んだ日の一覧（v2.9.0）。別の日を押すと中身だけ入れ替わる */
export default function DayList({ dayKey, events, linked, nowLocal, planOnly, onOpenEvent, onOpenDay, onClose }: Props) {
  const groups = useMemo(() => dayListGroups(events, dayKey), [events, dayKey]);
  const holiday = holidayName(dayKey);
  const body = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => { if (body.current) body.current.scrollTop = 0; }, [dayKey]);

  const row = (e: CalendarEvent, label: string, sub: string | null, cancelled = false) => (
    <button key={e.id} type="button" className={`day-row ${e.kind === "plan" ? "plan" : ""} ${cancelled ? "cancelled" : ""}`} style={eventStyle(e)} onClick={() => onOpenEvent(e)}>
      <span className="day-row-time">{dayListTime(e, dayKey)}{label && <b className={`day-row-kind ${label === "未確認" ? "warn" : ""}`}>{label}</b>}</span>
      <span className="day-row-title">{displayTitle(e) || "（タイトルなし）"}</span>
      {sub && <span className="day-row-sub">{sub}</span>}
    </button>
  );

  return (
    <section className="day-list" aria-label={`${formatDayLabel(dayKey)}の一覧`}>
      <div className="day-list-head">
        <h2 className={`${weekendClass(dayKey)} ${holiday ? "holiday" : ""}`} aria-live="polite">{formatDayLabel(dayKey)}{holiday && <small>{holiday}</small>}</h2>
        <button type="button" className="text-btn" onClick={onOpenDay}>日表示で開く</button>
        <button type="button" className="icon-btn" aria-label="一覧を閉じる" data-page-back onClick={onClose}><Icon name="x" /></button>
      </div>
      {groups.length === 0 ? (
        <p className="day-list-empty">{planOnly ? "予定はありません" : "予定・実績はありません"}</p>
      ) : (
        <ul className="day-list-body" ref={body}>
          {groups.map(({ key, plan, actuals, recordedOn }) => (
            <li key={key}>
              {actuals.length === 0 && plan
                ? row(plan, plan.status === "cancelled" ? "中止" : planOnly ? "" : isUnconfirmed(plan, linked, nowLocal) ? "未確認" : "予定",
                  recordedOn && !planOnly ? `実績は${formatShortDate(recordedOn)}` : null, plan.status === "cancelled")
                : actuals.map((e, i) => row(e, planOnly || e.kind !== "actual" ? "" : "実績",
                  plan && i === 0 ? `予定 ${dayListTime(plan, dayKey)}${displayTitle(plan) === displayTitle(e) ? "" : `　${displayTitle(plan)}`}` : null))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
