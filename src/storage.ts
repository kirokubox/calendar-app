import { ConflictError, needsRelations, relationsChanged, sameValue, type EventWrite } from "./conflict.js";
import { migrateEvent, migrateSettings } from "./migrate.js";
import type { ActiveSleep, CalendarEvent, Marker, Nagara, PlanRevision, RecurrenceRule, Settings, StoredPhoto } from "./types.js";

const DB_NAME = "calendar-app";
/**
 * 1: events / settings、2: nagara / revisions / recurrences を追加し、イベントと設定を v2 へ移行、
 * 3: markers を追加、4: photos を追加（既存のストアとデータには触れない）
 */
const DB_VERSION = 4;
const EVENTS = "events";
const SETTINGS = "settings";
const NAGARA = "nagara";
const REVISIONS = "revisions";
const RECURRENCES = "recurrences";
const MARKERS = "markers";
const PHOTOS = "photos";
const SETTINGS_KEY = "app";
/** 記録中の睡眠（就寝を押してから起床を押すまで）。設定ストアの別キーに置く */
const ACTIVE_SLEEP_KEY = "activeSleep";
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      const tx = req.transaction;
      if (!db.objectStoreNames.contains(EVENTS)) db.createObjectStore(EVENTS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(SETTINGS)) db.createObjectStore(SETTINGS);
      if (!db.objectStoreNames.contains(NAGARA)) db.createObjectStore(NAGARA, { keyPath: "id" });
      if (!db.objectStoreNames.contains(REVISIONS)) db.createObjectStore(REVISIONS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(RECURRENCES)) db.createObjectStore(RECURRENCES, { keyPath: "id" });
      if (!db.objectStoreNames.contains(MARKERS)) db.createObjectStore(MARKERS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(PHOTOS)) db.createObjectStore(PHOTOS, { keyPath: "id" });
      // v1 → v2：既存イベントへ既定値を付け、設定に週の始まり・親カテゴリを足す
      if (tx && ev.oldVersion >= 1 && ev.oldVersion < 2) {
        const events = tx.objectStore(EVENTS);
        const cursorReq = events.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          cursor.update(migrateEvent(cursor.value as Record<string, unknown>));
          cursor.continue();
        };
        const settings = tx.objectStore(SETTINGS);
        const getReq = settings.get(SETTINGS_KEY);
        getReq.onsuccess = () => {
          if (getReq.result) settings.put(migrateSettings(getReq.result), SETTINGS_KEY);
        };
      }
    };
    req.onsuccess = () => {
      // 新しい版が別タブで開かれたら、古い接続を閉じて更新を妨げない
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("別タブを閉じてから、アプリを開き直してください。"));
  });
  return dbPromise;
}

async function run<T>(store: string, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const result = action(tx.objectStore(store));
    result.onsuccess = () => resolve(result.result);
    result.onerror = () => reject(result.error);
    tx.onerror = () => reject(tx.error);
  });
}

/** このタブが最後に読んだ・書いた内容（写真は、付いている記録のほうで照らすので持たない） */
const known = new Map<string, Map<string, unknown>>([EVENTS, NAGARA, REVISIONS, RECURRENCES, MARKERS, SETTINGS].map((name) => [name, new Map<string, unknown>()]));

function knownOf<T>(store: string): Map<string, T> {
  return known.get(store) as Map<string, T>;
}

let conflictListener: (() => void) | null = null;
/** ほかの画面との競合で保存をやめたときの知らせ先 */
export function onConflict(listener: (() => void) | null): void {
  conflictListener = listener;
}

interface Write {
  store: string;
  id: string;
  /** 無ければ削除 */
  value?: unknown;
}

function writesOf<T extends { id: string }>(store: string, put: T[] = [], deleteIds: string[] = []): Write[] {
  return [...put.map((value) => ({ store, id: value.id, value })), ...deleteIds.map((id) => ({ store, id }))];
}

function byId<T extends { id: string }>(list: T[]): Map<string, T> {
  return new Map(list.map((x) => [x.id, x]));
}

/**
 * 変更を1トランザクションで書く。書く前に、同じトランザクションの中で保存先の今の内容を読み、
 * このタブが知っている内容と1つでも違えば、全部やめて ConflictError にする（別のタブの保存を上書きしない）。
 * check を false にするのは、同じidを上書きすると決めているバックアップの復元だけ。
 */
