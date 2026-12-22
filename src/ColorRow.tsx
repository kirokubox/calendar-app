import { useState } from "react";
import { colorDisplayName } from "./colors";
import { COLOR_HEX, COLOR_IDS } from "./constants";
import { Icon } from "./Icon";
import type { ColorId, Settings } from "./types";

interface Props {
  colorId: ColorId;
  onPick: (c: ColorId) => void;
  settings: Settings;
  /** アイコンの行（v3.0.0の入力画面）にするか。繰り返しルールは見出しつきの行 */
  plain?: boolean;
}

/** カテゴリ（色）の行。押すと下に選択肢を出す */
export default function ColorRow({ colorId, onPick, settings, plain = false }: Props) {
  const [open, setOpen] = useState(false);
  const labelOf = (id: string) => (settings.colorLabels[id] ?? "").trim();
  const [showOther, setShowOther] = useState(colorId !== null && labelOf(colorId) === "");
  const defaultLabel = labelOf("default") || "色なし";
  const named = COLOR_IDS.filter((id) => labelOf(id) !== "");
  const unnamed = COLOR_IDS.filter((id) => labelOf(id) === "");
  const name = colorId === null ? defaultLabel : labelOf(colorId) || colorDisplayName(colorId);
  const dot = <i className="entry-dot" style={{ background: COLOR_HEX[colorId ?? "default"] }} />;
  const chip = (id: ColorId, label: string) => (
    <button key={id ?? "default"} type="button" className={`color-chip ${colorId === id ? "selected" : ""}`} aria-pressed={colorId === id} onClick={() => { onPick(id); setOpen(false); }}>
      <i style={{ background: COLOR_HEX[id ?? "default"] }} />
      {label}
    </button>
  );
  return (
    <>
      <button type="button" className="entry-row" aria-label={`カテゴリ：${name}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {plain ? <><span className="entry-icon"><Icon name="tag" /></span><span className="entry-value">{name}</span>{dot}</>
          : <><span className="entry-label">色</span><span className="entry-value">{dot}{name}</span><Icon name={open ? "chevron-up" : "chevron-down"} size={18} /></>}
      </button>
      {open && (
        <div className="entry-suggest color-section">
          <div className="color-chips">
            {chip(null, defaultLabel)}
            {named.map((id) => chip(id, labelOf(id)))}
          </div>
          {unnamed.length > 0 && (
            <>
              <button type="button" className="link-btn" onClick={() => setShowOther((v) => !v)} aria-expanded={showOther}>{showOther ? "他の色を閉じる" : "他の色"}</button>
              {showOther && <div className="color-chips">{unnamed.map((id) => chip(id, colorDisplayName(id)))}</div>}
            </>
          )}
        </div>
      )}
    </>
  );
}
