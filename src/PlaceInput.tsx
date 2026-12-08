import { useState } from "react";
import { addChipValue, moveItem, recentQuickCandidates } from "./eventLogic";
import { Icon } from "./Icon";
import { formatPlace, parsePlace } from "./placeLogic";
import RowField, { SuggestButton } from "./RowField";
import { TEXT_MAX } from "./textLimits";

interface Props {
  values: string[];
  onChange: (values: string[]) => void;
  suggestions: string[];
  fixed: string[];
  listId: string;
  priority?: string[];
  previous?: string[];
  /** 場所の種類の並び（設定「場所の種類」。v2.0.0） */
  kinds: string[];
}

/**
 * 場所・移動の行（v2.1.0で入力シートの行の形にした）。押して入力しているあいだ、行の下に場所の種類と候補を出す。
 * 1件は「種類＞名前」の文字で持つ（種類だけ・名前だけでもよい）。選んだ場所を押すと前後へ動かせる。
 */
export default function PlaceInput({ values, onChange, suggestions, fixed, listId, priority = [], previous = [], kinds }: Props) {
  const [kind, setKind] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [activeChip, setActiveChip] = useState<string | null>(null);

  const add = (value: string) => {
    if (value.trim() === "") return;
    onChange(addChipValue(values, value));
    setText("");
    setKind(null);
  };
  // 候補から「飲食店＞サイゼリヤ」のような種類つきを選んだときは、そのまま使う
  const commit = (raw: string) => add(parsePlace(raw, kinds).kind ? raw : formatPlace(kind, raw));

  /** 候補を押したとき。種類つきはそのまま追加。種類の無い名前は、種類を選んでいればそれを付けて追加し、選んでいなければ欄に入れる */
  const pickQuick = (s: string) => {
    if (parsePlace(s, kinds).kind) add(s);
    else if (kind) add(formatPlace(kind, s));
    else setText(s);
  };
  // 種類だけ選んで名前を入れずに追加したいとき：種類のボタンをもう一度押す
  const pickKind = (k: string) => {
    if (kind === k && text.trim() === "") add(k);
    else setKind(kind === k ? null : k);
  };

  // 種類の名前だけの候補は、すぐ上の種類のボタンと重なるので出さない
  const quick = recentQuickCandidates(priority, [...suggestions, ...fixed], values).filter((s) => !kinds.includes(s));

  const chips = values.map((v, i) => (
    <span key={v} className="chip place-chip">
      <button type="button" className="place-chip-text" aria-expanded={activeChip === v} onClick={() => setActiveChip(activeChip === v ? null : v)}>{v}</button>
      {activeChip === v && <>
        <button type="button" className="place-chip-move" disabled={i === 0} onClick={() => onChange(moveItem(values, i, -1))}>前へ</button>
        <button type="button" className="place-chip-move" disabled={i === values.length - 1} onClick={() => onChange(moveItem(values, i, 1))}>後ろへ</button>
      </>}
      <button type="button" className="chip-mini" aria-label={`${v}を外す`} onClick={() => onChange(values.filter((x) => x !== v))}><Icon name="x" size={14} /></button>
    </span>
  ));

  return (
    <>
      <RowField
        label="場所"
        chips={chips}
        text={text}
        onText={setText}
        onCommit={commit}
        placeholder={kind ? `${kind}の名前（なくてもよい）` : values.length > 0 ? "追加" : "店名・駅名など"}
        ariaLabel="場所・移動を追加"
        listId={listId}
        maxLength={TEXT_MAX.name}
        suggest={<>
          <div className="place-kinds" role="group" aria-label="場所の種類">
            {kinds.map((k) => (
              <button key={k} type="button" className={`place-kind${kind === k ? " selected" : ""}`} aria-pressed={kind === k} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => pickKind(k)}>
                {k}
              </button>
            ))}
          </div>
          {(previous.length > 0 || quick.length > 0) && <div className="quick-list">
            {previous.length > 0 && <SuggestButton onPick={() => onChange([...values, ...previous])}>直前と同じ</SuggestButton>}
            {quick.map((s) => <SuggestButton key={s} onPick={() => pickQuick(s)}>{s}</SuggestButton>)}
          </div>}
        </>}
      />
      <datalist id={listId}>
        {[...suggestions, ...fixed.filter((f) => !suggestions.includes(f))].map((s) => <option key={s} value={s} />)}
      </datalist>
    </>
  );
}
