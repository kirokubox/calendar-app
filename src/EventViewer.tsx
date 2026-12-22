import { useEffect, useState } from "react";
import { COLOR_HEX } from "./constants";
import CopyDialog from "./CopyDialog";
import { KebabMenu, type MenuItem } from "./KebabMenu";
import { canSplit } from "./splitLogic";
import { datePart, diffMinutes, formatShortDate, timePart } from "./dateUtils";
import { formatDelta, planActualDiff, planLabel } from "./planLogic";
import EventPhotos from "./EventPhotos";
import { categoryName, colorKeyOf, formatDuration, parentOf } from "./reviewLogic";
import { useBackdropClose } from "./useBackdropClose";
import type { CalendarEvent, Settings } from "./types";

interface Props {
  event: CalendarEvent;
  /** この実績のもとになった予定 */
  plan: CalendarEvent | null;
  /** 同じ予定から作った実績の件数（この実績を含む）と、その合計時間（分） */
  siblings: { count: number; minutes: number } | null;
  /** イベントに付けたながら */
  nagaraLabels: string[];
  /** この時間に重なっていたセッション */
  sessionLabels: string[];
  settings: Settings;
  /** 旧URLの移行専用画面（v1.8.0）：編集・続きの記録を出さない */
  readOnly?: boolean;
  /** 今日（YYYY-MM-DD） */
  today: string;
  onEdit: () => void;
  onCopy: (date: string) => void;
  onSplit: () => void;
  /** もとの予定にひもづけたまま、続き（残業・長引いた時間）の実績を作る */
  onContinuePlan: () => void;
  onClose: () => void;
}

const KIND_LABEL = { plan: "予定", actual: "実績", unknown: "不明" } as const;

function whenLabel(e: CalendarEvent): string {
  const startDay = datePart(e.start);
  if (e.allDay) {
    const last = new Date(`${datePart(e.end)}T00:00:00`);
    last.setDate(last.getDate() - 1);
    const lastKey = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}-${String(last.getDate()).padStart(2, "0")}`;
    return lastKey === startDay ? `${formatShortDate(startDay)} 終日` : `${formatShortDate(startDay)}〜${formatShortDate(lastKey)} 終日`;
  }
  const endDay = datePart(e.end);
  const end = endDay === startDay ? timePart(e.end) : `${formatShortDate(endDay)} ${timePart(e.end)}`;
  return `${formatShortDate(startDay)} ${timePart(e.start)}〜${end}（${formatDuration(diffMinutes(e.start, e.end))}）`;
}

/** 実績・種別不明のイベントを読むだけの画面。編集は「編集」を押してから */
export default function EventViewer({ event, plan, siblings, nagaraLabels, sessionLabels, settings, readOnly = false, today, onEdit, onCopy, onSplit, onContinuePlan, onClose }: Props) {
  const backdrop = useBackdropClose(onClose);
  const [copying, setCopying] = useState(false);
  const menu: MenuItem[] = readOnly ? [] : [{ label: "複製", onSelect: () => setCopying(true) }];
  if (!readOnly && !settings.planOnly && canSplit(event)) menu.push({ label: "分割", onSelect: onSplit });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { if (copying) setCopying(false); else onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [copying, onClose]);

  const key = colorKeyOf(event);
  const diff = plan ? planActualDiff(plan, event) : null;
  const manyActuals = (siblings?.count ?? 0) > 1;
  const row = (label: string, value: React.ReactNode) => (
    <div className="view-row">
      <span className="view-key">{label}</span>
      <span className="view-val">{value}</span>
    </div>
  );

  return (
    <div className="modal-backdrop" {...backdrop}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="記録の内容">
        <div className="sheet-head">
          <h2>記録の内容</h2>
          <div className="sheet-head-actions">
            <KebabMenu items={menu} />
            <button type="button" className="text-btn" data-dismiss onClick={onClose}>閉じる</button>
          </div>
        </div>

        <p className="view-title">
          <i className="view-dot" style={{ background: COLOR_HEX[key] }} />
          {event.title}
        </p>
        <p className="view-when">{whenLabel(event)}</p>

        <div className="view-list">
          {row("カテゴリ", `${categoryName(key, settings)}（${parentOf(key, settings)}）${!settings.planOnly && event.subcategory ? `／${event.subcategory}` : ""}`)}
          {event.people.length > 0 && row("人", event.people.join("・"))}
          {event.places.length > 0 && row("場所・移動", event.places.join(" → "))}
          {!settings.planOnly && nagaraLabels.length > 0 && row("同時行動", nagaraLabels.join("、"))}
          {!settings.planOnly && sessionLabels.length > 0 && row("重なっていたセッション", sessionLabels.join("、"))}
          {row("種別", event.kind === "unknown" && event.source === "google" ? "不明（Googleカレンダーから取り込み）" : KIND_LABEL[event.kind])}
        </div>

        {event.memo !== "" && (
          <div className="view-memo">
            <span className="field-label">メモ</span>
            <p>{event.memo}</p>
          </div>
        )}
        {(event.photoIds?.length ?? 0) > 0 && <div className="view-memo"><span className="field-label">写真</span><EventPhotos ids={event.photoIds ?? []} /></div>}

        {plan && diff && (
          <div className="view-plan">
            <span className="field-label"><b className="badge-plan">予</b> もとは予定でした</span>
            <p className="view-plan-label">{planLabel(plan)}</p>
            {/* 1つの予定に実績が複数あるときは、1件ずつの差は意味を持たないので件数と合計だけ */}
            {!manyActuals && !plan.allDay && !event.allDay && (
              <div className="view-list">
                {row("開始", `${timePart(plan.start)} → ${timePart(event.start)}（${formatDelta(diff.startDelta)}）`)}
                {row("終了", `${timePart(plan.end)} → ${timePart(event.end)}（${formatDelta(diff.endDelta)}）`)}
                {row("長さ", `${formatDuration(diff.planMinutes)} → ${formatDuration(diff.actualMinutes)}`)}
              </div>
            )}
            {!manyActuals && diff.changes.length > 0 && (
              <div className="view-list">
                {diff.changes.map((c) => <div key={c.field}>{row(c.label, `${c.before} → ${c.after}`)}</div>)}
              </div>
            )}
            {siblings && manyActuals && (
              <p className="hint">この予定から作った実績は {siblings.count} 件、合わせて {formatDuration(siblings.minutes)}（予定は {formatDuration(diff.planMinutes)}）。</p>
            )}
            {plan.status === "cancelled" && <p className="hint">この予定は中止です{plan.cancelReason ? `（理由：${plan.cancelReason}）` : ""}。</p>}
            {!readOnly && !settings.planOnly && plan.status !== "cancelled" && !plan.allDay && !event.allDay && (
              <button type="button" className="secondary-btn" onClick={onContinuePlan}>続きを記録</button>
            )}
          </div>
        )}

        {!readOnly && <div className="sheet-actions">
          <button type="button" className="primary-btn" onClick={onEdit}>編集</button>
        </div>}
        {copying && <CopyDialog event={event} today={today} onCopy={onCopy} onDismiss={() => setCopying(false)} />}
      </div>
    </div>
  );
}
