import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { icsTextsFromFile, MAX_OCCURRENCES, parseIcs, parseIcsMany, planIcsImport } from "../src/icsImport.js";
import { createZipBlob } from "../src/zip.js";

const wrap = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}END:VCALENDAR\r\n`;
const event = (body: string) => `BEGIN:VEVENT\r\n${body}END:VEVENT\r\n`;

test("一般的な .ics を予定として取り込み、同じファイルの再取り込みで重複させない", () => {
  const input = wrap(event("UID:sample-1\r\nDTSTART:20261204T100000\r\nDTEND:20261204T110000\r\nSUMMARY:散歩\r\nLOCATION:公園\r\nDESCRIPTION:試しの予定\r\n"));
  const result = parseIcs(input, new Date("2026-12-04T00:00:00Z"));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.items.length, 1);
  assert.deepEqual([result.items[0].start, result.items[0].end, result.items[0].title], ["2026-12-04T10:00", "2026-12-04T11:00", "散歩"]);
  const first = planIcsImport(result.items, [], "2026-12-04T00:00:00Z", () => "one");
  assert.equal(first.create[0].kind, "plan");
  assert.equal(first.create[0].source, "ics");
  assert.deepEqual(first.create[0].places, ["公園"]);
  const second = planIcsImport(result.items, first.create, "2026-12-05T00:00:00Z", () => "two");
  assert.deepEqual([second.create.length, second.unchanged], [0, 1]);
});

test("繰り返しと除外日を反映する", () => {
  const input = wrap(event("UID:weekly-1\r\nDTSTART:20261201T100000\r\nDTEND:20261201T110000\r\nRRULE:FREQ=DAILY;COUNT=3\r\nEXDATE:20261202T100000\r\nSUMMARY:運動\r\n"));
  const result = parseIcs(input, new Date("2026-12-04T00:00:00Z"));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.items.map((item) => item.start), ["2026-12-01T10:00", "2026-12-03T10:00"]);
});

test("タイムゾーンの定義がない予定は誤った時刻で入れず、理由を表示する", () => {
  const input = wrap(event("UID:unknown-zone\r\nDTSTART;TZID=America/New_York:20261204T100000\r\nDTEND;TZID=America/New_York:20261204T110000\r\nSUMMARY:会議\r\n"));
  const result = parseIcs(input);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.items.length, 0);
  assert.equal(result.skipped.length, 1);
});

test("ユーザーが編集した取り込み予定は再取り込みで守る", () => {
  const result = parseIcs(wrap(event("UID:x\r\nDTSTART:20261204T100000\r\nDTEND:20261204T110000\r\nSUMMARY:初回\r\n")));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const first = planIcsImport(result.items, [], "2026-12-04T00:00:00Z", () => "one").create[0];
  const edited = { ...first, title: "自分で直した", updatedAt: "2026-12-05T00:00:00Z" };
  const next = planIcsImport(result.items, [edited], "2026-12-06T00:00:00Z", () => "two");
  assert.deepEqual([next.update.length, next.kept], [0, 1]);
});

// ---- v1.8.0：Googleの書き出しを模した架空のファイル ----
const FIXTURE = readFileSync("tests/fixtures/google-export.ics", "utf8");
const NOW = new Date("2026-12-06T00:00:00Z");

test("Googleの書き出し：TZID・末尾Z・終日・RRULE＋EXDATE", () => {
  const r = parseIcs(FIXTURE, NOW);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const byTitle = (t: string) => r.items.filter((i) => i.title === t).map((i) => [i.start, i.end]);
  assert.deepEqual(byTitle("歯医者"), [["2026-12-15T12:00", "2026-12-15T13:00"]], "末尾Zは日本時間にする");
  assert.deepEqual(byTitle("旅行"), [["2026-12-24T00:00", "2026-12-26T00:00"]]);
  assert.equal(r.items.find((i) => i.title === "旅行")?.allDay, true);
  // 12/7・12/8（除外）・12/9（ずらした）・12/10（取り消し）・12/11
  assert.deepEqual(byTitle("朝の勉強"), [["2026-12-07T09:00", "2026-12-07T10:00"], ["2026-12-11T09:00", "2026-12-11T10:00"]]);
});

test("繰り返しの個別の変更：時刻を動かした回は動かした時刻で、取り消した回は入れない", () => {
  const r = parseIcs(FIXTURE, NOW);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const moved = r.items.filter((i) => i.title === "朝の勉強（時間をずらした）");
  assert.deepEqual(moved.map((i) => [i.start, i.end]), [["2026-12-09T11:30", "2026-12-09T12:30"]]);
  assert.ok(!r.items.some((i) => i.start.startsWith("2026-12-09T09:00")), "元の時刻では入れない");
  assert.ok(!r.items.some((i) => i.start.startsWith("2026-12-10")), "取り消した回");
});

test("UIDが重なっても落ちず、どちらも取り込む", () => {
  const r = parseIcs(FIXTURE, NOW);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.items.filter((i) => i.title.startsWith("歯医者")).length, 2);
});

test("繰り返しが上限を超えた予定だけ打ち切り、ほかの予定は取り込む", () => {
  const input = wrap(
    event("UID:huge\r\nDTSTART:19600101T070000\r\nDTEND:19600101T071000\r\nRRULE:FREQ=DAILY\r\nSUMMARY:毎日\r\n")
    + event("UID:normal\r\nDTSTART:20261204T100000\r\nDTEND:20261204T110000\r\nSUMMARY:普通の予定\r\n"),
  );
  const r = parseIcs(input, NOW);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.items.filter((i) => i.title === "毎日").length, MAX_OCCURRENCES);
  assert.ok(r.items.some((i) => i.title === "普通の予定"));
  assert.ok(r.skipped.some((m) => m.includes("毎日")));
});

/** deflate（方式8）のZIPを作る（テスト用。CRCは読み込みで確かめないので0） */
function deflateZip(path: string, text: string): Blob {
  const name = Buffer.from(path, "utf8");
  const raw = Buffer.from(text, "utf8");
  const data = deflateRawSync(raw);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(0, 42);
  const centralStart = local.length + name.length + data.length;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(centralStart, 16);
  return new Blob([local, name, data, central, name, end]);
}

test("ZIP（無圧縮）の中の .ics をすべて読む", async () => {
  const zip = await createZipBlob([
    { path: "Takeout/Calendar/架空.ics", blob: new Blob([FIXTURE]) },
    { path: "Takeout/Calendar/別.ics", blob: new Blob([wrap(event("UID:z2\r\nDTSTART:20261220T100000\r\nDTEND:20261220T110000\r\nSUMMARY:別のカレンダー\r\n"))]) },
    { path: "Takeout/README.txt", blob: new Blob(["x"]) },
  ], NOW);
  const files = await icsTextsFromFile("takeout.zip", zip);
  assert.equal(files.ok, true);
  if (!files.ok) return;
  assert.equal(files.texts.length, 2);
  const r = parseIcsMany(files.texts, NOW);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.ok(r.items.some((i) => i.title === "別のカレンダー"));
  assert.ok(r.items.some((i) => i.title === "歯医者"));
});

test("ZIP（deflate）も読める。.ics が無いZIPは理由を出す", async () => {
  const files = await icsTextsFromFile("calendar.zip", deflateZip("cal.ics", FIXTURE));
  assert.equal(files.ok, true);
  if (files.ok) assert.equal(parseIcsMany(files.texts, NOW).ok, true);
  const none = await icsTextsFromFile("x.zip", await createZipBlob([{ path: "a.txt", blob: new Blob(["x"]) }], NOW));
  assert.deepEqual(none, { ok: false, reason: "ZIPの中にカレンダーファイルがありません" });
});

test(".ics はそのまま読む", async () => {
  const files = await icsTextsFromFile("a.ics", new Blob([FIXTURE]));
  assert.deepEqual(files, { ok: true, texts: [FIXTURE] });
});
