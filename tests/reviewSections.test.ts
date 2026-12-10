import assert from "node:assert/strict";
import test from "node:test";
import { defaultSettings } from "../src/constants.js";
import { migrateSettings } from "../src/migrate.js";
import { availableReviewSections, hiddenReviewSections, isReviewSectionVisible, moveReviewSection, reviewSectionOrder, REVIEW_SECTIONS } from "../src/reviewSections.js";

test("保存した順番の未知・不足・重複を補う", () => {
  const defaults = REVIEW_SECTIONS.map(([key]) => key);
  assert.deepEqual(reviewSectionOrder(), defaults);
  assert.deepEqual(reviewSectionOrder(["people", "unknown", "people", "trend"]), ["people", "trend", ...defaults.filter((key) => key !== "people" && key !== "trend")]);
  assert.deepEqual(moveReviewSection(defaults, "people", "trend").slice(0, 3), ["diff", "people", "trend"]);
});
import { buildBackup, validateBackup } from "../src/backup.js";

test("未設定なら未確定の予定を隠し、予定専用の未選択は推移・場所・人だけを表示", () => {
  const old = migrateSettings(defaultSettings());
  assert.deepEqual(hiddenReviewSections(old), ["unconfirmed"]);
  assert.equal(isReviewSectionVisible(old, "unconfirmed"), false);
  assert.equal(isReviewSectionVisible({ ...old, hiddenReviewSections: [] }, "unconfirmed"), true);
  const planOnly = migrateSettings({ ...old, planOnly: true });
  assert.deepEqual(availableReviewSections(planOnly).map(([key]) => key), ["diff", "trend", "nagara", "place", "people"]);
  assert.deepEqual(availableReviewSections(planOnly).filter(([key]) => isReviewSectionVisible(planOnly, key)).map(([key]) => key), ["trend", "place", "people"]);
});

test("明示して隠した節は表示せず、古いバックアップと任意項目を読める", () => {
  const settings = { ...defaultSettings(), hiddenReviewSections: ["people"] };
  assert.equal(isReviewSectionVisible(settings, "people"), false);
  const backup = buildBackup([], settings, "2026-11-23T00:00:00.000Z");
  const restored = validateBackup(backup);
  assert.equal(restored.ok, true);
  if (restored.ok) assert.deepEqual(restored.backup.settings.hiddenReviewSections, ["people"]);
  const invalid = validateBackup({ ...backup, settings: { ...settings, hiddenReviewSections: [1] } });
  assert.equal(invalid.ok, false);
  const old = validateBackup({ ...backup, settings: defaultSettings() });
  assert.equal(old.ok, true);
  if (old.ok) assert.equal(old.backup.settings.hiddenReviewSections, undefined);
  const ordered = validateBackup({ ...backup, settings: { ...settings, reviewSectionOrder: ["people", "diff"] } });
  assert.equal(ordered.ok, true);
  if (ordered.ok) assert.deepEqual(ordered.backup.settings.reviewSectionOrder, ["people", "diff"]);
  assert.equal(validateBackup({ ...backup, settings: { ...settings, reviewSectionOrder: [1] } }).ok, false);
});
