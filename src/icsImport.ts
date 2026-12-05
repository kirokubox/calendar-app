// 一般的な iCalendar ファイル（.ics）の取り込み（v1.8.0）。取り込んだものはすべて予定。元の予定は実績として数えない。
import ICAL from "ical.js";
import { toLocal } from "./dateUtils.js";
import { eventDefaults } from "./migrate.js";
import { isEditedInApp, type ImportPlan } from "./googleImport.js";
import type { CalendarEvent } from "./types.js";
import { readZipEntries } from "./zip.js";

export interface IcsImportItem {
  externalId: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  description: string;
}

export type IcsParseResult =
  | { ok: true; items: IcsImportItem[]; skipped: string[]; truncated: boolean }
  | { ok: false; reason: string };

/** 1つの繰り返し予定から作る回の上限。超えたらその予定だけ打ち切る（ファイル全体は失敗させない） */
export const MAX_OCCURRENCES = 20000;

function localTime(time: InstanceType<typeof ICAL.Time>): string {
  const fields = `${String(time.year).padStart(4, "0")}-${String(time.month).padStart(2, "0")}-${String(time.day).padStart(2, "0")}T${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`;
  if (time.isDate || time.zone.tzid === "floating") return fields;
  return toLocal(time.toJSDate());
}

function hasUnknownTimezone(component: InstanceType<typeof ICAL.Component>, calendar: InstanceType<typeof ICAL.Component>): boolean {
  for (const name of ["dtstart", "dtend", "recurrence-id"]) {
    const tzid = component.getFirstProperty(name)?.getParameter("tzid");
    if (!tzid || typeof tzid !== "string" || tzid === "UTC") continue;
    const zones = calendar.getAllSubcomponents("vtimezone");
    if (!zones.some((zone) => zone.getFirstPropertyValue("tzid") === tzid)) return true;
  }
  return false;
}

