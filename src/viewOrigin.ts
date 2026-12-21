// 設定・検索から戻る先（v2.9.0）。画面の中から移ったときに、呼び出し元を覚える

export type AppView = "calendar" | "settings" | "review" | "search";
export type SettingsOrigin = Exclude<AppView, "settings">;

/** 設定を開くときの戻り先。設定の中から開き直したときは、初めの戻り先を保つ */
export function settingsOriginOf(view: AppView, current: SettingsOrigin): SettingsOrigin {
  return view === "settings" ? current : view;
}

/** 下部タブを押したときの動き。確認や入力の画面が開いている間は何もしない（裏の画面を動かすと、入力や確認が宙に浮く） */
export function tabAction(target: SettingsOrigin, view: AppView, dialogOpen: boolean): "none" | "reselect" | "move" {
  if (dialogOpen) return "none";
  return target === view ? "reselect" : "move";
}
