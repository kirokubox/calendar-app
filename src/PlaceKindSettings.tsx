import { useMemo, useState } from "react";
import { moveItem } from "./eventLogic";
import { Icon } from "./Icon";
import { assignPlaceKind, deletePlaceKind, placeKindNameError, placeKindsOf, placeKindUsage, placeReviewHiddenOf, unassignedPlaces } from "./placeLogic";
import { TEXT_MAX } from "./textLimits";
import type { CalendarEvent, Nagara, RecurrenceRule, Settings } from "./types";
import { useBackdropClose } from "./useBackdropClose";

interface Props {
  settings: Settings;
  events: CalendarEvent[];
  nagara: Nagara[];
  recurrences: RecurrenceRule[];
  onSaveSettings: (settings: Settings) => Promise<void>;
  /** 種類の名前を変える（これまでの記録の種類も書き換える） */
  onRenameKind: (from: string, to: string) => Promise<void>;
}

/**
 * 設定の「場所の種類」（v2.0.0、`14` C17〜C21・§5-1 問3・問4）：
 * 種類を足す・名前を変える・並べ替える・消す、振り返りの「除く」で外す種類、種類の無い場所に種類を付ける。
 */
export default function PlaceKindSettings({ settings, events, nagara, recurrences, onSaveSettings, onRenameKind }: Props) {
  const kinds = placeKindsOf(settings);
  const hidden = placeReviewHiddenOf(settings);
  const usage = useMemo(() => placeKindUsage(events, nagara, recurrences, settings), [events, nagara, recurrences, settings]);
  const unassigned = useMemo(() => unassignedPlaces(events, nagara, recurrences, settings), [events, nagara, recurrences, settings]);
  const assigned = Object.entries(settings.placeKindMap ?? {}).filter(([, kind]) => kinds.includes(kind)).sort((a, b) => a[0].localeCompare(b[0], "ja"));
  const [newKind, setNewKind] = useState("");
  const [openKind, setOpenKind] = useState<string | null>(null);
  const [openName, setOpenName] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const addError = newKind.trim() === "" ? null : placeKindNameError(newKind, kinds);

  const save = async (next: Settings) => {
    setMessage("");
    try {
      await onSaveSettings(next);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "保存できませんでした");
    }
  };
  const addKind = () => {
    const name = newKind.trim();
    if (name === "" || placeKindNameError(name, kinds)) return;
    void save({ ...settings, placeKinds: [...kinds, name] }).then(() => setNewKind(""));
  };

  return (
    <section className="marker-settings">
      <p className="hint">場所を入れるときに選ぶ種類です（例：飲食店＞店の名前）。振り返りの「場所の種類ごとの時間」は、この種類でまとめます。</p>

      <h2>種類</h2>
      <ul className="marker-list">
        {kinds.map((k, i) => (
          <li key={k} className="marker-row">
            <button type="button" className="marker-row-main" onClick={() => setOpenKind(k)}>
              <span className="marker-row-name">{k}</span>
              <span className="marker-row-meta">{[usage.get(k) ? `${usage.get(k)}回` : "まだ使っていない", hidden.includes(k) ? "振り返りで外す" : ""].filter((s) => s !== "").join("・")}</span>
            </button>
            <button type="button" className="chip-mini" aria-label={`${k}を上へ`} disabled={i === 0} onClick={() => void save({ ...settings, placeKinds: moveItem(kinds, i, -1) })}><Icon name="chevron-up" size={16} /></button>
            <button type="button" className="chip-mini" aria-label={`${k}を下へ`} disabled={i === kinds.length - 1} onClick={() => void save({ ...settings, placeKinds: moveItem(kinds, i, 1) })}><Icon name="chevron-down" size={16} /></button>
          </li>
        ))}
      </ul>
      <form className="chip-add" onSubmit={(e) => { e.preventDefault(); addKind(); }}>
        <input type="text" maxLength={TEXT_MAX.short} value={newKind} placeholder="新しい種類" aria-label="新しい場所の種類" onChange={(e) => setNewKind(e.target.value)} />
        <button type="submit" className="secondary-btn small" disabled={newKind.trim() === "" || addError !== null}>追加</button>
      </form>
      {addError && <p className="hint" role="alert">{addError}</p>}
      <p className="settings-foot">種類を押すと、名前を変える・振り返りで外す・消す、を選べます。入力のときは、この順に並びます。</p>

      <h2>種類の無い場所</h2>
      {unassigned.length === 0
        ? <p className="hint">種類の無い場所はありません。</p>
        : <>
          <p className="hint">種類を選ばずに入れた場所です。種類を付けると、振り返りでその種類として数えます（記録の文字は変わりません）。</p>
          <ul className="marker-list">
            {unassigned.map((p) => (
              <li key={p.name} className="marker-row">
                <button type="button" className="marker-row-main" onClick={() => setOpenName(p.name)}>
                  <span className="marker-row-name">{p.name}</span>
                  <span className="marker-row-meta">{p.count}回・種類なし</span>
                </button>
              </li>
            ))}
          </ul>
        </>}
      {assigned.length > 0 && <>
        <h3>種類を付けた名前</h3>
        <ul className="marker-list">
          {assigned.map(([name, kind]) => (
            <li key={name} className="marker-row">
              <button type="button" className="marker-row-main" onClick={() => setOpenName(name)}>
                <span className="marker-row-name">{name}</span>
                <span className="marker-row-meta">{kind}</span>
              </button>
            </li>
          ))}
        </ul>
      </>}
      {message && <p className="notice error" role="alert">{message}</p>}

      {openKind !== null && <KindSheet
        kind={openKind}
        kinds={kinds}
        count={usage.get(openKind) ?? 0}
        hidden={hidden.includes(openKind)}
        onClose={() => setOpenKind(null)}
        onToggleHidden={(on) => void save({ ...settings, placeReviewHidden: on ? [...hidden, openKind] : hidden.filter((k) => k !== openKind) })}
        onRename={async (to) => { await onRenameKind(openKind, to); setOpenKind(null); }}
        onDelete={async () => { await onSaveSettings(deletePlaceKind(settings, openKind)); setOpenKind(null); }}
      />}
      {openName !== null && <AssignSheet
        name={openName}
        kinds={kinds}
        value={settings.placeKindMap?.[openName] ?? null}
        onClose={() => setOpenName(null)}
        onPick={async (kind) => { await save(assignPlaceKind(settings, openName, kind)); setOpenName(null); }}
      />}
    </section>
  );
}

