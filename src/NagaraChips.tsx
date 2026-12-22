import { useState } from "react";
import { datePart, joinLocal, timePart } from "./dateUtils";
import DateTimeRow from "./DateTimeRow";
import { quickCandidates } from "./eventLogic";
import { Icon, type IconName } from "./Icon";
import type { NagaraDraft } from "./nagaraLogic";
import RowField, { SuggestButton } from "./RowField";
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
  icon?: IconName;
}

/** 付けた同時行動の右に小さく出す：予定の全体か、指定した時間（v2.6.0） */
function chipWhen(d: NagaraDraft): string {
  return d.start !== null && d.end !== null ? `${timePart(d.start)}–${timePart(d.end)}` : "全体";
}

/** ながらの行（v2.1.0で入力シートの行の形にした）。選んだながらを押すと、行の下で時間（任意）を決められる */
export default function NagaraChips({ drafts, onChange, suggestions, eventStart, eventEnd, fixed = [], priority = [], allowTime = true, icon }: Props) {
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<string | null>(null);

  const add = (value: string) => {
    const label = value.trim();
    setText("");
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

  const chips = drafts.map((d) => (
    <span key={d.key} className={`chip nagara-chip ${selected === d.key ? "selected" : ""}`}>
      {allowTime ? (
        <button type="button" className="chip-body" aria-pressed={selected === d.key} aria-label={`${d.label}の時間を設定`} onClick={() => setSelected(selected === d.key ? null : d.key)}>
          ＋{d.label}<span className="chip-when">{chipWhen(d)}</span>
        </button>
      ) : <span className="chip-body">＋{d.label}</span>}
      <button type="button" className="chip-mini" aria-label={`${d.label}を外す`} onClick={() => remove(d.key)}><Icon name="x" size={14} /></button>
    </span>
  ));

  return (
    <>
      <RowField
        label="同時行動"
        icon={icon}
        chips={chips}
        text={text}
        onText={setText}
        onCommit={add}
        placeholder={drafts.length > 0 ? "追加" : icon ? "同時行動を追加" : "例：動画・音楽"}
        ariaLabel="同時行動を追加"
        listId="nagara-label-suggestions"
        maxLength={TEXT_MAX.short}
        suggest={quick.length > 0 && <div className="quick-list">{quick.map((s) => <SuggestButton key={s} onPick={() => add(s)}>{s}</SuggestButton>)}</div>}
        below={allowTime && sel && (
          <div className="nagara-time">
            <span className="field-label">「{sel.label}」の時間</span><div className="segmented" role="group" aria-label="同時行動の時間"><button type="button" className={sel.start === null ? "on" : ""} aria-pressed={sel.start === null} onClick={() => update(sel.key, { start: null, end: null })}>全体</button><button type="button" className={sel.start !== null ? "on" : ""} aria-pressed={sel.start !== null} onClick={() => update(sel.key, { start: eventStart, end: eventEnd })}>時間指定</button></div>
            {sel.start !== null && sel.end !== null && (
              <>
                <DateTimeRow label="開始" date={datePart(sel.start)} time={timePart(sel.start)} ariaLabelDate={`${sel.label}の開始日`} ariaLabelTime={`${sel.label}の開始時刻`} onDate={(date) => date && update(sel.key, { start: joinLocal(date, timePart(sel.start!)) })} onTime={(time) => time && update(sel.key, { start: joinLocal(datePart(sel.start!), time) })} />
                <DateTimeRow label="終了" date={datePart(sel.end)} time={timePart(sel.end)} ariaLabelDate={`${sel.label}の終了日`} ariaLabelTime={`${sel.label}の終了時刻`} onDate={(date) => date && update(sel.key, { end: joinLocal(date, timePart(sel.end!)) })} onTime={(time) => time && update(sel.key, { end: joinLocal(datePart(sel.end!), time) })} />
              </>
            )}
          </div>
        )}
      />
      <datalist id="nagara-label-suggestions">
        {suggestions.map((s) => <option key={s} value={s} />)}
      </datalist>
    </>
  );
}
