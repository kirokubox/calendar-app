import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import AutoGrowTextarea from "./AutoGrowTextarea";
import { persistMessage } from "./platform";
import { backupFileName, buildBackup, summarizeBackup, validateBackup, type BackupSummary } from "./backup";
import { APP_VERSION, COLOR_HEX, COLOR_IDS } from "./constants";
import ParentSettings from "./ParentSettings";
import SubcategorySettings from "./SubcategorySettings";
import NagaraLabelSettings from "./NagaraLabelSettings";
import { nagaraLabelNames, type NagaraLabelChange } from "./nagaraLabelLogic";
import type { SubcategoryChange } from "./subcategoryLogic";
import { parentNamesOf } from "./parentLogic";
import { colorDisplayName } from "./colors";
import { dateKeyOf, isDateKey, parseDateKey, timePart, toLocal, weekdayName } from "./dateUtils";
import AiMarkdownSettings from "./AiMarkdownSettings";
import IcsExportSettings from "./IcsExportSettings";
import GoogleImportSettings from "./GoogleImportSettings";
import { Icon } from "./Icon";
import { buildPhotoZip, readPhotoZip } from "./photoBackup";
import { withThumbs } from "./photos";
import { getAllPhotos, storagePersisted } from "./storage";
import LastItemsSettings from "./LastItemsSettings";
import MarkerSettings from "./MarkerSettings";
import RecurrenceSettings from "./RecurrenceSettings";
import WorkdaySettings from "./WorkdaySettings";
import { workWeekdaysOf } from "./workdayLogic";
import type { ActiveSleep, BackupFile, CalendarEvent, Marker, Nagara, ParentCategory, PlanRevision, RecurrenceRule, Settings, StartView, StoredPhoto } from "./types";
import { TEXT_MAX } from "./textLimits";
import PlaceKindSettings from "./PlaceKindSettings";
import { placeKindsOf } from "./placeLogic";
import { RECORD_ITEMS, recordItemsOf, recordItemsSummary, savedRecordItems, type RecordItemKey } from "./recordItems";

interface Props {
  settings: Settings;
  /** 開いたときに最初に出す画面（入力シートの「記録する項目」から来たときは items。v1.16.0） */
  initialScreen?: "home" | "items";
  events: CalendarEvent[];
  nagara: Nagara[];
  revisions: PlanRevision[];
  recurrences: RecurrenceRule[];
  markers: Marker[];
  activeSleep: ActiveSleep | null;
  ruleMessage: string;
  onBack: () => void;
  onSaveSettings: (settings: Settings) => Promise<void>;
  /** マーカーの名前を変える（v1.9.0） */
  onRenameMarker: (from: string, to: string, includePast: boolean) => Promise<void>;
  /** 場所の種類の名前を変える（v2.0.0） */
  onRenamePlaceKind: (from: string, to: string) => Promise<void>;
  /** 細分類の名前を変える・まとめる・消す（v2.3.0。記録の書き換えと設定を一緒に保存） */
  onChangeSubcategory: (change: SubcategoryChange) => Promise<void>;
  /** 同時行動の名前を変える・まとめる・消す（v2.6.0） */
  onChangeNagaraLabel: (change: NagaraLabelChange) => Promise<void>;
  onAddRule: () => void;
  onEditRule: (rule: RecurrenceRule) => void;
  onToggleRule: (rule: RecurrenceRule) => Promise<void>;
  onDeleteRecurrence: (rule: RecurrenceRule, deleteFuture: boolean) => Promise<void>;
  onRestore: (backup: BackupFile, sourceVersion: 1 | 2, photos?: StoredPhoto[]) => Promise<void>;
  onImportGoogle: (create: CalendarEvent[], update: CalendarEvent[]) => Promise<void>;
}

