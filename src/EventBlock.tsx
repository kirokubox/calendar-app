import { colorHex, planTextColor, textColorOn } from "./colors";
import { HOUR_HEIGHT } from "./constants";
import { addDays, parseDateKey, timePart } from "./dateUtils";
import { blockLines, displayTitle } from "./eventLogic";
import { weekBlockBox, type PlacedSegment } from "./layout";
import type { PlanVariant } from "./planLogic";
import type { CalendarEvent } from "./types";
import { parsePlace } from "./placeLogic";

/** 日跨ぎイベントの時刻表示用の日付タグ。当日なら空、前日・翌日はその語、それ以外は M/D */
export function dayTag(local: string, dayKey: string): string {
  const d = local.slice(0, 10);
  if (d === dayKey) return "";
  if (d === addDays(dayKey, -1)) return "(前日)";
  if (d === addDays(dayKey, 1)) return "(翌日)";
  const p = parseDateKey(d);
  return `(${p.getMonth() + 1}/${p.getDate()})`;
}

export function eventStyle(e: CalendarEvent): React.CSSProperties {
  const hex = colorHex(e.colorId);
  if (e.kind === "plan") {
    return { "--c": hex, "--bg": "#ffffff", "--fg": planTextColor(hex) } as React.CSSProperties;
  }
  return { "--c": hex, "--bg": hex, "--fg": textColorOn(hex) } as React.CSSProperties;
}

/** 表示の密度：day＝日表示、week＝週表示 */
export type BlockDensity = "day" | "week";

/** 1行の高さ（px）と、枠線・余白で使う高さ（px）。CSSの .event.d-* と合わせる */
const METRICS: Record<BlockDensity, { line: number; chrome: number }> = {
  day: { line: 16, chrome: 6 },
  week: { line: 11, chrome: 2 },
};

interface Props {
  seg: PlacedSegment;
  dayKey: string;
  /** イベントに付けたながらのラベル */
  nagaraLabels: string[];
  density?: BlockDensity;
  /** 1時間あたりの表示高さ。表示ごとに縮尺が異なる */
  hourHeight?: number;
  /** linked＝背面に薄い枠線（実績あり）／cancelled＝背面に取り消し線 */
  variant?: PlanVariant;
  /** 過ぎたのに実績がない予定 */
  unconfirmed?: boolean;
  /** 背面の予定が手前の実績と重なっている（v0.10.0）。文字を出さず枠だけにする */
  covered?: boolean;
  onOpen: () => void;
}

export default function EventBlock({ seg, dayKey, nagaraLabels, density = "day", hourHeight = HOUR_HEIGHT, variant = "normal", unconfirmed, covered = false, onOpen }: Props) {
  const e = seg.event;
  const metrics = METRICS[density];
  const top = (seg.startMin / 60) * hourHeight;
  const height = Math.max(((seg.endMin - seg.startMin) / 60) * hourHeight - 1, metrics.line + metrics.chrome);
  const shownStart = seg.displayStart ?? e.start;
  const shownEnd = seg.displayEnd ?? e.end;
  const timeLabel = `${timePart(shownStart)}${dayTag(shownStart, dayKey)}–${timePart(shownEnd)}${dayTag(shownEnd, dayKey)}`;
  const people = e.people.map((p) => p.trim()).filter((p) => p !== "");
  // ブロックは狭いので、「大分類＞名前」は名前だけ出す（大分類だけのときは大分類）
  const places = e.places.map((p) => parsePlace(p).detail || p.trim()).filter((p) => p !== "");
  const plus = nagaraLabels.map((l) => `＋${l}`).join(" ");
  const placeText = places.join(" → ");
  // 予定から作った実績（もとは予定だった）
  const fromPlan = e.kind !== "plan" && e.planId !== null;
  const back = variant !== "normal";
  // 週表示は幅が狭いので、人・ながらはタイトルの行に続け、場所は出さない
  const wide = density !== "week";
  const lines = blockLines(
    (height - metrics.chrome) / metrics.line,
    { people: wide && people.length > 0, nagara: wide && plus !== "", place: wide && placeText !== "" },
    { time: density === "day" },
  );
  // 週表示は幅が狭いので、人の名前を題名の前に並べない（v1.7.0 B1。人は日表示・開いたときに見る）
  const title = lines.peopleLine || !wide ? e.title : displayTitle(e);
  // 実績と重なる未確定の予定（v0.10.0）は、実績の幅を削らず、右端の細い印として前に出す（押すと予定を開いて確定できる）
  const strip = variant === "unconfirmed";
  // 週表示（v1.7.0）：狭い列で横に割ると1件が17pxほどになり題名が縦に1文字ずつ並ぶため、最小の幅を保ってずらして重ねる
  const weekBox = density === "week" && !strip ? weekBlockBox(seg.col, seg.cols) : null;
  const style = {
    ...eventStyle(e),
    top,
    height,
    left: strip ? "calc(100% - 12px)" : weekBox ? weekBox.left : `calc(${(seg.col / seg.cols) * 100}% + 1px)`,
    width: strip ? "10px" : weekBox ? weekBox.width : `calc(${100 / seg.cols}% - 3px)`,
    // ずらして重ねるとき、後ろの列が上に載る（左端の色の帯で「ほかにもある」が分かる）
    ...(weekBox && seg.cols > 1 && !back ? { zIndex: 1 + seg.col } : {}),
    "--lh": `${metrics.line}px`,
  } as React.CSSProperties;
  const label = `${strip ? "未確定の予定：" : ""}${displayTitle(e)}${plus ? ` ${plus}` : ""}${placeText ? ` 場所：${placeText}` : ""} ${timeLabel}${fromPlan ? "（もとは予定）" : ""}`;

  return (
    <button
      type="button"
      className={`event d-${density} ${e.kind === "plan" ? "plan" : ""} ${back ? `back ${variant}` : ""} ${fromPlan ? "from-plan" : ""}`}
      style={style}
      onClick={(ev) => { ev.stopPropagation(); onOpen(); }}
      title={label}
      aria-label={label}
    >
      {/* 実績がある予定の背面は枠だけにして、手前の実績の文字と重ならないようにする */}
      {/* 手前の実績と重なるキャンセル予定も、文字が実績の下からはみ出さないよう枠だけ（v0.10.0）。
          未確定の予定は右端の細い印だけ（文字なし） */}
      {variant !== "linked" && variant !== "unconfirmed" && !(back && covered) && (
        <>
          {lines.peopleLine && <span className="event-line event-people">{people.join("・")}</span>}
          <span className="event-title" style={{ WebkitLineClamp: back ? 1 : lines.titleLines }}>
            {fromPlan && wide && <b className="badge-plan" aria-hidden="true">予</b>}
            {unconfirmed && <b className="badge-unconfirmed">未確定</b>}
            {title}
            {e.kind !== "plan" && (e.photoIds?.length ?? 0) > 0 && <small className="event-photo-mark" aria-label="写真あり"> 📷</small>}
            {plus && !lines.nagaraLine && <small className="event-nagara"> {plus}</small>}
          </span>
          {lines.nagaraLine && <span className="event-line event-nagara">{plus}</span>}
          {lines.placeLine && <span className="event-line event-place">📍{placeText}</span>}
          {lines.timeLine && <span className="event-line event-time">{timeLabel}</span>}
        </>
      )}
    </button>
  );
}
