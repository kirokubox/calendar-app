import { useMemo, useState } from "react";
import { colorDisplayName } from "./colors";
import { COLOR_HEX, COLOR_KEYS } from "./constants";
import { Icon } from "./Icon";
import {
  addSubcategory, deleteSubcategory, moveSubcategory, renameSubcategory, subcategoryNameError, subcategoryRows,
  type SubcategoryChange, type SubcategoryRow,
} from "./subcategoryLogic";
import { NameManageSheet } from "./NameListParts";
import { TEXT_MAX } from "./textLimits";
import type { CalendarEvent, RecurrenceRule, Settings } from "./types";

interface Props {
  settings: Settings;
  events: CalendarEvent[];
  recurrences: RecurrenceRule[];
  onSaveSettings: (settings: Settings) => Promise<void>;
  /** 名前を変える・まとめる・消す：記録の書き換えと設定を一緒に保存する */
  onChange: (change: SubcategoryChange) => Promise<void>;
}

/**
 * 設定の「細分類」（v2.3.0）：カテゴリ（色）ごとに、細分類を足す・並べ替える・名前を変える・まとめる・消す。
 * 名前を変える・まとめる・消すは、これまでの記録も書き換える（振り返りの前の期間との比べがずれないように）。
 */
export default function SubcategorySettings({ settings, events, recurrences, onSaveSettings, onChange }: Props) {
  const categoryName = (key: string) => (settings.colorLabels[key] ?? "").trim() || (key === "default" ? "色なし" : colorDisplayName(key));
  // 名前のあるカテゴリと、名前は無いが細分類を使っているカテゴリ
  const keys = useMemo(() => COLOR_KEYS.filter((key) => (settings.colorLabels[key] ?? "").trim() !== "" || subcategoryRows(settings, events, recurrences, key).length > 0), [settings, events, recurrences]);
  // 初めに開くのは、細分類のあるカテゴリ（無ければ最初のカテゴリ）
  const [key, setKey] = useState<string>(() => keys.find((k) => subcategoryRows(settings, events, recurrences, k).length > 0) ?? keys[0] ?? "default");
  const rows = useMemo(() => subcategoryRows(settings, events, recurrences, key), [settings, events, recurrences, key]);
  const names = rows.map((r) => r.name);
  const [newName, setNewName] = useState("");
  const [open, setOpen] = useState<SubcategoryRow | null>(null);
  const [message, setMessage] = useState("");
  const addError = newName.trim() === "" ? null : subcategoryNameError(newName, names);

  const save = async (next: Settings) => {
    setMessage("");
    try {
      await onSaveSettings(next);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "保存できませんでした");
    }
  };
  const add = () => {
    if (newName.trim() === "" || addError) return;
    void save(addSubcategory(settings, events, recurrences, key, newName)).then(() => setNewName(""));
  };

  return (
    <section className="marker-settings">
      <p className="hint">カテゴリの中の内訳です。入力では、ここに並んだ細分類から選べます。</p>

      {keys.length === 0
        ? <p className="hint">先に「カテゴリ（色ごとの名前）」で色に名前を付けてください。</p>
        : <>
          <div className="color-chips subcat-keys" role="group" aria-label="カテゴリ">
            {keys.map((k) => (
              <button key={k} type="button" className={`color-chip${k === key ? " selected" : ""}`} aria-pressed={k === key} onClick={() => { setKey(k); setNewName(""); setMessage(""); }}>
                <i style={{ background: COLOR_HEX[k] }} />{categoryName(k)}
              </button>
            ))}
          </div>

          <h2>{categoryName(key)}の細分類</h2>
          {rows.length === 0 && <p className="hint">まだありません。</p>}
          <ul className="marker-list">
            {rows.map((r, i) => (
              <li key={r.name} className="marker-row">
                <button type="button" className="marker-row-main" onClick={() => setOpen(r)}>
                  <span className="marker-row-name">{r.name}</span>
                  <span className="marker-row-meta">{r.count > 0 ? `${r.count.toLocaleString()}件` : "記録なし"}</span>
                </button>
                <button type="button" className="chip-mini" aria-label={`${r.name}を上へ`} disabled={i === 0} onClick={() => void save(moveSubcategory(settings, events, recurrences, key, i, -1))}><Icon name="chevron-up" size={16} /></button>
                <button type="button" className="chip-mini" aria-label={`${r.name}を下へ`} disabled={i === rows.length - 1} onClick={() => void save(moveSubcategory(settings, events, recurrences, key, i, 1))}><Icon name="chevron-down" size={16} /></button>
              </li>
            ))}
          </ul>
          <form className="chip-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
            <input type="text" maxLength={TEXT_MAX.short} value={newName} placeholder="新しい細分類" aria-label={`${categoryName(key)}の新しい細分類`} onChange={(e) => setNewName(e.target.value)} />
            <button type="submit" className="secondary-btn small" disabled={newName.trim() === "" || addError !== null}>追加</button>
          </form>
          {addError && <p className="hint" role="alert">{addError}</p>}
          <p className="settings-foot">押すと、名前を変える・まとめる・消す、を選べます。名前を変えると、これまでの記録も変わります。入力の候補は、この順に並びます。</p>
          {message && <p className="notice error" role="alert">{message}</p>}
        </>}

      {open !== null && <NameManageSheet
        key={`${key}:${open.name}`}
        name={open.name}
        what="細分類"
        meta={`${categoryName(key)}の細分類${open.count > 0 ? `・${open.count.toLocaleString()}件の記録` : ""}`}
        names={names}
        count={open.count}
        removeNote="記録は「細分類なし」になります。予定・実績は消えません。"
        inputId="subcat-rename"
        onClose={() => setOpen(null)}
        onRename={async (to) => { await onChange(renameSubcategory(settings, events, recurrences, key, open.name, to, new Date().toISOString())); setOpen(null); }}
        onDelete={async (moveTo) => { await onChange(deleteSubcategory(settings, events, recurrences, key, open.name, moveTo, new Date().toISOString())); setOpen(null); }}
      />}
    </section>
  );
}
