import { useEffect, useMemo, useRef, useState } from "react";
import { ConflictError } from "./conflict";
import ConfirmDialog from "./ConfirmDialog";
import { COLOR_HEX } from "./constants";
import { datePart, diffMinutes, formatFullDate, formatShortDate, joinLocal, timePart } from "./dateUtils";
import DetailRows from "./DetailRows";
import { isNextDay } from "./eventLogic";
import { Icon } from "./Icon";
import PickField from "./PickField";
import { categoryName, colorKeyOf, formatDuration } from "./reviewLogic";
import { addCut, cutDatesFor, cutLimits, distributeNagara, initialSplit, isValidCut, moveCut, partRange, removeCut, samePart, type SplitDraft, type SplitPart } from "./splitLogic";
import { newId } from "./storage";
import { TEXT_MAX } from "./textLimits";
import type { CalendarEvent, Nagara, Settings } from "./types";
import { useFieldInView } from "./useFieldInView";

interface Props {
  event: CalendarEvent;
  events: CalendarEvent[];
  nagara: Nagara[];
  settings: Settings;
  /** 今日（YYYY-MM-DD） */
  today: string;
  onSplit: (event: CalendarEvent, draft: SplitDraft) => Promise<void>;
  onClose: () => void;
}

/** 開始日と違う日の時刻に付ける印 */
function dayMark(baseDate: string, at: string): string | null {
  const day = datePart(at);
  return day === baseDate ? null : isNextDay(baseDate, day) ? "翌日" : formatShortDate(day);
}

/** 区切りの時刻を決める画面。index＝直す区切り、null＝新しく足す */
function CutDialog({ draft, index, onPick, onRemove, onDismiss }: { draft: SplitDraft; index: number | null; onPick: (at: string) => void; onRemove: () => void; onDismiss: () => void }) {
  const current = index === null ? null : draft.cuts[index];
  const [time, setTime] = useState(current ? timePart(current) : "");
  const [date, setDate] = useState(current ? datePart(current) : "");
  const limits = cutLimits(draft, index);
  const days = cutDatesFor(limits, time);
  // 日が1つに決まればその日。24時間を超える記録で同じ時刻が2回あるときだけ、日付も選ぶ
  const day = days.length === 1 ? days[0] : days.includes(date) ? date : "";
  const at = day === "" ? null : joinLocal(day, time);
  const base = datePart(draft.start);
  const label = (v: string) => `${dayMark(base, v) ?? ""}${timePart(v)}`;
  const message = time === "" ? null
    : days.length === 0 ? `${label(limits.min)}〜${label(limits.max)} の間で選んでください`
    : at === null ? "日付も選んでください"
    : !isValidCut(draft, index, at) ? "同じ時刻の区切りがあります" : null;
  return (
    <ConfirmDialog title={index === null ? "分割する時刻" : "区切りの時刻"} actionLabel={index === null ? "ここで分ける" : "この時刻にする"} danger={false} disabled={at === null || message !== null} onAction={() => { if (at) onPick(at); }} onDismiss={onDismiss}>
      <PickField type="time" value={time} onChange={setTime} ariaLabel="分割する時刻" className="pick-boxed">
        {time === "" ? "時刻を選ぶ" : time}{day !== "" && dayMark(base, joinLocal(day, time)) && <span className="next-day">{dayMark(base, joinLocal(day, time))}</span>}
      </PickField>
      {days.length > 1 && (
        <div className="kind-pick split-days" role="group" aria-label="日付">
          {days.map((d) => <button key={d} type="button" className={d === date ? "on" : ""} aria-pressed={d === date} onClick={() => setDate(d)}>{formatShortDate(d)}</button>)}
        </div>
      )}
      {message ? <p className="notice error" role="alert">{message}</p> : <p className="hint">{label(limits.min)}〜{label(limits.max)} の間で、1分単位で選べます</p>}
      {index !== null && <button type="button" className="text-btn danger-text" onClick={onRemove}>この区切りを削除</button>}
    </ConfirmDialog>
  );
}