/** 画面に見せる日付（10月12日（月）。今年以外は年を付ける）。保存値・ファイルの中身には使わない */
function displayDate(key: string): string {
  if (!isDateKey(key)) return key;
  const d = parseDateKey(key);
  const year = d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}年`;
  return `${year}${d.getMonth() + 1}月${d.getDate()}日（${weekdayName(d.getDay())}）`;
}

/** バックアップを保存した日時（ISO文字列）を、端末の時刻で見せる */
function displayDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const local = toLocal(d);
  return `${displayDate(local.slice(0, 10))} ${timePart(local)}`;
}

// .ics の読み取り（ical.js）は大きいので、取り込みの画面を開いたときだけ読む（v1.8.0）
const IcsImportSettings = lazy(() => import("./IcsImportSettings"));

type SettingScreen = "home" | "items" | "places" | "nagara" | "start" | "week" | "plan" | "labels" | "parents" | "subcats" | "bedtime" | "work" | "last" | "markers" | "recurrence" | "ai" | "ics" | "icsImport" | "google" | "backup" | "about";
const SCREEN_TITLE: Record<SettingScreen, string> = {
  home: "設定", items: "記録する項目", places: "場所の種類", nagara: "同時行動", start: "起動時の表示", week: "週の始まり", plan: "予定だけモード",
  labels: "カテゴリ（色ごとの名前）", parents: "大分類", subcats: "細分類", bedtime: "就寝予定の時刻", work: "仕事と休み",
  last: "前回からの日数", markers: "マーカー", recurrence: "繰り返し", ai: "AI用の書き出し", ics: "ほかのカレンダーへ書き出し",
  icsImport: "ほかのカレンダーから取り込み", google: "従来形式の取り込み", backup: "バックアップ", about: "このアプリについて",
};

/** 設定の一覧に出す「仕事と休み」の今の値（例：月〜金、月火木金、予定で決める） */
function workSummary(s: Settings): string {
  if (s.workByPlan === true) return "予定で決める";
  const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => workWeekdaysOf(s).includes(d));
  if (days.length === 0) return "なし";
  const label = (d: number) => "日月火水木金土"[d];
  const order = [1, 2, 3, 4, 5, 6, 0];
  const consecutive = days.every((d, i) => i === 0 || order.indexOf(d) === order.indexOf(days[i - 1]) + 1);
  return consecutive && days.length >= 3 ? `${label(days[0])}〜${label(days[days.length - 1])}` : days.map(label).join("");
}

function SettingRow({ label, value, onClick }: { label: string; value?: string; onClick: () => void }) {
  return <button type="button" className="setting-row" onClick={onClick}><span className="setting-row-name">{label}</span>{value && <span className="setting-row-value">{value}</span>}<Icon name="chevron-right" size={18} /></button>;
}

/** オン・オフはその場で切り替える（一般アプリの設定と同じ。開かない。v1.2.0） */
function SwitchRow({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="setting-row switch-row">
      <span className="setting-row-name">{label}</span>
      <input type="checkbox" role="switch" className="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** 記録する項目の1行：名前・説明・スイッチ（v1.16.0） */
function ItemSwitchRow({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="setting-row switch-row item-switch-row">
      <span className="item-switch-text"><span className="setting-row-name">{label}</span><span className="item-switch-hint">{hint}</span></span>
      <input type="checkbox" role="switch" className="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** 選ぶものの一覧（押すとすぐ反映。選んでいるものに印。v1.2.0。前はブラウザ標準の選択欄） */
function ChoiceList<T extends string | number>({ options, value, disabled, onPick }: { options: Array<{ value: T; label: string }>; value: T; disabled?: boolean; onPick: (v: T) => void }) {
  return (
    <div className="settings-menu choice-list" role="radiogroup">
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} className="setting-row" disabled={disabled} onClick={() => onPick(o.value)}>
          <span className="setting-row-name">{o.label}</span>
          {o.value === value && <span className="choice-check" aria-hidden="true">✓</span>}
        </button>
      ))}
    </div>
  );
}

export default function SettingsView({
  settings, initialScreen = "home", events, nagara, revisions, recurrences, markers, activeSleep, ruleMessage, onBack, onSaveSettings, onRenameMarker, onRenamePlaceKind, onChangeSubcategory, onChangeNagaraLabel, onAddRule, onEditRule, onToggleRule, onDeleteRecurrence, onRestore, onImportGoogle,
}: Props) {
  const [labels, setLabels] = useState<Record<string, string>>({ ...settings.colorLabels });
  const [labelMessage, setLabelMessage] = useState("");
  const [weekMessage, setWeekMessage] = useState("");
  const [startMessage, setStartMessage] = useState("");
  const [planOnlyMessage, setPlanOnlyMessage] = useState("");
  const [weekdayBedtime, setWeekdayBedtime] = useState(settings.weekdayBedtime ?? "");
  const [holidayBedtime, setHolidayBedtime] = useState(settings.holidayBedtime ?? "");
  const [bedtimeMessage, setBedtimeMessage] = useState("");
  const [pending, setPending] = useState<{ backup: BackupFile; summary: BackupSummary; fileName: string; sourceVersion: 1 | 2; photos: StoredPhoto[] } | null>(null);
  const [restoreError, setRestoreError] = useState("");
  const [restoreMessage, setRestoreMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // 記録を消えにくくする設定の結果（v1.8.0）。undefined＝まだ読んでいない
  const [persisted, setPersisted] = useState<boolean | null | undefined>(undefined);
  /** 復元のたびに増やし、「前回の一覧」の編集中の内容を読み直す */
  const [restoreCount, setRestoreCount] = useState(0);
  const [screen, setScreen] = useState<SettingScreen>(initialScreen);
  // 中の画面は上から開き、一覧へ戻ると元の位置に戻る（v2.2.0。`00_共通/25` 2-2 動きの決まり①）
  const bodyRef = useRef<HTMLDivElement>(null);
  const homeScroll = useRef(0);
  const prevScreen = useRef<SettingScreen>(initialScreen);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || prevScreen.current === screen) return;
    el.scrollTop = screen === "home" ? homeScroll.current : 0;
    prevScreen.current = screen;
  }, [screen]);
  const [itemsMessage, setItemsMessage] = useState("");
  const items = recordItemsOf(settings);
  const toggleItem = (key: RecordItemKey, on: boolean) => {
    setBusy(true);
    void onSaveSettings({ ...settings, recordItems: { ...savedRecordItems(settings), [key]: on } })
      .then(() => setItemsMessage(""))
      .catch((err) => setItemsMessage(err instanceof Error ? err.message : "保存できませんでした"))
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    if (screen !== "backup") return;
    let alive = true;
    void storagePersisted().then((v) => { if (alive) setPersisted(v); });
    return () => { alive = false; };
  }, [screen]);
  const fileRef = useRef<HTMLInputElement>(null);

  const rows: Array<{ key: string; name: string }> = [
    { key: "default", name: "色なし" },
    ...COLOR_IDS.map((id) => ({ key: id, name: colorDisplayName(id) })),
  ];

  const saveLabels = async () => {
    setBusy(true);
    try {
      const trimmed: Record<string, string> = {};
      for (const [k, v] of Object.entries(labels)) trimmed[k] = v.trim();
      await onSaveSettings({ ...settings, colorLabels: trimmed });
      setLabels(trimmed);
      setLabelMessage("保存しました");
    } catch (e) {
      setLabelMessage(e instanceof Error ? e.message : "保存できませんでした");
    }
    setBusy(false);
  };



  const changeWeekStart = async (day: number) => {
    setBusy(true);
    try {
      await onSaveSettings({ ...settings, weekStartDay: day });
      setWeekMessage(`週の始まりを${weekdayName(day)}曜日にしました。週の表示と振り返りの週は${weekdayName(day)}曜日から数えます。`);
    } catch (e) {
      setWeekMessage(e instanceof Error ? e.message : "保存できませんでした");
    }
    setBusy(false);
  };

  const changeStartView = async (view: StartView) => {
    setBusy(true);
    try {
      await onSaveSettings({ ...settings, startView: view });
      setStartMessage("保存しました（次に開いたときから）");
    } catch (e) {
      setStartMessage(e instanceof Error ? e.message : "保存できませんでした");
    }
    setBusy(false);
  };

  const saveBedtimes = async () => {
    setBusy(true);
    try {
      await onSaveSettings({
        ...settings,
        weekdayBedtime: weekdayBedtime || null,
        holidayBedtime: holidayBedtime || null,
      });
      setBedtimeMessage("保存しました");
    } catch (e) {
      setBedtimeMessage(e instanceof Error ? e.message : "保存できませんでした");
    }
    setBusy(false);
  };

  const exportJson = () => {
    const now = new Date();
    const backup = buildBackup(events, settings, now.toISOString(), { nagara, revisions, recurrences, markers });
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = backupFileName(dateKeyOf(now));
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportZip = async () => {
    setBusy(true);
    try {
      const now = new Date();
      const blob = await buildPhotoZip(events, settings, { nagara, revisions, recurrences, markers }, await getAllPhotos(), now);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `calendar-backup-${dateKeyOf(now)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setRestoreError(e instanceof Error ? e.message : "写真つきで保存できませんでした"); }
    setBusy(false);
  };

  const onFile = async (file: File | undefined) => {
    setRestoreError("");
    setRestoreMessage("");
    setPending(null);
    if (!file) return;
    let parsed: unknown;
    let photos: StoredPhoto[] = [];
    try {
      if (file.name.toLowerCase().endsWith(".zip")) {
        const zip = await readPhotoZip(file);
        parsed = zip.backup;
        photos = await withThumbs(zip.photos);
      } else parsed = JSON.parse(await file.text());
    } catch {
      setRestoreError("ファイルを読み込めませんでした（壊れているか、バックアップのファイルではありません）");
      return;
    }
    const result = validateBackup(parsed);
    if (!result.ok) {
      setRestoreError(`このファイルは復元できません：${result.reason}`);
      return;
    }
    setPending({ backup: result.backup, summary: summarizeBackup(result.backup), fileName: file.name, sourceVersion: result.sourceVersion, photos });
  };

  const confirmRestore = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await onRestore(pending.backup, pending.sourceVersion, pending.photos);
      setLabels({ ...pending.backup.settings.colorLabels });
      const restoredSettings = pending.sourceVersion === 2 ? pending.backup.settings : settings;
      setWeekdayBedtime(restoredSettings.weekdayBedtime ?? "");
      setHolidayBedtime(restoredSettings.holidayBedtime ?? "");
      setRestoreCount((n) => n + 1);
      setRestoreMessage(`${pending.summary.count}件を読み込みました`);
      setPending(null);
    } catch (e) {
      setRestoreError(e instanceof Error ? e.message : "読み込めませんでした");
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
  };

  const cancelRestore = () => {
    setPending(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <div className="settings">
      <header className="topbar">
        <div className="topbar-row">
          <button type="button" className="icon-btn" aria-label="戻る" onClick={screen === "home" || (initialScreen !== "home" && screen === initialScreen) ? onBack : () => setScreen("home")}><Icon name="chevron-left" size={24} /></button>
          <h1 className="settings-title">{SCREEN_TITLE[screen]}</h1>
        </div>
      </header>

      <div className="settings-body" ref={bodyRef} onScroll={(e) => { if (screen === "home") homeScroll.current = e.currentTarget.scrollTop; }}>
        {screen === "home" && <>
          {/* 節は「何について決めるか」で分ける。変えると何が変わるかは節の下の1行で伝える（v2.6.0。設定の共通ルール 2026-12-12） */}
          <section className="settings-menu"><h2>期間</h2>
            <SettingRow label="週の始まり" value={`${weekdayName(settings.weekStartDay)}曜日`} onClick={() => setScreen("week")} />
            <p className="settings-foot">1週間の始まりです。週の表示と振り返りの週の期間がこれで決まります。</p>
          </section>
          <section className="settings-menu"><h2>仕事と睡眠</h2>
            <SettingRow label="仕事と休み" value={workSummary(settings)} onClick={() => setScreen("work")} />
            <SettingRow label="就寝予定の時刻" value={`仕事前 ${settings.weekdayBedtime ?? "未設定"}・休日前 ${settings.holidayBedtime ?? "未設定"}`} onClick={() => setScreen("bedtime")} />
            <p className="settings-foot">仕事の日と寝る時刻です。「就寝まで」のお知らせと、振り返りの仕事・通勤の数え方に使います。</p>
          </section>
          <section className="settings-menu"><h2>記録</h2>
            <SettingRow label="記録する項目" value={recordItemsSummary(items)} onClick={() => setScreen("items")} />
            <SettingRow label="カテゴリ（色ごとの名前）" onClick={() => setScreen("labels")} />
            <SettingRow label="大分類" value={`${parentNamesOf(settings).length}つ`} onClick={() => setScreen("parents")} />
            {items.subcategory && <SettingRow label="細分類" onClick={() => setScreen("subcats")} />}
            {items.places && <SettingRow label="場所の種類" value={`${placeKindsOf(settings).length}種類`} onClick={() => setScreen("places")} />}
            {items.nagara && <SettingRow label="同時行動" value={`${nagaraLabelNames(settings, nagara, recurrences).length}つ`} onClick={() => setScreen("nagara")} />}
            {items.markers && <SettingRow label="マーカー" onClick={() => setScreen("markers")} />}
            <SettingRow label="前回からの日数の項目" onClick={() => setScreen("last")} />
          </section>
          <section className="settings-menu"><h2>入力</h2>
            <SettingRow label="繰り返し" onClick={() => setScreen("recurrence")} />
          </section>
          <section className="settings-menu"><h2>表示</h2>
            <SettingRow label="起動時の表示" value={{ day: "日", week: "週", month: "月" }[settings.startView]} onClick={() => setScreen("start")} />
            <SwitchRow label="予定だけモード" checked={settings.planOnly === true} disabled={busy} onChange={(checked) => {
              setBusy(true);
              void onSaveSettings({ ...settings, planOnly: checked }).then(() => setPlanOnlyMessage("")).catch((err) => setPlanOnlyMessage(err instanceof Error ? err.message : "保存できませんでした")).finally(() => setBusy(false));
            }} />
            <p className="settings-foot">オンにすると実績・同時行動・マーカーの入力を隠し、振り返りは予定で数えます。</p>
            {planOnlyMessage && <p className="settings-foot" role="alert">{planOnlyMessage}</p>}
          </section>
          <section className="settings-menu"><h2>データ</h2>
            <SettingRow label="バックアップ" onClick={() => setScreen("backup")} />
            <SettingRow label="AI用の書き出し" onClick={() => setScreen("ai")} />
            <SettingRow label="ほかのカレンダーへ書き出し" onClick={() => setScreen("ics")} />
            <SettingRow label="ほかのカレンダーから取り込み" onClick={() => setScreen("icsImport")} />
            <SettingRow label="従来形式の取り込み" onClick={() => setScreen("google")} />
          </section>
          <section className="settings-menu"><h2>このアプリについて</h2><SettingRow label="バージョン" value={APP_VERSION} onClick={() => setScreen("about")} /></section>
        </>}
        {screen === "labels" && <section>
          <p className="hint">色ごとにカテゴリの名前を付けられます。名前を空にすると「他の色」に入ります。</p>
          <ul className="label-list">
            {rows.map((r) => (
              <li key={r.key}>
                <i className="dot" style={{ background: COLOR_HEX[r.key] }} />
                <span className="label-name">{r.name}</span>
                <AutoGrowTextarea
                  singleLine
                  className="label-input"
                  value={labels[r.key] ?? ""}
                  placeholder="（カテゴリの名前を入れる）"
                  maxLength={TEXT_MAX.short}
                  onChange={(e) => { setLabels({ ...labels, [r.key]: e.target.value }); setLabelMessage(""); }}
                  aria-label={`${r.name}のカテゴリの名前`}
                />
              </li>
            ))}
          </ul>
          <div className="inline-actions">
            <button type="button" className="primary-btn" onClick={saveLabels} disabled={busy}>カテゴリを保存</button>
            {labelMessage && <span className="hint">{labelMessage}</span>}
          </div>
        </section>}

        {screen === "parents" && <ParentSettings settings={settings} onSaveSettings={onSaveSettings} />}
        {screen === "subcats" && <SubcategorySettings settings={settings} events={events} recurrences={recurrences} onSaveSettings={onSaveSettings} onChange={onChangeSubcategory} />}

        {screen === "items" && <section>
          <p className="hint">タイトル・時刻・カテゴリ・メモはいつも記録します。オンにした項目は入力シートに並び、振り返りにも節が出ます。オフにしても、これまでの記録は消えません。</p>
          <div className="settings-menu">
            {RECORD_ITEMS.map(({ key, label, hint }) => {
              const planOnlyOff = settings.planOnly === true && (key === "subcategory" || key === "nagara" || key === "markers");
              return <ItemSwitchRow key={key} label={label} hint={planOnlyOff ? "予定だけモードでは使いません" : hint} checked={items[key]} disabled={busy || planOnlyOff} onChange={(on) => toggleItem(key, on)} />;
            })}
          </div>
          {itemsMessage && <p className="settings-foot" role="alert">{itemsMessage}</p>}
        </section>}

        {screen === "places" && <PlaceKindSettings settings={settings} events={events} nagara={nagara} recurrences={recurrences} onSaveSettings={onSaveSettings} onRenameKind={onRenamePlaceKind} />}

        {screen === "nagara" && <NagaraLabelSettings settings={settings} nagara={nagara} recurrences={recurrences} onSaveSettings={onSaveSettings} onChange={onChangeNagaraLabel} />}

        {screen === "week" && <section>
          <ChoiceList options={Array.from({ length: 7 }, (_, i) => ({ value: i, label: `${weekdayName(i)}曜日` }))} value={settings.weekStartDay} disabled={busy} onPick={(d) => void changeWeekStart(d)} />
          {weekMessage && <p className="settings-foot" role="status">{weekMessage}</p>}
        </section>}

        {screen === "start" && <section>
          <ChoiceList<StartView> options={[{ value: "day", label: "日" }, { value: "week", label: "週" }, { value: "month", label: "月" }]} value={settings.startView} disabled={busy} onPick={(v) => void changeStartView(v)} />
          <p className="settings-foot">次に開いたときから、この表示で始まります。</p>
          {startMessage && <p className="settings-foot" role="status">{startMessage}</p>}
        </section>}

        {screen === "bedtime" && <section>
          <p className="hint">明日が休み（「仕事と休み」の設定）なら休日前の時刻を使います。0:00〜4:59は前の日の夜の続きです。</p>
          <div className="bedtime-settings">
            <label><span>仕事前</span><input type="time" value={weekdayBedtime} onChange={(e) => { setWeekdayBedtime(e.target.value); setBedtimeMessage(""); }} /></label>
            <label><span>休日前</span><input type="time" value={holidayBedtime} onChange={(e) => { setHolidayBedtime(e.target.value); setBedtimeMessage(""); }} /></label>
          </div>
          <div className="inline-actions">
            <button type="button" className="primary-btn" onClick={saveBedtimes} disabled={busy}>就寝予定を保存</button>
            <button type="button" className="text-btn small" onClick={() => { setWeekdayBedtime(""); setHolidayBedtime(""); setBedtimeMessage(""); }} disabled={busy}>クリア</button>
            {bedtimeMessage && <span className="hint">{bedtimeMessage}</span>}
          </div>
        </section>}

        {screen === "work" && <WorkdaySettings key={restoreCount} settings={settings} events={events} onSaveSettings={onSaveSettings} />}
        {screen === "last" && <LastItemsSettings key={restoreCount} settings={settings} onSaveSettings={onSaveSettings} />}

        {screen === "markers" && <MarkerSettings
          settings={settings}
          markers={markers}
          events={events}
          activeSleep={activeSleep}
          todayKey={dateKeyOf(new Date())}
          onSaveSettings={onSaveSettings}
          onRenameMarker={onRenameMarker}
        />}

        {screen === "recurrence" && <RecurrenceSettings
          recurrences={recurrences}
          message={ruleMessage}
          onAdd={onAddRule}
          onEdit={onEditRule}
          onToggle={onToggleRule}
          onDelete={onDeleteRecurrence}
        />}

        {screen === "ai" && <AiMarkdownSettings settings={settings} events={events} nagara={nagara} revisions={revisions} markers={markers} activeSleep={activeSleep} />}

        {screen === "ics" && <IcsExportSettings events={events} />}

        {screen === "icsImport" && <Suspense fallback={<p className="hint">読み込んでいます…</p>}><IcsImportSettings events={events} onImport={onImportGoogle} /></Suspense>}
        {screen === "google" && <GoogleImportSettings events={events} settings={settings} onSaveSettings={onSaveSettings} onImport={onImportGoogle} />}

        {screen === "backup" && <section>
          <p className="hint">現在 {events.length} 件の予定・実績、{nagara.length} 件の同時行動・場所、{markers.length} 件のマーカーがあります。</p>
          <div className="settings-menu">
            <button type="button" className="setting-row" onClick={exportJson}><span className="setting-row-name">バックアップを保存</span><span className="setting-row-value">写真なし</span></button>
            <button type="button" className="setting-row" onClick={() => void exportZip()} disabled={busy}><span className="setting-row-name">写真つきバックアップを保存</span></button>
            <label className="setting-row file-row">
              <span className="setting-row-name">バックアップから追加</span>
              <input ref={fileRef} type="file" accept="application/json,.json,application/zip,.zip" onChange={(e) => { void onFile(e.target.files?.[0]); }} />
            </label>
          </div>
          <p className="settings-foot">写真も残すときは写真つきバックアップを使います。</p>
          {/* v1.8.0：記録を消えにくくする設定の結果。iPhoneはホーム画面に追加しないと効かない */}
          {persisted !== undefined && <p className={`settings-foot ${persisted ? "" : "persist-warn"}`}>{persistMessage(persisted)}</p>}
          {restoreError && <p className="notice error" role="alert">{restoreError}</p>}
          {restoreMessage && <p className="notice ok">{restoreMessage}</p>}
          {pending && (
            <div className="preview">
              <p><strong>{pending.fileName}</strong></p>
              <p>
                {pending.summary.count}件
                {pending.summary.from && pending.summary.to ? `（${displayDate(pending.summary.from)}〜${displayDate(pending.summary.to)}）` : ""}
                ・保存した日時 {displayDateTime(pending.backup.exportedAt)}
              </p>
              <p className="hint">
                同じ予定・実績・同時行動・マーカーは上書きされ、それ以外は追加されます。カテゴリ・前回の一覧の設定は上書きされます
                {pending.sourceVersion === 1 ? "（古い形式のバックアップなので、週の始まり・大分類・前回の一覧は今の設定のままです）" : ""}。
              </p>
              <div className="inline-actions">
                <button type="button" className="primary-btn" onClick={confirmRestore} disabled={busy}>追加</button>
                <button type="button" className="secondary-btn" onClick={cancelRestore} disabled={busy}>キャンセル</button>
              </div>
            </div>
          )}
        </section>}

        {screen === "about" && <section>
          <ul className="about">
            <li>データはこの端末のブラウザ内にだけ保存されます。サーバーには送信されません。</li>
            <li>アクセス数を数えるため、Cloudflare Web Analytics を使っています。Cookieは使わず、入力したデータは送りません。</li>
            <li>ブラウザのデータ消去や端末の故障で失われることがあるため、定期的に「バックアップを保存」でバックアップしてください。</li>
            <li>バージョン {APP_VERSION}</li>
          </ul>
        </section>}
      </div>
    </div>
  );
}
