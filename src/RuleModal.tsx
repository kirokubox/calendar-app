import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AutoGrowTextarea from "./AutoGrowTextarea";
import ConfirmDialog from "./ConfirmDialog";
import DateField from "./DateField";
import { weekdayName } from "./dateUtils";
import DetailRows, { type DetailValues } from "./DetailRows";
import { colorForTitle, titleSuggestions } from "./eventLogic";
import { nagaraLabelNames } from "./nagaraLabelLogic";
import type { NagaraDraft } from "./nagaraLogic";
import NagaraChips from "./NagaraChips";
import { recordItemsOf } from "./recordItems";
import { validateRule } from "./recurrence";
import { newId } from "./storage";
import { TEXT_MAX } from "./textLimits";
import type { CalendarEvent, Nagara, RecurrenceRule, Settings } from "./types";
import { useBackdropClose } from "./useBackdropClose";

interface Props {
  /** 編集するルール（新規は既定値の入ったルール） */
  rule: RecurrenceRule;
  events: CalendarEvent[];
  nagara: Nagara[];
  settings: Settings;
  now: string;
  onSave: (rule: RecurrenceRule) => Promise<void>;
  onDelete: (rule: RecurrenceRule, deleteFuture: boolean) => Promise<void>;
  onOpenRecordItems: () => void;
  onClose: () => void;
}

