import { useEffect, type RefObject } from "react";

/** 打っている欄（と、その下の候補の帯）を、キーボードが出ても保存の帯より上に見せる（v3.0.0） */
export function useFieldInView(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    let timer = 0;
    const show = () => {
      window.clearTimeout(timer);
      // 候補の帯が描かれ、画面の高さが変わったあとで合わせる
      timer = window.setTimeout(() => {
        const el = document.activeElement;
        if (!(el instanceof HTMLElement) || !box.contains(el) || !el.matches("input, textarea")) return;
        (el.closest<HTMLElement>(".entry-field") ?? el).scrollIntoView({ block: "nearest" });
      }, 60);
    };
    box.addEventListener("focusin", show);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", show);
    return () => {
      window.clearTimeout(timer);
      box.removeEventListener("focusin", show);
      viewport?.removeEventListener("resize", show);
    };
  }, [ref]);
}
