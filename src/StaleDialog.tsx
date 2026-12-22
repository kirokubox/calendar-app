import { useEffect, useRef } from "react";
import ConfirmDialog from "./ConfirmDialog";

/** ほかの画面が先に保存していたときの案内（v3.0.0）。どの画面からの保存でも、いちばん上に出す */
export default function StaleDialog({ onDismiss }: { onDismiss: () => void }) {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    // 後ろの入力画面まで閉じないように、ここで受け止める
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      dismiss.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const reload = () => {
    // 入力が消えることはこの画面で伝えたので、ブラウザの確認は重ねない
    window.addEventListener("beforeunload", (e) => e.stopImmediatePropagation(), { capture: true, once: true });
    window.location.reload();
  };
  return (
    <ConfirmDialog title="ほかの画面で記録が変わっています" actionLabel="読み込み直す" danger={false} dismissLabel="戻る" onAction={reload} onDismiss={onDismiss}>
      <p className="hint">この画面の変更は保存していません。読み込み直すと最新の記録になり、ここで入力した内容は消えます。</p>
    </ConfirmDialog>
  );
}
