import { useLayoutEffect, useRef } from "react";

type Props = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  /** 伸ばす高さの上限（CSSの長さ）。超えたら欄の中でスクロールする */
  maxHeight?: string;
  /** 1行の欄として使う（Enterで改行しない。IMEの確定のEnterはそのまま） */
  singleLine?: boolean;
};

/** 入れた分だけ高さが伸びる欄（v1.7.0・共通ルール10「長文の欄」） */
export default function AutoGrowTextarea({ maxHeight, singleLine = false, style, onKeyDown, onChange, rows, ...rest }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
  }, [rest.value]);

  return (
    <textarea
      {...rest}
      ref={ref}
      rows={rows ?? 1}
      style={{ ...style, maxHeight, overflowY: "auto", resize: "none" }}
      onChange={(e) => {
        // 1行の欄に貼り付けた改行は空白にする
        if (singleLine && /[\r\n]/.test(e.target.value)) e.target.value = e.target.value.replace(/[\r\n]+/g, " ");
        onChange?.(e);
      }}
      onKeyDown={(e) => {
        if (singleLine && e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
        onKeyDown?.(e);
      }}
    />
  );
}
