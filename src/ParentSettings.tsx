import { useState } from "react";
import { colorDisplayName } from "./colors";
import { COLOR_HEX, COLOR_KEYS } from "./constants";
import { Icon } from "./Icon";
import {
  PARENT_MAX, addParent, deleteParent, fallbackParentOf, moveParent, parentCategoryCount, parentDefsOf, parentNameError, parentNamesOf, parentOf, renameParent,
} from "./parentLogic";
import { TEXT_MAX } from "./textLimits";
import type { ParentDef, Settings } from "./types";
import { useBackdropClose } from "./useBackdropClose";

interface Props {
  settings: Settings;
  onSaveSettings: (settings: Settings) => Promise<void>;
}

const ROLE_NOTE: Record<"sleep" | "work", string> = {
  sleep: "就寝・起床のボタンで使うので消せません（名前は変えられます）",
  work: "仕事と休み・通勤で使うので消せません（名前は変えられます）",
};

/**
 * 設定の「大分類」（v2.2.0、`14` C6〜C8・§5-1 問1）：大分類を足す・名前を変える・並べ替える・消す、
 * カテゴリ（色）ごとにどの大分類に入れるか。睡眠・仕事は役割なので消せない。
 */
export default function ParentSettings({ settings, onSaveSettings }: Props) {
  const defs = parentDefsOf(settings);
  const names = parentNamesOf(settings);
  const [newName, setNewName] = useState("");
  const [assigning, setAssigning] = useState<string | null>(null);
  const [open, setOpen] = useState<ParentDef | null>(null);
  const [message, setMessage] = useState("");
  const assignmentBackdrop = useBackdropClose(() => setAssigning(null));
  const addError = newName.trim() === "" ? null : parentNameError(newName, names);
  const categoryName = (key: string) => (settings.colorLabels[key] ?? "").trim() || (key === "default" ? "色なし" : colorDisplayName(key));

  const save = async (next: Settings) => {
    setMessage("");
    try {
      await onSaveSettings(next);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "保存できませんでした");
    }
  };
  const add = () => {
    if (newName.trim() === "" || addError || defs.length >= PARENT_MAX) return;
    void save(addParent(settings, newName)).then(() => setNewName(""));
  };

  return (
    <section className="marker-settings">
      <h2>大分類</h2>
      <p className="hint">時間の大きな分け方。名前も数も自分で決められます</p>
      <ul className="marker-list">
        {defs.map((p, i) => {
          const count = parentCategoryCount(settings, p.name, COLOR_KEYS);
          return (
            <li key={p.name} className="marker-row">
              <button type="button" className="marker-row-main" onClick={() => setOpen(p)}>
                <span className="marker-row-name"><i className="parent-dot" style={{ background: p.color }} />{p.name}</span>
                <span className="marker-row-meta">{[count > 0 ? `カテゴリ${count}つ` : "カテゴリなし", p.role === "sleep" ? "睡眠の役割" : p.role === "work" ? "仕事の役割" : ""].filter((s) => s !== "").join("・")}</span>
              </button>
              <button type="button" className="chip-mini" aria-label={`${p.name}を上へ`} disabled={i === 0} onClick={() => void save(moveParent(settings, i, -1))}><Icon name="chevron-up" size={16} /></button>
              <button type="button" className="chip-mini" aria-label={`${p.name}を下へ`} disabled={i === defs.length - 1} onClick={() => void save(moveParent(settings, i, 1))}><Icon name="chevron-down" size={16} /></button>
            </li>
          );
        })}
      </ul>
      {defs.length < PARENT_MAX
        ? <form className="chip-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input type="text" maxLength={TEXT_MAX.short} value={newName} placeholder="新しい大分類" aria-label="新しい大分類" onChange={(e) => setNewName(e.target.value)} />
          <button type="submit" className="secondary-btn small" disabled={newName.trim() === "" || addError !== null}>追加</button>
        </form>
        : <p className="hint">大分類は{PARENT_MAX}個までです。</p>}
      {addError && <p className="hint" role="alert">{addError}</p>}
      <p className="settings-foot">大分類を押すと、名前を変える・消す、を選べます。振り返りでは、この順に並びます。</p>

      <h2>カテゴリの入れ先</h2>
      <ul className="label-list parents-list">
        {COLOR_KEYS.map((key) => (
          <li key={key}>
            <i className="dot" style={{ background: COLOR_HEX[key] }} />
            <span className="label-name">{categoryName(key)}</span>
            <button type="button" className="text-btn parent-assignment" aria-label={`${categoryName(key)}の大分類を選ぶ`} aria-haspopup="dialog" onClick={() => setAssigning(key)}>
              <span>{parentOf(key, settings)}</span><Icon name="chevron-right" size={16} />
            </button>
          </li>
        ))}
      </ul>
      <p className="settings-foot">選ぶとすぐ保存します。これまでの記録も、振り返りでは新しい大分類で数えます。</p>
      {message && <p className="notice error" role="alert">{message}</p>}

      {assigning !== null && <div className="modal-backdrop" {...assignmentBackdrop}>
        <div className="sheet" role="dialog" aria-modal="true" aria-label={`${categoryName(assigning)}の大分類`}
          onKeyDown={(event) => { if (event.key === "Escape") setAssigning(null); }}>
          <div className="sheet-head">
            <h2>{categoryName(assigning)}の大分類</h2>
            <button type="button" className="icon-btn" aria-label="閉じる" onClick={() => setAssigning(null)}><Icon name="x" /></button>
          </div>
          <div className="settings-menu choice-list" role="group" aria-label="大分類を選ぶ">
            {defs.map((def) => {
              const current = def.name === parentOf(assigning, settings);
              return <button type="button" key={def.name} className="setting-row" aria-pressed={current} autoFocus={current} onClick={() => {
                setAssigning(null);
                if (!current) void save({ ...settings, categoryParents: { ...settings.categoryParents, [assigning]: def.name } });
              }}>
                <span><i className="parent-dot" style={{ background: def.color }} />{def.name}</span>
                {current && <span className="setting-row-value">選択中</span>}
              </button>;
            })}
          </div>
        </div>
      </div>}
      {open !== null && <ParentSheet
        def={open}
        names={names}
        count={parentCategoryCount(settings, open.name, COLOR_KEYS)}
        defaultMoveTo={open.name === fallbackParentOf(settings) ? names.find((n) => n !== open.name)! : fallbackParentOf(settings)}
        onClose={() => setOpen(null)}
        onRename={async (to) => { await onSaveSettings(renameParent(settings, open.name, to)); setOpen(null); }}
        onDelete={async (moveTo) => { await onSaveSettings(deleteParent(settings, open.name, moveTo)); setOpen(null); }}
      />}
    </section>
  );
}

