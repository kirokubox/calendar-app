import { useState } from "react";
import { datePart, joinLocal, timePart } from "./dateUtils";
import DateTimeRow from "./DateTimeRow";
import { quickCandidates } from "./eventLogic";
import { Icon } from "./Icon";
import type { NagaraDraft } from "./nagaraLogic";
import { newId } from "./storage";
import { TEXT_MAX } from "./textLimits";

interface Props {
  drafts: NagaraDraft[];
  onChange: (drafts: NagaraDraft[]) => void;
  suggestions: string[];
  /** イベントの現在の開始・終了。時間を指定するときの初期値 */
  eventStart: string;
  eventEnd: string;
  /** 固定候補（履歴候補より先に出す） */
  fixed?: string[];
  priority?: string[];
  /** 部分的な時間を指定できるか（繰り返しルールではイベント全体だけ） */
  allowTime?: boolean;
}

function chipTime(d: NagaraDraft): string {
  return d.start !== null && d.end !== null ? ` ${timePart(d.start)}–${timePart(d.end)}` : "";
}

/** イベントの基本画面のながら欄：ラベルを入力して追加するチップ式。チップをタップすると時間（任意）を設定できる */
export default function NagaraChips({ drafts, onChange, suggestions, eventStart, eventEnd, fixed = [], priority = [], allowTime = true }: Props) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  const add = (value: string) => {
    const label = value.trim();
    setText("");
    setOpen(false);
    if (label === "") return;
    // 時間なし（イベント全体）の同名がすでにあれば追加しない
    if (drafts.some((d) => d.label === label && d.start === null)) return;
    onChange([...drafts, { key: newId(), id: null, label, start: null, end: null }]);
  };

  const update = (key: string, patch: Partial<NagaraDraft>) => onChange(drafts.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const remove = (key: string) => {
    onChange(drafts.filter((d) => d.key !== key));
    if (selected === key) setSelected(null);
  };

  const quick = quickCandidates([...priority, ...fixed], suggestions, drafts.map((d) => d.label));
  const sel = drafts.find((d) => d.key === selected) ?? null;

  return (
    <div className="chip-input nagara-chips">
      <span className="field-label">ながら</span>
      {drafts.length > 0 && (
        <ul className="chip-list">
          {drafts.map((d) => (
            <li key={d.key} className={`chip nagara-chip ${selected === d.key ? "selected" : ""}`}>
              {allowTime ? (
                <button
                  type="button"
                  className="chip-body"
                  aria-pressed={selected === d.key}
                  aria-label={`${d.label}の時間を設定`}
                  onClick={() => setSelected(selected === d.key ? null : d.key)}
                >
                  ＋{d.label}{chipTime(d)}
                </button>
              ) : <span className="chip-body">＋{d.label}</span>}
              <button type="button" className="chip-mini" aria-label={`${d.label}を外す`} onClick={() => remove(d.key)}><Icon name="x" size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      {allowTime && sel && (
        <div className="nagara-time">
          <span className="field-label">時間を指定</span><div className="segmented" role="group" aria-label="ながらの時間"><button type="button" className={sel.start === null ? "on" : ""} aria-pressed={sel.start === null} onClick={() => update(sel.key, { start: null, end: null })}>全体</button><button type="button" className={sel.start !== null ? "on" : ""} aria-pressed={sel.start !== null} onClick={() => update(sel.key, { start: eventStart, end: eventEnd })}>時間指定</button></div>
          {sel.start !== null && sel.end !== null && (
            <>
              <DateTimeRow label="開始" date={datePart(sel.start)} time={timePart(sel.start)} ariaLabelDate={`${sel.label}の開始日`} ariaLabelTime={`${sel.label}の開始時刻`} onDate={(date) => date && update(sel.key, { start: joinLocal(date, timePart(sel.start!)) })} onTime={(time) => time && update(sel.key, { start: joinLocal(datePart(sel.start!), time) })} />
              <DateTimeRow label="終了" date={datePart(sel.end)} time={timePart(sel.end)} ariaLabelDate={`${sel.label}の終了日`} ariaLabelTime={`${sel.label}の終了時刻`} onDate={(date) => date && update(sel.key, { end: joinLocal(date, timePart(sel.end!)) })} onTime={(time) => time && update(sel.key, { end: joinLocal(datePart(sel.end!), time) })} />
            </>
          )}
        </div>
      )}
      <div className="quick-list"><button type="button" className="quick quick-add" aria-label="ながらを新しく追加" aria-expanded={open} onClick={() => setOpen((value) => !value)}>＋</button>{quick.map((s) => <button key={s} type="button" className="quick" onClick={() => add(s)}>{s}</button>)}</div>
      {open && <div className="chip-add">
        <input
          maxLength={TEXT_MAX.short}
          type="text"
          value={text}
          list="nagara-label-suggestions"
          placeholder="ながら"
          aria-label="ながらを追加"
          onChange={(e) => setText(e.target.value)}
          onBlur={() => add(text)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); add(text); }
          }}
        />
        <button type="button" className="secondary-btn small" onClick={() => add(text)} disabled={text.trim() === ""}>追加</button>
      </div>}
      <datalist id="nagara-label-suggestions">
        {suggestions.map((s) => <option key={s} value={s} />)}
      </datalist>
    </div>
  );
}
