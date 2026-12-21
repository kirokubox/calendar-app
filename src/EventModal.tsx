import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import AutoGrowTextarea from "./AutoGrowTextarea";
import { Icon } from "./Icon";
import DateField from "./DateField";
import DateTimeRow from "./DateTimeRow";
import { COLOR_HEX, COLOR_IDS, FIXED_PLACES } from "./constants";
import { nagaraLabelNames } from "./nagaraLabelLogic";
import { colorDisplayName } from "./colors";
import { addDays, datePart, formatShortDate, joinLocal, timePart, toLocal, weekdayName } from "./dateUtils";
import {
  allDayLastDate, autoKind, buildAllDayRange, colorForTitle, colorRecentSuggestions, colorSuggestions, deriveEndDate, isNextDay, peopleSuggestions, placeSuggestions, previousActualPlaces, shiftEnd, startDateKeepingEnd,
  titleSuggestions, validateEvent, type Range,
} from "./eventLogic";
import { holidayName } from "./holidays";
import { eventDefaults } from "./migrate";
import { diffSnapshots, planLabel, snapshotOf } from "./planLogic";
import { canApplyFollowing, validateRule } from "./recurrence";
import { draftsFromNagara, nagaraLabelSuggestions, validateNagaraDrafts, type NagaraDraft } from "./nagaraLogic";
import { newId } from "./storage";
import { ChipRow } from "./ChipInput";
import RowField, { SuggestButton } from "./RowField";
import PlaceInput from "./PlaceInput";
import EventPhotos from "./EventPhotos";
import { preparePhoto } from "./photos";
import NagaraChips from "./NagaraChips";
import SessionForm from "./SessionForm";
import { useBackdropClose } from "./useBackdropClose";
import type { CalendarEvent, ColorId, EventKind, Nagara, PlanRevision, RecurrenceRule, Settings, StoredPhoto } from "./types";
import { TEXT_MAX } from "./textLimits";
import { recordItemsOf } from "./recordItems";
import { parsePlace, placeKindsOf } from "./placeLogic";
import { subcategoryNamesOf } from "./subcategoryLogic";

export type ModalTab = "event" | "session";
/** 繰り返しから作った予定を編集したときの反映範囲 */
export type EditScope = "single" | "following";

