import { useMemo, useState } from "react";
import { addDays, formatShortDate } from "./dateUtils";
import { moveItem } from "./eventLogic";
import { Icon } from "./Icon";
import { markerNameRows, pairDisplayName, pairEndLabel, pairSummaries, SLEEP_END, sleepStarts, suggestPairs, type MarkerNameRow } from "./markerLogic";
import { formatDuration } from "./reviewLogic";
import { newId } from "./storage";
import { TEXT_MAX } from "./textLimits";
import type { ActiveSleep, CalendarEvent, Marker, MarkerPair, Settings } from "./types";
import { useBackdropClose } from "./useBackdropClose";

interface Props {
  settings: Settings;
  markers: Marker[];
  events: CalendarEvent[];
  activeSleep: ActiveSleep | null;
  todayKey: string;
  onSaveSettings: (settings: Settings) => Promise<void>;
  /** 名前を変える。includePast なら過去のマーカーも書き換える */
  onRenameMarker: (from: string, to: string, includePast: boolean) => Promise<void>;
}

/**
 * 設定の「マーカー」（v1.9.0、04 §11-5・§12-2）：名前（変える・まとめる・候補に出さない・振り返りに出す・候補の先頭の並び）と、
 * 自分で持つ区間（足す・名前・直す・消す）と、続けて打っている組の勧め。
 */
