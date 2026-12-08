// 端末・ブラウザの判定（v1.8.0）。画面から切り離した純粋関数にしてテストする

export interface BrowserInfo {
  userAgent: string;
  /** iPhone の Safari でホーム画面から開いたとき true（navigator.standalone） */
  standalone?: boolean;
  /** display-mode: standalone（ホーム画面・インストールしたアプリ）で開いているか */
  displayStandalone?: boolean;
  maxTouchPoints?: number;
}

/** iPhone・iPad か（iPadOS は Mac と同じ UA を名乗るので、タッチの数で見分ける） */
export function isIos(info: BrowserInfo): boolean {
  if (/iPhone|iPad|iPod/.test(info.userAgent)) return true;
  return /Macintosh/.test(info.userAgent) && (info.maxTouchPoints ?? 0) > 1;
}

/** iPhone・iPad のブラウザのタブで開いている（ホーム画面のアプリではない）。7日使わないと記録が消えることがある */
export function isIosBrowserTab(info: BrowserInfo): boolean {
  return isIos(info) && info.standalone !== true && info.displayStandalone !== true;
}

/** 記録を消えにくくする設定（navigator.storage.persisted）の結果を、バックアップ画面の1行にする */
export function persistMessage(persisted: boolean | null): string {
  if (persisted === true) return "この端末では、記録が消えにくい設定になっています。";
  return "ブラウザの都合で記録が消えることがあります。ホーム画面に追加して使い、ときどきバックアップを保存してください。";
}

/** いまのブラウザの情報（画面から呼ぶ） */
export function currentBrowserInfo(): BrowserInfo {
  if (typeof navigator === "undefined") return { userAgent: "" };
  return {
    userAgent: navigator.userAgent,
    standalone: (navigator as Navigator & { standalone?: boolean }).standalone,
    displayStandalone: typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(display-mode: standalone)").matches : undefined,
    maxTouchPoints: navigator.maxTouchPoints,
  };
}
