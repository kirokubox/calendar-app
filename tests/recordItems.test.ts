import assert from "node:assert/strict";
import test from "node:test";
import { buildBackup, validateBackup } from "../src/backup.js";
import { defaultSettings } from "../src/constants.js";
import { eventDefaults, migrateSettings } from "../src/migrate.js";
import { deriveRecordItems, recordItemsOf, recordItemsSummary } from "../src/recordItems.js";
import { availableReviewSections } from "../src/reviewSections.js";
import type { CalendarEvent, Marker, Nagara } from "../src/types.js";

const NOW = "2026-12-08T00:00:00.000Z";
const ev = (id: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  ...eventDefaults(), id, title: "架空の予定", start: "2026-12-01T10:00", end: "2026-12-01T11:00", allDay: false, colorId: null, kind: "actual", createdAt: NOW, updatedAt: NOW, ...extra,
});
const nagara: Nagara = { id: "n1", label: "音楽", type: "nagara", eventId: "e1", start: null, end: null, createdAt: NOW, updatedAt: NOW };
const marker: Marker = { id: "m1", label: "開場", at: "2026-12-01T09:00", createdAt: NOW, updatedAt: NOW };

test("初めての人は全部オフ、使っている人は使っている項目だけオン", () => {
  const none = deriveRecordItems([], [], []);
  assert.deepEqual(none, { subcategory: false, people: false, places: false, nagara: false, markers: false });
  assert.equal(recordItemsSummary(none), "基本だけ");
  const used = deriveRecordItems([ev("e1", { people: ["架空の友人"] }), ev("e2", { subcategory: "食事" })], [nagara], [marker]);
  assert.deepEqual(used, { subcategory: true, people: true, places: false, nagara: true, markers: true });
  assert.equal(recordItemsSummary(used), "細分類・人・同時行動・マーカー");
  // 空白だけの細分類は使っていないことにする
  assert.equal(deriveRecordItems([ev("e3", { subcategory: "  " })], [], []).subcategory, false);
});

test("まだ決めていない設定は全部オン。予定だけモードでは細分類・ながら・マーカーを出さない", () => {
  const s = migrateSettings(defaultSettings());
  assert.equal(s.recordItems, undefined);
  assert.equal(recordItemsSummary(recordItemsOf(s)), "すべて");
  const plan = recordItemsOf({ ...s, planOnly: true, recordItems: { subcategory: true, people: true, places: false, nagara: true, markers: true } });
  assert.deepEqual(plan, { subcategory: false, people: true, places: false, nagara: false, markers: false });
});

test("設定とバックアップで記録する項目を読み書きできる。形の違う値は捨てる", () => {
  const items = { subcategory: false, people: true, places: true, nagara: false, markers: false };
  const s = migrateSettings({ ...defaultSettings(), recordItems: items });
  assert.deepEqual(s.recordItems, items);
  assert.equal(migrateSettings({ ...defaultSettings(), recordItems: { people: "yes" } }).recordItems, undefined);
  const result = validateBackup(JSON.parse(JSON.stringify(buildBackup([], s, NOW))));
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.backup.settings.recordItems, items);
});

test("オフにした項目の振り返りの節は出さない", () => {
  const s = { ...defaultSettings(), recordItems: { subcategory: true, people: false, places: true, nagara: false, markers: false } };
  assert.deepEqual(availableReviewSections(s).map(([key]) => key), ["diff", "trend", "place", "unconfirmed"]);
});