export default function MarkerSettings({ settings, markers, events, activeSleep, todayKey, onSaveSettings, onRenameMarker }: Props) {
  const [openName, setOpenName] = useState<MarkerNameRow | null>(null);
  const [openPair, setOpenPair] = useState<MarkerPair | null>(null);
  const [message, setMessage] = useState("");
  const names = useMemo(() => markerNameRows(markers, settings, todayKey), [markers, settings, todayKey]);
  const sleeps = useMemo(() => sleepStarts(events, settings, activeSleep), [events, settings, activeSleep]);
  const pairs = settings.markerPairs ?? [];
  const usualFrom = addDays(todayKey, -90);
  const tomorrow = addDays(todayKey, 1);
  const pairStats = useMemo(() => pairSummaries(markers, pairs, sleeps, usualFrom, tomorrow), [markers, pairs, sleeps, usualFrom, tomorrow]);
  const suggestions = useMemo(() => suggestPairs(markers, pairs, sleeps, todayKey), [markers, pairs, sleeps, todayKey]);
  const pinned = (settings.markerLabels ?? []).map((l) => l.trim()).filter((l) => l !== "");
  const hidden = settings.markerHidden ?? [];
  const reviewHidden = settings.markerReviewHidden ?? [];

  const save = async (next: Settings) => {
    setMessage("");
    try {
      await onSaveSettings(next);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "保存できませんでした");
    }
  };
  const movePinned = (label: string, delta: number) => {
    const i = pinned.indexOf(label);
    void save({ ...settings, markerLabels: moveItem(pinned, i, delta) });
  };
  const addPair = (start: string, end: string) => void save({ ...settings, markerPairs: [...pairs, { id: newId(), start, end, name: "" }] });

  const meta = (r: MarkerNameRow) => {
    const parts = [`90日で${r.count}回`];
    if (r.lastDate) parts.push(`最後 ${formatShortDate(r.lastDate)}`);
    if (hidden.includes(r.label)) parts.push("候補に出さない");
    if (reviewHidden.includes(r.label)) parts.push("振り返りに出さない");
    return parts.join("・");
  };

  return (
    <section className="marker-settings">
      <p className="hint">マーカーは、いまの時刻だけを打つ記録です。打った点から、時刻の傾向と、点と点の間（区間）を振り返りで読みます。</p>

      <h2>名前</h2>
      {names.length === 0 ? <p className="hint">まだマーカーがありません。いまの時刻で記録から、名前を入れて打つと、ここに出ます。</p> : (
        <ul className="marker-list">
          {names.map((r) => {
            const pin = pinned.indexOf(r.label);
            return (
              <li key={r.label} className="marker-row">
                <button type="button" className="marker-row-main" onClick={() => setOpenName(r)}>
                  <span className="marker-row-name">{r.label}</span>
                  <span className="marker-row-meta">{meta(r)}</span>
                </button>
                {pin >= 0 && <>
                  <button type="button" className="chip-mini" aria-label={`${r.label}を上へ`} disabled={pin === 0} onClick={() => movePinned(r.label, -1)}><Icon name="chevron-up" size={16} /></button>
                  <button type="button" className="chip-mini" aria-label={`${r.label}を下へ`} disabled={pin === pinned.length - 1} onClick={() => movePinned(r.label, 1)}><Icon name="chevron-down" size={16} /></button>
                </>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="settings-foot">
        {pinned.length > 0
          ? "上の段（矢印のある名前）は、候補のはじめにこの順で出ます。ほかの名前は、よく使う順に続きます。"
          : "名前を押すと、名前を変える・候補のはじめに出す・候補に出さない、を選べます。候補はよく使う順に出ます。"}
      </p>

      <h2>区間</h2>
      {pairs.length === 0 ? <p className="hint">区間はまだありません。始まりと終わりの名前を決めると、その間の時間を振り返りで数えます（例：出発 → 到着）。</p> : (
        <ul className="marker-list">
          {pairStats.map((r) => (
            <li key={r.key} className="marker-row">
              <button type="button" className="marker-row-main" onClick={() => setOpenPair(r.pair)}>
                <span className="marker-row-name">{r.name}</span>
                <span className="marker-row-meta">{r.rows.length > 0 ? `90日で${r.rows.length}回・ふだん ${r.usual !== null ? formatDuration(r.usual) : formatDuration(r.average)}` : "90日の記録なし"}{r.pair.name.trim() !== "" ? `（${r.pair.start} → ${pairEndLabel(r.pair.end)}）` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="inline-actions">
        <button type="button" className="secondary-btn" disabled={names.length < 2 && sleeps.length === 0} onClick={() => setOpenPair({ id: "", start: "", end: "", name: "" })}>区間を足す</button>
      </div>
      {suggestions.length > 0 && <>
        <h3>続けて打っている組</h3>
        <ul className="marker-list">
          {suggestions.map((s) => (
            <li key={`${s.start}>${s.end}`} className="marker-row">
              <span className="marker-row-main static">
                <span className="marker-row-name">{s.start} → {pairEndLabel(s.end)}</span>
                <span className="marker-row-meta">90日で{s.count}回続けて打っています</span>
              </span>
              <button type="button" className="secondary-btn small" onClick={() => addPair(s.start, s.end)}>区間にする</button>
            </li>
          ))}
        </ul>
      </>}
      {message && <p className="notice error" role="alert">{message}</p>}

      {openName && <NameSheet
        row={openName}
        names={names.map((n) => n.label)}
        settings={settings}
        onClose={() => setOpenName(null)}
        onSave={save}
        onRename={onRenameMarker}
      />}
      {openPair && <PairSheet
        pair={openPair}
        names={names.map((n) => n.label)}
        canSleep={sleeps.length > 0}
        pairs={pairs}
        onClose={() => setOpenPair(null)}
        onSave={(next) => save({ ...settings, markerPairs: next })}
      />}
    </section>
  );
}

function NameSheet({ row, names, settings, onClose, onSave, onRename }: {
  row: MarkerNameRow;
  names: string[];
  settings: Settings;
  onClose: () => void;
  onSave: (s: Settings) => Promise<void>;
  onRename: (from: string, to: string, includePast: boolean) => Promise<void>;
}) {
  const [label, setLabel] = useState(row.label);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const backdrop = useBackdropClose(onClose);
  const pinned = (settings.markerLabels ?? []).includes(row.label);
  const hidden = (settings.markerHidden ?? []).includes(row.label);
  const reviewHidden = (settings.markerReviewHidden ?? []).includes(row.label);
  const nextLabel = label.trim();
  const merging = nextLabel !== row.label && names.includes(nextLabel);

  const toggle = (key: "markerLabels" | "markerHidden" | "markerReviewHidden", on: boolean) => {
    const list = settings[key] ?? [];
    void onSave({ ...settings, [key]: on ? [...list.filter((l) => l !== row.label), row.label] : list.filter((l) => l !== row.label) });
  };

  const [askPast, setAskPast] = useState(false);
  const canRename = !busy && nextLabel !== "" && nextLabel !== row.label;

  const rename = async (includePast: boolean) => {
    if (nextLabel === "" || nextLabel === row.label) return;
    setBusy(true);
    setError("");
    try {
      await onRename(row.label, nextLabel, includePast);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存できませんでした");
      setBusy(false);
    }
  };
  /** 過去の記録があれば、過去も変えるかをこのシートの中で聞く（OK/キャンセルの確認窓は「やめる」と区別しにくいため） */
  const startRename = () => {
    if (row.total > 0) setAskPast(true);
    else void rename(false);
  };

  return (
    <div className="modal-backdrop" {...backdrop}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`マーカーの名前：${row.label}`}>
        <div className="sheet-head">
          <h2>{row.label}</h2>
          <div className="sheet-head-actions"><button type="button" className="text-btn" onClick={onClose}>閉じる</button></div>
        </div>
        <label className="field-label" htmlFor="marker-rename">名前</label>
        <input id="marker-rename" className="title-input" type="text" maxLength={TEXT_MAX.short} value={label} disabled={askPast} onChange={(e) => setLabel(e.target.value)} />
        {merging && <p className="hint">「{nextLabel}」はもうある名前です。変えると1つにまとまります。</p>}
        {askPast ? (
          <div className="rename-ask" role="group" aria-label="過去の記録の名前">
            <p className="hint">今までに打った「{row.label}」{row.total}件の名前も「{nextLabel}」に変えますか？</p>
            <div className="inline-actions">
              <button type="button" className="primary-btn" disabled={busy} onClick={() => void rename(true)}>過去の{row.total}件も変える</button>
              <button type="button" className="secondary-btn" disabled={busy} onClick={() => void rename(false)}>これからだけ</button>
              <button type="button" className="text-btn" disabled={busy} onClick={() => setAskPast(false)}>やめる</button>
            </div>
          </div>
        ) : (
          <div className="inline-actions">
            <button type="button" className="secondary-btn" disabled={!canRename} onClick={startRename}>{merging ? "まとめる" : "名前を変える"}</button>
          </div>
        )}
        <div className="settings-menu">
          <SwitchLine label="候補のはじめに出す" checked={pinned} onChange={(on) => toggle("markerLabels", on)} />
          <SwitchLine label="候補に出す" checked={!hidden} onChange={(on) => toggle("markerHidden", !on)} />
          <SwitchLine label="振り返りの時刻に出す" checked={!reviewHidden} onChange={(on) => toggle("markerReviewHidden", !on)} />
        </div>
        <p className="settings-foot">候補に出さなくても、記録は消えません。自由入力で打てば記録できます。</p>
        {error && <p className="notice error" role="alert">{error}</p>}
      </div>
    </div>
  );
}

function SwitchLine({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="setting-row switch-row">
      <span className="setting-row-name">{label}</span>
      <input type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** 名前を1つ選ぶ（押すとすぐ選ぶ。ブラウザ標準の選択欄は使わない） */
function PickChips({ options, value, onPick, label }: { options: Array<{ value: string; label: string }>; value: string; onPick: (v: string) => void; label: string }) {
  return (
    <div className="pick-chips" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className="pick-chip" onClick={() => onPick(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

function PairSheet({ pair, names, canSleep, pairs, onClose, onSave }: {
  pair: MarkerPair;
  names: string[];
  canSleep: boolean;
  pairs: MarkerPair[];
  onClose: () => void;
  onSave: (pairs: MarkerPair[]) => Promise<void>;
}) {
  const isNew = pair.id === "";
  const [start, setStart] = useState(pair.start);
  const [end, setEnd] = useState(pair.end);
  const [name, setName] = useState(pair.name);
  const [busy, setBusy] = useState(false);
  const backdrop = useBackdropClose(onClose);
  const startOptions = names.includes(start) || start === "" ? names : [start, ...names];
  const endOptions = names.includes(end) || end === "" || end === SLEEP_END ? names : [end, ...names];
  const duplicate = pairs.some((p) => p.id !== pair.id && p.start === start && p.end === end);
  const invalid = start === "" || end === "" || start === end || duplicate;

  const run = async (next: MarkerPair[]) => {
    setBusy(true);
    try {
      await onSave(next);
      onClose();
    } finally {
      setBusy(false);
    }
  };
  const handleSave = () => {
    if (invalid) return;
    const item = { id: isNew ? newId() : pair.id, start, end, name: name.trim() };
    void run(isNew ? [...pairs, item] : pairs.map((p) => (p.id === pair.id ? item : p)));
  };
  const handleDelete = () => {
    if (!window.confirm(`区間「${pairDisplayName(pair)}」を消しますか？（マーカーの記録は消えません）`)) return;
    void run(pairs.filter((p) => p.id !== pair.id));
  };

  return (
    <div className="modal-backdrop" {...backdrop}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="区間">
        <div className="sheet-head">
          <h2>{isNew ? "区間を足す" : "区間"}</h2>
          <div className="sheet-head-actions"><button type="button" className="text-btn" onClick={onClose}>閉じる</button></div>
        </div>
        <span className="field-label">始まり</span>
        <PickChips options={startOptions.map((n) => ({ value: n, label: n }))} value={start} onPick={setStart} label="始まり" />
        <span className="field-label">終わり</span>
        <PickChips
          options={[...endOptions.map((n) => ({ value: n, label: n })), ...(canSleep || end === SLEEP_END ? [{ value: SLEEP_END, label: "就寝（睡眠の始まり）" }] : [])]}
          value={end}
          onPick={setEnd}
          label="終わり"
        />
        <label className="field-label" htmlFor="pair-name">区間の名前（なくてもよい）</label>
        <input id="pair-name" className="title-input" type="text" maxLength={TEXT_MAX.short} value={name} placeholder={start && end ? `${start} → ${pairEndLabel(end)}` : "例：行き"} onChange={(e) => setName(e.target.value)} />
        {start !== "" && start === end && <p className="notice error" role="alert">始まりと終わりは別の名前にしてください。</p>}
        {duplicate && <p className="notice error" role="alert">同じ始まりと終わりの区間がもうあります。</p>}
        <p className="hint">始まりのあと、最初に来た終わりまでの時間を数えます。間に別のマーカーがあっても数えます（24時間以内）。</p>
        <div className={isNew ? "sheet-actions" : "sheet-actions split"}>
          {!isNew && <button type="button" className="secondary-btn danger-text" disabled={busy} onClick={handleDelete}>削除</button>}
          <button type="button" className="primary-btn" disabled={busy || invalid} onClick={handleSave}>保存</button>
        </div>
      </div>
    </div>
  );
}
