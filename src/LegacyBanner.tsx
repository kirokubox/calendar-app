import { useState } from "react";
import { backupFileName, buildBackup, type BackupExtras } from "./backup";
import { dateKeyOf } from "./dateUtils";
import { buildPhotoZip } from "./photoBackup";
import { getAllPhotos } from "./storage";
import type { CalendarEvent, Settings } from "./types";

/** 旧URLの移行専用ビルド（npm run build:legacy）か */
export const LEGACY_MODE = import.meta.env.VITE_LEGACY_MODE === "true";
/** 移る先の新URL */
export const NEW_APP_URL = import.meta.env.VITE_NEW_APP_URL || "https://calendar.winter-box.com/";

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface Props {
  events: CalendarEvent[];
  settings: Settings;
  extras: BackupExtras;
}

/** 旧URLの移行専用画面の帯（v1.8.0）。閉じられない。書き出しだけできる */
export default function LegacyBanner({ events, settings, extras }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const exportJson = () => {
    const now = new Date();
    const backup = buildBackup(events, settings, now.toISOString(), extras);
    download(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }), backupFileName(dateKeyOf(now)));
  };
  const exportZip = async () => {
    setBusy(true);
    setError("");
    try {
      const now = new Date();
      download(await buildPhotoZip(events, settings, extras, await getAllPhotos(), now), `calendar-backup-${dateKeyOf(now)}.zip`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "写真つきで保存できませんでした");
    }
    setBusy(false);
  };
  return (
    <section className="legacy-banner" aria-label="移行のお知らせ">
      <p className="legacy-title">キロクカレンダーは新しい場所に移りました。記録を書き出して、新しい場所で読み込んでください。</p>
      <a className="legacy-link" href={NEW_APP_URL}>新しい場所を開く（{NEW_APP_URL.replace(/^https:\/\//, "").replace(/\/$/, "")}）</a>
      <div className="legacy-actions">
        <button type="button" className="primary-btn" onClick={exportJson}>記録を書き出す（写真なし）</button>
        <button type="button" className="secondary-btn" onClick={() => void exportZip()} disabled={busy}>{busy ? "準備しています…" : "写真つきで書き出す"}</button>
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      <ul className="legacy-notes">
        <li>元の記録があるブラウザ、またはホーム画面のアプリで書き出してください。同じ端末でも、URLが違うと記録は自動では移りません。</li>
        <li>iPhoneでは、Safariとホーム画面のアプリで記録が別々のことがあります。両方で使っていた人は、両方で書き出してください。</li>
        <li>新しい場所では、設定の「バックアップ」から「バックアップから追加」で読み込みます。この画面では記録の追加・変更はできません（見ることはできます）。</li>
      </ul>
    </section>
  );
}