interface Props {
  /** new＝新規（イベント／セッションの切り替えあり）、edit＝イベントの編集、session＝セッションの編集、rule＝繰り返しルールの追加・編集 */
  mode: "new" | "edit" | "session" | "rule";
  event: CalendarEvent | null;
  session: Nagara | null;
  range: Range | null;
  initialTab: ModalTab;
  /** 新規のセッションを、終了を入れない「継続中」から始めるか */
  sessionOngoing?: boolean;
  /** ＋ボタン（今日）から：終了＝押した時刻なので、開始を変えても終了を動かさない */
  keepEnd?: boolean;
  /** 予定から「実績を入力」で開いたときの元の予定（内容の初期値とリンク先） */
  template: CalendarEvent | null;
  /** 編集中の予定の変更履歴（新しい順） */
  revisions: PlanRevision[];
  /** 編集中の予定にリンクされた実績の件数 */
  linkedActualCount: number;
  /** 編集中の実績がリンクしている予定 */
  planOfActual: CalendarEvent | null;
  /** rule モード：編集するルール（新規は既定値の入ったルール） */
  rule?: RecurrenceRule | null;
  /** 編集中の予定を作った繰り返しルール（あれば「この予定だけ／この日以降」を聞く） */
  occurrenceRule?: RecurrenceRule | null;
  events: CalendarEvent[];
  nagara: Nagara[];
  settings: Settings;
  /** 現在のローカル時刻（YYYY-MM-DDTHH:mm） */
  now: string;
  onSave: (event: CalendarEvent, drafts: NagaraDraft[], scope: EditScope, photos: StoredPhoto[]) => Promise<void>;
  onSaveRule?: (rule: RecurrenceRule) => Promise<void>;
  onDeleteRule?: (rule: RecurrenceRule, deleteFuture: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onAsPlanned: (plan: CalendarEvent) => Promise<void>;
  onCancelPlan: (plan: CalendarEvent, reason: string) => Promise<void>;
  onUncancelPlan: (plan: CalendarEvent) => Promise<void>;
  onRecordActual: (plan: CalendarEvent) => void;
  onSaveSession: (n: Nagara) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  /** 入力シートの下の「記録する項目」から設定を開く（v1.16.0） */
  onOpenRecordItems?: () => void;
  onClose: () => void;
}

const KIND_LABEL: Record<EventKind, string> = { plan: "予定", actual: "実績", unknown: "不明" };
/** 曜日を月〜日の順で並べる（0=日は最後） */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
function sortedLabels(drafts: NagaraDraft[]): string {
  return JSON.stringify(drafts.map((d) => `${d.label.trim()}|${d.start ?? ""}|${d.end ?? ""}`).sort());
}

export default function EventModal({
  mode, event, session, range, initialTab, sessionOngoing, keepEnd = false, template, revisions, linkedActualCount, planOfActual, rule, occurrenceRule, events, nagara, settings, now,
  onSave, onSaveRule, onDeleteRule, onDelete, onAsPlanned, onCancelPlan, onUncancelPlan, onRecordActual, onSaveSession, onDeleteSession, onOpenRecordItems, onClose,
}: Props) {
  const isRule = mode === "rule" && rule != null;
  const ruleEditing = isRule && (rule.title !== "" || rule.generatedDates.length > 0);
  const editing = mode === "edit" && event !== null;
  // 記録する項目（v1.16.0）。オフでも、その記録にもう入っている項目は出す（見えないまま残らないように）
  const items = recordItemsOf(settings);
  const placeKinds = placeKindsOf(settings);
  const [tab, setTab] = useState<ModalTab>(mode === "session" ? "session" : items.nagara ? initialTab : "event");
  // 編集なら元のイベント、「実績を入力」なら元の予定の内容を初期値にする
  const src = event ?? template;
  const [people, setPeople] = useState<string[]>(isRule ? rule.people : src?.people ?? []);
  const [places, setPlaces] = useState<string[]>(isRule ? rule.places : src?.places ?? []);
  const [memo, setMemo] = useState(isRule ? rule.memo : src?.memo ?? "");
  const [photoIds, setPhotoIds] = useState<string[]>(event?.photoIds ?? []);
  const [photoDrafts, setPhotoDrafts] = useState<StoredPhoto[]>([]);
  const [photoError, setPhotoError] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [subcategory, setSubcategory] = useState((isRule ? rule.subcategory : src?.subcategory) ?? "");
  const [showColors, setShowColors] = useState(false);
  const initialDrafts = useMemo<NagaraDraft[]>(() => {
    if (isRule) return rule.nagaraLabels.map((label) => ({ key: newId(), id: null, label, start: null, end: null }));
    if (event) return draftsFromNagara(nagara, event.id);
    if (template) return draftsFromNagara(nagara, template.id).map((d) => ({ ...d, key: newId(), id: null }));
    return [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [drafts, setDrafts] = useState<NagaraDraft[]>(initialDrafts);
  // 時刻は、編集なら元のイベント、新規なら渡された範囲（予定の続きは「前の実績の終わり〜今」）を優先する
  const initStart = event?.start ?? range?.start ?? template?.start ?? now;
  const initEnd = event?.end ?? range?.end ?? template?.end ?? now;
  const initAllDay = src?.allDay ?? false;

  const [title, setTitle] = useState(isRule ? rule.title : src?.title ?? "");
  const [allDay, setAllDay] = useState(initAllDay);
  const [startDate, setStartDate] = useState(datePart(initStart));
  const [startTime, setStartTime] = useState(isRule ? rule.startTime : initAllDay ? "09:00" : timePart(initStart));
  const [endDate, setEndDate] = useState(initAllDay ? datePart(initStart) : datePart(initEnd));
  const [endTime, setEndTime] = useState(isRule ? rule.endTime : initAllDay ? "10:00" : timePart(initEnd));
  // 終日の最終日（含む）
  const [lastDate, setLastDate] = useState(initAllDay ? allDayLastDate(initEnd) : datePart(initStart));
  const [endDateTouched, setEndDateTouched] = useState(
    initAllDay ? true : datePart(initEnd) !== deriveEndDate(datePart(initStart), timePart(initStart), timePart(initEnd)),
  );
  const [colorId, setColorId] = useState<ColorId>(isRule ? rule.colorId : src?.colorId ?? null);
  const [colorTouched, setColorTouched] = useState(false);
  const [kindChoice, setKindChoice] = useState<EventKind | null>(editing ? event.kind : template ? "actual" : null);
  // 繰り返しルールの項目
  const [weekdays, setWeekdays] = useState<number[]>(isRule ? rule.weekdays : []);
  const [ruleStart, setRuleStart] = useState(isRule ? rule.startDate : "");
  const [ruleEnd, setRuleEnd] = useState(isRule ? rule.endDate ?? "" : "");
  const [excludeHolidays, setExcludeHolidays] = useState(isRule ? rule.excludeHolidays : false);

  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [showRevisions, setShowRevisions] = useState(false);
  // 開いた中身が下の帯に隠れるときだけ、先頭の1件が見える分だけ送る（隠れていなければ動かさない）
  const revisionsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = revisionsRef.current;
    const sheet = box?.closest<HTMLElement>(".sheet");
    if (!showRevisions || !box || !sheet) return;
    const first = box.querySelector(".revision-list li") ?? box.querySelector(".hint");
    const bar = sheet.querySelector(".sheet-actions");
    if (!first || !bar) return;
    const hidden = first.getBoundingClientRect().bottom + 8 - bar.getBoundingClientRect().top;
    if (hidden > 0) sheet.scrollTop += hidden;
  }, [showRevisions]);
  const showSubcategory = items.subcategory || subcategory !== "";
  const showPeople = items.people || people.length > 0;
  const showPlaces = items.places || places.length > 0;
  const showNagara = (items.nagara || drafts.length > 0) && !settings.planOnly;
  const allItemsOn = items.subcategory && items.people && items.places && items.nagara && items.markers;
  const [showOtherColors, setShowOtherColors] = useState(() => {
    const c = isRule ? rule.colorId : event?.colorId;
    return c != null && !(settings.colorLabels[c] ?? "").trim();
  });
  const [askScope, setAskScope] = useState<CalendarEvent | null>(null);
  const [busy, setBusy] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState("");
  const [sessionDirty, setSessionDirty] = useState(false);
  // 文字を打ったかは ref で持つ（state にすると、最初の1文字の input の途中で描き直しが起き、打った文字が消えていた）
  const typedDirty = useRef(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // 破棄の確認のあとに続けること（閉じる／記録する項目の設定を開く）
  const afterDiscard = useRef<() => void>(onClose);

  const requestPassiveClose = useCallback(() => {
    afterDiscard.current = onClose;
    if (typedDirty.current || sessionDirty) { setConfirmDiscard(true); return; }
    onClose();
  }, [onClose, sessionDirty]);

  const openRecordItems = () => {
    if (!onOpenRecordItems) return;
    afterDiscard.current = onOpenRecordItems;
    if (typedDirty.current || sessionDirty) { setConfirmDiscard(true); return; }
    onOpenRecordItems();
  };

  const suggestions = useMemo(() => titleSuggestions(events), [events]);
  const peopleList = useMemo(() => peopleSuggestions(events), [events]);
  const placeList = useMemo(() => placeSuggestions(events), [events]);
  // 細分類の候補は、設定「細分類」のそのカテゴリの一覧（並びどおり。v2.3.0）
  const colorSubcategories = useMemo(() => subcategoryNamesOf(settings, events, [], colorId ?? "default"), [settings, events, colorId]);
  const subcategoryIsNew = subcategory.trim() !== "" && !colorSubcategories.includes(subcategory.trim());
  const colorPeople = useMemo(() => colorRecentSuggestions(events, colorId, now.slice(0, 10), (event) => event.people), [events, colorId, now]);
  const colorPlaces = useMemo(() => colorRecentSuggestions(events, colorId, now.slice(0, 10), (event) => event.places), [events, colorId, now]);
  // 同時行動の候補は、設定「同時行動」の一覧の順（v2.6.0）
  const nagaraList = useMemo(() => nagaraLabelNames(settings, nagara, []), [settings, nagara]);
  const sessionLabelList = useMemo(() => nagaraLabelSuggestions(nagara), [nagara]);
  // 外側のタップは「閉じる」と同じ扱い（保存しない）
  const backdrop = useBackdropClose(requestPassiveClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") requestPassiveClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [requestPassiveClose]);

  const start = allDay ? buildAllDayRange(startDate, lastDate).start : joinLocal(startDate, startTime);
  const end = allDay ? buildAllDayRange(startDate, lastDate).end : joinLocal(endDate, endTime);
  const ruleDraft = { title, startTime, endTime, weekdays, startDate: ruleStart, endDate: ruleEnd === "" ? null : ruleEnd };
  const error = isRule
    ? validateRule(ruleDraft)
    : validateEvent(title, start, end, allDay) ?? validateNagaraDrafts(drafts);
  const autoJudged = !settings.planOnly && !editing && kindChoice === null;
  const kind: EventKind = settings.planOnly ? (editing && event.kind !== "plan" ? event.kind : "plan") : kindChoice ?? autoKind(start, now);

  const onTitleChange = (value: string) => {
    setTitle(value);
    if (!editing && !colorTouched && !(isRule && rule.title !== "")) {
      const c = colorForTitle(events, value);
      if (c !== undefined) setColorId(c);
    }
  };

  const onStartDateChange = (value: string) => {
    if (!value) return;
    if (keepEnd && !allDay) {
      setStartDate(value);
      return;
    }
    if (allDay) {
      const delta = Math.round((new Date(`${value}T00:00:00`).getTime() - new Date(`${startDate}T00:00:00`).getTime()) / 86400000);
      setStartDate(value);
      setLastDate(addDays(lastDate, delta));
      return;
    }
    const newEnd = shiftEnd(joinLocal(startDate, startTime), joinLocal(value, startTime), joinLocal(endDate, endTime));
    setStartDate(value);
    setEndDate(datePart(newEnd));
    setEndTime(timePart(newEnd));
  };

  const onStartTimeChange = (value: string) => {
    if (!value) return;
    if (isRule) {
      setStartTime(value);
      return;
    }
    // ＋ボタンから：終了（押した時刻）はそのまま、開始だけ動かす
    if (keepEnd) {
      setStartTime(value);
      setStartDate(startDateKeepingEnd(startDate, value, joinLocal(endDate, endTime)));
      return;
    }
    const newEnd = shiftEnd(joinLocal(startDate, startTime), joinLocal(startDate, value), joinLocal(endDate, endTime));
    setStartTime(value);
    setEndDate(datePart(newEnd));
    setEndTime(timePart(newEnd));
  };

  const onEndTimeChange = (value: string) => {
    if (!value) return;
    setEndTime(value);
    if (!isRule && !endDateTouched) setEndDate(deriveEndDate(startDate, startTime, value));
  };

  const onEndDateChange = (value: string) => {
    if (!value) return;
    setEndDate(value);
    setEndDateTouched(true);
  };

  const onToggleAllDay = (checked: boolean) => {
    setAllDay(checked);
    if (checked) {
      setLastDate(startDate);
    } else {
      setEndDate(deriveEndDate(startDate, startTime, endTime));
      setEndDateTouched(false);
    }
  };

  const pickColor = (c: ColorId) => {
    setColorId(c);
    setColorTouched(true);
  };

  const toggleDay = (d: number) => setWeekdays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));

  /** 保存処理の共通の入口：二重保存を防ぎ、エラーを表示する */
  const runSave = async (action: () => Promise<void>) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setBusy(true);
    setSaveError("");
    try {
      await action();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "保存できませんでした");
    }
    savingRef.current = false;
    setBusy(false);
  };

