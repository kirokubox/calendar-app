import { useRef, useState } from "react";
import { colorDisplayName } from "./colors";
import { COLOR_HEX, COLOR_KEYS } from "./constants";
import { googleColorsIn, parseGoogleImport, planGoogleImport, type GoogleImportItem, type ImportPlan } from "./googleImport";
import { newId } from "./storage";
import type { CalendarEvent, Settings } from "./types";

interface Props {
  events: CalendarEvent[];
  settings: Settings;
  onSaveSettings: (settings: Settings) => Promise<void>;
  /** 新規・更新をまとめて1トランザクションで保存する */
  onImport: (create: CalendarEvent[], update: CalendarEvent[]) => Promise<void>;
}

interface Pending {
  fileName: string;
  plan: ImportPlan;
  items: GoogleImportItem[];
  total: number;
  skippedCount: number;
  skipped: string[];
  duplicates: number;
}

/** 設定画面の「Googleカレンダーから取り込む」：プレビュー（新規・更新・変更なし・保持）→確認後に読み込む */
export default function GoogleImportSettings({ events, settings, onSaveSettings, onImport }: Props) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setPending(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const onFile = async (file: File | undefined) => {
    setError("");
    setMessage("");
    setPending(null);
    if (!file) return;
    setBusy(true);
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        setError("ファイルを読み込めませんでした（壊れているか、取り込み用のファイルではありません）");
        return;
      }
      const result = parseGoogleImport(parsed);
      if (!result.ok) {
        setError(`このファイルは取り込めません：${result.reason}`);
        return;
      }
      const plan = planGoogleImport(result.items, events, new Date().toISOString(), newId, settings.googleColorMap);
      setPending({
        fileName: file.name, plan, items: result.items, total: result.items.length, skippedCount: result.skippedCount, skipped: result.skipped, duplicates: result.duplicates,
      });
    } finally {
      setBusy(false);
    }
  };

  const categoryName = (key: string) => (settings.colorLabels[key] ?? "").trim() || (key === "default" ? "色なし" : colorDisplayName(key));
  /** 対応表を変えたら覚えておき（次の取り込みでも使う）、取り込みの中身を作り直す */
  const changeColor = async (from: string, to: string) => {
    if (!pending) return;
    const map = { ...(settings.googleColorMap ?? {}) };
    if (to === from) delete map[from];
    else map[from] = to;
    const next = { ...settings, googleColorMap: map };
    try {
      await onSaveSettings(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存できませんでした");
      return;
    }
    setPending({ ...pending, plan: planGoogleImport(pending.items, events, new Date().toISOString(), newId, map) });
  };

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await onImport(pending.plan.create, pending.plan.update);
      setMessage(`取り込みました（新規${pending.plan.create.length}件・更新${pending.plan.update.length}件）`);
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "取り込めませんでした");
    }
    setBusy(false);
  };

  return (
    <section>
      <h2>Googleカレンダーから取り込む</h2>
      <p className="hint">
        取り込み用のファイルを読み込みます。取り込んだものは種別「不明」になり、振り返りでは実績と同じく集計されます。
        取り込み後にアプリで編集したものは、次回の取り込みで上書きしません。
      </p>
      <div className="inline-actions">
        <label className="secondary-btn file-btn">
          ファイルを選択
          <input ref={fileRef} type="file" accept="application/json,.json" disabled={busy} onChange={(e) => onFile(e.target.files?.[0])} />
        </label>
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {message && <p className="notice ok">{message}</p>}
      {pending && (
        <div className="preview">
          <p><strong>{pending.fileName}</strong>（{pending.total}件）</p>
          <ul className="import-counts">
            <li>新規：{pending.plan.create.length}件</li>
            <li>更新：{pending.plan.update.length}件</li>
            <li>変更なし：{pending.plan.unchanged}件</li>
            <li>保持（アプリで編集済み）：{pending.plan.kept}件</li>
          </ul>
          {pending.skippedCount > 0 && (
            <div className="notice error">
              <p>形式が不正なため {pending.skippedCount} 件を読み飛ばします。</p>
              <ul>{pending.skipped.map((s) => <li key={s}>{s}</li>)}</ul>
            </div>
          )}
          <p><strong>色の対応</strong></p>
          <p className="hint">Googleの色ごとに、このアプリのどのカテゴリにするかを選べます。選んだ対応は次の取り込みでも使います。</p>
          <ul className="label-list parents-list google-color-map">
            {googleColorsIn(pending.items).map(({ key, count }) => {
              const to = settings.googleColorMap?.[key] ?? key;
              return (
                <li key={key}>
                  <i className="dot" style={{ background: COLOR_HEX[key] }} />
                  <span className="label-name">Googleの{key === "default" ? "色なし" : colorDisplayName(key)}（{count}件）</span>
                  <select value={to} aria-label={`Googleの${colorDisplayName(key)}を入れるカテゴリ`} disabled={busy} onChange={(e) => void changeColor(key, e.target.value)}>
                    {COLOR_KEYS.map((k) => <option key={k} value={k}>{categoryName(k)}</option>)}
                  </select>
                </li>
              );
            })}
          </ul>
          {pending.duplicates > 0 && <p className="hint">同じ予定が {pending.duplicates} 件重複していたため、後のものを使います。</p>}
          <div className="inline-actions">
            <button type="button" className="primary-btn" onClick={confirm} disabled={busy || pending.plan.create.length + pending.plan.update.length === 0}>
              取り込み
            </button>
            <button type="button" className="secondary-btn" onClick={reset} disabled={busy}>キャンセル</button>
          </div>
        </div>
      )}
    </section>
  );
}
