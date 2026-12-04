import type { ChangeEvent } from "react";

interface Props {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  emptyLabel?: string;
  className?: string;
}

/** 空の日付欄にも用途を示す。標準のプレースホルダーと重ねないようブラウザ標準文字は隠す。 */
export default function DateField({ value, onChange, ariaLabel, emptyLabel, className = "" }: Props) {
  return <span className={`date-field ${value ? "has-value" : "is-empty"} ${className}`}>
    <input className="date-small" type="date" value={value} onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)} aria-label={ariaLabel} />
    {!value && emptyLabel && <span className="date-field-label" aria-hidden="true">{emptyLabel}</span>}
  </span>;
}