  const buildEvent = (): CalendarEvent => {
    const stamp = new Date().toISOString();
    return {
      ...(event ?? eventDefaults()),
      people,
      places,
      memo,
      photoIds: kind === "plan" ? [] : photoIds,
      subcategory: subcategory.trim() || null,
      id: event?.id ?? newId(),
      title: title.trim(),
      start,
      end,
      allDay,
      colorId,
      kind,
      createdAt: event?.createdAt ?? stamp,
      updatedAt: stamp,
      planId: event ? event.planId : template?.id ?? null,
    };
  };

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setPhotoError("");
    const remaining = 10 - photoIds.length;
    if (files.length > remaining) { setPhotoError("写真は1件につき10枚までです"); return; }
    setPhotoBusy(true);
    try {
      const prepared: StoredPhoto[] = [];
      for (const file of Array.from(files)) prepared.push(await preparePhoto(file, event?.id ?? "", new Date().toISOString()));
      setPhotoDrafts((prev) => [...prev, ...prepared]);
      setPhotoIds((prev) => [...prev, ...prepared.map((p) => p.id)]);
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : "写真を読み込めませんでした");
    } finally { setPhotoBusy(false); }
  };

  const handleSave = () => {
    if (error || busy || photoBusy) return;
    if (isRule) {
      const next: RecurrenceRule = {
        ...rule,
        title: title.trim(),
        colorId,
        startTime,
        endTime,
        weekdays: [...weekdays].sort((a, b) => a - b),
        startDate: ruleStart,
        endDate: ruleEnd,
        excludeHolidays,
        people,
        places,
        subcategory: subcategory.trim() || null,
        memo,
        nagaraLabels: [...new Set(drafts.map((d) => d.label.trim()).filter((l) => l !== ""))],
      };
      void runSave(async () => { if (onSaveRule) await onSaveRule(next); });
      return;
    }
    const next = buildEvent();
    if (editing && event.recurrenceId !== null && occurrenceRule) {
      const unchanged = JSON.stringify(snapshotOf(event)) === JSON.stringify(snapshotOf(next)) && event.kind === next.kind
        && JSON.stringify(event.photoIds ?? []) === JSON.stringify(next.photoIds ?? [])
        && sortedLabels(drafts) === sortedLabels(initialDrafts);
      if (unchanged) {
        // 何も変えていない保存で「個別編集」扱いにしない
        onClose();
        return;
      }
      setAskScope(next);
      return;
    }
    void runSave(() => onSave(next, drafts, "single", photoDrafts));
  };

  const saveWithScope = (scope: EditScope) => {
    if (!askScope) return;
    void runSave(() => onSave(askScope, drafts, scope, photoDrafts));
  };

  // 「この日以降」は内容の変更だけ。日付・終日・種別を変えたときは「この予定だけ」
  const followingBlockedReason = (() => {
    if (!askScope || !event) return null;
    if (!canApplyFollowing(occurrenceRule ?? undefined, event.recurrenceDate)) return "ルールの期間外の予定です";
    if (askScope.allDay || datePart(askScope.start) !== event.recurrenceDate) return "日付を変えたときは、この予定だけに反映します";
    if (askScope.kind !== event.kind) return "種別を変えたときは、この予定だけに反映します";
    if (drafts.some((d) => d.start !== null)) return "時間を指定した同時行動は、この予定だけに反映します";
    return null;
  })();

  const handleDelete = async () => {
    if (!event || busy) return;
    if (!window.confirm(`「${event.title}」を削除しますか？\nこの操作は元に戻せません。`)) return;
    setBusy(true);
    try {
      await onDelete(event.id);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "削除できませんでした");
      setBusy(false);
    }
  };

  const handleDeleteRule = async () => {
    if (!ruleEditing || !rule || !onDeleteRule || busy) return;
    const deleteFuture = window.confirm("ルールと一緒に、今日以降の未編集予定も削除しますか？\n\nOK：ルール＋未来の未編集予定\nキャンセル：次の確認でルールだけ削除できます");
    if (!deleteFuture && !window.confirm("ルールだけ削除しますか？\n作成済みの予定は残ります。")) return;
    setBusy(true);
    try {
      await onDeleteRule(rule, deleteFuture);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "削除できませんでした");
      setBusy(false);
    }
  };

  /** 予定の操作（予定通り・キャンセル・取り消し）を実行する */
  const runPlanAction = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setSaveError("");
    try {
      await action();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "操作できませんでした");
      setBusy(false);
    }
  };

  const isPlan = editing && event.kind === "plan";
  const refPlan = editing ? planOfActual : template;
  const currentSnapshot = event ? snapshotOf(event) : null;
  const holiday = !isRule && !allDay ? holidayName(startDate) : null;

  const labelOf = (id: string) => (settings.colorLabels[id] ?? "").trim();
  const defaultLabel = (settings.colorLabels.default ?? "").trim() || "色なし";
  const namedIds = COLOR_IDS.filter((id) => labelOf(id) !== "");
  const unnamedIds = COLOR_IDS.filter((id) => labelOf(id) === "");

  const chip = (id: ColorId, label: string) => {
    const selected = colorId === id;
    return (
      <button
        key={id ?? "default"}
        type="button"
        className={`color-chip ${selected ? "selected" : ""}`}
        aria-pressed={selected}
        onClick={() => { pickColor(id); setShowColors(false); }}
      >
        <i style={{ background: COLOR_HEX[id ?? "default"] }} />
        {label}
      </button>
    );
  };

  const heading = isRule ? (rule.title === "" && rule.generatedDates.length === 0 ? "繰り返し予定を追加" : "繰り返し予定を編集") : editing || mode === "session" ? "編集" : "予定を追加";

  return (
    <div className="modal-backdrop" {...backdrop} onInputCapture={(e) => {
      const target = e.target;
      if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && ["text", "number", "search"].includes(target.type))) typedDirty.current = true;
    }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={heading}>
        <div className="sheet-head">
          <h2>{heading}</h2>
          <div className="sheet-head-actions">
            <button type="button" className="text-btn" data-dismiss onClick={requestPassiveClose}>閉じる</button>
          </div>
        </div>

        {mode === "new" && !settings.planOnly && items.nagara && (
          <div className="segmented tabs" role="tablist" aria-label="入力の種類">
            <button type="button" role="tab" aria-selected={tab === "event"} className={tab === "event" ? "on" : ""} onClick={() => setTab("event")}>予定・実績</button>
            <button type="button" role="tab" aria-selected={tab === "session"} className={tab === "session" ? "on" : ""} onClick={() => setTab("session")}>同時行動</button>
          </div>
        )}

        {mode !== "session" && (
        <div className="pane" hidden={tab !== "event"}>
        {isPlan && event.status === "cancelled" && (
          <>
            <p className="cancel-note">この予定は中止されています{event.cancelReason ? `（理由：${event.cancelReason}）` : ""}</p>
            <div className="plan-actions">
              <button type="button" className="secondary-btn" disabled={busy} onClick={() => runPlanAction(() => onUncancelPlan(event))}>中止を取り消す</button>
            </div>
          </>
        )}
        {isPlan && event.status === "active" && (
          <div className="plan-actions">
            {!settings.planOnly && <button type="button" className="primary-btn" disabled={busy} onClick={() => runPlanAction(() => onAsPlanned(event))}>予定どおり</button>}
            {!settings.planOnly && <button type="button" className="secondary-btn" disabled={busy} onClick={() => onRecordActual(event)}>実績入力</button>}
            <button type="button" className="secondary-btn" disabled={busy} onClick={() => setShowCancel((v) => !v)} aria-expanded={showCancel}>中止</button>
            {showCancel && (
              <div className="plan-reason">
                <input maxLength={TEXT_MAX.memo} type="text" placeholder="理由（任意）" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} aria-label="中止の理由" />
                <button type="button" className="danger-btn" disabled={busy} onClick={() => runPlanAction(() => onCancelPlan(event, cancelReason))}>中止</button>
              </div>
            )}
            {linkedActualCount > 0 && <span className="hint">この予定に実績が {linkedActualCount} 件あります</span>}
          </div>
        )}
        {editing && occurrenceRule && <p className="hint">繰り返し予定「{occurrenceRule.title}」から作った予定です</p>}
        {refPlan && <p className="plan-ref">予定：{planLabel(refPlan)}</p>}
        {/* v2.1.0：おかね感覚の入力と同じ形。1枚のカードに、同じ大きさの見出しの行を並べる */}
        <div className="entry-rows">
        <label className="entry-row">
          <span className="entry-label">タイトル</span>
          <input
            maxLength={TEXT_MAX.name}
            className="entry-input"
            type="text"
            placeholder={isRule ? "例：仕事" : "何をした・する"}
            value={title}
            autoFocus={!editing && !isRule}
            list="title-suggestions"
            onChange={(e) => onTitleChange(e.target.value)}
            aria-label="タイトル"
          />
        </label>
        <datalist id="title-suggestions">
          {suggestions.map((t) => <option key={t} value={t} />)}
        </datalist>

        {isRule ? (
          <>
            <div className="entry-row rule-time-row">
              <span className="entry-label">時刻</span>
              <input className="time-input" type="time" value={startTime} onChange={(e) => onStartTimeChange(e.target.value)} aria-label="開始時刻" />
              <span>〜</span>
              <input className="time-input" type="time" value={endTime} onChange={(e) => onEndTimeChange(e.target.value)} aria-label="終了時刻" />
              {endTime !== "" && endTime <= startTime && <span className="next-day">翌日</span>}
            </div>
            <div className="entry-row">
              <span className="entry-label">曜日</span>
              <div className="weekday-chips" role="group" aria-label="曜日">
                {WEEKDAY_ORDER.map((d) => (
                  <button key={d} type="button" className={weekdays.includes(d) ? "on" : ""} aria-pressed={weekdays.includes(d)} onClick={() => toggleDay(d)}>{weekdayName(d)}</button>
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
          </>
        ) : (
          <>
            <label className="entry-row">
              <span className="entry-label">終日</span>
              <span className="entry-value" />
              <input className="entry-check" type="checkbox" checked={allDay} onChange={(e) => onToggleAllDay(e.target.checked)} aria-label="終日" />
            </label>
            {allDay ? (
              <>
                <div className="entry-row date-only-row">
                  <span className="entry-label">開始日</span>
                  <DateField value={startDate} onChange={onStartDateChange} ariaLabel="開始日" />
                </div>
                <div className="entry-row date-only-row">
                  <span className="entry-label">終了日</span>
                  <DateField value={lastDate} onChange={(date) => date && setLastDate(date)} ariaLabel="終了日" />
                </div>
              </>
            ) : (
              <>
                <DateTimeRow label="開始" date={startDate} time={startTime} onDate={onStartDateChange} onTime={onStartTimeChange} ariaLabelDate="開始日" ariaLabelTime="開始時刻" trailing={holiday && <span className="holiday-tag">{holiday}</span>} />
                <DateTimeRow label="終了" date={endDate} time={endTime} onDate={onEndDateChange} onTime={onEndTimeChange} ariaLabelDate="終了日" ariaLabelTime="終了時刻" trailing={isNextDay(startDate, endDate) ? <span className="next-day">翌日</span> : !isNextDay(startDate, endDate) && endDate !== startDate ? <span className="hint">{formatShortDate(endDate)}</span> : null} />
              </>
            )}
          </>
        )}

        <button type="button" className="entry-row" aria-expanded={showColors} onClick={() => setShowColors((v) => !v)}>
          <span className="entry-label">色</span>
          <span className="entry-value"><i className="entry-dot" style={{ background: COLOR_HEX[colorId ?? "default"] }} />{colorId === null ? defaultLabel : labelOf(colorId) || colorDisplayName(colorId)}</span>
          <Icon name={showColors ? "chevron-up" : "chevron-down"} size={18} />
        </button>
        {showColors && (
          <div className="entry-suggest color-section">
            <div className="color-chips">
              {chip(null, defaultLabel)}
              {namedIds.map((id) => chip(id, labelOf(id)))}
            </div>
            {unnamedIds.length > 0 && (
              <>
                <button type="button" className="link-btn" onClick={() => setShowOtherColors((v) => !v)} aria-expanded={showOtherColors}>
                  {showOtherColors ? "他の色を閉じる" : "他の色"}
                </button>
                {showOtherColors && <div className="color-chips">{unnamedIds.map((id) => chip(id, colorDisplayName(id)))}</div>}
              </>
            )}
          </div>
        )}

        {showSubcategory && <>
          <RowField
            label="細分類"
            text={subcategory}
            onText={setSubcategory}
            placeholder="例：ランニング"
            ariaLabel="細分類"
            listId="subcategory-suggestions"
            maxLength={TEXT_MAX.short}
            suggest={colorSubcategories.length > 0 && <div className="quick-list">{colorSubcategories.map((name) => <SuggestButton key={name} selected={name === subcategory.trim()} onPick={() => setSubcategory(name === subcategory.trim() ? "" : name)}>{name}</SuggestButton>)}</div>}
            below={subcategoryIsNew && <p className="entry-note">「{subcategory.trim()}」を新しい細分類として足します</p>}
          />
          <datalist id="subcategory-suggestions">{colorSubcategories.map((name) => <option key={name} value={name} />)}</datalist>
        </>}

        {showPeople && <ChipRow label="人" values={people} onChange={setPeople} suggestions={peopleList} priority={colorPeople} placeholder="一緒にいた人" listId="people-suggestions" />}
        {showPlaces && <PlaceInput values={places} onChange={setPlaces} suggestions={placeList} priority={colorPlaces} previous={isRule ? [] : previousActualPlaces(events, start, places)} fixed={FIXED_PLACES.filter((p) => parsePlace(p, placeKinds).kind !== null)} kinds={placeKinds} listId="place-suggestions" />}
        {showNagara && <NagaraChips
              drafts={drafts}
              onChange={setDrafts}
              suggestions={nagaraList}
              fixed={nagaraList}
              allowTime={!isRule}
              eventStart={allDay || isRule ? joinLocal(startDate, "09:00") : start}
              eventEnd={allDay || isRule ? joinLocal(startDate, "10:00") : end}
            />}
        <label className="entry-row memo-row">
          <span className="entry-label">メモ</span>
          <AutoGrowTextarea
            id="memo-input"
            className="entry-input memo-input"
            rows={1}
            maxHeight="45dvh"
            value={memo}
            placeholder="補足（例：4時半に一度起きた）"
            onChange={(e) => setMemo(e.target.value)}
          />
        </label>
        </div>

        {!isRule && ((kind !== "plan") || !settings.planOnly) && <div className="entry-rows">
            {!settings.planOnly && (
              <div className="entry-row">
                <span className="entry-label">種別</span>
                <div className="segmented">
                  {(["plan", "actual"] as EventKind[]).concat(kind === "unknown" ? ["unknown" as EventKind] : []).map((k) => (
                    <button key={k} type="button" className={kind === k ? "on" : ""} aria-pressed={kind === k} onClick={() => setKindChoice(k)}>
                      {KIND_LABEL[k]}
                    </button>
                  ))}
                </div>
                {autoJudged && <span className="hint">時刻から自動</span>}
              </div>
            )}
            {kind !== "plan" && <div className="entry-row event-photo-input">
              <span className="entry-label">写真</span>
              <div className="entry-photo-body">
                <EventPhotos ids={photoIds} drafts={photoDrafts} onRemove={(id) => { setPhotoIds((prev) => prev.filter((x) => x !== id)); setPhotoDrafts((prev) => prev.filter((p) => p.id !== id)); }} />
                {photoIds.length < 10 && <label className="secondary-btn small file-btn">写真を追加（最大10枚）<input type="file" accept="image/*" multiple disabled={photoBusy} onChange={(e) => { void addPhotos(e.target.files); e.target.value = ""; }} /></label>}
                {photoBusy && <p className="hint">写真を準備しています…</p>}
                {photoError && <p className="notice error" role="alert">{photoError}</p>}
              </div>
            </div>}
        </div>}
        {!allItemsOn && onOpenRecordItems && (
          <button type="button" className="link-btn record-items-link" onClick={openRecordItems}>ほかの項目も記録する（記録する項目）</button>
        )}

        {isPlan && currentSnapshot && (
          <div className="revisions" ref={revisionsRef}>
            <button type="button" className="fold-btn" onClick={() => setShowRevisions((v) => !v)} aria-expanded={showRevisions}>
              変更履歴({revisions.length})<Icon name={showRevisions ? "chevron-up" : "chevron-down"} size={18} />
            </button>
            {showRevisions && (
              revisions.length === 0 ? <p className="hint">変更の履歴はまだありません</p> : (
                <ul className="revision-list">
                  {revisions.map((r) => {
                    const diffs = diffSnapshots(r.snapshot, currentSnapshot);
                    return (
                      <li key={r.id}>
                        <span className="rev-time">{formatShortDate(datePart(toLocal(new Date(r.changedAt))))} {timePart(toLocal(new Date(r.changedAt)))} に変更</span>
                        <span className="rev-diff">変更前：{r.snapshot.title} {r.snapshot.allDay ? "終日" : `${r.snapshot.start.slice(5, 16).replace("T", " ")}〜${r.snapshot.end.slice(5, 16).replace("T", " ")}`}</span>
                        {diffs.length === 0 ? <span className="rev-diff">現在と同じ内容です</span> : diffs.map((d) => (
                          <span className="rev-diff" key={d.field}>・{d.label}：{d.before} → {d.after}</span>
                        ))}
                      </li>
                    );
                  })}
                </ul>
              )
            )}
          </div>
        )}

        {/* 開いた直後の「タイトルを入力してください」は出さない（保存ボタンが押せないことで分かる） */}
        {error && title.trim() !== "" && <p className="notice error" role="alert">{error}</p>}
        {saveError && <p className="notice error" role="alert">{saveError}</p>}

        <div className={`sheet-actions${editing || ruleEditing ? " split" : ""}`}>
          {editing && <button type="button" className="secondary-btn danger-text" onClick={handleDelete} disabled={busy}>削除</button>}
          {ruleEditing && <button type="button" className="secondary-btn danger-text" onClick={handleDeleteRule} disabled={busy}>削除</button>}
          <button type="button" className="primary-btn" onClick={handleSave} disabled={!!error || busy || photoBusy || !!askScope}>保存</button>
        </div>
        </div>
        )}

        {mode !== "edit" && mode !== "rule" && (
          <div className="pane" hidden={tab !== "session"}>
            <SessionForm
              session={session}
              range={range}
              labelSuggestions={sessionLabelList}
              now={now}
              defaultOngoing={sessionOngoing}
              onDirtyChange={setSessionDirty}
              onSave={onSaveSession}
              onDelete={onDeleteSession}
            />
          </div>
        )}
        {askScope && <div className="scope-overlay">
          <div className="scope-choice" role="dialog" aria-modal="true" aria-label="繰り返し予定の変更範囲">
            <p className="scope-title">繰り返し予定の変更をどこまで反映しますか？</p>
            <button type="button" className="secondary-btn" disabled={busy} onClick={() => saveWithScope("single")}>この予定だけ</button>
            <button type="button" className="primary-btn" disabled={busy || followingBlockedReason !== null} onClick={() => saveWithScope("following")}>この日以降</button>
            <p className="hint">{followingBlockedReason ?? "この予定と、今日以降の未編集の予定を同じ内容にします。"}</p>
            <button type="button" className="text-btn" disabled={busy} data-dismiss onClick={() => setAskScope(null)}>キャンセル</button>
          </div>
        </div>}
        {confirmDiscard && <div className="scope-overlay">
          <div className="scope-choice" role="alertdialog" aria-modal="true" aria-label="入力を破棄">
            <p>入力した内容を破棄しますか？</p>
            <div className="inline-actions"><button type="button" className="secondary-btn" data-dismiss onClick={() => setConfirmDiscard(false)}>キャンセル</button><button type="button" className="danger-btn" onClick={() => afterDiscard.current()}>破棄</button></div>
          </div>
        </div>}
      </div>
    </div>
  );
}
