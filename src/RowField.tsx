import { useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

interface Props {
  label: string;
  /** 見出しの文字の代わりに出すアイコン（v3.0.0の入力画面） */
  icon?: IconName;
  /** アイコンのときも見出しの文字を出すか（細分類） */
  showLabel?: boolean;
  /** 行の中に並べる選んだもの（チップ）。単独の値の欄では無し */
  chips?: ReactNode;
  text: string;
  onText: (value: string) => void;
  /** Enterやほかへ移ったときに、入れかけの文字を確定する（単独の値の欄では無し） */
  onCommit?: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  listId: string;
  maxLength: number;
  /** 入力中だけ行の下に出す候補（おかね感覚の候補の帯と同じ）。候補のボタンは onPointerDown で入力欄のフォーカスを奪わない */
  suggest?: ReactNode;
  /** 入力中でなくても行の下に出すもの（ながらの時間など） */
  below?: ReactNode;
}

/**
 * 入力シートの1行（v2.1.0。おかね感覚の入力の行と同じ形）：左に同じ大きさの見出し、右に選んだものと入力欄。
 * 欄を押して入力しているあいだだけ、行の下に候補の帯を出す。
 */
export default function RowField({ label, icon, showLabel = false, chips, text, onText, onCommit, placeholder, ariaLabel, listId, maxLength, suggest, below }: Props) {
  const [focused, setFocused] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="entry-field" ref={boxRef}>
      <div className={`entry-row entry-chip-row${focused ? " active" : ""}`} onClick={(e) => { if (e.target === e.currentTarget) inputRef.current?.focus(); }}>
        {icon && <span className="entry-icon" onClick={() => inputRef.current?.focus()}><Icon name={icon} /></span>}
        {(!icon || showLabel) && <span className="entry-label" onClick={() => inputRef.current?.focus()}>{label}</span>}
        <span className="entry-chips">
          {chips}
          <input
            ref={inputRef}
            className="entry-input entry-chip-input"
            maxLength={maxLength}
            type="text"
            value={text}
            list={listId}
            placeholder={placeholder}
            aria-label={ariaLabel}
            onChange={(e) => onText(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={(e) => {
              // 候補の帯の中へ移ったときは閉じない
              if (e.relatedTarget instanceof Node && boxRef.current?.contains(e.relatedTarget)) return;
              setFocused(false);
              if (onCommit && text.trim() !== "") onCommit(text);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (onCommit) onCommit(text);
                else inputRef.current?.blur();
              }
            }}
          />
        </span>
      </div>
      {focused && suggest && <div className="entry-suggest">{suggest}</div>}
      {below}
    </div>
  );
}

/** 候補の帯のボタン。押しても入力欄のフォーカスを外さない（続けて何人も選べる） */
export function SuggestButton({ children, onPick, selected }: { children: ReactNode; onPick: () => void; selected?: boolean }) {
  return (
    <button type="button" className={`quick${selected ? " selected" : ""}`} aria-pressed={selected} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={onPick}>
      {children}
    </button>
  );
}
