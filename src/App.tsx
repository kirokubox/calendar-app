import { useNavigation, useListState, restoredDisplay } from "./navigation";
import { nagaraLabelNames, type NagaraLabelChange } from "./nagaraLabelLogic";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isOffDay } from "./workdayLogic";
import { COLOR_KEYS, HOUR_HEIGHT, LANE_WIDTH, WEEK_HOUR_HEIGHT, defaultSettings } from "./constants";
import {
  addDays, addMinutes, addMonths, dateKeyOf, diffMinutes, formatDayLabel, formatMonthLabel, formatShortDate, formatWeekRangeLabel,
  joinLocal, startOfMonth, startOfWeek, timePart, toLocal, weekDayKeys, weekendClass,
} from "./dateUtils";
import { bedtimeSummary, nextPlanInfo } from "./bedtimeLogic";
import { copyRange } from "./entryDraft";
import { displayTitle, rangeForPlusButton, rangeFromTap, type Range } from "./eventLogic";
import { allDayEventsOn } from "./layout";
import { markerCandidates, markersForDay, migrateMarkerLabels, migrateMarkerPairs, renameMarkerLabel } from "./markerLogic";
import { eventDefaults } from "./migrate";
import {
  continueRange,
  applyCancel, applyUncancel, asksRecurrenceScope, buildRevision, isUnconfirmed, kindChangeBlockReason, layoutDayWithPlans, linkedPlanIds, revisionsOfPlan,
  shouldRecordRevision, unlinkActuals,
} from "./planLogic";
import {
  LARGE_GENERATION_THRESHOLD, generateMissing, newRuleDefaults, normalizeRule, reconcileRule, removableFutureOccurrences, ruleContentFromEvent,
  splitRuleFrom, withRemovedDate,
} from "./recurrence";
import { holidayName } from "./holidays";
import {
  buildNagaraSave, layoutSessions, nagaraIdsOfEvent, nagaraLabelMap, ongoingSessions, sessionLabelsOverlapping,
  sessionSegmentsForDay, type NagaraDraft,
} from "./nagaraLogic";
import {
  commitChanges, deleteMarker, deleteNagara, loadAll, newId, onConflict, putMarker, putNagara, requestPersistentStorage, restoreAll, saveActiveSleep, saveMarkersAndSettings, saveRecordsAndSettings, saveSettings, type Changes,
} from "./storage";
import EventModal, { type EditScope, type ModalTab } from "./EventModal";
import EventBlock, { eventStyle } from "./EventBlock";
import EventViewer from "./EventViewer";
import { Icon } from "./Icon";
import MarkerPins from "./MarkerPins";
import MarkerSheet from "./MarkerSheet";
import DayList from "./DayList";
import MonthView from "./MonthView";
import QuickPanel from "./QuickPanel";
import ReviewView from "./ReviewView";
import type { PeriodKind } from "./reviewLogic";
import { formatDuration } from "./reviewLogic";
import RunningBand from "./RunningBand";
import SearchView from "./SearchView";
import WelcomeCard from "./WelcomeCard";
import LegacyBanner, { LEGACY_MODE } from "./LegacyBanner";
import type { SearchQuery } from "./searchLogic";
import RuleModal from "./RuleModal";
import SessionModal from "./SessionModal";
import SettingsView from "./SettingsView";
import { buildSplit, type SplitDraft } from "./splitLogic";
import SplitView from "./SplitView";
import StaleDialog from "./StaleDialog";
import { ConflictError } from "./conflict";
import TabBar, { type TabId } from "./TabBar";
import WeekView from "./WeekView";
import { settingsOriginOf, tabAction, type AppView, type SettingsOrigin } from "./viewOrigin";
import { mergeById, settingsForRestore } from "./backup";
import { deriveRecordItems, recordItemsOf } from "./recordItems";
import { migratePlaceSettings, renamePlaceKind } from "./placeLogic";
import type { SubcategoryChange } from "./subcategoryLogic";
import { parentOf, sleepParentOf } from "./parentLogic";
import type { ActiveSleep, BackupFile, CalendarEvent, ColorId, Marker, Nagara, PlanRevision, RecurrenceRule, Settings, StartView, StoredPhoto } from "./types";

type ViewMode = StartView;
type ModalState =
  | { mode: "new"; range: Range; tab: ModalTab; template?: CalendarEvent; ongoing?: boolean; keepEnd?: boolean; copy?: { source: CalendarEvent; date: string } }
  | { mode: "edit"; event: CalendarEvent }
  | { mode: "view"; event: CalendarEvent }
  | { mode: "split"; event: CalendarEvent }
  | { mode: "session"; session: Nagara }
  | { mode: "marker"; marker: Marker }
  | { mode: "rule"; rule: RecurrenceRule }
  | null;

interface Toast {
  id: number;
  text: string;
  actions: Array<{ label: string; run: () => void }>;
}

const VIEW_MODES: ViewMode[] = ["day", "week", "month"];
const VIEW_LABEL: Record<ViewMode, string> = { day: "日", week: "週", month: "月" };
const VIEW_HOUR_HEIGHT: Record<ViewMode, number> = { day: HOUR_HEIGHT, week: WEEK_HOUR_HEIGHT, month: HOUR_HEIGHT };
const TOAST_MS = 9000;
const EMPTY_QUERY: SearchQuery = { text: "", field: "all", from: "", to: "", kind: "all" };

/** 睡眠の記録に使う色：大分類が睡眠の役割の色（無ければ色1。v2.2.0で名前を変えられるので役割で探す） */
function sleepColorId(settings: Settings): ColorId {
  const key = COLOR_KEYS.find((k) => parentOf(k, settings) === sleepParentOf(settings)) ?? "1";
  return key === "default" ? null : key;
}

