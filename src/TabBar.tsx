import { Icon } from "./Icon";
import type { IconName } from "./Icon";

export type TabId = "calendar" | "review" | "search";

const TABS: ReadonlyArray<{ id: TabId; label: string; icon: IconName }> = [
  { id: "calendar", label: "カレンダー", icon: "calendar" },
  { id: "review", label: "振り返り", icon: "chart" },
  { id: "search", label: "検索", icon: "search" },
];

/** 下部タブ（v2.9.0）。設定は右上、日・週・月は上の切り替えに残す */
export default function TabBar({ current, onSelect }: { current: TabId; onSelect: (id: TabId) => void }) {
  return (
    <nav className="tabbar" aria-label="画面の切り替え">
      {TABS.map((t) => (
        <button key={t.id} type="button" className={`tab ${t.id === current ? "active" : ""}`} aria-current={t.id === current ? "page" : undefined} onClick={() => onSelect(t.id)}>
          <span className="tab-icon"><Icon name={t.icon} size={22} /></span>
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}
