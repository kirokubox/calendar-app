export type EventKind = "plan" | "actual" | "unknown";
/** "1"〜"11"（Googleカレンダーと同じ体系）。null＝色指定なし */
export type ColorId = string | null;
export type EventStatus = "active" | "cancelled";
export type EventSource = "app" | "google" | "ics";

export interface CalendarEvent {
  id: string;
  title: string;
  /** ローカル時刻文字列 YYYY-MM-DDTHH:mm（UTC変換しない） */
  start: string;
  /** 終日は「最終日の翌日T00:00」の排他的終端 */
  end: string;
  allDay: boolean;
  colorId: ColorId;
  kind: EventKind;
  createdAt: string;
  updatedAt: string;
  // --- schemaVersion 2 で追加 ---
  people: string[];
  /** 順番を保持する */
  places: string[];
  memo: string;
  /** 振り返り用の区分。null＝新規アプリ記録は自動判定、Google過去データは従来区分のまま */
  subcategory: string | null;
  /** 実績が対応する予定のid（多対1） */
  planId: string | null;
  /** 予定用。キャンセルした予定は cancelled */
  status: EventStatus;
  cancelReason: string;
  /** 繰り返しから作った予定の元ルールと、その日付 */
  recurrenceId: string | null;
  recurrenceDate: string | null;
  source: EventSource;
  googleEventId: string | null;
  /** 取り込み元データを丸ごと保存 */
  original: Record<string, unknown> | null;
  importedAt: string | null;
  /** 実績・種別不明の生活写真。古い記録には無い */
  photoIds?: string[];
}

export interface StoredPhoto {
  id: string;
  eventId: string;
  blob: Blob;
  thumb?: Blob;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  createdAt: string;
}

/** nagara＝並行していた行動、place＝その場所にいた時間 */
export type NagaraType = "nagara" | "place";

/**
 * ながら・場所。
 * eventIdあり・時間なし＝イベント全体／eventIdあり・時間あり＝イベント内の一部／eventIdなし・時間あり＝セッション
 * セッションだけ、開始あり・終了なし（end が null）＝継続中 を持てる（v0.4.0〜）
 */