export default function App() {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [nagara, setNagara] = useState<Nagara[]>([]);
  const [revisions, setRevisions] = useState<PlanRevision[]>([]);
  const [recurrences, setRecurrences] = useState<RecurrenceRule[]>([]);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [activeSleep, setActiveSleep] = useState<ActiveSleep | null>(null);
  const [settings, setSettings] = useState<Settings>(defaultSettings());
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [now, setNow] = useState(() => new Date());
  const initialMode = useRef(restoredDisplay("calendar.mode"));
  const [dayKey, setDayKey] = useListState("calendar.day", () => dateKeyOf(new Date()), dateKeyOf(now));
  const [viewMode, setViewMode] = useListState<ViewMode>("calendar.mode", "week");
  const [ruleMessage, setRuleMessage] = useState("");
  // 月表示の下の一覧と、そこから開いた日表示の戻り先（v2.9.0）
  const [dayListOpen, setDayListOpen] = useState(false);
  const [listOrigin, setListOrigin] = useState<string | null>(null);
  /** 振り返りの人から開いた検索か（戻ると振り返りへ） */
  const [searchFromReview, setSearchFromReview] = useState(false);
  /** 振り返りの期間は、初めて開いたときだけ見ていた日に合わせ、そのあとはタブを行き来しても保つ */
  const reviewStarted = useRef(false);
  const settingsOrigin = useRef<SettingsOrigin>("calendar");
  const [view, setView] = useState<AppView>("calendar");
  // 設定を開いたときに最初に出す画面（入力シートの「記録する項目」から開くとき。v1.16.0）
  const [settingsScreen, setSettingsScreen] = useState<"home" | "items">("home");
  const [reviewKind, setReviewKind] = useState<PeriodKind>("week");
  const [reviewAnchor, setReviewAnchor] = useState(() => dateKeyOf(new Date()));
  const [searchQuery, setSearchQuery] = useState<SearchQuery>(EMPTY_QUERY);
  const [modal, setModalRaw] = useState<ModalState>(null);
  // 旧URLの移行専用画面（v1.8.0）では、記録を見ること（閲覧）だけ開く。入力・編集の入口はここで止める
  const setModal = useCallback((m: ModalState) => {
    if (LEGACY_MODE && m !== null && m.mode !== "view") return;
    setModalRaw(m);
  }, []);
  const modalOpen = useRef(false);
  modalOpen.current = modal !== null;
  /** ほかの画面が先に保存していたので、保存をやめた */
  const [stale, setStale] = useState(false);
  useEffect(() => {
    onConflict(() => setStale(true));
    return () => onConflict(null);
  }, []);
  const [quickOpen, setQuickOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const recurrenceDone = useRef(false);
  /** 読み込み時に旧形式から補った（保存し直す）ルール */
  const migratedRuleIds = useRef<Set<string>>(new Set());
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const toastSeq = useRef(0);

  const nowLocal = toLocal(now);
  const todayKey = dateKeyOf(now);
  const weekStartDay = settings.weekStartDay;

  const load = async () => {
    const data = await loadAll();
    setEvents(data.events);
    setNagara(data.nagara);
    setRevisions(data.revisions);
    // 旧版のルールは既定値を補い、墓標（本人が消した日）を導出する
    const normalized = data.recurrences.map((r) => normalizeRule(r as unknown as Record<string, unknown>, data.events));
    migratedRuleIds.current = new Set(normalized.filter((n) => n.migrated).map((n) => n.rule.id));
    setRecurrences(normalized.map((n) => n.rule));
    setMarkers(data.markers);
    setActiveSleep(data.activeSleep);
    setSettings(data.settings);
    return data;
  };
  /**
   * 起動時の自動の保存が、同時に開いた別のタブと重なったとき：相手が済ませているので、読み直すだけにする。
   * 入力画面を開いていたら読み直さない（開いた時点の内容との照合が効かなくなるため）
   */
  const reloadAfterConflict = (e: unknown) => {
    if (!(e instanceof ConflictError)) return false;
    if (!modalOpen.current) void load().catch(() => undefined);
    return true;
  };

  useEffect(() => {
    requestPersistentStorage();
    load()
      .then(({ settings: st }) => {
        setViewMode(initialMode.current === "day" || initialMode.current === "week" || initialMode.current === "month" ? initialMode.current : st.startView);
        setLoaded(true);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "データを読み込めませんでした"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 起動時に、有効な繰り返しルールの足りない予定を終了日まで作る（1回だけ）。旧形式のルールはここで保存し直す
  useEffect(() => {
    if (!loaded || recurrenceDone.current) return;
    recurrenceDone.current = true;
    const gen = generateMissing(recurrences, events, nagara, dateKeyOf(new Date()), new Date().toISOString(), newId);
    const changedIds = new Set(gen.putRules.map((r) => r.id));
    const putRecurrences = [...gen.putRules, ...recurrences.filter((r) => !changedIds.has(r.id) && migratedRuleIds.current.has(r.id))];
    if (putRecurrences.length === 0 && gen.putEvents.length === 0) return;
    const changes: Changes = {
      putEvents: gen.putEvents, deleteEventIds: gen.deleteEventIds, putNagara: gen.putNagara, deleteNagaraIds: gen.deleteNagaraIds, putRecurrences,
    };
    commitChanges(changes, true).then(() => applyChanges(changes)).catch((e) => { if (!reloadAfterConflict(e)) recurrenceDone.current = false; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // 現在時刻（赤線・継続中の経過時間）を更新。画面に戻ったときも更新
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 30000);
    const onVisible = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // 開いたまま日付が変わったら、今日を見ていた場合だけ新しい今日へ移る（＋が前日の12:00で開かないように）
  const prevTodayRef = useRef(todayKey);
  useEffect(() => {
    const prev = prevTodayRef.current;
    if (prev === todayKey) return;
    prevTodayRef.current = todayKey;
    setDayKey((k) => (k === prev ? todayKey : k));
  }, [todayKey]);

  // 保存後の「取り消す・時刻を直す」は、しばらくしたら自動で消す
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast((t) => (t && t.id === toast.id ? null : t)), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const showToast = (text: string, actions: Toast["actions"] = []) => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, text, actions });
  };

  const weekKeys = useMemo(() => weekDayKeys(dayKey, weekStartDay), [dayKey, weekStartDay]);
  const isCurrent =
    viewMode === "day" ? dayKey === todayKey
    : viewMode === "week" ? startOfWeek(dayKey, weekStartDay) === startOfWeek(todayKey, weekStartDay)
    : dayKey === todayKey;

  /** 時間軸の初めの位置：今日を含むなら現在時刻付近、ほかは7:00付近 */
  const scrollToBase = () => {
    const el = scrollRef.current;
    if (!el || viewMode === "month") return;
    const today = dateKeyOf(new Date());
    const includesToday = viewMode === "day" ? dayKey === today : weekKeys.includes(today);
    const hourHeight = VIEW_HOUR_HEIGHT[viewMode];
    const n = new Date();
    el.scrollTop = includesToday ? Math.max(0, ((n.getHours() * 60 + n.getMinutes()) / 60) * hourHeight - el.clientHeight * 0.4) : 7 * hourHeight;
  };

  // 表示・日を変えたとき・読み込み完了時・設定から戻ったときに自動スクロール（今日を含む＝現在時刻付近、他＝7:00付近）
  useLayoutEffect(() => {
    if (loaded && view === "calendar") scrollToBase();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayKey, loaded, view, viewMode, weekKeys]);

  const linked = useMemo(() => linkedPlanIds(events), [events]);
  const dayLayout = useMemo(() => layoutDayWithPlans(events, dayKey, linked, nowLocal), [events, dayKey, linked, nowLocal]);
  const allDayEvents = useMemo(
    () => allDayEventsOn(events, dayKey).filter((event) => !(event.kind === "plan" && linked.has(event.id))),
    [events, dayKey, linked],
  );
  const sessionSegs = useMemo(() => layoutSessions(sessionSegmentsForDay(nagara, dayKey, nowLocal)), [nagara, dayKey, nowLocal]);
  const dayMarkers = useMemo(() => markersForDay(markers, dayKey), [markers, dayKey]);
  const labelsByEvent = useMemo(() => nagaraLabelMap(nagara), [nagara]);
  const running = useMemo(() => ongoingSessions(nagara), [nagara]);
  const markerLabels = useMemo(
    () => markerCandidates(settings.markerLabels ?? [], markers, 6, todayKey, settings.markerHidden ?? []),
    [settings.markerLabels, settings.markerHidden, markers, todayKey],
  );

  // 本人前提をなくす移行（v1.7.0・v1.9.0、K11）：マーカーの候補と区間がまだ決まっていない設定に1回だけ入れる。復元で無くなったときも同じ。
  // 候補（v1.7.0）を先に決めてから区間（v1.9.0。昔の名前の書き換えを含む）を決め、1回で保存する（2つを別々に保存すると互いに上書きするため）
  // 記録する項目（v1.16.0）も同じ1回の保存で決める：今あるデータで使っている項目だけオン（初めての人は全部オフ）
  useEffect(() => {
    if (!loaded || (settings.markerLabels !== undefined && settings.markerPairs !== undefined && settings.recordItems !== undefined && settings.placeKinds !== undefined)) return;
    // 場所の種類（v2.0.0）：前の名前の当て方どおりの対応を1回だけ入れる
    const withPlaces = migratePlaceSettings(settings, events, nagara);
    const withItems = withPlaces.recordItems === undefined ? { ...withPlaces, recordItems: deriveRecordItems(events, nagara, markers) } : withPlaces;
    if (withItems.markerLabels !== undefined && withItems.markerPairs !== undefined) {
      void saveSettings(withItems, true).then(() => setSettings(withItems)).catch((e) => { if (!reloadAfterConflict(e)) reportError(e); });
      return;
    }
    const withLabels = withItems.markerLabels === undefined ? migrateMarkerLabels(withItems, markers) : withItems;
    const pairs = migrateMarkerPairs(withLabels, markers, new Date().toISOString());
    const next = pairs ? pairs.settings : withLabels;
    const changed = pairs ? pairs.markers : [];
    void saveMarkersAndSettings(changed, next, true).then(() => {
      setSettings(next);
      if (changed.length > 0) setMarkers((prev) => mergeById(prev, changed));
    }).catch((e) => { if (!reloadAfterConflict(e)) reportError(e); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, settings, markers]);
  const recordItems = recordItemsOf(settings);
  // 日表示は今日を開いているとき、週表示は今日を含む週のとき（2026-11-21 本人「週表示でしか基本使ってない」）
  const showsToday = (viewMode === "day" && dayKey === todayKey) || (viewMode === "week" && weekKeys.includes(todayKey));
  const bedtimeInfo = useMemo(
    () => !settings.planOnly && showsToday ? bedtimeSummary(events, settings, todayKey, nowLocal) : null,
    [events, nowLocal, settings, showsToday, todayKey],
  );
  // 予定だけで使うときは就寝を使わないので、今日のうちの「次の予定まで」だけを出す（2026-11-23 本人「する」）
  const planOnlyNext = useMemo(
    () => settings.planOnly && showsToday ? nextPlanInfo(events, nowLocal, joinLocal(addDays(todayKey, 1), "00:00")) : null,
    [events, nowLocal, settings.planOnly, showsToday, todayKey],
  );
  const sessionLabels = useMemo(() => {
    const busy = new Set(running.map((n) => n.label));
    // 設定「同時行動」の一覧の順（v2.6.0）
    return nagaraLabelNames(settings, nagara, recurrences).filter((l) => !busy.has(l));
  }, [settings, nagara, recurrences, running]);

  const openNew = useCallback((range: Range, tab: ModalTab = "event", ongoing = false, keepEnd = false) => setModal({ mode: "new", range, tab, ongoing, keepEnd }), []);

  /** 実績・種別不明はまず閲覧モード、予定は従来どおり操作つきの編集シート */
  const openEvent = useCallback((e: CalendarEvent) => setModal(e.kind === "plan" && !LEGACY_MODE ? { mode: "edit", event: e } : { mode: "view", event: e }), [setModal]);

  // ＋ボタン：今日を見ているときにセッションへ切り替えたら、終了を入れない「継続中」から始める。
  // 今日の＋は終了＝押した時刻なので、開始を直しても終了は動かさない
  const onPlus = () => openNew(rangeForPlusButton(events, dayKey, toLocal(new Date())), "event", dayKey === todayKey, dayKey === todayKey);

  const minutesAt = (ev: React.MouseEvent<HTMLDivElement>, el: HTMLDivElement | null) => {
    const rect = el?.getBoundingClientRect();
    if (!rect) return null;
    return Math.max(0, Math.min(1439, ((ev.clientY - rect.top) / HOUR_HEIGHT) * 60));
  };

  const onAreaClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    const minutes = minutesAt(ev, areaRef.current);
    if (minutes !== null) openNew(rangeFromTap(dayKey, minutes));
  };

  /** レーンの空き部分をタップ：その時間でセッションの新規入力を開く */
  const onLaneClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    const minutes = minutesAt(ev, laneRef.current);
    if (minutes !== null) openNew(rangeFromTap(dayKey, minutes), "session");
  };

  /** 保存した変更を画面の状態へ反映する */
  const applyChanges = (c: Changes) => {
    const delE = new Set(c.deleteEventIds ?? []);
    const putE = c.putEvents ?? [];
    const putEIds = new Set(putE.map((p) => p.id));
    setEvents((prev) => [...prev.filter((e) => !delE.has(e.id) && !putEIds.has(e.id)), ...putE]);
    const delN = new Set(c.deleteNagaraIds ?? []);
    const putN = c.putNagara ?? [];
    if (delN.size > 0 || putN.length > 0) setNagara((prev) => [...prev.filter((n) => !delN.has(n.id) && !putN.some((p) => p.id === n.id)), ...putN]);
    const delR = new Set(c.deleteRevisionIds ?? []);
    const putR = c.putRevisions ?? [];
    if (delR.size > 0 || putR.length > 0) setRevisions((prev) => [...prev.filter((r) => !delR.has(r.id) && !putR.some((p) => p.id === r.id)), ...putR]);
    const putC = c.putRecurrences ?? [];
    const delC = new Set(c.deleteRecurrenceIds ?? []);
    if (putC.length > 0 || delC.size > 0) setRecurrences((prev) => [...prev.filter((r) => !delC.has(r.id) && !putC.some((p) => p.id === r.id)), ...putC]);
  };

  const commit = async (c: Changes) => {
    await commitChanges(c);
    applyChanges(c);
  };

  const handleSave = async (event: CalendarEvent, drafts: NagaraDraft[], scope: EditScope, photos: StoredPhoto[], basePlanId: string | null) => {
    const stamp = new Date().toISOString();
    const { put, deleteIds } = buildNagaraSave(event.id, drafts, nagara, stamp, newId);
    const before = events.find((e) => e.id === event.id);
    // 写真が消える変更・集計が崩れる変更は、画面で防いでいても保存の前で止める
    const blocked = before ? kindChangeBlockReason(before, event.kind, events.filter((e) => e.planId === before.id).length) : null;
    if (blocked) throw new Error(blocked);
    const putPhotos = photos.filter((p) => event.photoIds?.includes(p.id)).map((p) => ({ ...p, eventId: event.id }));
    const deletePhotoIds = (before?.photoIds ?? []).filter((id) => !event.photoIds?.includes(id));
    // 予定の内容が変わったら、変更前の状態を履歴に残す
    const putRevisions = before && shouldRecordRevision(before, event) ? [buildRevision(before, stamp, newId)] : [];
    const rule = scope === "following" && before && asksRecurrenceScope(before, event.kind) ? recurrences.find((r) => r.id === event.recurrenceId) : undefined;
    if (rule && event.recurrenceDate) {
      // この日以降：ルールを分割し、押した予定はルールに沿った予定として保存する
      const content = ruleContentFromEvent(event, drafts.filter((d) => d.start === null).map((d) => d.label));
      const split = splitRuleFrom(rule, event.recurrenceDate, content, event, events, nagara, dateKeyOf(new Date()), stamp, newId);
      const saved: CalendarEvent = { ...event, recurrenceId: split.ruleId, createdAt: stamp, updatedAt: stamp };
      await commit({
        putEvents: [...split.putEvents, saved], deleteEventIds: split.deleteEventIds,
        putNagara: [...split.putNagara, ...put], deleteNagaraIds: [...split.deleteNagaraIds, ...deleteIds],
        putRevisions, putRecurrences: split.putRules, putPhotos, deletePhotoIds,
      });
      setModal(null);
      return;
    }
    await commit({ putEvents: [event], putNagara: put, deleteNagaraIds: deleteIds, putRevisions, putPhotos, deletePhotoIds, basePlanIds: basePlanId ? [basePlanId] : [] });
    setModal(null);
  };

  /** イベント削除：付随するながら・変更履歴も削除し、この予定を指していた実績の planId を外す */
  const handleDelete = async (id: string) => {
    const stamp = new Date().toISOString();
    const target = events.find((e) => e.id === id);
    const rule = target?.recurrenceId ? recurrences.find((r) => r.id === target.recurrenceId) : undefined;
    await commit({
      // 繰り返しの予定を手で消した日は墓標にして、作り直さない
      putRecurrences: rule && target?.recurrenceDate ? [withRemovedDate(rule, target.recurrenceDate)] : [],
      deleteEventIds: [id],
      deletePhotoIds: target?.photoIds ?? [],
      deleteNagaraIds: nagaraIdsOfEvent(nagara, id),
      deleteRevisionIds: revisions.filter((r) => r.planId === id).map((r) => r.id),
      putEvents: unlinkActuals(events, id, stamp),
    });
    setModal(null);
  };

  /** 分割：全区間と同時行動を1回で書く。失敗したら何も変わらない */
  const handleSplit = async (event: CalendarEvent, draft: SplitDraft) => {
    const current = events.find((e) => e.id === event.id);
    if (!current || current.updatedAt !== event.updatedAt) throw new Error("開いたあとに記録が変わりました。閉じて、もう一度開いてください");
    const changes = buildSplit(current, draft, nagara, new Date().toISOString(), newId);
    await commit(changes);
    setModal(null);
    showToast(`${changes.putEvents.length}件に分割しました`);
  };

  /** 複製：選んだ日の新しい入力を開く。保存するまで記録は作らない */
  const openCopy = (source: CalendarEvent, date: string) => setModal({ mode: "new", range: copyRange(source, date), tab: "event", copy: { source, date } });

  /** キャンセル・取り消し：変更前の状態を履歴に残す */
  const handleCancelPlan = async (plan: CalendarEvent, reason: string) => {
    const stamp = new Date().toISOString();
    await commit({ putEvents: [applyCancel(plan, reason, stamp)], putRevisions: [buildRevision(plan, stamp, newId)] });
    setModal(null);
  };

  const handleUncancelPlan = async (plan: CalendarEvent) => {
    const stamp = new Date().toISOString();
    await commit({ putEvents: [applyUncancel(plan, stamp)], putRevisions: [buildRevision(plan, stamp, newId)] });
    setModal(null);
  };

  /** 繰り返しルールの保存（追加・編集・再開）。今日以降の未保護の予定へ反映し、終了日まで作る */
  const handleSaveRule = async (rule: RecurrenceRule) => {
    const c = reconcileRule(rule, events, nagara, dateKeyOf(new Date()), new Date().toISOString(), newId);
    if (c.created > LARGE_GENERATION_THRESHOLD && !window.confirm(`${c.created}件の予定を作ります。よろしいですか？`)) return;
    await commit({ putRecurrences: c.putRules, putEvents: c.putEvents, deleteEventIds: c.deleteEventIds, putNagara: c.putNagara, deleteNagaraIds: c.deleteNagaraIds });
    setRuleMessage(`保存しました（新しく${c.created}件、更新${c.putEvents.length - c.created}件、削除${c.deleteEventIds.length}件）`);
    setModal(null);
  };

  /** 停止・再開。停止は新規生成だけを止め、すでに作った予定は残す */
  const handleToggleRule = async (rule: RecurrenceRule) => {
    if (rule.active) {
      await commit({ putRecurrences: [{ ...rule, active: false }] });
      setRuleMessage("停止しました（作成済みの予定はそのままです）");
      return;
    }
    await handleSaveRule({ ...rule, active: true });
  };

  const handleDeleteRecurrence = async (rule: RecurrenceRule, deleteFuture: boolean) => {
    const deleteEventIds = deleteFuture ? removableFutureOccurrences(rule.id, events, dateKeyOf(new Date())) : [];
    const ids = new Set(deleteEventIds);
    await commit({ deleteRecurrenceIds: [rule.id], deleteEventIds, deleteNagaraIds: nagara.filter((n) => n.eventId !== null && ids.has(n.eventId)).map((n) => n.id) });
    setRuleMessage(deleteFuture ? "ルールと未来の未編集予定を削除しました" : "ルールだけ削除しました");
  };

  /** Googleカレンダーの取り込み：新規・更新を1トランザクションでまとめて保存する */
  const handleImportGoogle = async (create: CalendarEvent[], update: CalendarEvent[]) => {
    await commit({ putEvents: [...create, ...update] });
  };

  const storeSession = async (n: Nagara) => {
    await putNagara(n);
    setNagara((prev) => [...prev.filter((x) => x.id !== n.id), n]);
  };

  const removeSession = async (id: string) => {
    await deleteNagara(id);
    setNagara((prev) => prev.filter((n) => n.id !== id));
  };

  const handleSaveSession = async (n: Nagara) => {
    await storeSession(n);
    setModal(null);
  };

  const handleDeleteSession = async (id: string) => {
    await removeSession(id);
    setModal(null);
  };

  const reportError = (e: unknown) => showToast(e instanceof Error ? `保存できませんでした：${e.message}` : "保存できませんでした");

  /** ながらを始める：終了を入れない「継続中」のセッションを、いまの時刻で作る */
  const startSession = async (label: string) => {
    setQuickOpen(false);
    const stamp = new Date().toISOString();
    const n: Nagara = { id: newId(), label, type: "nagara", eventId: null, start: toLocal(new Date()), end: null, createdAt: stamp, updatedAt: stamp };
    try {
      await storeSession(n);
      showToast(`「${label}」を ${timePart(n.start as string)} から記録中`, [
        { label: "取り消す", run: () => { void removeSession(n.id).catch(reportError); setToast(null); } },
        { label: "時刻を修正", run: () => { setModal({ mode: "session", session: n }); setToast(null); } },
      ]);
    } catch (e) {
      reportError(e);
    }
  };

  /** 今で終了：継続中のセッションに、いまの時刻を終了として入れる（あとから直せる） */
  const endSession = async (n: Nagara) => {
    const current = toLocal(new Date());
    const start = n.start as string;
    const ended: Nagara = { ...n, end: current > start ? current : addMinutes(start, 1), updatedAt: new Date().toISOString() };
    try {
      await storeSession(ended);
      showToast(`「${n.label}」を ${timePart(ended.end as string)} で終了`, [
        { label: "取り消す", run: () => { void storeSession(n).catch(reportError); setToast(null); } },
        { label: "時刻を修正", run: () => { setModal({ mode: "session", session: ended }); setToast(null); } },
      ]);
    } catch (e) {
      reportError(e);
    }
  };

  const storeMarker = async (m: Marker) => {
    await putMarker(m);
    setMarkers((prev) => [...prev.filter((x) => x.id !== m.id), m]);
  };

  /** マーカーの名前を変える（v1.9.0。管理画面から）。過去のマーカーも変えるときは、マーカーと設定を1回で書く */
  const handleRenameMarker = async (from: string, to: string, includePast: boolean) => {
    const r = renameMarkerLabel(markers, settings, from, to, includePast, new Date().toISOString());
    await saveMarkersAndSettings(r.markers, r.settings);
    setSettings(r.settings);
    if (r.markers.length > 0) setMarkers((prev) => mergeById(prev, r.markers));
  };

  const removeMarker = async (id: string) => {
    await deleteMarker(id);
    setMarkers((prev) => prev.filter((m) => m.id !== id));
  };

  /** マーカー：入力シートを開かず、いまの時刻でそのまま保存する */
  const addMarker = async (label: string) => {
    setQuickOpen(false);
    const stamp = new Date().toISOString();
    const m: Marker = { id: newId(), label, at: toLocal(new Date()), createdAt: stamp, updatedAt: stamp };
    try {
      await storeMarker(m);
      showToast(`「${label}」${timePart(m.at)} を記録`, [
        { label: "取り消す", run: () => { void removeMarker(m.id).catch(reportError); setToast(null); } },
        { label: "時刻を修正", run: () => { setModal({ mode: "marker", marker: m }); setToast(null); } },
      ]);
    } catch (e) {
      reportError(e);
    }
  };

  const changeSleep = async (sleep: ActiveSleep | null) => {
    await saveActiveSleep(sleep);
    setActiveSleep(sleep);
  };

  /** 就寝・仮眠：記録中の睡眠を始める（起床を押すまで、イベントはまだ作らない） */
  const startSleep = async (nap: boolean) => {
    setQuickOpen(false);
    const sleep: ActiveSleep = { start: toLocal(new Date()), nap };
    try {
      await changeSleep(sleep);
      showToast(`${nap ? "仮眠" : "就寝"} ${timePart(sleep.start)} を記録`, [
        { label: "取り消す", run: () => { void changeSleep(null).catch(reportError); setToast(null); } },
      ]);
    } catch (e) {
      reportError(e);
    }
  };

  /** 起床：就寝からいままでを、睡眠（仮眠）の実績イベントとして塗る */
  const wake = async () => {
    setQuickOpen(false);
    const sleep = activeSleep;
    if (!sleep) return;
    const current = toLocal(new Date());
    const stamp = new Date().toISOString();
    const title = sleep.nap ? "仮眠" : "睡眠";
    const event: CalendarEvent = {
      ...eventDefaults(),
      id: newId(), title, start: sleep.start, end: current > sleep.start ? current : addMinutes(sleep.start, 1), allDay: false,
      colorId: sleepColorId(settings), kind: "actual", subcategory: title, createdAt: stamp, updatedAt: stamp,
    };
    try {
      // 記録と「記録中」の終わりを1回で書く。別のタブで先に起床していたら、睡眠を二重に作らない
      await commit({ putEvents: [event], endSleep: true });
      setActiveSleep(null);
      showToast(`${title} ${timePart(event.start)}–${timePart(event.end)} を記録`, [
        { label: "開く", run: () => { setModal({ mode: "view", event }); setToast(null); } },
      ]);
    } catch (e) {
      reportError(e);
    }
  };

  const cancelSleep = () => {
    if (!activeSleep) return;
    if (!window.confirm(`記録中の${activeSleep.nap ? "仮眠" : "睡眠"}を取り消しますか？\n（${activeSleep.start.replace("T", " ")} から。睡眠の記録は作られません）`)) return;
    void changeSleep(null).catch(reportError);
  };

  const handleSaveMarker = async (m: Marker) => {
    await storeMarker(m);
    setModal(null);
  };

  const handleDeleteMarker = async (id: string) => {
    await removeMarker(id);
    setModal(null);
  };

  const handleSaveSettings = async (next: Settings) => {
    await saveSettings(next);
    setSettings(next);
  };

  // 場所の種類の名前を変える（v2.0.0）：これまでの記録の種類も一緒に書き換える
  const handleRenamePlaceKind = async (from: string, to: string) => {
    const r = renamePlaceKind(settings, events, nagara, recurrences, from, to, new Date().toISOString());
    await saveRecordsAndSettings({ events: r.events, nagara: r.nagara, recurrences: r.rules }, r.settings);
    setSettings(r.settings);
    if (r.events.length > 0) setEvents((prev) => mergeById(prev, r.events));
    if (r.nagara.length > 0) setNagara((prev) => mergeById(prev, r.nagara));
    if (r.rules.length > 0) setRecurrences((prev) => mergeById(prev, r.rules));
  };

  // 細分類の名前を変える・まとめる・消す（v2.3.0）：これまでの記録の細分類も一緒に書き換える
  // 同時行動の名前を変える・まとめる・消す（v2.6.0）：これまでの記録も一緒に書き換える
  const handleChangeNagaraLabel = async (c: NagaraLabelChange) => {
    await saveRecordsAndSettings({ events: [], nagara: c.nagara, recurrences: c.rules, deleteNagaraIds: c.deleteNagaraIds }, c.settings);
    setSettings(c.settings);
    const gone = new Set(c.deleteNagaraIds);
    if (c.nagara.length > 0 || gone.size > 0) setNagara((prev) => mergeById(prev.filter((n) => !gone.has(n.id)), c.nagara));
    if (c.rules.length > 0) setRecurrences((prev) => mergeById(prev, c.rules));
  };

  const handleChangeSubcategory = async (c: SubcategoryChange) => {
    await saveRecordsAndSettings({ events: c.events, nagara: [], recurrences: c.rules }, c.settings);
    setSettings(c.settings);
    if (c.events.length > 0) setEvents((prev) => mergeById(prev, c.events));
    if (c.rules.length > 0) setRecurrences((prev) => mergeById(prev, c.rules));
  };

  const handleRestore = async (backup: BackupFile, sourceVersion: 1 | 2, photos: StoredPhoto[] = []) => {
    const nextSettings = settingsForRestore(backup, sourceVersion, settings);
    await restoreAll({
      events: backup.events, nagara: backup.nagara, revisions: backup.revisions, recurrences: backup.recurrences, markers: backup.markers, settings: nextSettings, photos,
    });
    setEvents((prev) => mergeById(prev, backup.events));
    setNagara((prev) => mergeById(prev, backup.nagara));
    setRevisions((prev) => mergeById(prev, backup.revisions));
    setRecurrences((prev) => mergeById(prev, backup.recurrences));
    setMarkers((prev) => mergeById(prev, backup.markers));
    setSettings(nextSettings);
  };

  const step = (dir: 1 | -1) => {
    setDayKey(
      viewMode === "day" ? addDays(dayKey, dir)
      : viewMode === "week" ? addDays(dayKey, 7 * dir)
      : addMonths(dayKey, dir),
    );
  };

  const onTouchStart = (ev: React.TouchEvent) => {
    const t = ev.touches[0];
    if (t) touchStart.current = { x: t.clientX, y: t.clientY };
  };

  const onTouchEnd = (ev: React.TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    const t = ev.changedTouches[0];
    if (!start || !t || modal !== null || quickOpen) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    step(dx < 0 ? 1 : -1);
  };

  // 端末の「戻る」：振り返り・検索はカレンダーへ、月の一覧から開いた日表示は元の月と一覧へ
  const backToMonthList = () => {
    if (listOrigin === null) return;
    setDayKey(listOrigin);
    setListOrigin(null);
    setViewMode("month");
    setDayListOpen(true);
  };
  const reselect = useNavigation(
    view,
    view === "review" || view === "search" ? () => setView("calendar") : view === "calendar" && viewMode === "day" && listOrigin !== null ? backToMonthList : null,
    "calendar",
  );
  const openDay = (key: string) => {
    setListOrigin(null);
    setDayKey(key);
    setViewMode("day");
  };
  const changeViewMode = (m: ViewMode) => {
    if (m === viewMode) return;
    // 一覧から開いた日表示で「月」を押したら、一覧を開いたまま（見ていた日で）戻る
    setDayListOpen(m === "month" && listOrigin !== null);
    setListOrigin(null);
    setViewMode(m);
  };
  const openReview = () => {
    if (!reviewStarted.current) setReviewAnchor(dayKey);
    reviewStarted.current = true;
    setView("review");
  };
  /** 設定を開く。どこから開いても、戻ると開く直前の画面へ（検索なら、その先の振り返りへの戻りも残る） */
  const openSettings = () => {
    settingsOrigin.current = settingsOriginOf(view, settingsOrigin.current);
    setView("settings");
  };
  const selectTab = (id: TabId) => {
    // 指ではダイアログの背景が受け止める。キーボードや読み上げで裏のタブを押したときのため
    const action = tabAction(id, view, document.querySelector('[role="dialog"],[role="alertdialog"]') !== null);
    if (action === "none") return;
    if (action === "reselect") {
      if (id === "review") {
        // 内訳を何段開いていても1回で一覧へ。一覧なら先頭へ
        if (!document.querySelector("[data-page-back]")) reselect();
        for (let i = 0; i < 4 && document.querySelector("[data-page-back]"); i++) flushSync(reselect);
      }
      else if (id === "search") document.querySelector(".settings-body")?.scrollTo({ top: 0, behavior: "smooth" });
      else if (viewMode === "month") setDayListOpen(false);
      else scrollToBase();
      return;
    }
    setSearchFromReview(false);
    if (id === "review") openReview();
    else setView(id);
  };

  if (loadError) {
    return (
      <div className="app">
        <p className="notice error">データを読み込めませんでした：{loadError}</p>
      </div>
    );
  }

  const closeModal = () => setModal(null);
  const openRecordItems = () => { setModal(null); setSettingsScreen("items"); openSettings(); };
  let modalEl: React.ReactNode = null;
  if (modal?.mode === "view") {
    // 閲覧中に内容が変わっても、いまの記録を出す
    const e = events.find((x) => x.id === modal.event.id) ?? modal.event;
    const plan = e.planId ? events.find((x) => x.id === e.planId) ?? null : null;
    const sameplan = e.planId ? events.filter((x) => x.planId === e.planId) : [];
    const attached = labelsByEvent.get(e.id) ?? [];
    modalEl = (
      <EventViewer
        key={`view-${e.id}`}
        event={e}
        plan={plan}
        siblings={plan ? { count: sameplan.length, minutes: sameplan.reduce((sum, x) => sum + (x.allDay ? 0 : diffMinutes(x.start, x.end)), 0) } : null}
        nagaraLabels={attached}
        sessionLabels={e.allDay ? [] : sessionLabelsOverlapping(nagara, e.start, e.end, nowLocal).filter((l) => !attached.includes(l))}
        settings={settings}
        readOnly={LEGACY_MODE}
        today={todayKey}
        onEdit={() => setModal({ mode: "edit", event: e })}
        onCopy={(date) => openCopy(e, date)}
        onSplit={() => setModal({ mode: "split", event: e })}
        onContinuePlan={() => {
          if (plan) setModal({ mode: "new", range: continueRange(sameplan, plan, toLocal(new Date())), tab: "event", template: plan, keepEnd: true });
        }}
        onClose={closeModal}
      />
    );
  } else if (modal?.mode === "marker") {
    modalEl = (
      <MarkerSheet
        key={`marker-${modal.marker.id}`}
        marker={modal.marker}
        markers={markers}
        candidates={markerLabels}
        onSave={handleSaveMarker}
        onDelete={handleDeleteMarker}
        onClose={closeModal}
      />
    );
  } else if (modal?.mode === "split") {
    modalEl = (
      <SplitView
        key={`split-${modal.event.id}`}
        event={modal.event}
        events={events}
        nagara={nagara}
        settings={settings}
        today={todayKey}
        onSplit={handleSplit}
        onClose={() => setModal({ mode: "view", event: modal.event })}
      />
    );
  } else if (modal?.mode === "session") {
    modalEl = (
      <SessionModal
        key={modal.session.id}
        session={modal.session}
        nagara={nagara}
        now={nowLocal}
        onSave={handleSaveSession}
        onDelete={handleDeleteSession}
        onClose={closeModal}
      />
    );
  } else if (modal?.mode === "rule") {
    modalEl = (
      <RuleModal
        key={`rule-${modal.rule.id}`}
        rule={modal.rule}
        events={events}
        nagara={nagara}
        settings={settings}
        now={nowLocal}
        onSave={handleSaveRule}
        onDelete={async (rule, deleteFuture) => { await handleDeleteRecurrence(rule, deleteFuture); setModal(null); }}
        onOpenRecordItems={openRecordItems}
        onClose={closeModal}
      />
    );
  } else if (modal) {
    const target = modal.mode === "edit" ? modal.event : null;
    const fresh = modal.mode === "new" ? modal : null;
    modalEl = (
      <EventModal
        key={target ? target.id : fresh?.copy ? `copy-${fresh.copy.source.id}-${fresh.copy.date}` : `new-${fresh?.range.start}-${fresh?.template?.id ?? ""}`}
        event={target}
        range={fresh?.range ?? null}
        initialTab={fresh?.tab ?? "event"}
        sessionOngoing={fresh?.ongoing ?? false}
        keepEnd={fresh?.keepEnd ?? false}
        template={fresh?.template ?? null}
        copy={fresh?.copy ?? null}
        revisions={target ? revisionsOfPlan(revisions, target.id) : []}
        linkedActualCount={target ? events.filter((e) => e.planId === target.id).length : 0}
        planOfActual={target?.planId ? events.find((e) => e.id === target.planId) ?? null : null}
        occurrenceRule={target?.recurrenceId ? recurrences.find((r) => r.id === target.recurrenceId) ?? null : null}
        events={events}
        nagara={nagara}
        settings={settings}
        now={nowLocal}
        onSave={handleSave}
        onDelete={handleDelete}
        onCancelPlan={handleCancelPlan}
        onUncancelPlan={handleUncancelPlan}
        onCopy={openCopy}
        onSaveSession={handleSaveSession}
        onDeleteSession={handleDeleteSession}
        onOpenRecordItems={openRecordItems}
        onClose={closeModal}
      />
    );
  }

  modalEl = <>{modalEl}{stale && <StaleDialog onDismiss={() => setStale(false)} />}</>;
  const toastEl = toast && (
    <div className="toast" role="status">
      <span className="toast-text">{toast.text}</span>
      {toast.actions.map((a) => <button key={a.label} type="button" className="toast-btn" onClick={a.run}>{a.label}</button>)}
      <button type="button" className="toast-btn close" aria-label="閉じる" onClick={() => setToast(null)}><Icon name="x" size={18} /></button>
    </div>
  );

  const tabBar = !LEGACY_MODE && view !== "settings" && <TabBar current={view} onSelect={selectTab} />;

  if (view === "review") {
    return (
      <div className="app">
        <ReviewView
          events={events}
          nagara={nagara}
          markers={markers}
          activeSleep={activeSleep}
          settings={settings}
          nowLocal={nowLocal}
          kind={reviewKind}
          anchor={reviewAnchor}
          onChange={(k, a) => { setReviewKind(k); setReviewAnchor(a); }}
          onOpenEvent={openEvent}
          onSaveSettings={handleSaveSettings}
          onOpenPerson={(name) => {
            setSearchFromReview(true);
            setSearchQuery({ text: name, field: "people", from: "", to: "", kind: settings.planOnly ? "plan" : "actual" });
            setView("search");
          }}
        />
        {tabBar}
        {modalEl}
        {toastEl}
      </div>
    );
  }

  if (view === "search") {
    return (
      <div className="app">
        <SearchView
          events={events}
          nagara={nagara}
          markers={markers}
          settings={settings}
          nowLocal={nowLocal}
          query={searchQuery}
          onQuery={setSearchQuery}
          onBack={searchFromReview ? () => { setSearchFromReview(false); setView("review"); } : null}
          onEditLastItems={() => {
            openSettings();
            // 設定画面の描画後に「前回の一覧」の節まで送る
            window.setTimeout(() => document.getElementById("last-items")?.scrollIntoView({ block: "start" }), 0);
          }}
          onOpenEvent={openEvent}
          onOpenSession={(n) => setModal({ mode: "session", session: n })}
          onOpenMarker={(m) => setModal({ mode: "marker", marker: m })}
        />
        {tabBar}
        {modalEl}
        {toastEl}
      </div>
    );
  }

  if (view === "settings") {
    return (
      <div className="app">
        <SettingsView
          settings={settings}
          events={events}
          nagara={nagara}
          revisions={revisions}
          recurrences={recurrences}
          markers={markers}
          activeSleep={activeSleep}
          ruleMessage={ruleMessage}
          initialScreen={settingsScreen}
          onBack={() => { setRuleMessage(""); setSettingsScreen("home"); setView(settingsOrigin.current); settingsOrigin.current = "calendar"; }}
          onSaveSettings={handleSaveSettings}
          onRenameMarker={handleRenameMarker}
          onRenamePlaceKind={handleRenamePlaceKind}
          onChangeSubcategory={handleChangeSubcategory}
          onChangeNagaraLabel={handleChangeNagaraLabel}
          onAddRule={() => { setRuleMessage(""); setModal({ mode: "rule", rule: newRuleDefaults(newId(), dateKeyOf(new Date())) }); }}
          onEditRule={(rule) => { setRuleMessage(""); setModal({ mode: "rule", rule }); }}
          onToggleRule={handleToggleRule}
          onDeleteRecurrence={handleDeleteRecurrence}
          onRestore={handleRestore}
          onImportGoogle={handleImportGoogle}
        />
        {modalEl}
        {toastEl}
      </div>
    );
  }

  const nowMin = now.getHours() * 60 + now.getMinutes();
  const dayHoliday = viewMode === "day" ? holidayName(dayKey) : null;
  // 週はスマホ幅で終わりの日付が切れるので、始まりの日だけを出す（全体は title に残す）
  const fullRangeLabel =
    viewMode === "week" ? formatWeekRangeLabel(dayKey, weekStartDay)
    : null;
  const headLabel =
    viewMode === "day" ? formatDayLabel(dayKey)
    : viewMode === "week" ? `${formatShortDate(startOfWeek(dayKey, weekStartDay))}〜`
    : formatMonthLabel(dayKey);
  const stepName = VIEW_LABEL[viewMode];
  const multiDay = viewMode === "week";

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-row">
          <button type="button" className="icon-btn" aria-label={`前の${stepName}`} onClick={() => step(-1)}><Icon name="chevron-left" /></button>
          <label className="date-jump" title="日付を選ぶ">
            <span title={fullRangeLabel ?? undefined} className={`date-label ${multiDay ? "small" : ""} ${viewMode === "day" ? weekendClass(dayKey) : ""} ${dayHoliday ? "holiday" : ""}`}>{headLabel}{dayHoliday && <small className="date-holiday">{dayHoliday}</small>}</span>
            <input
              type="date"
              value={dayKey}
              aria-label="日付ジャンプ"
              onChange={(e) => { if (e.target.value) setDayKey(e.target.value); }}
            />
          </label>
          <button type="button" className="icon-btn" aria-label={`次の${stepName}`} onClick={() => step(1)}><Icon name="chevron-right" /></button>
          <span className="spacer" />
          <button type="button" className="text-btn" onClick={() => setDayKey(todayKey)} disabled={isCurrent}>今日</button>
          {!LEGACY_MODE && <button type="button" className="icon-btn" aria-label="設定" onClick={openSettings}><Icon name="settings" /></button>}
        </div>
        <div className="view-switch">
          <div className="segmented" role="group" aria-label="表示の切り替え">
            {VIEW_MODES.map((m) => (
              <button key={m} type="button" className={viewMode === m ? "on" : ""} aria-pressed={viewMode === m} onClick={() => changeViewMode(m)}>
                {VIEW_LABEL[m]}
              </button>
            ))}
          </div>
        </div>
      </header>

      {LEGACY_MODE && <LegacyBanner events={events} settings={settings} extras={{ nagara, revisions, recurrences, markers }} />}

      {!settings.planOnly && !LEGACY_MODE && <RunningBand
        sessions={running}
        sleep={activeSleep}
        nowLocal={nowLocal}
        onOpenSession={(n) => setModal({ mode: "session", session: n })}
        onEndSession={(n) => void endSession(n)}
        onWake={() => void wake()}
        onCancelSleep={cancelSleep}
      />}

      {bedtimeInfo && (
        <div className="bedtime-summary">
          今日・{bedtimeInfo.passed ? <>就寝予定を過ぎています{!settings.planOnly && running.length > 0 && <span className="bedtime-running">・{running.slice(0, 2).map((n) => n.label).join("・")}{running.length > 2 ? ` ほか${running.length - 2}件` : ""} 記録中</span>}</> : bedtimeInfo.nextPlan ? bedtimeInfo.nextPlan.ongoing ? <>{bedtimeInfo.nextPlan.title} あと{formatDuration(bedtimeInfo.nextPlan.remainingMinutes)}</> : <>次の予定まで あと{formatDuration(bedtimeInfo.nextPlan.remainingMinutes)}（{bedtimeInfo.nextPlan.title}）</> : <>就寝まで あと{formatDuration(bedtimeInfo.remainingMinutes)}</>}
        </div>
      )}
      {planOnlyNext && (
        <div className="bedtime-summary">
          今日・{planOnlyNext.ongoing ? <>{planOnlyNext.title} あと{formatDuration(planOnlyNext.remainingMinutes)}</> : <>次の予定まで あと{formatDuration(planOnlyNext.remainingMinutes)}（{planOnlyNext.title}）</>}
        </div>
      )}

      {loaded && !LEGACY_MODE && events.length === 0 && nagara.length === 0 && markers.length === 0 && (
        <WelcomeCard
          onAdd={onPlus}
          onOpenReview={openReview}
          onOpenSettings={openSettings}
          planOnly={settings.planOnly === true}
        />
      )}

      <div className="calendar-swipe-area" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {viewMode === "day" && allDayEvents.length > 0 && (
        <div className="allday">
          <span className="allday-label">終日</span>
          <div className="allday-list">
            {allDayEvents.map((e) => (
              <button key={e.id} type="button" className={`allday-chip ${e.kind === "plan" ? "plan" : ""}`} style={eventStyle(e)} onClick={() => openEvent(e)}>
                {displayTitle(e)}
              </button>
            ))}
          </div>
        </div>
      )}

      {viewMode === "day" && (
        <div className="scroll" ref={scrollRef}>
          <div className="timeline" style={{ height: HOUR_HEIGHT * 24 }}>
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="hour-label" style={{ top: h * HOUR_HEIGHT }}>{h}:00</span>
            ))}
            <div
              className="events-area"
              ref={areaRef}
              onClick={onAreaClick}
              style={{ backgroundSize: `100% ${HOUR_HEIGHT}px`, right: recordItems.nagara ? LANE_WIDTH : 0 }}
            >
              {dayLayout.back.map(({ seg, variant, covered }) => (
                <EventBlock
                  key={`${seg.event.id}-${dayKey}`}
                  seg={{ ...seg, col: 0, cols: 1 }}
                  dayKey={dayKey}
                  variant={variant}
                  covered={covered}
                  nagaraLabels={[]}
                  onOpen={() => openEvent(seg.event)}
                />
              ))}
              {dayLayout.front.map((seg) => (
                <EventBlock
                  key={`${seg.event.id}-${dayKey}-${seg.startMin}-${seg.endMin}`}
                  seg={seg}
                  dayKey={dayKey}
                  unconfirmed={isUnconfirmed(seg.event, linked, nowLocal)}
                  nagaraLabels={labelsByEvent.get(seg.event.id) ?? []}
                  onOpen={() => openEvent(seg.event)}
                />
              ))}
              {recordItems.markers && <MarkerPins items={dayMarkers} hourHeight={HOUR_HEIGHT} mode="full" onOpen={(m) => setModal({ mode: "marker", marker: m })} />}
              {dayKey === todayKey && <div className="now-line" style={{ top: (nowMin / 60) * HOUR_HEIGHT }}><i /></div>}
            </div>
            {recordItems.nagara && <div
              className="lane"
              ref={laneRef}
              onClick={onLaneClick}
              aria-label="同時行動セッションのレーン"
              style={{ width: LANE_WIDTH, backgroundSize: `100% ${HOUR_HEIGHT}px` }}
            >
              {sessionSegs.map((s) => {
                const n = s.nagara;
                const top = (s.startMin / 60) * HOUR_HEIGHT;
                const height = Math.max(((s.endMin - s.startMin) / 60) * HOUR_HEIGHT - 1, 14);
                return (
                  <button
                    key={`${n.id}-${dayKey}`}
                    type="button"
                    className={`session ${n.type} ${n.end === null ? "ongoing" : ""}`}
                    style={{ top, height, left: `${(s.col / s.cols) * 100}%`, width: `calc(${100 / s.cols}% - 1px)` }}
                    title={`${n.type === "place" ? "場所" : "同時行動"}：${n.label}`}
                    onClick={(ev) => { ev.stopPropagation(); setModal({ mode: "session", session: n }); }}
                  >
                    <span>{n.label}</span>
                  </button>
                );
              })}
            </div>}
          </div>
        </div>
      )}

      {multiDay && (
        <WeekView
          dayKeys={weekKeys}
          events={events}
          markers={recordItems.markers ? markers : []}
          labelsByEvent={labelsByEvent}
          linked={linked}
          nowLocal={nowLocal}
          todayKey={todayKey}
          nowMin={nowMin}
          scrollRef={scrollRef}
          onOpenEvent={openEvent}
          onOpenMarker={(m) => setModal({ mode: "marker", marker: m })}
          onCreate={(range) => openNew(range)}
          onOpenDay={openDay}
        />
      )}

      {viewMode === "month" && (
        <MonthView
          anchor={dayKey}
          weekStartDay={weekStartDay}
          events={events}
          linked={linked}
          todayKey={todayKey}
          listOpen={dayListOpen}
          planOnly={settings.planOnly === true}
          onSelect={(key) => { setDayListOpen(key !== dayKey || !dayListOpen); setDayKey(key); }}
        />
      )}
      </div>
      {viewMode === "month" && dayListOpen && (
        <DayList
          dayKey={dayKey}
          events={events}
          linked={linked}
          nowLocal={nowLocal}
          planOnly={settings.planOnly === true}
          onOpenEvent={openEvent}
          onOpenDay={() => { setListOrigin(dayKey); setViewMode("day"); }}
          onClose={() => setDayListOpen(false)}
        />
      )}
      {tabBar}

      {!settings.planOnly && !LEGACY_MODE && <button type="button" className="fab fab-quick" aria-label="いまの時刻で記録（マーカー・同時行動・睡眠）" aria-expanded={quickOpen} onClick={() => setQuickOpen((v) => !v)}><Icon name="diamond" size={18} /></button>}
      {!LEGACY_MODE && <button type="button" className="fab" aria-label="予定・実績を追加" onClick={onPlus}><Icon name="plus" size={28} /></button>}

      {quickOpen && !settings.planOnly && !LEGACY_MODE && (
        <QuickPanel
          markerCandidates={markerLabels}
          sessionCandidates={sessionLabels}
          showMarkers={recordItems.markers}
          showSessions={recordItems.nagara}
          sleep={activeSleep}
          onMarker={(label) => void addMarker(label)}
          onStartSession={(label) => void startSession(label)}
          onSleep={(nap) => void startSleep(nap)}
          onWake={() => void wake()}
          onClose={() => setQuickOpen(false)}
        />
      )}

      {modalEl}
      {toastEl}
    </div>
  );
}