async function writeAll(writes: Write[], { check = true, quiet = false, basePlanIds = [] }: { check?: boolean; quiet?: boolean; basePlanIds?: string[] } = {}): Promise<void> {
  if (writes.length === 0) return;
  const db = await openDb();
  const eventWrites = writes.filter((w) => w.store === EVENTS) as Array<Write & EventWrite>;
  const names = new Set(writes.map((w) => w.store));
  const relations = check && (basePlanIds.length > 0 || needsRelations(eventWrites, knownOf<CalendarEvent>(EVENTS)));
  if (relations) names.add(NAGARA);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([...names], "readwrite");
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        for (const w of writes) {
          if (w.value === undefined) known.get(w.store)?.delete(w.id);
          else known.get(w.store)?.set(w.id, w.value);
        }
        resolve();
      };
      // 途中で失敗したら、先に書いた分も取り消す（一部だけ保存されるのを防ぐ）
      const guard = (action: () => void) => {
        try {
          action();
        } catch (e) {
          reject(e);
          tx.abort();
        }
      };
      const write = () => {
        for (const w of writes) {
          const store = tx.objectStore(w.store);
          if (w.value === undefined) store.delete(w.id);
          else if (w.store === SETTINGS) store.put(w.value, w.id);
          else store.put(w.value);
        }
      };
      const checked = check ? writes.filter((w) => known.has(w.store)) : [];
      let waiting = checked.length + (relations ? 2 : 0);
      if (waiting === 0) {
        guard(write);
        return;
      }
      let conflict = false;
      let events: CalendarEvent[] = [];
      let nagara: Nagara[] = [];
      const read = <T>(req: IDBRequest<T>, use: (value: T) => void) => {
        req.onsuccess = () => guard(() => {
          use(req.result);
          waiting -= 1;
          if (waiting > 0) return;
          if (conflict || (relations && relationsChanged(
            eventWrites,
            { events: knownOf<CalendarEvent>(EVENTS), nagara: knownOf<Nagara>(NAGARA) },
            { events: byId(events), nagara: byId(nagara) },
            basePlanIds,
          ))) throw new ConflictError();
          write();
        });
      };
      guard(() => {
        for (const w of checked) {
          read<unknown>(tx.objectStore(w.store).get(w.id), (value) => { if (!sameValue(value, known.get(w.store)?.get(w.id))) conflict = true; });
        }
        if (relations) {
          read<CalendarEvent[]>(tx.objectStore(EVENTS).getAll(), (value) => { events = value; });
          read<Nagara[]>(tx.objectStore(NAGARA).getAll(), (value) => { nagara = value; });
        }
      });
    });
  } catch (e) {
    if (e instanceof ConflictError && !quiet) conflictListener?.();
    throw e;
  }
}

/** 画面操作1回ぶんの変更。複数ストアをまとめて1トランザクションで書く */
export interface Changes {
  putEvents?: CalendarEvent[];
  deleteEventIds?: string[];
  putNagara?: Nagara[];
  deleteNagaraIds?: string[];
  putRevisions?: PlanRevision[];
  deleteRevisionIds?: string[];
  putRecurrences?: RecurrenceRule[];
  deleteRecurrenceIds?: string[];
  putPhotos?: StoredPhoto[];
  deletePhotoIds?: string[];
  /** 記録中の睡眠を終える（起床） */
  endSleep?: boolean;
  /** 予定から実績を足すときの、下書きの元にした予定。書き込まないが、変わっていないかを照らす */
  basePlanIds?: string[];
}

/** quiet＝競合しても案内を出さない（起動時の自動の保存） */
export async function commitChanges(c: Changes, quiet = false): Promise<void> {
  await writeAll([
    ...writesOf(EVENTS, c.putEvents, c.deleteEventIds),
    ...writesOf(NAGARA, c.putNagara, c.deleteNagaraIds),
    ...writesOf(REVISIONS, c.putRevisions, c.deleteRevisionIds),
    ...writesOf(RECURRENCES, c.putRecurrences, c.deleteRecurrenceIds),
    ...writesOf(PHOTOS, c.putPhotos, c.deletePhotoIds),
    ...(c.endSleep ? [{ store: SETTINGS, id: ACTIVE_SLEEP_KEY }] : []),
  ], { quiet, basePlanIds: c.basePlanIds });
}

export interface AppData {
  events: CalendarEvent[];
  nagara: Nagara[];
  revisions: PlanRevision[];
  recurrences: RecurrenceRule[];
  markers: Marker[];
  settings: Settings;
  activeSleep: ActiveSleep | null;
}

