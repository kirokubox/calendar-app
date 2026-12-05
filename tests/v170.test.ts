import test from "node:test";
import assert from "node:assert/strict";
import { buildBackup, validateBackup } from "../src/backup.js";
import { colorDisplayName } from "../src/colors.js";
import { defaultSettings } from "../src/constants.js";
import { LEGACY_MARKER_LABELS, markerCandidates, migrateMarkerLabels, nextMarkerCandidate } from "../src/markerLogic.js";
import { migrateSettings } from "../src/migrate.js";
import { categoryName } from "../src/reviewLogic.js";
import { orderHitsPastFirst } from "../src/searchLogic.js";
import type { Marker } from "../src/types.js";

const mk = (id: string, label: string, at: string): Marker => ({ id, label, at, createdAt: `${at}:00`, updatedAt: `${at}:00` });

/** 架空の平日（月〜金）の朝晩の流れを、日付ごとに作る */
function routine(days: string[], labels: string[], times: string[]): Marker[] {
  return days.flatMap((d, i) => labels.map((label, j) => mk(`${i}-${j}`, label, `${d}T${times[j]}`)));
}
const WEEKDAYS = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];

test("移行：マーカーを使ったことがある人は今までの候補を残し、初めての人は空", () => {
  const { markerLabels: _drop, ...noLabels } = defaultSettings();
  assert.deepEqual(migrateMarkerLabels(noLabels, [mk("a", "出発", "2026-12-01T08:00")]).markerLabels, LEGACY_MARKER_LABELS);
  assert.deepEqual(migrateMarkerLabels(noLabels, []).markerLabels, []);
  // すでに決まっていれば変えない。何度走らせても同じ
  const decided = { ...noLabels, markerLabels: ["休憩"] };
  assert.equal(migrateMarkerLabels(decided, [mk("a", "出発", "2026-12-01T08:00")]), decided);
  const once = migrateMarkerLabels(noLabels, [mk("a", "出発", "2026-12-01T08:00")]);
  assert.deepEqual(migrateMarkerLabels(once, []), once);
});

test("設定とバックアップ：markerLabels を保ち、無い古い形は項目を作らない", () => {
  assert.equal(migrateSettings({ colorLabels: {} }).markerLabels, undefined);
  assert.deepEqual(migrateSettings({ markerLabels: ["到着"] }).markerLabels, ["到着"]);
  assert.equal(migrateSettings({ markerLabels: [1] }).markerLabels, undefined);
  const backup = buildBackup([], { ...defaultSettings(), markerLabels: ["到着", "休憩"] }, "2026-12-06T00:00:00.000Z");
  const result = validateBackup(JSON.parse(JSON.stringify(backup)));
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.backup.settings.markerLabels, ["到着", "休憩"]);
  const broken = JSON.parse(JSON.stringify(backup));
  broken.settings.markerLabels = "到着";
  assert.equal(validateBackup(broken).ok, false);
});

test("候補：自分で入れた候補のあと、直近90日でよく使った順（同数なら新しい順）", () => {
  const markers = [
    mk("a", "休憩", "2026-12-01T12:00"), mk("b", "休憩", "2026-12-02T12:00"),
    mk("c", "開場", "2026-12-03T17:00"),
    mk("d", "到着", "2026-12-04T09:00"),
    mk("old", "昔の名前", "2026-08-01T09:00"),
  ];
  assert.deepEqual(markerCandidates([], markers, 6, "2026-12-06"), ["休憩", "到着", "開場"]);
  assert.deepEqual(markerCandidates(["出発"], markers, 2, "2026-12-06"), ["出発", "休憩", "到着"]);
});

test("次の候補：今日の最後の名前の直後に多かった名前（3回以上）。足りなければ出さない", () => {
  const history = routine(WEEKDAYS, ["出発", "到着", "退出", "帰着"], ["08:00", "09:00", "18:00", "19:00"]);
  // 今日（月曜）まだ無い → 仕事の日の最初に多かった名前
  assert.equal(nextMarkerCandidate(history, "2026-12-07"), "出発");
  assert.equal(nextMarkerCandidate([...history, mk("t1", "出発", "2026-12-07T08:00")], "2026-12-07"), "到着");
  assert.equal(nextMarkerCandidate([...history, mk("t1", "帰着", "2026-12-07T19:00")], "2026-12-07"), null);
  // 休みの日（日曜）は出さない
  assert.equal(nextMarkerCandidate(history, "2026-12-06"), null);
  // 2回だけでは出さない
  assert.equal(nextMarkerCandidate(history.slice(0, 8), "2026-12-07"), null);
});

test("本人相当の架空データ：移行後も今までと同じ候補と次の候補", () => {
  const history = routine(WEEKDAYS, ["外出", "会社着", "会社発", "帰宅"], ["07:30", "08:40", "18:00", "19:10"]);
  const settings = migrateMarkerLabels({ ...defaultSettings(), markerLabels: undefined }, history);
  assert.deepEqual(markerCandidates(settings.markerLabels ?? [], history, 6, "2026-12-07").slice(0, 6), LEGACY_MARKER_LABELS);
  assert.equal(nextMarkerCandidate(history, "2026-12-07"), "外出");
  assert.equal(nextMarkerCandidate([...history, mk("t", "外出", "2026-12-07T07:30")], "2026-12-07"), "会社着");
  assert.equal(nextMarkerCandidate([...history, mk("t", "外出", "2026-12-07T07:30"), mk("u", "会社着", "2026-12-07T08:40")], "2026-12-07"), "会社発");
});

test("色の名前に番号を出さない", () => {
  for (const key of ["default", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"]) {
    assert.doesNotMatch(colorDisplayName(key), /色\d|名前なし/);
  }
  const s = { ...defaultSettings(), colorLabels: { ...defaultSettings().colorLabels, "6": "" } };
  assert.equal(categoryName("6", s), "他の色（オレンジ）");
});

test("検索の結果：過去の記録を新しい順に先に、未来の予定は後ろに近い順（v1.7.0）", () => {
  const hit = (id: string, start: string) => ({ type: "marker" as const, id, start, end: null, marker: { id, label: "x", at: start, createdAt: start, updatedAt: start } });
  const hits = [hit("f2", "2026-12-20T07:00"), hit("f1", "2026-12-08T07:00"), hit("p1", "2026-12-05T10:00"), hit("p2", "2026-12-06T08:00")];
  assert.deepEqual(orderHitsPastFirst(hits, "2026-12-06T09:00").map((h) => h.id), ["p2", "p1", "f1", "f2"]);
});
