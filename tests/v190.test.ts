import test from "node:test";
import assert from "node:assert/strict";
import { buildBackup, validateBackup } from "../src/backup.js";
import { defaultSettings } from "../src/constants.js";
import {
  LEGACY_MARKER_PAIRS, SLEEP_END, formatClock, markerCandidates, markerNameRows, markerTimeRows, migrateMarkerPairs,
  nightMinutes, pairRuns, renameMarkerLabel, sleepStarts, suggestPairs,
} from "../src/markerLogic.js";
import { eventDefaults, migrateSettings } from "../src/migrate.js";
import type { CalendarEvent, Marker, MarkerPair } from "../src/types.js";

// v1.9.0 マーカーを自分で決める形へ（依頼書 2026-12-07 06）。架空データの名前は 出発・到着・休憩・消灯 など
const NOW = "2026-12-07T00:00:00.000Z";
const mk = (id: string, label: string, at: string): Marker => ({ id, label, at, createdAt: `${at}:00`, updatedAt: `${at}:00` });
const pair = (id: string, start: string, end: string, name = ""): MarkerPair => ({ id, start, end, name });
const sleep = (id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  ...eventDefaults(), id, title: "睡眠", start, end, allDay: false, colorId: "1", kind: "actual", createdAt: NOW, updatedAt: NOW, ...extra,
});

test("区間：寄り道（途中のマーカー）はそのまま、始まりが続けば後のほうから", () => {
  const markers = [
    mk("a", "出発", "2026-12-01T08:00"), mk("b", "休憩", "2026-12-01T08:30"), mk("c", "到着", "2026-12-01T09:00"),
    mk("d", "出発", "2026-12-02T08:00"), mk("e", "出発", "2026-12-02T08:20"), mk("f", "到着", "2026-12-02T09:00"),
  ];
  const runs = pairRuns(markers, pair("p", "出発", "到着"));
  assert.deepEqual(runs.map((r) => [r.start.id, r.end?.id, r.minutes]), [["a", "c", 60], ["e", "f", 40]]);
});

test("区間：24時間を超えたら数えない。終わりの無い始まりも数えない", () => {
  const markers = [mk("a", "出発", "2026-12-01T08:00"), mk("b", "到着", "2026-12-02T08:01"), mk("c", "出発", "2026-12-03T08:00")];
  assert.deepEqual(pairRuns(markers, pair("p", "出発", "到着")), []);
  const exact = [mk("a", "出発", "2026-12-01T08:00"), mk("b", "到着", "2026-12-02T08:00")];
  assert.equal(pairRuns(exact, pair("p", "出発", "到着"))[0].minutes, 1440);
});

test("区間：1つのマーカーが2つの区間の終わりと始まりを兼ねる", () => {
  const markers = [mk("a", "出発", "2026-12-01T08:00"), mk("b", "到着", "2026-12-01T09:00"), mk("c", "退出", "2026-12-01T18:00")];
  assert.equal(pairRuns(markers, pair("p", "出発", "到着"))[0].minutes, 60);
  assert.equal(pairRuns(markers, pair("q", "到着", "退出"))[0].minutes, 540);
});

test("就寝：睡眠の始まりを終わりにする。仮眠・予定・終日は除き、間の睡眠は最初の1回だけ", () => {
  const events = [
    sleep("s1", "2026-12-01T23:30", "2026-12-02T01:45"),
    sleep("s2", "2026-12-02T02:30", "2026-12-02T07:00"),
    sleep("nap", "2026-12-02T13:00", "2026-12-02T13:30", { title: "仮眠" }),
    sleep("plan", "2026-12-02T23:00", "2026-12-03T07:00", { kind: "plan" }),
    sleep("all", "2026-12-04T00:00", "2026-12-05T00:00", { allDay: true }),
  ];
  const sleeps = sleepStarts(events, defaultSettings(), { start: "2026-12-03T00:30", nap: false });
  assert.deepEqual(sleeps, ["2026-12-01T23:30", "2026-12-02T02:30", "2026-12-03T00:30"]);
  const markers = [mk("a", "消灯", "2026-12-01T23:10"), mk("b", "消灯", "2026-12-02T23:50")];
  const runs = pairRuns(markers, pair("p", "消灯", SLEEP_END), sleeps);
  assert.deepEqual(runs.map((r) => [r.minutes, r.end]), [[20, null], [40, null]]);
  // 同じ時刻ならマーカーが先（0分の区間）
  assert.equal(pairRuns([mk("c", "消灯", "2026-12-01T23:30")], pair("p", "消灯", SLEEP_END), sleeps)[0].minutes, 0);
});