export interface Nagara {
  id: string;
  label: string;
  type: NagaraType;
  eventId: string | null;
  start: string | null;
  end: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlanSnapshot {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  colorId: ColorId;
  people: string[];
  places: string[];
  memo: string;
  subcategory?: string | null;
  status: EventStatus;
  cancelReason: string;
}

/** 予定の変更履歴（保存のたびに変更前の内容を残す） */
export interface PlanRevision {
  id: string;
  planId: string;
  changedAt: string;
  snapshot: PlanSnapshot;
}

/** 繰り返しルール（曜日を選んだ決まった枠） */
export interface RecurrenceRule {
  id: string;
  title: string;
  colorId: ColorId;
  startTime: string;
  endTime: string;
  /** 0=日〜6=土 */
  weekdays: number[];
  startDate: string;
  endDate: string | null;
  active: boolean;
  /** 作成済みの日付（予定がある日＋本人が消した日）。旧版との互換のために持つ */
  generatedDates: string[];
  // --- v0.3.0 で追加（無いデータは既定値で補う） ---
  people: string[];
  /** 順番を保持する */
  places: string[];
  subcategory: string | null;
  memo: string;
  /** イベント全体のながら（部分時間は持たない） */
  nagaraLabels: string[];
  /** 祝日を除外するか */
  excludeHolidays: boolean;
  /** 本人が手で消した日（墓標）。ルール変更で消えた日は含めない */
  removedDates: string[];
}

/** 時刻だけの記録（開場・外出 など）。時間は塗らず、集計にも入れない */
export interface Marker {
  id: string;
  label: string;
  /** ローカル時刻文字列 YYYY-MM-DDTHH:mm */
  at: string;
  createdAt: string;
  updatedAt: string;
}

/** マーカーの区間（v1.9.0）。始まりの名前のあと、最初に来た終わりの名前までの時間を測る */
export interface MarkerPair {
  id: string;
  start: string;
  /** 終わりの名前。"__sleep__" は就寝（睡眠の始まり） */
  end: string;
  /** 区間の名前。空なら「始まり → 終わり」で出す */
  name: string;
}

/** 就寝を押してから起床を押すまでの、記録中の睡眠。起床で睡眠イベントにする */
export interface ActiveSleep {
  start: string;
  nap: boolean;
}

export type StartView = "day" | "week" | "month";

/** 大分類の名前（v2.2.0から自分で作れる。並びと役割は Settings.parentCategories） */
export type ParentCategory = string;

/** 大分類の定義（v2.2.0）。role の付いた睡眠・仕事は消せない（名前は変えられる） */
export interface ParentDef {
  name: string;
  /** 振り返りのグラフの色 */
  color: string;
  role?: "sleep" | "work";
}

export interface Settings {
  schemaVersion: 2;
  /** キーは "default"（色指定なし）と "1"〜"11" */
  colorLabels: Record<string, string>;
  /** 週の始まり。0=日〜6=土（既定 1=月曜） */
  weekStartDay: number;
  /** 色キー → 親カテゴリ */
  categoryParents: Record<string, ParentCategory>;
  /** 起動時の表示（既定は週） */
  startView: StartView;
  /** 平日の就寝予定時刻。未設定は null。0:00〜4:59 は翌日の未明として扱う */
  weekdayBedtime: string | null;
  /** 休日（土日・祝日）の就寝予定時刻。未設定は null */
  holidayBedtime: string | null;
  /** 検索画面の「前回」の一覧に出す項目（v0.6.0〜。無い設定・バックアップは空として読む）。並びは登録した順 */
  lastItems: LastItem[];
  /** 予定だけのかんたん表示。未設定ならオフ */
  planOnly?: boolean;
  /** 振り返り画面で隠す節。無い古い設定は表示モードの既定値を使う */
  hiddenReviewSections?: string[];
  /** 振り返り項目の表示順。古い設定では省略される */
  reviewSectionOrder?: string[];
  /** マーカーの候補として本人が入れた名前（並び順のまま出す）。無い＝まだ決めていない（v1.7.0より前のデータ）。起動時に migrateMarkerLabels で決まる */
  markerLabels?: string[];
  /** 候補に出さないマーカーの名前（記録は消さない。v1.9.0） */
  markerHidden?: string[];
  /** 振り返りの「時刻」に出さないマーカーの名前（初めは空＝全部出す。v1.9.0） */
  markerReviewHidden?: string[];
  /** 自分で持つ区間（v1.9.0）。無い＝まだ移行していない。起動時に migrateMarkerPairs で決まる */
  markerPairs?: MarkerPair[];
  /** 仕事の曜日（0=日〜6=土）。無ければ月〜金（v1.3.0） */
  workWeekdays?: number[];
  /** 祝日を休みにするか。無ければ休み（v1.3.0） */
  holidaysOff?: boolean;
  /** 仕事の色の予定がある日を仕事の日にする（シフト勤務・不定期休み向け。v1.3.0）。無ければオフ */
  workByPlan?: boolean;
  /** 休みとして扱う細分類（有休など）。無ければ「休暇」（v1.3.0） */
  leaveSubcategories?: string[];
  /** 通勤として扱う細分類。無ければ「通勤」（v1.3.0） */
  commuteSubcategories?: string[];
  /** 記録する項目（v1.16.0）。無い＝まだ決めていない。起動時に今あるデータから決まる（deriveRecordItems） */
  recordItems?: RecordItems;
  /** 場所の種類の並び（v2.0.0）。無い＝まだ移行していない。起動時に migratePlaceSettings で決まる */
  placeKinds?: string[];
  /** 種類の無い場所（名前だけの記録）に付けた種類。名前 → 種類（v2.0.0。記録の文字は書き換えない） */
  placeKindMap?: Record<string, string>;
  /** 振り返りの人・場所で「除く」を選んだときに外す場所の種類（v2.0.0。無い＝家・職場・移動） */
  placeReviewHidden?: string[];
  /** 大分類の並び・名前・色・役割（v2.2.0）。無い＝初めの5つ（睡眠・生活・仕事・自由時間・その他） */
  parentCategories?: ParentDef[];
  /** Googleから取り込むときの色の対応。Googleの色キー → このアプリの色キー（v2.2.0。無い色はそのまま） */
  googleColorMap?: Record<string, string>;
  /** 細分類の並び。カテゴリの色キー → 名前の並び（v2.3.0。無い・載っていない名前は、記録で使っている物を回数の多い順に後ろへ） */
  subcategoryOrder?: Record<string, string[]>;
  /** 同時行動（旧：ながら）の名前の並び（v2.6.0。無い＝はじめの候補 動画・音楽・ラジオ。載っていない名前は、記録で使っている物を回数の多い順に後ろへ） */
  nagaraOrder?: string[];
}

/** 記録する項目のオン・オフ。オフの項目は入力欄と振り返りの節を出さない（記録は消さない） */
export interface RecordItems {
  subcategory: boolean;
  people: boolean;
  places: boolean;
  nagara: boolean;
  markers: boolean;
}

/** 場所の種類。場所欄の1件は「種類＞詳しい名前」か「種類」だけの文字で持つ（v0.7.0〜）。v2.0.0から自分で作れる（settings.placeKinds） */
export type PlaceKind = string;

/** 「前回」の一覧の項目。名前で検索し、前回からの日数を出す */
export interface LastItem {
  id: string;
  name: string;
  /** 目安の日数（1以上の整数）。超えたら目立たせる。null は目安なし */
  targetDays: number | null;
}

export interface BackupFile {
  app: "calendar-app";
  schemaVersion: 2;
  exportedAt: string;
  events: CalendarEvent[];
  nagara: Nagara[];
  revisions: PlanRevision[];
  recurrences: RecurrenceRule[];
  /** v0.4.0〜。無いバックアップは空として読む */
  markers: Marker[];
  settings: Settings;
}
