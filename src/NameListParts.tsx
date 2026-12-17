import { useState, type ReactNode } from "react";
import { TEXT_MAX } from "./textLimits";
import { useBackdropClose } from "./useBackdropClose";

/**
 * 自分で作る一覧（細分類・場所の種類・同時行動）の共通の部品（v2.6.0。設定の共通ルール 2026-12-12）。
 * 名前を変える・まとめる・消すは、設定から開くこのシートの中に置く（毎日の操作と同じ大きさで並べない）。
 * 元に戻せない操作の確認は、画面の真ん中のポップアップで聞く。
 */

export interface PopupAction {
  label: string;
  /** 赤い文字（消す・記録から外す） */
  danger?: boolean;
  onClick: () => void;
}

/** 画面の真ん中に出す確認。ボタンが3つのときは縦に並べる */
export function ConfirmPopup({ title, message, actions, busy }: { title: string; message?: string; actions: PopupAction[]; busy?: boolean }) {
  return (
    <div className="scope-overlay">
      <div className={`scope-choice confirm-popup${actions.length > 2 ? " stacked" : ""}`} role="alertdialog" aria-modal="true" aria-label={title}>
        <p className="scope-title">{title}</p>
        {message && <p className="hint">{message}</p>}
        <div className="confirm-popup-actions">
          {actions.map((a) => (
            <button key={a.label} data-dismiss={["キャンセル", "閉じる", "やめる"].includes(a.label) ? "" : undefined} type="button" className={`secondary-btn${a.danger ? " danger-text" : ""}`} disabled={busy} onClick={a.onClick}>{a.label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** まとめ先を下から開く一覧で選ぶ */
export function PickNameSheet({ title, names, onPick, onClose }: { title: string; names: string[]; onPick: (name: string) => void; onClose: () => void }) {
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="modal-backdrop pick-name-backdrop" {...backdrop}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <div className="sheet-head-actions"><button type="button" className="text-btn" data-dismiss onClick={onClose}>閉じる</button></div>
        </div>
        <div className="settings-menu choice-list">
          {names.map((n) => <button key={n} type="button" className="setting-row" onClick={() => onPick(n)}><span className="setting-row-name">{n}</span></button>)}
        </div>
        <div className="sheet-bottom-space" />
      </div>
    </div>
  );
}

type Ask = null | { kind: "merge"; to: string } | { kind: "delete" } | { kind: "pick" };

/**
 * 一覧の1件を開いたシート：名前を変える（もうある名前ならポップアップで「まとめますか」）・消す（ポップアップ）。
 * 消すとき、使っている記録があれば［記録から外す｜別の名前にまとめる｜キャンセル］。
 */
export function NameManageSheet({ name, what, meta, names, count, removeNote, inputId, invalid, children, onClose, onRename, onDelete }: {
  name: string;
  /** 一覧の呼び名（細分類・場所の種類・同時行動） */
  what: string;
  /** 名前の下の1行（例：運動の細分類・12件の記録） */
  meta?: string;
  /** 同じ一覧の名前（自分を含む） */
  names: string[];
  /** 使っている記録の数 */
  count: number;
  /** 「記録から外す」と、記録がどうなるか */
  removeNote: string;
  inputId: string;
  /** 名前に使えない文字などの理由（無ければ null） */
  invalid?: (next: string) => string | null;
  children?: ReactNode;
  onClose: () => void;
  /** 名前を変える。もうある名前ならまとめる */
  onRename: (to: string) => Promise<void>;
  /** 消す。moveTo が null なら記録から外す */
  onDelete: (moveTo: string | null) => Promise<void>;
}) {
  const [text, setText] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<Ask>(null);
  const backdrop = useBackdropClose(onClose);
  const next = text.trim();
  const others = names.filter((n) => n !== name);
  const records = `${count.toLocaleString()}件の記録`;
  const bad = next === "" || next === name ? null : invalid?.(next) ?? null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存できませんでした");
      setBusy(false);
      setAsk(null);
    }
  };
  const rename = () => {
    if (next === "" || next === name || bad !== null) return;
    if (others.includes(next)) setAsk({ kind: "merge", to: next });
    else void run(() => onRename(next));
  };

  return (
    <div className="modal-backdrop" {...backdrop}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`${what}：${name}`}>
        <div className="sheet-head">
          <h2>{name}</h2>
          <div className="sheet-head-actions"><button type="button" className="text-btn" data-dismiss onClick={onClose}>閉じる</button></div>
        </div>
        {meta && <p className="hint">{meta}</p>}
        <label className="field-label" htmlFor={inputId}>名前</label>
        <input id={inputId} className="title-input" type="text" maxLength={TEXT_MAX.short} value={text} onChange={(e) => setText(e.target.value)} />
        {next === "" && <p className="hint" role="alert">名前を入れてください</p>}
        {bad && <p className="hint" role="alert">{bad}</p>}
        {next !== "" && next !== name && !others.includes(next) && count > 0 && <p className="hint">{records}も「{next}」に変わります。</p>}
        {next !== "" && others.includes(next) && <p className="hint">「{next}」はもうあります。押すと、まとめるかを聞きます。</p>}
        <div className="inline-actions">
          <button type="button" className="secondary-btn" disabled={busy || next === "" || next === name || bad !== null} onClick={rename}>名前を変える</button>
        </div>
        {children}
        <div className="inline-actions">
          <button type="button" className="secondary-btn danger-text" disabled={busy} onClick={() => setAsk({ kind: "delete" })}>この{what}を消す</button>
        </div>
        {error && <p className="notice error" role="alert">{error}</p>}
        <div className="sheet-bottom-space" />
      </div>

      {ask?.kind === "merge" && <ConfirmPopup
        busy={busy}
        title={`「${ask.to}」はもうあります。まとめますか`}
        message={`${count > 0 ? `「${name}」の${records}を「${ask.to}」に書き換えて、` : ""}「${name}」を一覧から消します。元に戻せません。`}
        actions={[
          { label: "キャンセル", onClick: () => setAsk(null) },
          { label: "まとめる", onClick: () => void run(() => onRename(ask.to)) },
        ]}
      />}
      {ask?.kind === "delete" && (count === 0
        ? <ConfirmPopup
          busy={busy}
          title={`「${name}」を消しますか`}
          actions={[
            { label: "キャンセル", onClick: () => setAsk(null) },
            { label: "消す", danger: true, onClick: () => void run(() => onDelete(null)) },
          ]}
        />
        : <ConfirmPopup
          busy={busy}
          title={`${records}で使っています`}
          message={`記録から外す：${removeNote}\n別の名前にまとめる：記録を選んだ${what}に書き換えます。\nどちらも元に戻せません。`}
          actions={[
            { label: "記録から外す", danger: true, onClick: () => void run(() => onDelete(null)) },
            ...(others.length > 0 ? [{ label: "別の名前にまとめる", onClick: () => setAsk({ kind: "pick" }) }] : []),
            { label: "キャンセル", onClick: () => setAsk(null) },
          ]}
        />)}
      {ask?.kind === "pick" && <PickNameSheet
        title={`「${name}」をまとめる先`}
        names={others}
        onClose={() => setAsk(null)}
        onPick={(to) => void run(() => onDelete(to))}
      />}
    </div>
  );
}
