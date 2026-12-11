import { useMemo, useState } from "react";
import { Icon } from "./Icon";
import { NameManageSheet } from "./NameListParts";
import {
  addNagaraLabel, deleteNagaraLabel, moveNagaraLabel, nagaraLabelNameError, nagaraLabelRows, renameNagaraLabel,
  type NagaraLabelChange,
} from "./nagaraLabelLogic";
import { TEXT_MAX } from "./textLimits";
import type { Nagara, RecurrenceRule, Settings } from "./types";

interface Props {
  settings: Settings;
  nagara: Nagara[];
  recurrences: RecurrenceRule[];
  onSaveSettings: (settings: Settings) => Promise<void>;
  /** 名前を変える・まとめる・消す：記録の書き換えと設定を一緒に保存する */
  onChange: (change: NagaraLabelChange) => Promise<void>;
}

/** 設定の「同時行動」（v2.6.0）：細分類と同じ形で、足す・並べ替える・名前を変える・まとめる・消す */
export default function NagaraLabelSettings({ settings, nagara, recurrences, onSaveSettings, onChange }: Props) {
  const rows = useMemo(() => nagaraLabelRows(settings, nagara, recurrences), [settings, nagara, recurrences]);
  const names = rows.map((r) => r.name);
  const [newName, setNewName] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const addError = newName.trim() === "" ? null : nagaraLabelNameError(newName, names);
  const openRow = rows.find((r) => r.name === open) ?? null;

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
    void save(addNagaraLabel(settings, nagara, recurrences, newName)).then(() => setNewName(""));
  };
  const stamp = () => new Date().toISOString();

  return (
    <section className="marker-settings">
      <p className="hint">記録と同時にしていたこと（動画・音楽など）です。入力と「同時行動を始める」では、この順に並びます。</p>
      {rows.length === 0 && <p className="hint">まだありません。</p>}
      <ul className="marker-list">
        {rows.map((r, i) => (
          <li key={r.name} className="marker-row">
            <button type="button" className="marker-row-main" onClick={() => setOpen(r.name)}>
              <span className="marker-row-name">{r.name}</span>
              <span className="marker-row-meta">{r.count > 0 ? `${r.count.toLocaleString()}件` : "記録なし"}</span>
            </button>
            <button type="button" className="chip-mini" aria-label={`${r.name}を上へ`} disabled={i === 0} onClick={() => void save(moveNagaraLabel(settings, nagara, recurrences, i, -1))}><Icon name="chevron-up" size={16} /></button>
            <button type="button" className="chip-mini" aria-label={`${r.name}を下へ`} disabled={i === rows.length - 1} onClick={() => void save(moveNagaraLabel(settings, nagara, recurrences, i, 1))}><Icon name="chevron-down" size={16} /></button>
          </li>
        ))}
      </ul>
      <form className="chip-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input type="text" maxLength={TEXT_MAX.short} value={newName} placeholder="新しい同時行動" aria-label="新しい同時行動" onChange={(e) => setNewName(e.target.value)} />
        <button type="submit" className="secondary-btn small" disabled={newName.trim() === "" || addError !== null}>追加</button>
      </form>
      {addError && <p className="hint" role="alert">{addError}</p>}
      <p className="settings-foot">押すと、名前を変える・まとめる・消す、を選べます。名前を変えると、これまでの記録も変わります。</p>
      {message && <p className="notice error" role="alert">{message}</p>}

      {openRow && <NameManageSheet
        key={openRow.name}
        name={openRow.name}
        what="同時行動"
        meta={openRow.count > 0 ? `${openRow.count.toLocaleString()}件の記録` : "記録なし"}
        names={names}
        count={openRow.count}
        removeNote="記録からこの同時行動を外します。予定・実績は消えません。"
        inputId="nagara-label-rename"
        onClose={() => setOpen(null)}
        onRename={async (to) => { await onChange(renameNagaraLabel(settings, nagara, recurrences, openRow.name, to, stamp())); setOpen(null); }}
        onDelete={async (moveTo) => { await onChange(deleteNagaraLabel(settings, nagara, recurrences, openRow.name, moveTo, stamp())); setOpen(null); }}
      />}
    </section>
  );
}