function KindSheet({ kind, kinds, count, hidden, onClose, onToggleHidden, onRename, onDelete }: {
  kind: string;
  kinds: string[];
  count: number;
  hidden: boolean;
  onClose: () => void;
  onToggleHidden: (on: boolean) => void;
  onRename: (to: string) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(kind);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [askDelete, setAskDelete] = useState(false);
  const backdrop = useBackdropClose(onClose);
  const next = name.trim();
  const nameError = next === kind ? null : placeKindNameError(next, kinds, kind);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存できませんでした");
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" {...backdrop}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`場所の種類：${kind}`}>
        <div className="sheet-head">
          <h2>{kind}</h2>
          <div className="sheet-head-actions"><button type="button" className="text-btn" onClick={onClose}>閉じる</button></div>
        </div>
        <label className="field-label" htmlFor="place-kind-rename">名前</label>
        <input id="place-kind-rename" className="title-input" type="text" maxLength={TEXT_MAX.short} value={name} disabled={askDelete} onChange={(e) => setName(e.target.value)} />
        {nameError && next !== "" && <p className="hint" role="alert">{nameError}</p>}
        {next !== kind && !nameError && count > 0 && <p className="hint">これまでの記録の「{kind}」{count}回も「{next}」に変わります。</p>}
        <div className="inline-actions">
          <button type="button" className="secondary-btn" disabled={busy || askDelete || next === kind || nameError !== null} onClick={() => void run(() => onRename(next))}>名前を変える</button>
        </div>
        <div className="settings-menu">
          <label className="setting-row switch-row">
            <span className="setting-row-name">振り返りの「除く」で外す</span>
            <input type="checkbox" role="switch" className="switch" checked={hidden} onChange={(e) => onToggleHidden(e.target.checked)} />
          </label>
        </div>
        <p className="settings-foot">いつも長くいる場所（家・職場など）を外すと、振り返りの人・場所で、出かけた先が見やすくなります。</p>
        {askDelete ? (
          <div className="rename-ask" role="group" aria-label="種類を消す">
            <p className="hint">「{kind}」を消しますか？記録は消えません。この種類で入れた場所は、種類の無い場所になります。</p>
            <div className="inline-actions">
              <button type="button" className="danger-btn" disabled={busy} onClick={() => void run(onDelete)}>消す</button>
              <button type="button" className="secondary-btn" disabled={busy} onClick={() => setAskDelete(false)}>やめる</button>
            </div>
          </div>
        ) : (
          <div className="inline-actions">
            <button type="button" className="secondary-btn danger-text" disabled={busy} onClick={() => setAskDelete(true)}>この種類を消す</button>
          </div>
        )}
        {error && <p className="notice error" role="alert">{error}</p>}
      </div>
    </div>
  );
}

function AssignSheet({ name, kinds, value, onClose, onPick }: {
  name: string;
  kinds: string[];
  value: string | null;
  onClose: () => void;
  onPick: (kind: string | null) => Promise<void>;
}) {
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="modal-backdrop" {...backdrop}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`${name}の種類`}>
        <div className="sheet-head">
          <h2>{name}</h2>
          <div className="sheet-head-actions"><button type="button" className="text-btn" onClick={onClose}>閉じる</button></div>
        </div>
        <span className="field-label">種類を選ぶ</span>
        <div className="pick-chips" role="radiogroup" aria-label="場所の種類">
          {kinds.map((k) => (
            <button key={k} type="button" role="radio" aria-checked={k === value} className="pick-chip" onClick={() => void onPick(k)}>{k}</button>
          ))}
        </div>
        {value !== null && <div className="inline-actions"><button type="button" className="secondary-btn" onClick={() => void onPick(null)}>種類を外す</button></div>}
        <p className="settings-foot">記録の「{name}」の文字は変わりません。振り返りで、選んだ種類として数えます。</p>
      </div>
    </div>
  );
}
