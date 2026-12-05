import { useRef, useState } from "react";
import { icsTextsFromFile, parseIcsMany, planIcsImport } from "./icsImport";
import { newId } from "./storage";
import type { CalendarEvent } from "./types";

interface Props {
  events: CalendarEvent[];
  onImport: (create: CalendarEvent[], update: CalendarEvent[]) => Promise<void>;
}

export default function IcsImportSettings({ events, onImport }: Props) {
  const [pending, setPending] = useState<ReturnType<typeof planIcsImport> | null>(null);
  const [fileName, setFileName] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const clear = () => {
    setPending(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const load = async (file: File | undefined) => {
    setError(""); setMessage(""); setWarnings([]); clear();
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) {
      setError("ファイルが30MBを超えています。カレンダーを分けて書き出してください");
      return;
    }
    setBusy(true);
    try {
      const files = await icsTextsFromFile(file.name, file);
      if (!files.ok) { setError(files.reason); return; }
      const result = parseIcsMany(files.texts);
      if (!result.ok) { setError(result.reason); return; }
      const plan = planIcsImport(result.items, events, new Date().toISOString(), newId);
      setPending(plan);
      setFileName(file.name);
      setWarnings([...result.skipped.slice(0, 5), ...(result.truncated ? ["繰り返し予定は5年先まで取り込みます"] : [])]);
    } catch {
      setError("ファイルを読み込めませんでした");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await onImport(pending.create, pending.update);
      setMessage(`取り込みました（新規${pending.create.length}件・更新${pending.update.length}件）`);
      clear();
    } catch (e) {
      setError(e instanceof Error ? e.message : "取り込めませんでした");
    } finally {
      setBusy(false);
    }
  };

  return <section>
    <p className="hint">Googleカレンダーなどから書き出した .ics ファイル、またはそのZIPを選びます。取り込んだ内容は「予定」として保存し、実績の時間には数えません。</p>
    <p className="hint">取り込み前に件数を確認できます。同じファイルを再度選んでも重複を避け、アプリで編集した予定は上書きしません。</p>
    <div className="inline-actions"><label className="secondary-btn file-btn">ファイルを選ぶ（.ics・.zip）
      <input ref={fileRef} type="file" accept="text/calendar,.ics,application/zip,.zip" disabled={busy} onChange={(e) => void load(e.target.files?.[0])} />
    </label></div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {message && <p className="notice ok" role="status">{message}</p>}
    {pending && <div className="preview">
      <p><strong>{fileName}</strong></p>
      <ul className="import-counts">
        <li>新規：{pending.create.length}件</li><li>更新：{pending.update.length}件</li>
        <li>変更なし：{pending.unchanged}件</li><li>保持（アプリで編集済み）：{pending.kept}件</li>
      </ul>
      {warnings.length > 0 && <div className="notice error" role="status"><ul>{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div>}
      <div className="inline-actions">
        <button type="button" className="primary-btn" disabled={busy || pending.create.length + pending.update.length === 0} onClick={() => void confirm()}>この内容で取り込む</button>
        <button type="button" className="secondary-btn" disabled={busy} onClick={clear}>やめる</button>
      </div>
    </div>}
  </section>;
}
