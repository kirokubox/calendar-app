import { useMemo } from "react";
import { eventStyle } from "./EventBlock";
import { monthGridWeeks, weekdayName, weekendClass } from "./dateUtils";
import { displayTitle, monthCellItems } from "./eventLogic";
import { holidayName } from "./holidays";
import type { CalendarEvent } from "./types";

interface Props {
  /** 表示する月の任意の日 */
  anchor: string;
  weekStartDay: number;
  events: CalendarEvent[];
  /** 実績がリンクされた予定のid（月表示では出さない） */
  linked: Set<string>;
  todayKey: string;
  onOpenDay: (dayKey: string) => void;
}

/** 月表示：月のグリッド。各日に色付きで最大3件＋「他n件」 */
/** 月のマスに出す件数（v1.7.0）。題名を2行まで出すので、マスの高さに収まる2件＋「他n件」 */
const MONTH_CELL_ITEMS = 2;

export default function MonthView({ anchor, weekStartDay, events, linked, todayKey, onOpenDay }: Props) {
  const weeks = useMemo(() => monthGridWeeks(anchor, weekStartDay), [anchor, weekStartDay]);
  const month = anchor.slice(0, 7);

  return (
    <div className="month">
      <div className="month-weekdays">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className={(weekStartDay + i) % 7 === 6 ? "sat" : (weekStartDay + i) % 7 === 0 ? "sun" : ""}>{weekdayName(weekStartDay + i)}</span>
        ))}
      </div>
      <div className="month-grid" style={{ gridTemplateRows: `repeat(${weeks.length}, 1fr)` }}>
        {weeks.map((week) => week.map((key) => {
          const { shown, more } = monthCellItems(events, key, MONTH_CELL_ITEMS, linked);
          const holiday = holidayName(key);
          return (
            <button
              key={key}
              type="button"
              className={`month-cell ${weekendClass(key)} ${key.slice(0, 7) !== month ? "other" : ""} ${key === todayKey ? "today" : ""} ${holiday ? "holiday" : ""}`}
              onClick={() => onOpenDay(key)}
              aria-label={`${key}${holiday ? `（${holiday}）` : ""}の日表示へ`}
            >
              <span className="month-num">{Number(key.slice(8, 10))}{holiday && <small className="month-holiday">{holiday}</small>}</span>
              {shown.map((e) => (
                <span key={e.id} className={`month-item ${e.kind === "plan" ? "plan" : ""}`} style={eventStyle(e)}>{displayTitle(e)}</span>
              ))}
              {more > 0 && <span className="month-more">他{more}件</span>}
            </button>
          );
        }))}
      </div>
    </div>
  );
}