/** 曜日を月〜日の順で並べる（0=日は最後） */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** 繰り返し予定（ルール）の追加・編集。v3.0.0で予定・実績の入力画面と分けた（見た目と動きは今までどおり） */
export default function RuleModal({ rule, events, nagara, settings, now, onSave, onDelete, onOpenRecordItems, onClose }: Props) {
  const editing = rule.title !== "" || rule.generatedDates.length > 0;
  const [title, setTitle] = useState(rule.title);
  const [startTime, setStartTime] = useState(rule.startTime);
  const [endTime, setEndTime] = useState(rule.endTime);
  const [weekdays, setWeekdays] = useState<number[]>(rule.weekdays);
  const [ruleStart, setRuleStart] = useState(rule.startDate);
  const [ruleEnd, setRuleEnd] = useState(rule.endDate ?? "");
  const [excludeHolidays, setExcludeHolidays] = useState(rule.excludeHolidays);
  const [details, setDetails] = useState<DetailValues>({ colorId: rule.colorId, subcategory: rule.subcategory ?? "", people: rule.people, places: rule.places });
  const [colorTouched, setColorTouched] = useState(false);
  const [memo, setMemo] = useState(rule.memo);
  const [drafts, setDrafts] = useState<NagaraDraft[]>(() => rule.nagaraLabels.map((label) => ({ key: newId(), id: null, label, start: null, end: null })));
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [saveError, setSaveError] = useState("");
  const typed = useRef(false);
  // 破棄の確認のあとに続けること（閉じる／記録する項目の設定を開く）
  const [discard, setDiscard] = useState<{ run: () => void } | null>(null);

  const leave = useCallback((run: () => void) => {
    if (typed.current) setDiscard({ run });
    else run();
  }, []);
  const close = useCallback(() => leave(onClose), [leave, onClose]);
  const backdrop = useBackdropClose(close);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  const items = recordItemsOf(settings);
  const allItemsOn = items.subcategory && items.people && items.places && items.nagara && items.markers;
  const suggestions = useMemo(() => titleSuggestions(events), [events]);
  const nagaraList = useMemo(() => nagaraLabelNames(settings, nagara, []), [settings, nagara]);
  const error = validateRule({ title, startTime, endTime, weekdays, startDate: ruleStart, endDate: ruleEnd === "" ? null : ruleEnd });

  const run = async (action: () => Promise<void>, failed: string) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setSaveError("");
    try {
      await action();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : failed);
    }
    saving.current = false;
    setBusy(false);
  };

  const handleSave = () => {
    if (error) return;
    void run(() => onSave({
      ...rule,
      title: title.trim(), colorId: details.colorId, startTime, endTime,
      weekdays: [...weekdays].sort((a, b) => a - b), startDate: ruleStart, endDate: ruleEnd, excludeHolidays,
      people: details.people, places: details.places, subcategory: details.subcategory.trim() || null, memo,
      nagaraLabels: [...new Set(drafts.map((d) => d.label.trim()).filter((l) => l !== ""))],
    }), "保存できませんでした");
  };

  const handleDelete = () => {
    const deleteFuture = window.confirm("ルールと一緒に、今日以降の未編集予定も削除しますか？\n\nOK：ルール＋未来の未編集予定\nキャンセル：次の確認でルールだけ削除できます");
    if (!deleteFuture && !window.confirm("ルールだけ削除しますか？\n作成済みの予定は残ります。")) return;
    void run(() => onDelete(rule, deleteFuture), "削除できませんでした");
  };

  const heading = editing ? "繰り返し予定を編集" : "繰り返し予定を追加";
  return (
    <div className="modal-backdrop" {...backdrop} onInputCapture={(e) => {
      if (e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target.type === "text")) typed.current = true;
    }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={heading}>
        <div className="sheet-head">
          <h2>{heading}</h2>
          <div className="sheet-head-actions"><button type="button" className="text-btn" data-dismiss onClick={close}>閉じる</button></div>
        </div>
        <div className="pane">
          <div className="entry-rows">
            <label className="entry-row">
              <span className="entry-label">タイトル</span>
              <input maxLength={TEXT_MAX.name} className="entry-input" type="text" placeholder="例：仕事" value={title} list="title-suggestions" aria-label="タイトル"
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (colorTouched || rule.title !== "") return;
                  const c = colorForTitle(events, e.target.value);
                  if (c !== undefined) setDetails((d) => ({ ...d, colorId: c }));
                }} />
            </label>
            <datalist id="title-suggestions">{suggestions.map((t) => <option key={t} value={t} />)}</datalist>
            <div className="entry-row rule-time-row">
              <span className="entry-label">時刻</span>
              <input className="time-input" type="time" value={startTime} onChange={(e) => { if (e.target.value) setStartTime(e.target.value); }} aria-label="開始時刻" />
              <span>〜</span>
              <input className="time-input" type="time" value={endTime} onChange={(e) => { if (e.target.value) setEndTime(e.target.value); }} aria-label="終了時刻" />
              {endTime !== "" && endTime <= startTime && <span className="next-day">翌日</span>}
            </div>
            <div className="entry-row">
              <span className="entry-label">曜日</span>
              <div className="weekday-chips" role="group" aria-label="曜日">
                {WEEKDAY_ORDER.map((d) => (
                  <button key={d} type="button" className={weekdays.includes(d) ? "on" : ""} aria-pressed={weekdays.includes(d)} onClick={() => setWeekdays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]))}>{weekdayName(d)}</button>
                ))}
              </div>
            </div>
            <div className="entry-row date-only-row">
              <span className="entry-label">開始日</span>
              <DateField value={ruleStart} onChange={setRuleStart} ariaLabel="開始日" emptyLabel="年/月/日" />
            </div>
            <div className="entry-row date-only-row">
              <span className="entry-label">終了日</span>
              <DateField value={ruleEnd} onChange={setRuleEnd} ariaLabel="終了日" emptyLabel="年/月/日（必須）" />
            </div>
            <label className="entry-row">
              <span className="entry-label">祝日</span>
              <span className="entry-value">祝日を除く</span>
              <input className="entry-check" type="checkbox" checked={excludeHolidays} onChange={(e) => setExcludeHolidays(e.target.checked)} />
            </label>
            <DetailRows
              values={details}
              onChange={(p) => { if ("colorId" in p) setColorTouched(true); setDetails((d) => ({ ...d, ...p })); }}
              events={events} settings={settings} today={now.slice(0, 10)} start={null}
            />
            {(items.nagara || drafts.length > 0) && !settings.planOnly && (
              <NagaraChips drafts={drafts} onChange={setDrafts} suggestions={nagaraList} fixed={nagaraList} allowTime={false} eventStart="" eventEnd="" />
            )}
            <label className="entry-row memo-row">
              <span className="entry-label">メモ</span>
              <AutoGrowTextarea className="entry-input memo-input" rows={1} maxHeight="45dvh" value={memo} placeholder="補足（例：4時半に一度起きた）" onChange={(e) => setMemo(e.target.value)} />
            </label>
          </div>
          {!allItemsOn && <button type="button" className="link-btn record-items-link" onClick={() => leave(onOpenRecordItems)}>ほかの項目も記録する（記録する項目）</button>}
          {error && title.trim() !== "" && <p className="notice error" role="alert">{error}</p>}
          {saveError && <p className="notice error" role="alert">{saveError}</p>}
          <div className={`sheet-actions${editing ? " split" : ""}`}>
            {editing && <button type="button" className="secondary-btn danger-text" onClick={handleDelete} disabled={busy}>削除</button>}
            <button type="button" className="primary-btn" onClick={handleSave} disabled={!!error || busy}>保存</button>
          </div>
        </div>
        {discard && <ConfirmDialog title="入力した内容を破棄しますか？" actionLabel="破棄" onAction={discard.run} onDismiss={() => setDiscard(null)} />}
      </div>
    </div>
  );
}
