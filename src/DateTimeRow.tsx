import type { ReactNode } from "react";
import DateField from "./DateField";

interface Props {
  label: string;
  date: string;
  time: string;
  onDate: (value: string) => void;
  onTime: (value: string) => void;
  ariaLabelDate: string;
  ariaLabelTime: string;
  trailing?: ReactNode;
}

export default function DateTimeRow({ label, date, time, onDate, onTime, ariaLabelDate, ariaLabelTime, trailing }: Props) {
  return <>
    <div className="date-time-row">
      <span className="row-label">{label}</span>
      <DateField value={date} onChange={onDate} ariaLabel={ariaLabelDate} emptyLabel="年/月/日" />
      <span className="time-field"><span className="time-field-label">時刻</span><input className="time-input" type="time" value={time} onChange={(e) => onTime(e.target.value)} aria-label={ariaLabelTime} /></span>
    </div>
    {trailing && <div className="date-time-trailing">{trailing}</div>}
  </>;
}
