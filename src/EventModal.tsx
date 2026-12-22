import { useEffect, useMemo, useRef, useState } from "react";
import AutoGrowTextarea from "./AutoGrowTextarea";
import ConfirmDialog from "./ConfirmDialog";
import CopyDialog from "./CopyDialog";
import { addDays, datePart, diffDays, diffMinutes, formatFullDate, formatShortDate, joinLocal, timePart, toLocal } from "./dateUtils";
import DetailRows from "./DetailRows";
import {
  actualDraftFromPlan, clipPlanNagara, copyDraft, draftFrom, draftRange, judgeKind, mergeClippedNagara, sameDraft, withEndTime, withStart, type EntryDraft,
} from "./entryDraft";
import EventPhotos from "./EventPhotos";
import { colorForTitle, deriveEndDate, isNextDay, startDateKeepingEnd, titleSuggestions, validateEvent, type Range } from "./eventLogic";
import { holidayName } from "./holidays";
import { Icon } from "./Icon";
import { KebabMenu, type MenuItem } from "./KebabMenu";
import { eventDefaults } from "./migrate";
import { nagaraLabelNames } from "./nagaraLabelLogic";
import { draftsFromNagara, nagaraLabelSuggestions, validateNagaraDrafts, type NagaraDraft } from "./nagaraLogic";
import NagaraChips from "./NagaraChips";
import { preparePhoto } from "./photos";
import PickField from "./PickField";
import { asksRecurrenceScope, diffSnapshots, PHOTO_KIND_MESSAGE, planLabel, snapshotOf } from "./planLogic";
import { recordItemsOf } from "./recordItems";
import { canApplyFollowing } from "./recurrence";
import { formatDuration } from "./reviewLogic";
import SessionForm from "./SessionForm";
import { newId } from "./storage";
import { TEXT_MAX } from "./textLimits";
import type { CalendarEvent, EventKind, Nagara, PlanRevision, RecurrenceRule, Settings, StoredPhoto } from "./types";
import { useBackdropClose } from "./useBackdropClose";
import { useFieldInView } from "./useFieldInView";

export type ModalTab = "event" | "session";
/** 繰り返しから作った予定を編集したときの反映範囲 */
export type EditScope = "single" | "following";

interface Props {
  /** 編集する予定・実績。null＝新規 */
  event: CalendarEvent | null;
  /** 新規の時間の範囲 */
  range: Range | null;
  initialTab: ModalTab;
  /** 新規のセッションを、終了を入れない「継続中」から始めるか */
  sessionOngoing?: boolean;
  /** ＋ボタン（今日）から：終了＝押した時刻なので、開始を変えても終了を動かさない */
  keepEnd?: boolean;
  /** 「続きを記録」で開いたときの元の予定（内容の初期値とリンク先） */
  template: CalendarEvent | null;
  /** 複製する元の記録と、選んだ日 */
  copy: { source: CalendarEvent; date: string } | null;
  /** 編集中の予定の変更履歴（新しい順） */
  revisions: PlanRevision[];
  /** 編集中の予定にリンクされた実績の件数 */
  linkedActualCount: number;
  /** 編集中の実績がリンクしている予定 */
  planOfActual: CalendarEvent | null;
  /** 編集中の予定を作った繰り返しルール（あれば「この予定だけ／この日以降」を聞く） */
  occurrenceRule: RecurrenceRule | null;
  events: CalendarEvent[];
  nagara: Nagara[];
  settings: Settings;
  /** 現在のローカル時刻（YYYY-MM-DDTHH:mm） */
  now: string;
  /** basePlanId＝実績を足すときの、下書きの元にした予定 */
  onSave: (event: CalendarEvent, drafts: NagaraDraft[], scope: EditScope, photos: StoredPhoto[], basePlanId: string | null) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onCancelPlan: (plan: CalendarEvent, reason: string) => Promise<void>;
  onUncancelPlan: (plan: CalendarEvent) => Promise<void>;
  onCopy: (source: CalendarEvent, date: string) => void;
  onSaveSession: (n: Nagara) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  /** 「記録する項目を変更」から設定を開く（v1.16.0） */
  onOpenRecordItems: () => void;
  onClose: () => void;
}

const KIND_LABEL: Record<EventKind, string> = { plan: "予定", actual: "実績", unknown: "記録" };

