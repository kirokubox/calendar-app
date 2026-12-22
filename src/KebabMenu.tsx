import { useEffect, useState } from "react";
import { Icon } from "./Icon";

export interface MenuItem {
  label: string;
  onSelect: () => void;
}

/** 右上の︙メニュー（おかね感覚と同じ形）。項目が無ければ出さない */
export function KebabMenu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    // 下の画面ではなく、メニューだけを閉じる
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  if (items.length === 0) return null;
  return (
    <div className="menu-wrap">
      <button type="button" className="icon-btn" aria-label="メニュー" aria-expanded={open} onClick={() => setOpen((v) => !v)}><Icon name="more" size={22} /></button>
      {open && (
        <>
          <div className="menu-backdrop" onClick={(e) => { e.stopPropagation(); setOpen(false); }} />
          <ul className="menu" role="menu">
            {items.map((item) => (
              <li key={item.label} role="none">
                <button type="button" role="menuitem" onClick={() => { setOpen(false); item.onSelect(); }}>{item.label}</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
