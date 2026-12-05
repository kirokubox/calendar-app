import { useMemo } from "react";
import { WEEK_HOUR_HEIGHT } from "./constants";
import { parseDateKey, weekdayName, weekendClass } from "./dateUtils";
import { rangeFromTap, type Range } from "./eventLogic";
import { holidayName, shortHolidayName } from "./holidays";
import { allDayEventsOn, splitWeekClusters } from "./layout";
import { markersForDay } from "./markerLogic";
import { isUnconfirmed, layoutDayWithPlans } from "./planLogic";
import EventBlock, { eventStyle } from "./EventBlock";
import MarkerPins from "./MarkerPins";
import { displayTitle } from "./eventLogic";
import type { CalendarEvent, Marker } from "./types";

interface Props {
  dayKeys: string[];
  events: CalendarEvent[];
  markers: Marker[];
  labelsByEvent: Map<string, string[]>;
  /** 実績がリンクされた予定のid */
  linked: Set<string>;
  /** 現在のローカル時刻 */
  nowLocal: string;
  todayKey: string;
  /** 現在時刻の0:00からの分 */
  nowMin: number;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onOpenEvent: (event: CalendarEvent) => void;
  onOpenMarker: (m: Marker) => void;
  onCreate: (range: Range) => void;
  onOpenDay: (dayKey: string) => void;
}

/** 週表示：日ごとの列＋時間軸 */
export default function WeekView({
  dayKeys, events, markers, labelsByEvent, linked, nowLocal, todayKey, nowMin, scrollRef, onOpenEvent, onOpenMarker, onCreate, onOpenDay,
}: Props) {
  const hourHeight = WEEK_HOUR_HEIGHT;
  const columns = useMemo(
    () => dayKeys.map((k) => ({
      key: k,
      layout: (() => {
        const l = layoutDayWithPlans(events, k, linked, nowLocal);
        // 4件以上の重なりは読める幅を保てないので「◯件」にまとめ、押すと日表示へ（v1.7.0）
        const { blocks, summaries } = splitWeekClusters(l.front);
        return { back: l.back, front: blocks, summaries };
      })(),
      allDay: allDayEventsOn(events, k).filter((event) => !(event.kind === "plan" && linked.has(event.id))),
      markers: markersForDay(markers, k),
    })),
    [dayKeys, events, linked, markers, nowLocal],
  );
  const hasAllDay = columns.some((c) => c.allDay.length > 0);
  const gridColumns = { gridTemplateColumns: `var(--gutter) repeat(${dayKeys.length}, minmax(0, 1fr))` };

  const onColumnClick = (key: string, ev: React.MouseEvent<HTMLDivElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const minutes = ((ev.clientY - rect.top) / hourHeight) * 60;
    onCreate(rangeFromTap(key, Math.max(0, Math.min(1439, minutes))));
  };

  return (
    <>
      <div className="week-head" style={gridColumns}>
        <span className="week-gutter" />
        {columns.map((c) => {
          const holiday = holidayName(c.key);
          return (
            <button
              key={c.key}
              type="button"
              className={`week-day-head ${weekendClass(c.key)} ${c.key === todayKey ? "today" : ""} ${holiday ? "holiday" : ""}`}
              onClick={() => onOpenDay(c.key)}
              aria-label={`${c.key}${holiday ? `（${holiday}）` : ""}の日表示へ`}
              title={holiday ?? undefined}
            >
              <span>{Number(c.key.slice(8, 10))}</span><small>{holiday ? shortHolidayName(holiday) : weekdayName(parseDateKey(c.key).getDay())}</small>
            </button>
          );
        })}
      </div>
      {hasAllDay && (
        <div className="week-head week-allday" style={gridColumns}>
          <span className="week-gutter allday-label">終日</span>
          {columns.map((c) => (
            <div key={c.key} className="week-allday-cell">
              {c.allDay.map((e) => (
                <button key={e.id} type="button" className={`allday-chip tiny ${e.kind === "plan" ? "plan" : ""}`} style={eventStyle(e)} onClick={() => onOpenEvent(e)}>
                  {displayTitle(e)}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      <div className="scroll" ref={scrollRef}>
        <div className="timeline week-timeline" style={{ height: hourHeight * 24 }}>
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h} className="hour-label" style={{ top: h * hourHeight }}>{h}:00</span>
          ))}
          <div className="week-cols" style={{ backgroundSize: `100% ${hourHeight}px`, gridTemplateColumns: `repeat(${dayKeys.length}, minmax(0, 1fr))` }}>
            {columns.map((c) => (
              <div key={c.key} className={`week-col ${c.key === todayKey ? "today" : ""}`} onClick={(ev) => onColumnClick(c.key, ev)}>
                <div className="week-events">
                  {c.layout.back.map(({ seg, variant, covered }) => (
                    <EventBlock
                      key={`${seg.event.id}-${c.key}`}
                      seg={{ ...seg, col: 0, cols: 1 }}
                      dayKey={c.key}
                      density="week"
                      hourHeight={hourHeight}
                      variant={variant}
                      covered={covered}
                      nagaraLabels={[]}
                      onOpen={() => onOpenEvent(seg.event)}
                    />
                  ))}
                  {c.layout.front.map((seg) => (
                    <EventBlock
                      key={`${seg.event.id}-${c.key}-${seg.startMin}-${seg.endMin}`}
                      seg={seg}
                      dayKey={c.key}
                      unconfirmed={isUnconfirmed(seg.event, linked, nowLocal)}
                      density="week"
                      hourHeight={hourHeight}
                      nagaraLabels={labelsByEvent.get(seg.event.id) ?? []}
                      onOpen={() => onOpenEvent(seg.event)}
                    />
                  ))}
                  {c.layout.summaries.map((sum) => (
                    <button
                      key={`sum-${c.key}-${sum.startMin}`}
                      type="button"
                      className="event d-week week-summary"
                      style={{ top: (sum.startMin / 60) * hourHeight, height: Math.max(((sum.endMin - sum.startMin) / 60) * hourHeight - 1, 13), left: "1px", width: "calc(100% - 3px)" }}
                      onClick={(ev) => { ev.stopPropagation(); onOpenDay(c.key); }}
                      aria-label={`${sum.items.length}件の重なり。日表示へ`}
                      title={sum.items.map((p) => displayTitle(p.event)).join("、")}
                    >
                      <span className="event-title">{sum.items.length}件</span>
                    </button>
                  ))}
                  <MarkerPins items={c.markers} hourHeight={hourHeight} mode="dot" onOpen={onOpenMarker} />
                  {c.key === todayKey && <div className="now-line" style={{ top: (nowMin / 60) * hourHeight }}><i /></div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