/** 予定を開いて「実績」に切り替えたときの下書き */
interface ActualSide {
  draft: EntryDraft;
  /** 切り替えた直後の内容（手を入れたかの比較用） */
  base: EntryDraft;
  /** 引き継いだときの予定の下書き。このあと予定側だけを直したかを見る */
  planAt: EntryDraft;
}

type Dialog =
  | { type: "discard"; title: string; action: string; run: () => void }
  | { type: "copy" }
  | { type: "cancel" }
  | { type: "delete" }
  | { type: "scope"; next: CalendarEvent }
  | null;

/** 予定・実績の入力と編集（v3.0.0で全画面・枠なしに） */
export default function EventModal({
  event, range, initialTab, sessionOngoing, keepEnd = false, template, copy, revisions, linkedActualCount, planOfActual, occurrenceRule, events, nagara, settings, now,
  onSave, onDelete, onCancelPlan, onUncancelPlan, onCopy, onSaveSession, onDeleteSession, onOpenRecordItems, onClose,
}: Props) {
  const editing = event !== null;
  const isPlan = event?.kind === "plan";
  // 記録する項目（v1.16.0）。オフでも、その記録にもう入っている項目は出す（見えないまま残らないように）
  const items = recordItemsOf(settings);
  const today = datePart(now);
  // 新規の種別は、開いた時刻で判定する（入力の途中で予定から実績へ変わらないように）
  const [openedAt] = useState(now);
  const [tab, setTab] = useState<ModalTab>(items.nagara ? initialTab : "event");

  const [base] = useState<EntryDraft>(() => {
    if (event) return draftFrom(event, event, draftsFromNagara(nagara, event.id));
    if (copy) return copyDraft(copy.source, copy.date);
    const from = range ?? { start: now, end: now };
    if (!template) return draftFrom(null, from);
    const { title, allDay, colorId, subcategory, people, places, memo } = template;
    return draftFrom({ title, allDay, colorId, subcategory, people, places, memo }, from, draftsFromNagara(nagara, template.id).map((d) => ({ ...d, key: newId(), id: null, fromPlan: true })));
  });
  const [main, setMain] = useState<EntryDraft>(base);
  const [actual, setActual] = useState<ActualSide | null>(null);
  const [side, setSide] = useState<"main" | "actual">("main");
  /** 新規で種別を手で選んだか */
  const [kindChoice, setKindChoice] = useState<EventKind | null>(null);
  /** ︙の「実績に変更」「予定に変更」。保存するまでは仮 */
  const [correction, setCorrection] = useState<EventKind | null>(null);
  const [blocked, setBlocked] = useState("");
  // 予定からの追加・複製では、元の色を保つ（題名から色を変えない）
  const [colorTouched, setColorTouched] = useState(editing || template !== null || copy !== null);

  const [photoDrafts, setPhotoDrafts] = useState<StoredPhoto[]>([]);
  const [photoError, setPhotoError] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [showRevisions, setShowRevisions] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState("");
  const [sessionDirty, setSessionDirty] = useState(false);
  // 文字を打ったかは ref で持つ（state にすると、最初の1文字の input の途中で描き直しが起き、打った文字が消えていた）
  const typedDirty = useRef(false);

  const bodyRef = useRef<HTMLDivElement>(null);
  useFieldInView(bodyRef);
  // 開いた変更履歴が見えないときだけ、先頭の1件が見える分だけ送る
  const revisionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (showRevisions) (revisionsRef.current?.querySelector(".revision-list li") ?? revisionsRef.current)?.scrollIntoView({ block: "nearest" });
  }, [showRevisions]);

  const onActualSide = side === "actual" && actual !== null;
  const form = onActualSide ? actual.draft : main;
  /** 新しい記録として保存するか（新規・予定への実績の追加） */
  const adding = !editing || onActualSide;
  /** 実績を足す先の予定 */
  const planSource = onActualSide ? event : template;

  const update = (target: "main" | "actual", patch: (d: EntryDraft) => Partial<EntryDraft>) => {
    if (target === "actual") setActual((a) => (a ? { ...a, draft: { ...a.draft, ...patch(a.draft) } } : a));
    else setMain((d) => ({ ...d, ...patch(d) }));
  };
  const patch = (p: Partial<EntryDraft>) => update(side, () => p);

  const { start, end } = draftRange(form);
  const kind: EventKind = planSource ? "actual"
    : event ? correction ?? event.kind
    : settings.planOnly ? "plan"
    : kindChoice ?? judgeKind({ start, end }, form.allDay, openedAt, copy?.source.kind ?? null);
  const shownNagara = clipPlanNagara(form.nagara, { start, end });
  const addsPhotoToPlan = kind === "plan" && form.photoIds.some((id) => !(isPlan && event?.photoIds?.includes(id)));
  const error = validateEvent(form.title, start, end, form.allDay) ?? validateNagaraDrafts(shownNagara)
    ?? (addsPhotoToPlan ? "予定には写真を付けられません。写真を外すか、実績を選んでください" : null);

  // 予定と実績の下書き：それぞれ、手を入れたか
  const mainChanged = !sameDraft(main, base);
  const actualChanged = actual !== null && !sameDraft(actual.draft, actual.base);
  const anyChange = mainChanged || actualChanged || correction !== null;
  /** 閉じる前に聞くか。文字を打ったときと、予定・実績の両方の下書きを持っているとき */
  const asksBeforeClose = () => typedDirty.current || sessionDirty || (actual !== null && anyChange);

  const leave = (run: () => void) => {
    if (asksBeforeClose()) setDialog({ type: "discard", title: "入力した内容を破棄しますか？", action: "破棄", run });
    else run();
  };
  const requestClose = () => leave(onClose);
  /** 保存していない変更を使わない操作（複製・中止の取り消し）の前に聞く */
  const guardChanges = (run: () => void, action: string) => {
    if (anyChange || typedDirty.current) setDialog({ type: "discard", title: "保存していない変更があります。破棄して続けますか？", action, run });
    else run();
  };

  const backdrop = useBackdropClose(requestClose);
  const onEscape = useRef(() => {});
  onEscape.current = () => { if (dialog) setDialog(null); else requestClose(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onEscape.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const suggestions = useMemo(() => titleSuggestions(events), [events]);
  // 同時行動の候補は、設定「同時行動」の一覧の順（v2.6.0）
  const nagaraList = useMemo(() => nagaraLabelNames(settings, nagara, []), [settings, nagara]);
  const sessionLabelList = useMemo(() => nagaraLabelSuggestions(nagara), [nagara]);

  /** 予定から実績の下書きへ。初めて（または実績側を触っていない間）は、予定で直した内容を引き継ぐ */
  const openActualSide = () => {
    if (!event) return;
    if (!actual || (!actualChanged && !sameDraft(main, actual.planAt))) {
      const draft = actualDraftFromPlan(main, event, events, now, newId);
      setActual({ draft, base: draft, planAt: main });
    }
    setSide("actual");
  };

  const startCorrection = (to: EventKind) => {
    if (to === "plan" && ((event?.photoIds?.length ?? 0) > 0 || main.photoIds.length > 0)) {
      setBlocked(PHOTO_KIND_MESSAGE);
      bodyRef.current?.scrollTo({ top: 0 });
      return;
    }
    setBlocked("");
    setCorrection(to);
    bodyRef.current?.scrollTo({ top: 0 });
  };

  const onTitleChange = (value: string) => {
    const color = colorTouched ? undefined : colorForTitle(events, value);
    patch({ title: value, ...(color !== undefined ? { colorId: color } : {}) });
  };

  const onStartDate = (value: string) => {
    if (keepEnd && !form.allDay) patch({ startDate: value });
    else if (form.allDay) patch({ startDate: value, lastDate: addDays(form.lastDate, diffDays(form.startDate, value)) });
    else patch(withStart(form, value, form.startTime));
  };
  const onStartTime = (value: string) => {
    // ＋ボタンから：終了（押した時刻）はそのまま、開始だけ動かす
    if (keepEnd) patch({ startTime: value, startDate: startDateKeepingEnd(form.startDate, value, joinLocal(form.endDate, form.endTime)) });
    else patch(withStart(form, form.startDate, value));
  };
  const onToggleAllDay = (allDay: boolean) => patch(allDay
    ? { allDay, lastDate: form.startDate }
    : { allDay, endDate: deriveEndDate(form.startDate, form.startTime, form.endTime), endDateTouched: false });

  /** 保存処理の共通の入口：二重保存を防ぎ、失敗したら入力を残して理由を出す */
  const runSave = async (action: () => Promise<void>, failed = "保存できませんでした") => {
    if (savingRef.current) return;
    savingRef.current = true;
    setBusy(true);
    setSaveError("");
    try {
      await action();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : failed);
      setDialog(null);
    }
    savingRef.current = false;
    setBusy(false);
  };

  const buildEvent = (): CalendarEvent => {
    const stamp = new Date().toISOString();
    const source = adding ? null : event;
    return {
      ...(source ?? eventDefaults()),
      id: source?.id ?? newId(),
      title: form.title.trim(),
      start, end,
      allDay: form.allDay,
      colorId: form.colorId,
      subcategory: form.subcategory.trim() || null,
      people: form.people,
      places: form.places,
      memo: form.memo,
      photoIds: form.photoIds,
      kind,
      // 予定に変更した記録には、元の予定との関連を残さない（元の予定は変えない）
      planId: source ? (correction === "plan" ? null : source.planId) : planSource?.id ?? null,
      createdAt: source?.createdAt ?? stamp,
      updatedAt: stamp,
    };
  };

  const persist = () => {
    const next = buildEvent();
    if (!adding && event.recurrenceId !== null && correction === null && !mainChanged) {
      // 何も変えていない保存で「個別編集」扱いにしない
      onClose();
      return;
    }
    if (!adding && occurrenceRule && asksRecurrenceScope(event, kind)) {
      setDialog({ type: "scope", next });
      return;
    }
    setDialog(null);
    void runSave(() => onSave(next, shownNagara, "single", photoDrafts, planSource?.id ?? null));
  };

  const handleSave = () => {
    if (error || busy || photoBusy) return;
    // 保存しない側にだけある変更は、黙って捨てない
    if (onActualSide && mainChanged && !sameDraft(main, actual.planAt)) {
      setDialog({ type: "discard", title: "あとから予定側で直した内容は保存されません。実績だけを追加しますか？", action: "実績を追加", run: persist });
    } else if (!onActualSide && actualChanged) {
      setDialog({ type: "discard", title: "実績側で入れた内容は保存されません。予定だけを保存しますか？", action: "予定を保存", run: persist });
    } else persist();
  };

  // 「この日以降」は内容の変更だけ。日付・終日を変えたときは「この予定だけ」
  const followingBlockedReason = (() => {
    if (dialog?.type !== "scope" || !event) return null;
    if (!canApplyFollowing(occurrenceRule ?? undefined, event.recurrenceDate)) return "ルールの期間外の予定です";
    if (dialog.next.allDay || datePart(dialog.next.start) !== event.recurrenceDate) return "日付を変えたときは、この予定だけに反映します";
    if (shownNagara.some((d) => d.start !== null)) return "時間を指定した同時行動は、この予定だけに反映します";
    return null;
  })();

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setPhotoError("");
    if (files.length > 10 - form.photoIds.length) { setPhotoError("写真は1件につき10枚までです"); return; }
    const target = side;
    setPhotoBusy(true);
    try {
      const prepared: StoredPhoto[] = [];
      for (const file of Array.from(files)) prepared.push(await preparePhoto(file, event?.id ?? "", new Date().toISOString()));
      setPhotoDrafts((prev) => [...prev, ...prepared]);
      update(target, (d) => ({ photoIds: [...d.photoIds, ...prepared.map((p) => p.id)] }));
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : "写真を読み込めませんでした");
    } finally { setPhotoBusy(false); }
  };

  const menu: MenuItem[] = [];
  if (event && !onActualSide) {
    menu.push({ label: "複製", onSelect: () => setDialog({ type: "copy" }) });
    if (!settings.planOnly && correction === null) {
      if (event.kind === "unknown" || (isPlan && event.status === "active" && linkedActualCount === 0)) menu.push({ label: "実績に変更", onSelect: () => startCorrection("actual") });
      if (!isPlan) menu.push({ label: "予定に変更", onSelect: () => startCorrection("plan") });
    }
    if (isPlan && event.status === "active" && correction === null) menu.push({ label: "中止", onSelect: () => setDialog({ type: "cancel" }) });
  }

  const showsKind = !settings.planOnly && (editing ? isPlan && event.status === "active" && correction === null : template === null);
  const pickKind = (k: "plan" | "actual") => {
    if (!editing) setKindChoice(k);
    else if (k === "actual") openActualSide();
    else setSide("main");
  };
  const heading = !editing && tab === "session" ? "同時行動を追加" : `${KIND_LABEL[kind]}を${adding ? "追加" : "編集"}`;
  const showNagara = (items.nagara || form.nagara.length > 0) && !settings.planOnly;
  const showPhotos = kind !== "plan" || form.photoIds.length > 0;
  const holiday = holidayName(form.startDate);
  const minutes = form.allDay ? 0 : diffMinutes(start, end);
  const allDayCount = form.allDay ? diffDays(form.startDate, form.lastDate) + 1 : 0;
  const deleted = event ? [(event.photoIds?.length ?? 0) > 0 ? `写真${event.photoIds!.length}枚` : "", event.memo !== "" ? "メモ" : ""].filter((x) => x !== "") : [];
  const currentSnapshot = event ? snapshotOf(event) : null;

  return (
    <div className="modal-backdrop" {...backdrop} onInputCapture={(e) => {
      const target = e.target;
      if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type === "text")) typedDirty.current = true;
    }}>
      <div className="sheet full-screen" role="dialog" aria-modal="true" aria-label={heading} data-unsaved={asksBeforeClose() ? "true" : undefined}>
        <div className="full-head">
          <button type="button" className="icon-btn" data-dismiss aria-label="閉じる" onClick={requestClose}><Icon name="x" size={22} /></button>
          <h2>{heading}</h2>
          <span className="full-head-end"><KebabMenu items={menu} /></span>
        </div>

        <div className="full-body" ref={bodyRef}>
          {!editing && !settings.planOnly && items.nagara && template === null && copy === null && (
            <div className="segmented tabs" role="tablist" aria-label="入力の種類">
              <button type="button" role="tab" aria-selected={tab === "event"} className={tab === "event" ? "on" : ""} onClick={() => setTab("event")}>予定・実績</button>
              <button type="button" role="tab" aria-selected={tab === "session"} className={tab === "session" ? "on" : ""} onClick={() => setTab("session")}>同時行動</button>
            </div>
          )}

          <div className="entry-pane" hidden={tab !== "event"}>
            {event?.status === "cancelled" && (
              <div className="cancel-note">
                <span>この予定は中止されています{event.cancelReason ? `（理由：${event.cancelReason}）` : ""}</span>
                <button type="button" className="secondary-btn" disabled={busy} onClick={() => guardChanges(() => { setDialog(null); void runSave(() => onUncancelPlan(event), "取り消せませんでした"); }, "破棄して中止を取り消す")}>中止を取り消す</button>
              </div>
            )}
            <input
              maxLength={TEXT_MAX.name}
              className="entry-title"
              type="text"
              placeholder="タイトルを入力"
              value={form.title}
              autoFocus={!editing && copy === null && template === null}
              list="title-suggestions"
              onChange={(e) => onTitleChange(e.target.value)}
              aria-label="タイトル"
            />
            <datalist id="title-suggestions">{suggestions.map((t) => <option key={t} value={t} />)}</datalist>

            {showsKind && (
              <div className="kind-pick" role="group" aria-label="種別">
                {(["plan", "actual"] as const).map((k) => (
                  <button key={k} type="button" className={kind === k ? "on" : ""} aria-pressed={kind === k} disabled={photoBusy} onClick={() => pickKind(k)}>{KIND_LABEL[k]}</button>
                ))}
                {!editing && kindChoice === null && <span className="hint">自動で選択</span>}
              </div>
            )}
            <div className="entry-notes">
              {onActualSide && <p>元の予定はそのまま残ります{linkedActualCount > 0 ? `。この予定の実績は、もう${linkedActualCount}件あります` : ""}</p>}
              {isPlan && !onActualSide && linkedActualCount > 0 && <p>この予定に実績が{linkedActualCount}件あります</p>}
              {correction !== null && (
                <p>{correction === "actual" ? (isPlan ? "予定は残さず、この記録を実績にします" : "この記録を実績にします") : `この記録を予定にします${event?.planId ? "。元の予定との関連は外れます" : ""}`}
                  <button type="button" className="text-btn" onClick={() => setCorrection(null)}>やめる</button></p>
              )}
              {blocked && <p className="notice error" role="alert">{blocked}</p>}
              {copy && <p>「{copy.source.title}」の複製です。保存すると新しい記録になります</p>}
              {(planOfActual ?? template) && correction !== "plan" && <p>元の予定：{planLabel((planOfActual ?? template)!)}</p>}
              {event && occurrenceRule && <p>繰り返し予定「{occurrenceRule.title}」から作った{isPlan ? "予定" : "記録"}です</p>}
            </div>

            <div className="entry-rows entry-plain">
              <div className="when-row">
                <span className="entry-icon"><Icon name="clock" /></span>
                <div className="when-lines">
                  <div className="when-line">
                    <span className="when-dates">
                      <PickField type="date" value={form.startDate} onChange={onStartDate} ariaLabel="開始日">{formatFullDate(form.startDate, today)}</PickField>
                      <span className="when-end">〜<PickField type="date" value={form.allDay ? form.lastDate : form.endDate} ariaLabel="終了日" onChange={(v) => patch(form.allDay ? { lastDate: v } : { endDate: v, endDateTouched: true })}>
                        {(form.allDay ? form.lastDate : form.endDate) === form.startDate ? <span className="when-same">同じ日</span> : formatFullDate(form.allDay ? form.lastDate : form.endDate, today)}
                      </PickField></span>
                    </span>
                    <label className="when-allday">終日<input className="switch" type="checkbox" role="switch" checked={form.allDay} onChange={(e) => onToggleAllDay(e.target.checked)} aria-label="終日" /></label>
                  </div>
                  {holiday && <span className="holiday-tag">{holiday}</span>}
                  {!form.allDay ? (
                    <div className="when-line">
                      <span className="when-times">
                        <PickField type="time" value={form.startTime} onChange={onStartTime} ariaLabel="開始時刻">{form.startTime}</PickField>
                        <span>〜</span>
                        <PickField type="time" value={form.endTime} onChange={(v) => patch(withEndTime(form, v))} ariaLabel="終了時刻">{form.endTime}</PickField>
                        {isNextDay(form.startDate, form.endDate) && <span className="next-day">翌日</span>}
                      </span>
                      {minutes > 0 && <span className="when-length">{formatDuration(minutes)}</span>}
                    </div>
                  ) : allDayCount > 1 && <span className="when-length">{allDayCount}日間</span>}
                </div>
              </div>

              <DetailRows
                values={form}
                onChange={(p) => { if ("colorId" in p) setColorTouched(true); patch(p); }}
                events={events} settings={settings} today={today} start={start} plain
              />
              {showNagara && <NagaraChips
                key={side}
                icon="parallel"
                drafts={shownNagara}
                onChange={(next) => patch({ nagara: mergeClippedNagara(form.nagara, shownNagara, next) })}
                suggestions={nagaraList}
                fixed={nagaraList}
                eventStart={form.allDay ? joinLocal(form.startDate, "09:00") : start}
                eventEnd={form.allDay ? joinLocal(form.startDate, "10:00") : end}
              />}
              <label className="entry-row memo-row">
                <span className="entry-icon"><Icon name="memo" /></span>
                <AutoGrowTextarea className="entry-input memo-input" rows={1} maxHeight="45dvh" value={form.memo} placeholder="メモを追加" aria-label="メモ" onChange={(e) => patch({ memo: e.target.value })} />
              </label>
              {showPhotos && <div className="entry-row photo-row">
                <span className="entry-icon"><Icon name="image" /></span>
                <div className="entry-photo-body">
                  {form.photoIds.length < 10 && kind !== "plan" && <label className="photo-add">写真を追加<input type="file" accept="image/*" multiple disabled={photoBusy} aria-label="写真を追加（10枚まで）" onChange={(e) => { void addPhotos(e.target.files); e.target.value = ""; }} /></label>}
                  <EventPhotos ids={form.photoIds} drafts={photoDrafts} onRemove={(id) => patch({ photoIds: form.photoIds.filter((x) => x !== id) })} />
                  {photoBusy && <p className="hint">写真を準備しています…</p>}
                  {photoError && <p className="notice error" role="alert">{photoError}</p>}
                </div>
              </div>}
            </div>
            <button type="button" className="link-btn record-items-link" onClick={() => leave(onOpenRecordItems)}>記録する項目を変更</button>

            {isPlan && !onActualSide && currentSnapshot && (
              <div className="revisions" ref={revisionsRef}>
                <button type="button" className="fold-btn" onClick={() => setShowRevisions((v) => !v)} aria-expanded={showRevisions}>
                  変更履歴({revisions.length})<Icon name={showRevisions ? "chevron-up" : "chevron-down"} size={18} />
                </button>
                {showRevisions && (revisions.length === 0 ? <p className="hint">変更の履歴はまだありません</p> : (
                  <ul className="revision-list">
                    {revisions.map((r) => {
                      const diffs = diffSnapshots(r.snapshot, currentSnapshot);
                      return (
                        <li key={r.id}>
                          <span className="rev-time">{formatShortDate(datePart(toLocal(new Date(r.changedAt))))} {timePart(toLocal(new Date(r.changedAt)))} に変更</span>
                          <span className="rev-diff">変更前：{r.snapshot.title} {r.snapshot.allDay ? "終日" : `${r.snapshot.start.slice(5, 16).replace("T", " ")}〜${r.snapshot.end.slice(5, 16).replace("T", " ")}`}</span>
                          {diffs.length === 0 ? <span className="rev-diff">現在と同じ内容です</span> : diffs.map((d) => <span className="rev-diff" key={d.field}>・{d.label}：{d.before} → {d.after}</span>)}
                        </li>
                      );
                    })}
                  </ul>
                ))}
              </div>
            )}
          </div>

          {!editing && template === null && copy === null && (
            <div className="session-pane" hidden={tab !== "session"}>
              <SessionForm
                session={null} range={range} labelSuggestions={sessionLabelList} now={now} defaultOngoing={sessionOngoing}
                onDirtyChange={setSessionDirty} onSave={onSaveSession} onDelete={onDeleteSession}
              />
            </div>
          )}
        </div>

        {tab === "event" && <div className="full-foot">
          {/* 開いた直後の「タイトルを入力してください」は出さない（保存ボタンが押せないことで分かる） */}
          {error && form.title.trim() !== "" && <p className="notice error" role="alert">{error}</p>}
          {saveError && <p className="notice error" role="alert">{saveError}</p>}
          <div className={`full-actions${adding ? "" : " split"}`}>
            {!adding && <button type="button" className="secondary-btn danger-text" onClick={() => setDialog({ type: "delete" })} disabled={busy}>削除</button>}
            <button type="button" className="primary-btn" onClick={handleSave} disabled={!!error || busy || photoBusy}>{planSource ? "実績を追加" : "保存"}</button>
          </div>
        </div>}

        {dialog?.type === "discard" && <ConfirmDialog title={dialog.title} actionLabel={dialog.action} dismissLabel="戻る" disabled={busy} onAction={dialog.run} onDismiss={() => setDialog(null)} />}
        {dialog?.type === "copy" && event && <CopyDialog event={event} today={today} onDismiss={() => setDialog(null)} onCopy={(date) => guardChanges(() => onCopy(event, date), "破棄して複製")} />}
        {dialog?.type === "delete" && event && (
          <ConfirmDialog title={`「${event.title}」を削除しますか？`} actionLabel="削除" disabled={busy} onAction={() => void runSave(() => onDelete(event.id), "削除できませんでした")} onDismiss={() => setDialog(null)}>
            <p className="hint">{deleted.length > 0 && <>この記録の{deleted.join("と")}も消えます。<br /></>}元に戻せません。</p>
          </ConfirmDialog>
        )}
        {dialog?.type === "cancel" && event && (
          <ConfirmDialog title="この予定を中止にしますか？" actionLabel="中止にする" dismissLabel="戻る" disabled={busy} onAction={() => void runSave(() => onCancelPlan(event, cancelReason), "中止にできませんでした")} onDismiss={() => setDialog(null)}>
            <input className="popup-input" maxLength={TEXT_MAX.memo} type="text" placeholder="理由（任意）" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} aria-label="中止の理由" />
            {(mainChanged || actualChanged) && <p className="hint">保存していない変更は破棄されます。</p>}
          </ConfirmDialog>
        )}
        {dialog?.type === "scope" && <div className="scope-overlay">
          <div className="scope-choice" role="dialog" aria-modal="true" aria-label="繰り返し予定の変更範囲">
            <p className="scope-title">繰り返し予定の変更をどこまで反映しますか？</p>
            <button type="button" className="secondary-btn" disabled={busy} onClick={() => void runSave(() => onSave(dialog.next, shownNagara, "single", photoDrafts, null))}>この予定だけ</button>
            <button type="button" className="primary-btn" disabled={busy || followingBlockedReason !== null} onClick={() => void runSave(() => onSave(dialog.next, shownNagara, "following", photoDrafts, null))}>この日以降</button>
            <p className="hint">{followingBlockedReason ?? "この予定と、今日以降の未編集の予定を同じ内容にします。"}</p>
            <button type="button" className="text-btn" disabled={busy} data-dismiss onClick={() => setDialog(null)}>キャンセル</button>
          </div>
        </div>}
      </div>
    </div>
  );
}
