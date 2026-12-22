import type { ReactNode } from "react";

interface Props {
  title: string;
  children?: ReactNode;
  actionLabel: string;
  danger?: boolean;
  disabled?: boolean;
  dismissLabel?: string;
  onAction: () => void;
  onDismiss: () => void;
}

/** 入力画面の上に重ねる確認（v3.0.0）。何が起きるかをボタンの言葉にする */
export default function ConfirmDialog({ title, children, actionLabel, danger = true, disabled = false, dismissLabel = "キャンセル", onAction, onDismiss }: Props) {
  return (
    <div className="scope-overlay">
      <div className="scope-choice confirm-popup" role="alertdialog" aria-modal="true" aria-label={title}>
        <p className="scope-title">{title}</p>
        {children}
        <div className="confirm-popup-actions">
          <button type="button" className="secondary-btn" data-dismiss onClick={onDismiss}>{dismissLabel}</button>
          <button type="button" className={danger ? "danger-btn" : "primary-btn"} disabled={disabled} onClick={onAction}>{actionLabel}</button>
        </div>
      </div>
    </div>
  );
}
