import type { ParentCategory, PlaceKind, Settings } from "./types.js";

export const APP_VERSION = "1.3.0";
export const BACKUP_APP_NAME = "calendar-app";
export const PHOTO_MAX_EDGE = 1200;
export const THUMB_MAX_EDGE = 360;
export const PHOTO_WEBP_QUALITY = 0.8;
export const PHOTO_JPEG_QUALITY = 0.82;

export const COLOR_IDS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"] as const;

/** Googleカレンダーの色 */
export const COLOR_HEX: Record<string, string> = {
  "1": "#7986CB",
  "2": "#33B679",
  "3": "#8E24AA",
  "4": "#E67C73",
  "5": "#F6BF26",
  "6": "#F4511E",
  "7": "#039BE5",
  "8": "#616161",
  "9": "#3F51B5",
  "10": "#0B8043",
  "11": "#D50000",
  default: "#4285F4",
};

export const HOUR_HEIGHT = 56;
/** 週表示は7日と約16時間をスマホ1画面で見渡せる密度にする */
export const WEEK_HOUR_HEIGHT = 40;
/** 日表示の右端のセッションレーンの幅（px） */
export const LANE_WIDTH = 30;

export const PARENT_CATEGORIES: ParentCategory[] = ["睡眠", "生活", "仕事", "自由時間", "その他"];

/** 色キー（"default" と "1"〜"11"）の一覧 */
export const COLOR_KEYS = ["default", ...COLOR_IDS] as const;

export function defaultCategoryParents(): Record<string, ParentCategory> {
  const parents: Record<string, ParentCategory> = {};
  for (const key of COLOR_KEYS) parents[key] = "その他";
  parents["1"] = "睡眠";
  parents["3"] = "生活";
  parents["11"] = "仕事";
  parents.default = "自由時間";
  parents["2"] = "自由時間";
  parents["5"] = "自由時間";
  parents["9"] = "自由時間";
  return parents;
}

/** 振り返りの円グラフ用：親カテゴリの色（評価を連想させない中立色） */
export const PARENT_COLORS: Record<string, string> = {
  睡眠: "#5C6BC0",
  生活: "#26A69A",
  仕事: "#EF5350",
  自由時間: "#FFB300",
  その他: "#8D6E63",
  未記録: "#B0BEC5",
};

export const DB_SCHEMA_VERSION = 2;

/** ながらの固定候補（履歴候補・自由入力と併用）。v1.3.0で一般の言葉に（以前は YouTube・音楽・Spoon・アニメ。使った名前は履歴から出る） */
export const FIXED_NAGARA = ["動画", "音楽", "ラジオ"];
/** 場所の固定候補（履歴候補・自由入力と併用）。v0.7.0から「大分類＞詳しい名前」の形 */
export const FIXED_PLACES = ["家", "職場", "移動＞電車", "移動＞徒歩"];
/** 場所の大分類と詳しい名前の区切り */
export const PLACE_SEP = "＞";
/** マーカーの固定候補（履歴候補・自由入力と併用） */
export const FIXED_MARKERS = ["外出", "目的地着", "目的地発", "帰宅", "会社着", "会社発"];
/** 場所の大分類（イベントの入力で選ぶ） */
export const PLACE_KINDS: PlaceKind[] = ["家", "職場", "作業場", "飲食店", "外出先", "移動"];
/** 移動手段とみなす場所（細分類の自動判定と、大分類のない古い場所の判定に使う） */
export const MOVING_PLACE = /電車|徒歩|バス|タクシー|自転車|新幹線|飛行機|移動|^車$/;
/** 継続中のセッション・睡眠を「長時間」として目立たせる分数 */
export const LONG_RUNNING_MINUTES = 12 * 60;

export function defaultSettings(): Settings {
  return {
    schemaVersion: 2,
    weekStartDay: 1,
    startView: "week",
    weekdayBedtime: null,
    holidayBedtime: null,
    lastItems: [],
    planOnly: false,
    categoryParents: defaultCategoryParents(),
    // 初めて開いた人の色の名前（v1.3.0で一般の名前に。保存済みの名前は migrateSettings で上書きされるので、使っている人は変わらない）
    colorLabels: {
      default: "趣味・遊び",
      "1": "睡眠",
      "2": "人と過ごす",
      "3": "生活",
      "4": "",
      "5": "",
      "6": "",
      "7": "",
      "8": "",
      "9": "学び・作業",
      "10": "",
      "11": "仕事",
    },
  };
}
