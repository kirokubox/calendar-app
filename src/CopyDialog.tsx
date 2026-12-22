import { useState } from "react";
import ConfirmDialog from "./ConfirmDialog";
import PickField from "./PickField";
import { formatFullDate } from "./dateUtils";
import type { CalendarEvent } from "./types";

/** 複製する日を選ぶ（v3.0.0）。決めるまで、元の画面はそのまま後ろに残る */
export default function CopyDialog({ event, today, onCopy, onDismiss }: { event: CalendarEvent; today: string; onCopy: (date: string) => void; onDismiss: () => void }) {
  const [date, setDate] = useState(today);
  return (
    <ConfirmDialog title="複製する日" actionLabel="この日に複製" danger={false} onAction={() => onCopy(date)} onDismiss={onDismiss}>
      <PickField type="date" value={date} onChange={setDate} ariaLabel="複製する日" className="pick-boxed">{formatFullDate(date, today)}</PickField>
      <p className="hint">「{event.title}」の内容を入れた新しい記録を開きます。写真と同時行動は写しません。</p>
    </ConfirmDialog>
  );
}