function ParentSheet({ def, names, count, defaultMoveTo, onClose, onRename, onDelete }: {
  def: ParentDef;
  names: string[];
  count: number;
  defaultMoveTo: string;
  onClose: () => void;
  onRename: (to: string) => Promise<void>;
  onDelete: (moveTo: string) => Promise<void>;
}) {
  const [name, setName] = useState(def.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [askDelete, setAskDelete] = useState(false);
  const [moveTo, setMoveTo] = useState(defaultMoveTo);
  const backdrop = useBackdropClose(onClose);
  const next = name.trim();
  const nameError = next === def.name ? null : parentNameError(next, names, def.name);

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
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`大分類：${def.name}`}>
        <div className="sheet-head">
          <h2>{def.name}</h2>
          <div className="sheet-head-actions"><button type="button" className="text-btn" data-dismiss onClick={onClose}>閉じる</button></div>
        </div>
        <label className="field-label" htmlFor="parent-rename">名前</label>
        <input id="parent-rename" className="title-input" type="text" maxLength={TEXT_MAX.short} value={name} disabled={askDelete} onChange={(e) => setName(e.target.value)} />
        {nameError && next !== "" && <p className="hint" role="alert">{nameError}</p>}
        <div className="inline-actions">
          <button type="button" className="secondary-btn" disabled={busy || askDelete || next === def.name || nameError !== null} onClick={() => void run(() => onRename(next))}>名前を変える</button>
        </div>
        {def.role
          ? <p className="settings-foot">{ROLE_NOTE[def.role]}</p>
          : askDelete ? (
            <div className="rename-ask" role="group" aria-label="大分類を消す">
              <p className="hint">「{def.name}」を消しますか？記録は消えません。{count > 0 ? `中のカテゴリ${count}つは、選んだ大分類へ移します。` : ""}</p>
              {count > 0 && <label className="field-label">移す先
                <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                  {names.filter((n) => n !== def.name).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>}
              <div className="inline-actions">
                <button type="button" className="danger-btn" disabled={busy} onClick={() => void run(() => onDelete(moveTo))}>消す</button>
                <button type="button" className="secondary-btn" disabled={busy} onClick={() => setAskDelete(false)}>やめる</button>
              </div>
            </div>
          ) : (
            <div className="inline-actions">
              <button type="button" className="secondary-btn danger-text" disabled={busy} onClick={() => setAskDelete(true)}>この大分類を消す</button>
            </div>
          )}
        {error && <p className="notice error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