interface PartEditorProps {
  part: SplitPart;
  index: number;
  count: number;
  range: { start: string; end: string };
  nagaraLabels: string[];
  sourceTitle: string;
  events: CalendarEvent[];
  settings: Settings;
  today: string;
  onApply: (part: SplitPart) => void;
  onBack: () => void;
}

/** 1つの区間の内容を直す画面。「反映」するまで一覧には入らない */
function PartEditor({ part, index, count, range, nagaraLabels, sourceTitle, events, settings, today, onApply, onBack }: PartEditorProps) {
  const [form, setForm] = useState({ ...part, subcategory: part.subcategory ?? "" });
  const [ask, setAsk] = useState(false);
  const typed = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  useFieldInView(bodyRef);
  const next: SplitPart = { ...form, title: form.title.trim(), subcategory: form.subcategory.trim() || null };
  const changed = !samePart(part, next);
  const empty = next.title === "";
  const back = () => { if (changed || typed.current) setAsk(true); else onBack(); };
  const base = datePart(range.start);
  return (
    <div className="full-layer" role="dialog" aria-modal="true" aria-label="区間を編集" data-unsaved="true" onInputCapture={(e) => { if (e.target instanceof HTMLInputElement && e.target.type === "text") typed.current = true; }}>
      <div className="full-head">
        <button type="button" className="icon-btn" data-dismiss aria-label="戻る" onClick={back}><Icon name="chevron-left" size={24} /></button>
        <h2>区間を編集</h2>
        <span className="full-head-end" />
      </div>
      <div className="full-body" ref={bodyRef}>
        <div className="entry-pane">
          <p className="split-crumb"><span>{sourceTitle}</span><b>{index + 1}件目</b></p>
          <input className="entry-title" type="text" maxLength={TEXT_MAX.name} value={form.title} placeholder="タイトルを入力" aria-label="タイトル" onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <div className="entry-rows entry-plain">
            <div className="entry-row split-time">
              <span className="entry-icon"><Icon name="clock" /></span>
              <span className="entry-value">{timePart(range.start)} 〜 {timePart(range.end)}{dayMark(base, range.end) && <span className="next-day">{dayMark(base, range.end)}</span>}</span>
              <span className="when-length">{formatDuration(diffMinutes(range.start, range.end))}</span>
            </div>
            <DetailRows values={form} onChange={(p) => setForm((f) => ({ ...f, ...p }))} events={events} settings={settings} today={today} start={range.start} plain />
            {nagaraLabels.length > 0 && <div className="entry-row">
              <span className="entry-icon"><Icon name="parallel" /></span>
              <span className="entry-value wrap">{nagaraLabels.join("・")}</span>
              <span className="when-length">自動配分</span>
            </div>}
          </div>
          <p className="split-tip">この区間の変更は、一覧に戻って「{count}件に分割する」を押すと保存されます。</p>
        </div>
      </div>
      <div className="full-foot"><div className="full-actions"><button type="button" className="primary-btn" disabled={empty} onClick={() => onApply(next)}>反映して一覧に戻る</button></div></div>
      {ask && (
        <div className="scope-overlay">
          <div className="scope-choice confirm-popup" role="alertdialog" aria-modal="true" aria-label="変更を反映しますか？">
            <p className="scope-title">変更を反映しますか？</p>
            {empty && <p className="hint">タイトルが空のため、このままでは反映できません。</p>}
            <div className="confirm-popup-actions">
              <button type="button" className="secondary-btn danger-text" onClick={onBack}>破棄</button>
              <button type="button" className="primary-btn" disabled={empty} onClick={() => onApply(next)}>反映</button>
            </div>
            <button type="button" className="text-btn" data-dismiss onClick={() => setAsk(false)}>編集を続ける</button>
          </div>
        </div>
      )}
    </div>
  );
}

