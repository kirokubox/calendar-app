import { timePart } from "./dateUtils";
import { layoutMarkerTags } from "./markerLogic";
import type { Marker } from "./types";

interface Props {
  items: Array<{ marker: Marker; minute: number }>;
  hourHeight: number;
  /** full＝ラベルと時刻、label＝ラベルだけ、dot＝印だけ（週表示） */
  mode: "full" | "label" | "dot";
  onOpen: (marker: Marker) => void;
}

/** 時間軸の上に、マーカー（時刻だけの記録）を点と細い線で出す。時間は塗らない */
export default function MarkerPins({ items, hourHeight, mode, onOpen }: Props) {
  const offsets = layoutMarkerTags(items.map((item) => item.minute), hourHeight, mode === "dot" ? 12 : mode === "label" ? 14 : 18);
  const dotGroups = items.map((item, index) => {
    let first = index;
    while (first > 0 && (items[first].minute - items[first - 1].minute) / 60 * hourHeight < 12) first--;
    let last = index;
    while (last + 1 < items.length && (items[last + 1].minute - items[last].minute) / 60 * hourHeight < 12) last++;
    return { position: index - first, count: last - first + 1 };
  });
  return (
    <>
      {items.map(({ marker, minute }, index) => mode === "dot" && dotGroups[index].position >= 3 ? null : (
        <div key={marker.id} className={`marker-pin m-${mode}`} style={{ top: (minute / 60) * hourHeight }}>
          <button
            type="button"
            className="marker-tag"
            style={mode === "dot" ? { transform: `translateX(${dotGroups[index].position * 12}px)` } : { transform: `translateY(${offsets[index]}px)` }}
            onClick={(ev) => { ev.stopPropagation(); onOpen(marker); }}
            aria-label={`マーカー：${marker.label} ${timePart(marker.at)}`}
            title={`${marker.label} ${timePart(marker.at)}`}
          >
            <i aria-hidden="true">{mode === "dot" && dotGroups[index].position === 2 && dotGroups[index].count > 3 ? `+${dotGroups[index].count - 2}` : "◆"}</i>
            {mode !== "dot" && <span>{marker.label}{mode === "full" ? ` ${timePart(marker.at)}` : ""}</span>}
          </button>
        </div>
      ))}
    </>
  );
}