/** 繰り返しは現在から5年先まで展開し、古い履歴は開始日からすべて取り込む。 */
export function parseIcs(text: string, now = new Date()): IcsParseResult {
  let calendars: InstanceType<typeof ICAL.Component>[];
  try {
    const parsed = ICAL.parse(text);
    const entries = Array.isArray(parsed) && typeof parsed[0] !== "string" ? parsed : [parsed];
    calendars = entries.map((value) => new ICAL.Component(value));
  } catch {
    return { ok: false, reason: ".ics ファイルを読み取れませんでした" };
  }
  if (calendars.length === 0 || calendars.some((calendar) => calendar.name !== "vcalendar")) {
    return { ok: false, reason: "カレンダーファイルではありません" };
  }

  const items = new Map<string, IcsImportItem>();
  const skipped: string[] = [];
  let truncated = false;
  const horizon = new Date(now);
  horizon.setFullYear(horizon.getFullYear() + 5);
  const add = (event: InstanceType<typeof ICAL.Event>, occurrence: InstanceType<typeof ICAL.Time>, start: InstanceType<typeof ICAL.Time>, end: InstanceType<typeof ICAL.Time>) => {
    if (String(event.component.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED") return;
    const uid = event.uid.trim();
    if (!uid) return;
    const allDay = start.isDate;
    const startLocal = localTime(start);
    const endLocal = localTime(end);
    if (endLocal <= startLocal) return;
    const externalId = `ics:${uid}:${occurrence.toString()}`;
    items.set(externalId, {
      externalId,
      title: event.summary?.trim() || "（無題）",
      start: startLocal,
      end: endLocal,
      allDay,
      location: event.location?.trim() || "",
      description: event.description?.trim() || "",
    });
  };

  for (const calendar of calendars) {
    // 同じUIDの親（RECURRENCE-ID なし）と、個別に変えた回（RECURRENCE-ID あり）に分ける
    const parents: InstanceType<typeof ICAL.Component>[] = [];
    const exceptions = new Map<string, InstanceType<typeof ICAL.Component>[]>();
    for (const component of calendar.getAllSubcomponents("vevent")) {
      if (component.getFirstProperty("recurrence-id")) {
        const uid = String(component.getFirstPropertyValue("uid") ?? "").trim();
        exceptions.set(uid, [...(exceptions.get(uid) ?? []), component]);
      } else {
        parents.push(component);
      }
    }
    const parentUids = new Set(parents.map((c) => String(c.getFirstPropertyValue("uid") ?? "").trim()));
    for (const component of parents) {
      if (hasUnknownTimezone(component, calendar)) {
        skipped.push("タイムゾーン定義がない予定を読み飛ばしました");
        continue;
      }
      try {
        const event = new ICAL.Event(component);
        if (!event.uid || !component.getFirstProperty("dtstart")) {
          skipped.push("開始日時または識別子がない予定を読み飛ばしました");
          continue;
        }
        if (!event.isRecurring()) {
          add(event, event.startDate, event.startDate, event.endDate);
          continue;
        }
        // 時刻を動かした回・取り消した回を親につないでから展開する
        for (const ex of exceptions.get(event.uid.trim()) ?? []) {
          if (hasUnknownTimezone(ex, calendar)) continue;
          event.relateException(new ICAL.Event(ex));
        }
        const iterator = event.iterator();
        let count = 0;
        let occurrence: InstanceType<typeof ICAL.Time> | null;
        while ((occurrence = iterator.next())) {
          if (++count > MAX_OCCURRENCES) {
            skipped.push(`「${event.summary?.trim() || "（無題）"}」の繰り返しが多すぎるため、${MAX_OCCURRENCES}回までにしました`);
            break;
          }
          const details = event.getOccurrenceDetails(occurrence);
          if (details.startDate.toJSDate() > horizon) {
            truncated = true;
            break;
          }
          add(details.item, occurrence, details.startDate, details.endDate);
        }
      } catch {
        skipped.push("読み取れない予定を読み飛ばしました");
      }
    }
    // 親が無い個別の回は、1回だけの予定として入れる
    for (const [uid, list] of exceptions) {
      if (parentUids.has(uid)) continue;
      for (const component of list) {
        if (hasUnknownTimezone(component, calendar)) {
          skipped.push("タイムゾーン定義がない予定を読み飛ばしました");
          continue;
        }
        try {
          const event = new ICAL.Event(component);
          if (!event.uid) continue;
          add(event, event.recurrenceId ?? event.startDate, event.startDate, event.endDate);
        } catch {
          skipped.push("読み取れない予定を読み飛ばしました");
        }
      }
    }
  }
  return { ok: true, items: [...items.values()], skipped, truncated };
}

/**
 * 選んだファイルから .ics の中身を取り出す（v1.8.0）。Googleカレンダーの書き出しはZIPなので、ZIPの中の .ics をすべて読む
 */
export async function icsTextsFromFile(name: string, blob: Blob): Promise<{ ok: true; texts: string[] } | { ok: false; reason: string }> {
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  const isZip = /\.zip$/i.test(name) || (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04);
  if (!isZip) return { ok: true, texts: [await blob.text()] };
  let entries;
  try {
    entries = await readZipEntries(blob);
  } catch {
    return { ok: false, reason: "ZIPファイルを読み取れませんでした" };
  }
  const ics = entries.filter((e) => /\.ics$/i.test(e.path));
  if (ics.length === 0) return { ok: false, reason: "ZIPの中にカレンダーファイルがありません" };
  return { ok: true, texts: await Promise.all(ics.map((e) => e.blob.text())) };
}

/** 複数の .ics をまとめて読む。読めないファイルがあっても、ほかは取り込む */
export function parseIcsMany(texts: string[], now = new Date()): IcsParseResult {
  const items = new Map<string, IcsImportItem>();
  const skipped: string[] = [];
  let truncated = false;
  let okCount = 0;
  let lastReason = "";
  for (const text of texts) {
    const r = parseIcs(text, now);
    if (!r.ok) { lastReason = r.reason; skipped.push(`読み取れないカレンダーファイルがありました（${r.reason}）`); continue; }
    okCount++;
    for (const item of r.items) items.set(item.externalId, item);
    skipped.push(...r.skipped);
    truncated ||= r.truncated;
  }
  if (okCount === 0) return { ok: false, reason: lastReason || "カレンダーファイルを読み取れませんでした" };
  return { ok: true, items: [...items.values()], skipped, truncated };
}

/** 同じファイルを再取り込みしても重複させず、アプリで編集した予定は守る。 */
export function planIcsImport(items: IcsImportItem[], existing: CalendarEvent[], stamp: string, newId: () => string): ImportPlan {
  const byId = new Map(existing.filter((event) => event.googleEventId?.startsWith("ics:")).map((event) => [event.googleEventId, event]));
  const plan: ImportPlan = { create: [], update: [], unchanged: 0, kept: 0 };
  for (const item of items) {
    const found = byId.get(item.externalId);
    const fields = {
      title: item.title, start: item.start, end: item.end, allDay: item.allDay,
      places: item.location ? [item.location] : [], memo: item.description,
    };
    if (!found) {
      plan.create.push({
        id: newId(), createdAt: stamp, updatedAt: stamp, ...eventDefaults(), ...fields,
        kind: "plan", colorId: null, source: "ics", googleEventId: item.externalId, importedAt: stamp,
      });
    } else if (isEditedInApp(found)) {
      plan.kept++;
    } else if (found.title === fields.title && found.start === fields.start && found.end === fields.end && found.allDay === fields.allDay && found.memo === fields.memo && JSON.stringify(found.places) === JSON.stringify(fields.places)) {
      plan.unchanged++;
    } else {
      plan.update.push({ ...found, ...fields, updatedAt: stamp, importedAt: stamp });
    }
  }
  return plan;
}
