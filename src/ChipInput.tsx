import { useState } from "react";
import { addChipValue, moveItem, recentQuickCandidates } from "./eventLogic";
import { Icon, type IconName } from "./Icon";
import RowField, { SuggestButton } from "./RowField";
import { TEXT_MAX } from "./textLimits";

interface Props {
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  suggestions: string[];
  placeholder?: string;
  /** 順番を上下で入れ替えられるか（場所） */
  reorderable?: boolean;
  listId: string;
  /** 選んだ色で最近使った名前（新しい順）。ワンタップ候補の先頭に出す */
  priority?: string[];
}

/** 人・場所の入力：入力して追加するチップ式。候補はdatalistと、よく使うもののワンタップ追加で出す */
export default function ChipInput({ label, values, onChange, suggestions, placeholder, reorderable, listId, priority = [] }: Props) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);

  const add = (value: string) => {
    onChange(addChipValue(values, value));
    setText("");
    setOpen(false);
  };

  // 候補は「＋」を先頭に、最近使った5つだけ（2026-11-23 本人「＋が一番左、横スクロールは直近の5つでいい」）
  const quick = recentQuickCandidates(priority, suggestions, values);

  return (
    <div className="chip-input">
      <span className="field-label">{label}</span>
      {values.length > 0 && (
        <ul className="chip-list">
          {values.map((v, i) => (
            <li key={v} className="chip">
              {reorderable && (
                <>
                  <button type="button" className="chip-mini" aria-label={`${v}を前へ`} disabled={i === 0} onClick={() => onChange(moveItem(values, i, -1))}><Icon name="chevron-up" size={16} /></button>
                  <button type="button" className="chip-mini" aria-label={`${v}を後ろへ`} disabled={i === values.length - 1} onClick={() => onChange(moveItem(values, i, 1))}><Icon name="chevron-down" size={16} /></button>
                </>
              )}
              <span className="chip-text">{v}</span>
              <button type="button" className="chip-mini" aria-label={`${v}を外す`} onClick={() => onChange(values.filter((x) => x !== v))}><Icon name="x" size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="quick-list"><button type="button" className="quick quick-add" aria-label={`${label}を新しく追加`} aria-expanded={open} onClick={() => setOpen((value) => !value)}>＋</button>{quick.map((s) => <button key={s} type="button" className="quick" onClick={() => add(s)}>{s}</button>)}</div>
      {open && <div className="chip-add">
        <input
          maxLength={TEXT_MAX.name}
          type="text"
          value={text}
          list={listId}
          placeholder={label === "人" ? "名前" : placeholder}
          aria-label={`${label}を追加`}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => { if (text.trim() !== "") add(text); }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); add(text); }
          }}
        />
        <button type="button" className="secondary-btn small" onClick={() => add(text)} disabled={text.trim() === ""}>追加</button>
      </div>}
      <datalist id={listId}>
        {suggestions.map((s) => <option key={s} value={s} />)}
      </datalist>
    </div>
  );
}

/** 入力シートの行の形のチップ欄（v2.1.0。人）。押して入力しているあいだ、行の下に最近の候補を出す */
export function ChipRow({ label, icon, values, onChange, suggestions, listId, priority = [], placeholder }: { label: string; icon?: IconName; values: string[]; onChange: (values: string[]) => void; suggestions: string[]; listId: string; priority?: string[]; placeholder: string }) {
  const [text, setText] = useState("");
  const add = (value: string) => {
    onChange(addChipValue(values, value));
    setText("");
  };
  const quick = recentQuickCandidates(priority, suggestions, values);
  return (
    <>
      <RowField
        label={label}
        icon={icon}
        chips={values.map((v) => (
          <span key={v} className="chip">
            <span className="chip-text">{v}</span>
            <button type="button" className="chip-mini" aria-label={`${v}を外す`} onClick={() => onChange(values.filter((x) => x !== v))}><Icon name="x" size={14} /></button>
          </span>
        ))}
        text={text}
        onText={setText}
        onCommit={add}
        placeholder={values.length > 0 ? "追加" : placeholder}
        ariaLabel={`${label}を追加`}
        listId={listId}
        maxLength={TEXT_MAX.name}
        suggest={quick.length > 0 && <div className="quick-list">{quick.map((s) => <SuggestButton key={s} onPick={() => add(s)}>{s}</SuggestButton>)}</div>}
      />
      <datalist id={listId}>
        {suggestions.map((s) => <option key={s} value={s} />)}
      </datalist>
    </>
  );
}
