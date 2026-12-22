import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ConfirmDialog from "./ConfirmDialog";
import { nagaraLabelSuggestions } from "./nagaraLogic";
import SessionForm from "./SessionForm";
import type { Nagara } from "./types";
import { useBackdropClose } from "./useBackdropClose";

interface Props {
  session: Nagara;
  nagara: Nagara[];
  now: string;
  onSave: (n: Nagara) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
}

/** 独立した同時行動（セッション）の編集 */
export default function SessionModal({ session, nagara, now, onSave, onDelete, onClose }: Props) {
  const [dirty, setDirty] = useState(false);
  const typed = useRef(false);
  const [confirm, setConfirm] = useState(false);
  const labels = useMemo(() => nagaraLabelSuggestions(nagara), [nagara]);
  const close = useCallback(() => {
    if (typed.current || dirty) setConfirm(true);
    else onClose();
  }, [dirty, onClose]);
  const backdrop = useBackdropClose(close);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);
  return (
    <div className="modal-backdrop" {...backdrop} onInputCapture={(e) => { if (e.target instanceof HTMLInputElement && e.target.type === "text") typed.current = true; }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="編集">
        <div className="sheet-head">
          <h2>編集</h2>
          <div className="sheet-head-actions"><button type="button" className="text-btn" data-dismiss onClick={close}>閉じる</button></div>
        </div>
        <div className="pane">
          <SessionForm session={session} range={null} labelSuggestions={labels} now={now} onDirtyChange={setDirty} onSave={onSave} onDelete={onDelete} />
        </div>
        {confirm && <ConfirmDialog title="入力した内容を破棄しますか？" actionLabel="破棄" onAction={onClose} onDismiss={() => setConfirm(false)} />}
      </div>
    </div>
  );
}
