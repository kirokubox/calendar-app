import { useMemo, useState } from "react";
import { colorDisplayName } from "./colors";
import { COLOR_HEX, COLOR_KEYS } from "./constants";
import { Icon } from "./Icon";
import {
  addSubcategory, deleteSubcategory, moveSubcategory, renameSubcategory, subcategoryNameError, subcategoryRows,
  type SubcategoryChange, type SubcategoryRow,
} from "./subcategoryLogic";
import { TEXT_MAX } from "./textLimits";
import type { CalendarEvent, RecurrenceRule, Settings } from "./types";
import { useBackdropClose } from "./useBackdropClose";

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
          <p className="settings-foot">細分類を押すと、名前を変える・ほかの細分類とまとめる・消す、を選べます。入力の候補は、この順に並びます。</p>
          {message && <p className="notice error" role="alert">{message}</p>}
        </>}

      {open !== null && <SubcategorySheet
        row={open}
        category={categoryName(key)}
        names={names}
        onClose={() => setOpen(null)}
        onRename={async (to) => { await onChange(renameSubcategory(settings, events, recurrences, key, open.name, to, new Date().toISOString())); setOpen(null); }}
        onDelete={async (moveTo) => { await onChange(deleteSubcategory(settings, events, recurrences, key, open.name, moveTo, new Date().toISOString())); setOpen(null); }}
      />}
    </section>
  );
}

/** 「細分類なし」を選ぶときの値（細分類の名前には空は使えないので重ならない） */
const NONE = "";

function SubcategorySheet({ row, category, names, onClose, onRename, onDelete }: {
  row: SubcategoryRow;
  category: string;
  names: string[];
  onClose: () => void;
  onRename: (to: string) => Promise<void>;
  onDelete: (moveTo: string | null) => Promise<void>;
}) {
  const [name, setName] = useState(row.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [askDelete, setAskDelete] = useState(false);
  const [moveTo, setMoveTo] = useState(NONE);
  const backdrop = useBackdropClose(onClose);
  const next = name.trim();
  // 一覧にある名前にしたときは「まとめる」
  const merging = next !== row.name && names.includes(next);
  const nameError = next === "" ? "名前を入れてください" : null;
  const records = row.count > 0 ? `${row.count.toLocaleString()}件の記録` : "";

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存できませんでした");
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" {...backdrop}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`細分類：${row.name}`}>
        <div className="sheet-head">
          <h2>{row.name}</h2>
          <div className="sheet-head-actions"><button type="button" className="text-btn" onClick={onClose}>閉じる</button></div>
        </div>
        <p className="hint">{category}の細分類{records ? `・${records}` : ""}</p>
        <label className="field-label" htmlFor="subcat-rename">名前</label>
        <input id="subcat-rename" className="title-input" type="text" maxLength={TEXT_MAX.short} value={name} list="subcat-rename-names" disabled={askDelete} onChange={(e) => setName(e.target.value)} />
        <datalist id="subcat-rename-names">{names.filter((n) => n !== row.name).map((n) => <option key={n} value={n} />)}</datalist>
        {nameError && <p className="hint" role="alert">{nameError}</p>}
        {merging && <p className="hint">「{next}」とまとめます。{records ? `${records}を「${next}」に書き換えます。` : ""}</p>}
        {!merging && next !== row.name && nameError === null && records && <p className="hint">{records}も新しい名前に書き換えます。</p>}
        <div className="inline-actions">
          <button type="button" className="secondary-btn" disabled={busy || askDelete || next === row.name || nameError !== null} onClick={() => void run(() => onRename(next))}>{merging ? "まとめる" : "名前を変える"}</button>
        </div>
        {askDelete ? (
          <div className="rename-ask" role="group" aria-label="細分類を消す">
            <p className="hint">「{row.name}」を消しますか？記録は消えません。{records ? `${records}は、選んだ細分類に書き換えます。` : ""}</p>
            {row.count > 0 && <label className="field-label">書き換える先
              <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                <option value={NONE}>細分類なし</option>
                {names.filter((n) => n !== row.name).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>}
            <div className="inline-actions">
              <button type="button" className="danger-btn" disabled={busy} onClick={() => void run(() => onDelete(moveTo === NONE ? null : moveTo))}>消す</button>
              <button type="button" className="secondary-btn" disabled={busy} onClick={() => setAskDelete(false)}>やめる</button>
            </div>
          </div>
        ) : (
          <div className="inline-actions">
            <button type="button" className="secondary-btn danger-text" disabled={busy} onClick={() => setAskDelete(true)}>この細分類を消す</button>
          </div>
        )}
        {error && <p className="notice error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