test("区間の勧め：隣り合う組が直近90日に5回以上。今ある区間と6回目に届かない組は出さない", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];
  const markers = days.flatMap((d, i) => [mk(`a${i}`, "出発", `${d}T08:00`), mk(`b${i}`, "到着", `${d}T09:00`), mk(`c${i}`, "休憩", `${d}T12:00`)]);
  const s = suggestPairs(markers, [], [], "2026-12-06");
  // 休憩→翌朝の出発は4回なので出さない
  assert.deepEqual(s.map((x) => `${x.start}→${x.end}:${x.count}`).sort(), ["出発→到着:5", "到着→休憩:5"].sort());
  assert.deepEqual(suggestPairs(markers, [pair("p", "出発", "到着")], [], "2026-12-06").map((x) => x.start), ["到着"]);
  // 90日より前は数えない
  assert.deepEqual(suggestPairs(markers, [], [], "2027-04-01"), []);
});

test("区間の勧め：就寝も終わりとして見つける（日付の区切りは見ない）", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];
  const markers = days.map((d, i) => mk(`a${i}`, "消灯", `${d}T23:40`));
  const sleeps = days.map((d) => `${d.slice(0, 8)}${String(Number(d.slice(8)) + 1).padStart(2, "0")}T00:10`);
  const s = suggestPairs(markers, [], sleeps, "2026-12-06");
  assert.deepEqual(s.map((x) => [x.start, x.end, x.count]), [["消灯", SLEEP_END, 5]]);
});

test("時刻：0時〜4時台は24時のあととして数え、ふだんは中央値", () => {
  assert.equal(nightMinutes("2026-12-01T23:30"), 1410);
  assert.equal(nightMinutes("2026-12-02T00:14"), 1454);
  assert.equal(nightMinutes("2026-12-02T05:00"), 300);
  assert.equal(formatClock(1454), "0:14");
  const markers = [mk("a", "消灯", "2026-12-01T23:30"), mk("b", "消灯", "2026-12-02T23:55"), mk("c", "消灯", "2026-12-04T00:14"), mk("d", "消灯", "2026-12-05T00:45")];
  const [row] = markerTimeRows(markers, defaultSettings(), "2026-12-01", "2026-12-08", "2026-12-07");
  assert.equal(formatClock(row.usual), "0:05"); // (23:55+0:14)/2 = 0:04.5 → 0:05
  assert.deepEqual([formatClock(row.earliest), formatClock(row.latest), row.count], ["23:30", "0:45", 4]);
  // 振り返りに出さない名前は出さない
  assert.deepEqual(markerTimeRows(markers, { ...defaultSettings(), markerReviewHidden: ["消灯"] }, "2026-12-01", "2026-12-08", "2026-12-07"), []);
});

test("時刻の並びは、ふだんの時刻の早い順（深夜は夜の後ろ）", () => {
  const markers = [mk("a", "消灯", "2026-12-02T00:30"), mk("b", "到着", "2026-12-01T09:00"), mk("c", "出発", "2026-12-01T08:00"), mk("d", "到着", "2026-12-02T09:00")];
  assert.deepEqual(markerTimeRows(markers, defaultSettings(), "2026-12-01", "2026-12-08", "2026-12-07").map((r) => r.label), ["出発", "到着", "消灯"]);
});

test("名前の一覧：自分で並べた名前を先に、続けて直近90日の回数順", () => {
  const markers = [mk("a", "休憩", "2026-12-01T12:00"), mk("b", "休憩", "2026-12-02T12:00"), mk("c", "到着", "2026-12-03T09:00"), mk("d", "昔", "2026-01-01T09:00")];
  const rows = markerNameRows(markers, { ...defaultSettings(), markerLabels: ["出発"] }, "2026-12-07");
  assert.deepEqual(rows.map((r) => [r.label, r.count, r.total]), [["出発", 0, 0], ["休憩", 2, 2], ["到着", 1, 1], ["昔", 0, 1]]);
});

