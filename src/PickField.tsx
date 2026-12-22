import type { ReactNode } from "react";

interface Props {
  type: "date" | "time";
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
  /** 画面に出す文字。上に透明の標準の部品を重ね、押すと端末の日付・時刻の選択が開く */
  children: ReactNode;
}

/** 日付・時刻を、アプリ側の文字で出す欄（v3.0.0。上部の日付ジャンプと同じ作り） */
export default function PickField({ type, value, onChange, ariaLabel, className = "", children }: Props) {
  return (
    <label className={`pick-field ${className}`}>
      <span>{children}</span>
      <input
        type={type}
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => { if (e.target.value) onChange(e.target.value); }}
        onClick={(e) => {
          // パソコンのブラウザは文字の所を押しても選択が開かないので、開く
          try { e.currentTarget.showPicker(); } catch { /* 使えない端末では標準の動きのまま */ }
        }}
      />
    </label>
  );
}