/** 写真以外の全部を、同じ時点の内容で読む。読んだ内容は、保存のときの競合の照合に使う */
export async function loadAll(): Promise<AppData> {
  const db = await openDb();
  const lists = [EVENTS, NAGARA, REVISIONS, RECURRENCES, MARKERS];
  const [rows, stored, sleep] = await new Promise<[Map<string, unknown[]>, unknown, unknown]>((resolve, reject) => {
    const tx = db.transaction([...lists, SETTINGS], "readonly");
    const reqs = lists.map((name) => [name, tx.objectStore(name).getAll() as IDBRequest<unknown[]>] as const);
    const settingsReq = tx.objectStore(SETTINGS).get(SETTINGS_KEY) as IDBRequest<unknown>;
    const sleepReq = tx.objectStore(SETTINGS).get(ACTIVE_SLEEP_KEY) as IDBRequest<unknown>;
    tx.oncomplete = () => resolve([new Map(reqs.map(([name, req]) => [name, req.result])), settingsReq.result, sleepReq.result]);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  for (const name of lists) known.set(name, byId(rows.get(name) as Array<{ id: string }>));
  known.set(SETTINGS, new Map([[SETTINGS_KEY, stored], [ACTIVE_SLEEP_KEY, sleep]]));
  return {
    // 念のため読み込み時にも既定値を補う（移行済みなら変化しない）
    events: (rows.get(EVENTS) as Array<Record<string, unknown>>).map(migrateEvent),
    nagara: rows.get(NAGARA) as Nagara[],
    revisions: rows.get(REVISIONS) as PlanRevision[],
    recurrences: rows.get(RECURRENCES) as RecurrenceRule[],
    markers: rows.get(MARKERS) as Marker[],
    settings: migrateSettings(stored),
    activeSleep: readActiveSleep(sleep),
  };
}

function readActiveSleep(v: unknown): ActiveSleep | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  return typeof r.start === "string" ? { start: r.start, nap: r.nap === true } : null;
}

export async function getPhoto(id: string): Promise<StoredPhoto | undefined> {
  return run<StoredPhoto | undefined>(PHOTOS, "readonly", (s) => s.get(id));
}

export async function getAllPhotos(): Promise<StoredPhoto[]> {
  return run<StoredPhoto[]>(PHOTOS, "readonly", (s) => s.getAll());
}

export async function putNagara(n: Nagara): Promise<void> {
  await writeAll(writesOf(NAGARA, [n]));
}

export async function deleteNagara(id: string): Promise<void> {
  await writeAll([{ store: NAGARA, id }]);
}

export async function putMarker(m: Marker): Promise<void> {
  await writeAll(writesOf(MARKERS, [m]));
}

export async function deleteMarker(id: string): Promise<void> {
  await writeAll([{ store: MARKERS, id }]);
}

export async function saveActiveSleep(sleep: ActiveSleep | null): Promise<void> {
  await writeAll([{ store: SETTINGS, id: ACTIVE_SLEEP_KEY, value: sleep ?? undefined }]);
}

/** 復元用：全ストアを1トランザクションで書き込む（同じidは上書き）。設定も同時に保存する */
export async function restoreAll(data: {
  events: CalendarEvent[];
  nagara: Nagara[];
  revisions: PlanRevision[];
  recurrences: RecurrenceRule[];
  markers: Marker[];
  settings: Settings;
  photos?: StoredPhoto[];
}): Promise<void> {
  await writeAll([
    ...writesOf(PHOTOS, data.photos), ...writesOf(MARKERS, data.markers), ...writesOf(EVENTS, data.events), ...writesOf(NAGARA, data.nagara),
    ...writesOf(REVISIONS, data.revisions), ...writesOf(RECURRENCES, data.recurrences), settingsWrite(data.settings),
  ], { check: false });
}

function settingsWrite(settings: Settings): Write {
  return { store: SETTINGS, id: SETTINGS_KEY, value: settings };
}

/** マーカーの名前の変更・移行（v1.9.0）：マーカーと設定を1回で書く */
export async function saveMarkersAndSettings(markers: Marker[], settings: Settings, quiet = false): Promise<void> {
  await writeAll([...writesOf(MARKERS, markers), settingsWrite(settings)], { quiet });
}

/** 場所の種類の名前の変更（v2.0.0）：予定・実績・場所のセッション・繰り返しと設定を1回で書く */
export async function saveRecordsAndSettings(c: { events: CalendarEvent[]; nagara: Nagara[]; recurrences: RecurrenceRule[]; deleteNagaraIds?: string[] }, settings: Settings): Promise<void> {
  await writeAll([
    ...writesOf(EVENTS, c.events), ...writesOf(NAGARA, c.nagara, c.deleteNagaraIds), ...writesOf(RECURRENCES, c.recurrences), settingsWrite(settings),
  ]);
}

export async function saveSettings(settings: Settings, quiet = false): Promise<void> {
  await writeAll([settingsWrite(settings)], { quiet });
}

/** 端末のストレージを「消されにくい」永続扱いにするよう要求する。失敗しても無視 */
export async function requestPersistentStorage(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // 無視
  }
}

/** 記録を消えにくくする設定が効いているか（v1.8.0。分からないブラウザは null） */
export async function storagePersisted(): Promise<boolean | null> {
  try {
    const fn = navigator.storage?.persisted;
    return fn ? await fn.call(navigator.storage) : null;
  } catch {
    return null;
  }
}

/** イベントid。非セキュアコンテキスト（http のLAN接続など）では randomUUID が無いので代替する */
export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