test("候補に出さない名前は、自分で入れた候補にも履歴にも出さない", () => {
  const markers = [mk("a", "休憩", "2026-12-01T12:00"), mk("b", "到着", "2026-12-02T09:00")];
  assert.deepEqual(markerCandidates(["出発", "休憩"], markers, 6, "2026-12-07", ["休憩"]), ["出発", "到着"]);
});

test("名前を変える：過去も変える・設定の中も変える・今ある名前ならまとめる", () => {
  const markers = [mk("a", "到着", "2026-12-01T09:00"), mk("b", "着いた", "2026-12-02T09:00")];
  const settings = {
    ...defaultSettings(),
    markerLabels: ["出発", "着いた", "到着"],
    markerHidden: ["着いた"],
    markerReviewHidden: ["着いた"],
    markerPairs: [pair("p", "出発", "着いた", "行き"), pair("q", "出発", "到着"), pair("r", "着いた", "到着")],
  };
  const r = renameMarkerLabel(markers, settings, "着いた", "到着", true, NOW);
  assert.deepEqual(r.markers.map((m) => [m.id, m.label, m.updatedAt]), [["b", "到着", NOW]]);
  assert.deepEqual(r.settings.markerLabels, ["出発", "到着"]);
  assert.deepEqual(r.settings.markerHidden, ["到着"]);
  assert.deepEqual(r.settings.markerReviewHidden, ["到着"]);
  // 同じ組は1つに（先にあった名前付きを残す）、同じ名前どうしの区間は消す
  assert.deepEqual(r.settings.markerPairs, [pair("p", "出発", "到着", "行き")]);
  // 過去は変えない
  assert.deepEqual(renameMarkerLabel(markers, settings, "着いた", "到着", false, NOW).markers, []);
});

test("移行：昔の「家を出た」を「外出」へ。使ったことがある人には今までの4組、初めての人は空。2回目は何もしない", () => {
  const { markerPairs: _drop, ...old } = defaultSettings();
  const markers = [mk("a", "家を出た", "2026-11-02T07:20"), mk("b", "外出", "2026-11-03T07:20")];
  const r = migrateMarkerPairs({ ...old, markerLabels: ["家を出た", "外出"] }, markers, NOW)!;
  assert.deepEqual(r.markers.map((m) => [m.id, m.label]), [["a", "外出"]]);
  assert.deepEqual(r.settings.markerLabels, ["外出"]);
  assert.deepEqual(r.settings.markerPairs, LEGACY_MARKER_PAIRS);
  assert.deepEqual(migrateMarkerPairs(old, [], NOW)!.settings.markerPairs, []);
  assert.equal(migrateMarkerPairs(r.settings, markers, NOW), null);
  assert.equal(migrateMarkerPairs(defaultSettings(), markers, NOW), null);
});

test("設定とバックアップ：区間・候補に出さない・振り返りに出さないを保ち、壊れた形は受け付けない", () => {
  const settings = { ...defaultSettings(), markerHidden: ["休憩"], markerReviewHidden: ["到着"], markerPairs: [pair("p", "出発", "到着", "行き")] };
  const m = migrateSettings(JSON.parse(JSON.stringify(settings)));
  assert.deepEqual([m.markerHidden, m.markerReviewHidden, m.markerPairs], [["休憩"], ["到着"], [pair("p", "出発", "到着", "行き")]]);
  assert.equal(migrateSettings({ colorLabels: {} }).markerPairs, undefined);
  const backup = buildBackup([], settings, NOW);
  const ok = validateBackup(JSON.parse(JSON.stringify(backup)));
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual(ok.backup.settings.markerPairs, settings.markerPairs);
  for (const bad of [{ markerPairs: [{ id: "p", start: "出発" }] }, { markerHidden: "休憩" }, { markerReviewHidden: [1] }]) {
    const broken = JSON.parse(JSON.stringify(backup));
    Object.assign(broken.settings, bad);
    assert.equal(validateBackup(broken).ok, false);
  }
});