type Dialog = { type: "cut"; index: number | null } | { type: "remove"; index: number } | { type: "discard" } | null;

/** 実績の分割（v3.0.0）。「○件に分割する」を押すまで、元の記録は変わらない */
export default function SplitView({ event, events, nagara, settings, today, onSplit, onClose }: Props) {
  const [initial] = useState(() => initialSplit(event));
  const [draft, setDraft] = useState(initial);
  const [part, setPart] = useState<number | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [saveError, setSaveError] = useState("");
  const shared = useMemo(() => distributeNagara(draft, nagara.filter((n) => n.eventId === event.id)), [draft, nagara, event.id]);
  const labels = shared.map((list) => [...new Set(list.map((x) => x.source.label.trim()))]);

  const count = draft.parts.length;
  const base = datePart(event.start);
  const dirty = draft.cuts.length > 0 || !samePart(draft.parts[0], initial.parts[0]);
  const close = () => { if (busy) return; if (dirty) setDialog({ type: "discard" }); else onClose(); };
  const onEscape = useRef(() => {});
  onEscape.current = () => {
    // 端末の「戻る」と同じ順（いちばん上の確認・区間・分割の画面）で閉じる
    const layers = document.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"]');
    layers[layers.length - 1]?.querySelector<HTMLElement>("[data-dismiss]")?.click();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onEscape.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const save = async () => {
    if (saving.current || count < 2) return;
    saving.current = true;
    setBusy(true);
    setSaveError("");
    try {
      await onSplit(event, draft);
    } catch (e) {
      setSaveError(e instanceof ConflictError ? e.message : `分割できませんでした。元の記録は変わっていません${e instanceof Error && e.message ? `（${e.message}）` : ""}`);
      saving.current = false;
      setBusy(false);
    }
  };

  const remove = (index: number) => { setDraft(removeCut(draft, index)); setDialog(null); };
  const askRemove = (index: number) => {
    if (samePart(draft.parts[index], draft.parts[index + 1])) remove(index);
    else setDialog({ type: "remove", index });
  };
  const describe = (p: SplitPart) => [p.title, categoryName(p.colorId ?? "default", settings), p.subcategory ?? "", ...p.places, ...p.people].filter((x) => x !== "").join("・");

  const mark = (at: string) => { const m = dayMark(base, at); return m && <span className="next-day">{m}</span>; };
  const kept = [event.memo !== "" ? "メモ" : "", (event.photoIds?.length ?? 0) > 0 ? "写真" : ""].filter((x) => x !== "").join("と");
  const partRow = (p: SplitPart, i: number) => {
    const range = partRange(draft, i);
    const sub = [p.subcategory ?? "", ...p.places, ...p.people, ...labels[i]].filter((x) => x !== "").join("・");
    return (
      <li key={p.key} className="split-part">
        <button type="button" onClick={() => setPart(i)}>
          <i className="entry-dot" style={{ background: COLOR_HEX[colorKeyOf(p)] }} />
          <span className="split-part-text">
            <b>{p.title}</b>
            {sub !== "" && <small>{sub}</small>}
            {i === 0 && kept !== "" && <small>{kept}はここに残ります</small>}
          </span>
          <span className="when-length">{formatDuration(diffMinutes(range.start, range.end))}</span>
          <Icon name="chevron-right" size={18} />
        </button>
      </li>
    );
  };

  const endDay = datePart(event.end);
  return (
    <div className="modal-backdrop">
      <div className="sheet full-screen" role="dialog" aria-modal="true" aria-label="分割" data-unsaved={dirty ? "true" : undefined}>
        <div className="full-head">
          <button type="button" className="icon-btn" data-dismiss aria-label="閉じる" disabled={busy} onClick={close}><Icon name="x" size={22} /></button>
          <h2>{event.kind === "actual" ? "実績" : "記録"}を分割</h2>
          <span className="full-head-end" />
        </div>
        <div className="full-body">
          <p className="split-title">{event.title}</p>
          <p className="split-when"><span className="nw">{formatFullDate(base, today)}</span> <span className="nw">{timePart(event.start)} 〜 {timePart(event.end)}{endDay !== base && mark(event.end)}</span> <span className="nw">{formatDuration(diffMinutes(event.start, event.end))}</span></p>
          <ol className="split-line">
            <li className="split-point edge"><span>{timePart(event.start)}</span></li>
            {draft.cuts.length === 0 ? (
              <>
                <li className="split-part plain"><b>{event.title}</b><small>前半{kept !== "" ? `・${kept}はここに残ります` : ""}</small></li>
                <li className="split-point"><button type="button" className="split-cut" onClick={() => setDialog({ type: "cut", index: null })}>分割時刻を選ぶ<Icon name="pencil" size={16} /></button></li>
                <li className="split-part plain"><b>{event.title}</b><small>後半</small></li>
              </>
            ) : draft.parts.map((p, i) => [
              partRow(p, i),
              i < draft.cuts.length && <li key={`cut-${p.key}`} className="split-point"><button type="button" className="split-cut" aria-label={`区切り ${timePart(draft.cuts[i])} を直す`} onClick={() => setDialog({ type: "cut", index: i })}>{timePart(draft.cuts[i])}{mark(draft.cuts[i])}<Icon name="pencil" size={16} /></button></li>,
            ])}
            <li className="split-point edge"><span>{timePart(event.end)}</span>{mark(event.end)}</li>
          </ol>
          {draft.cuts.length === 0 ? <p className="hint">区切りたい時刻を選んでください。区切りはあとから足せます。</p> : (
            <>
              <button type="button" className="secondary-btn split-add" onClick={() => setDialog({ type: "cut", index: null })}><Icon name="plus" size={18} />分割時刻を追加</button>
              <p className="hint">区間を押すと、内容を直せます。</p>
            </>
          )}
        </div>
        <div className="full-foot">
          {saveError && <p className="notice error" role="alert">{saveError}</p>}
          <div className="full-actions"><button type="button" className="primary-btn" disabled={count < 2 || busy} onClick={() => void save()}>{count < 2 ? "分割する" : `${count}件に分割する`}</button></div>
        </div>

        {part !== null && draft.parts[part] && (
          <PartEditor
            key={draft.parts[part].key}
            part={draft.parts[part]} index={part} count={count} range={partRange(draft, part)} nagaraLabels={labels[part]} sourceTitle={event.title}
            events={events} settings={settings} today={today}
            onApply={(next) => { setDraft({ ...draft, parts: draft.parts.map((p, i) => (i === part ? next : p)) }); setPart(null); }}
            onBack={() => setPart(null)}
          />
        )}
        {dialog?.type === "cut" && (
          <CutDialog
            key={dialog.index ?? "new"} draft={draft} index={dialog.index} onDismiss={() => setDialog(null)}
            onPick={(at) => { setDraft(dialog.index === null ? addCut(draft, at, newId()) : moveCut(draft, dialog.index, at)); setDialog(null); }}
            onRemove={() => { if (dialog.index !== null) askRemove(dialog.index); }}
          />
        )}
        {dialog?.type === "remove" && (
          <ConfirmDialog title="この区切りを削除しますか？" actionLabel="削除" onAction={() => remove(dialog.index)} onDismiss={() => setDialog(null)}>
            <p className="hint">前の区間「{draft.parts[dialog.index].title}」の内容が残ります。<br />消える内容：{describe(draft.parts[dialog.index + 1])}</p>
          </ConfirmDialog>
        )}
        {dialog?.type === "discard" && (
          <ConfirmDialog title="分割をやめますか？" actionLabel="破棄" dismissLabel="戻る" onAction={onClose} onDismiss={() => setDialog(null)}>
            <p className="hint">区切りと、直した内容が消えます。元の記録は変わりません。</p>
          </ConfirmDialog>
        )}
      </div>
    </div>
  );
}
