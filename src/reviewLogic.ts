import { defaultSettings } from "./constants.js";
// 振り返り（集計）の純粋ロジック：期間・主行動の等分スイープ・未記録・前期間差・棒グラフ・ながら交差・書式。
import { colorDisplayName, colorHex } from "./colors.js";
import { parentNamesOf, parentOf, sleepParentOf } from "./parentLogic.js";
import { isHoliday } from "./holidays.js";
import { addDays, addMonths, diffDays, formatMonthLabel, formatShortDate, startOfMonth, startOfWeek, toLocal } from "./dateUtils.js";
import { eventMap, resolveNagara } from "./nagaraLogic.js";
import { diffSnapshots, isUnconfirmed, linkedPlanIds, snapshotOf, type SnapshotDiff } from "./planLogic.js";
import { UNCLASSIFIED, placeKindOf } from "./placeLogic.js";
import type { CalendarEvent, Nagara, ParentCategory, PlanRevision, Settings } from "./types.js";

// ---------- 期間 ----------

export type PeriodKind = "week" | "month" | "year";

export interface Period {
  kind: PeriodKind;
  /** 初日（YYYY-MM-DD） */
  start: string;
  /** 終了日の翌日（排他的終端） */
  end: string;
}

/** anchor を含む週（週の始まりは weekStartDay）／月 */
export function periodOf(kind: PeriodKind, anchor: string, weekStartDay: number): Period {
  if (kind === "year") {
    const year = Number(anchor.slice(0, 4));
    return { kind, start: `${year}-01-01`, end: `${year + 1}-01-01` };
  }
  if (kind === "week") {
    const start = startOfWeek(anchor, weekStartDay);
    return { kind, start, end: addDays(start, 7) };
  }
  const start = startOfMonth(anchor);
  return { kind, start, end: addMonths(start, 1) };
}

/** 前後の期間（dir=-1 で前、1 で次） */
export function shiftPeriod(p: Period, dir: 1 | -1): Period {
  if (p.kind === "year") return periodOf("year", `${Number(p.start.slice(0, 4)) + dir}-01-01`, 1);
  if (p.kind === "week") {
    const start = addDays(p.start, 7 * dir);
    return { kind: "week", start, end: addDays(start, 7) };
  }
  const start = addMonths(p.start, dir);
  return { kind: "month", start, end: addMonths(start, 1) };
}

export function periodDays(p: Period): string[] {
  const n = diffDays(p.start, p.end);
  return Array.from({ length: n }, (_, i) => addDays(p.start, i));
}

export function periodLabel(p: Period): string {
  if (p.kind === "year") return `${p.start.slice(0, 4)}年`;
  return p.kind === "month" ? formatMonthLabel(p.start) : `${formatShortDate(p.start)}〜${formatShortDate(addDays(p.end, -1))}`;
}

/** 書き出しのファイル名。週：calendar-week-開始日_最終日.md／月：calendar-month-YYYY-MM.md */
export function periodFileName(p: Period): string {
  if (p.kind === "year") throw new Error("年のMarkdown書き出しは対象外です");
  return p.kind === "month" ? `calendar-month-${p.start.slice(0, 7)}.md` : `calendar-week-${p.start}_${addDays(p.end, -1)}.md`;
}

/** 期間にかかるか */
export function overlapsPeriod(start: string, end: string, p: Period): boolean {
  return start < `${p.end}T00:00` && end > `${p.start}T00:00`;
}

// ---------- カテゴリ ----------

export function colorKeyOf(e: { colorId: string | null }): string {
  return e.colorId ?? "default";
}

/** 色カテゴリの名前。空名は「他の色（色の名前）」 */
export function categoryName(key: string, settings: Settings): string {
  const label = (settings.colorLabels[key] ?? "").trim();
  if (label !== "") return label;
  return `他の色（${colorDisplayName(key)}）`;
}

/** カテゴリ（色キー）の大分類。本体は parentLogic（v2.2.0で自分で作れるようにした） */
export { parentOf };

// ---------- 集計 ----------

/** 主行動として集計する対象：実績・種別不明の時間指定イベント（終日・キャンセル・予定は除く） */
export function isMainEvent(e: CalendarEvent): boolean {
  return (e.kind === "actual" || e.kind === "unknown") && !e.allDay && e.status !== "cancelled";
}

/** 予定専用表示では、キャンセルしていない予定を実績と同じ時間計算に渡す。元データは変更しない。 */
export function planOnlyReviewEvents(events: CalendarEvent[]): CalendarEvent[] {
  return events.filter((e) => e.kind === "plan" && e.status !== "cancelled").map((e) => ({ ...e, kind: "actual" as const }));
}

/** ローカル時刻文字列 → 通し分（タイムゾーン・夏時間の影響を受けない） */
function absMin(local: string): number {
  return (
    Date.UTC(Number(local.slice(0, 4)), Number(local.slice(5, 7)) - 1, Number(local.slice(8, 10)), Number(local.slice(11, 13)), Number(local.slice(14, 16))) / 60000
  );
}

interface Span {
  s: number;
  t: number;
}
interface MainSpan extends Span {
  ev: CalendarEvent;
  key: string;
  people: boolean;
  detailOverride: string | null;
}
interface LabelSpan extends Span {
  label: string;
}

function mergeSpans(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.s - b.s || a.t - b.t);
  const out: Span[] = [];
  for (const sp of sorted) {
    const last = out[out.length - 1];
    if (last && sp.s <= last.t) last.t = Math.max(last.t, sp.t);
    else out.push({ s: sp.s, t: sp.t });
  }
  return out;
}

/**
 * ながら・場所を集計に使う時間（期間で切る前）。
 * 付いているイベントが集計対象（主行動）でなければ null。ただし終日の実績に付いたものは、ながら自身が時間を持つ場合だけ使う。
 */
export function reviewNagaraInterval(n: Nagara, events: Map<string, CalendarEvent>, openEnd?: string): { start: string; end: string } | null {
  if (n.eventId !== null) {
    const ev = events.get(n.eventId);
    if (!ev || ev.kind === "plan" || ev.status === "cancelled") return null;
    if (ev.allDay && (n.start === null || n.end === null)) return null;
  }
  return resolveNagara(n, events, openEnd);
}

export interface DayStat {
  date: string;
  byColor: Record<string, number>;
  byDetail: Record<string, number>;
  byNagara: Record<string, number>;
  people: number;
  unrecorded: number;
}

export interface LabelMinutes {
  label: string;
  minutes: number;
}

export interface NagaraSummary extends LabelMinutes {
  days: number;
  activities: Breakdown;
}

/** 場所ごとの時間。場所が1つだけのイベント＋場所セッションと、複数の場所を持つイベントを分けて持つ（二重計上しない） */
export interface PlaceMinutes {
  label: string;
  /** その場所だけにいた時間（場所が1つのイベント・場所セッション。重なりは1回だけ数える） */
  minutes: number;
  /** 複数の場所を持つイベントの時間（そのうちどれだけがこの場所かは分からない） */
  sharedMinutes: number;
}

export interface ReviewStats {
  periodMinutes: number;
  unrecorded: number;
  byColor: Record<string, number>;
  /** キーは「色キー\0区分名」。親カテゴリは色から決める */
  byDetail: Record<string, number>;
  /** 人がいる時間（主行動のうち people が空でないもの。等分後） */
  peopleMinutes: number;
  perDay: DayStat[];
  nagaraTotals: NagaraSummary[];
  placeTotals: PlaceMinutes[];
  /** 場所の大分類ごとの時間（label は大分類か「未分類」）。場所が複数でも大分類が1つなら「その大分類だけ」に入る */
  placeKindTotals: PlaceMinutes[];
}

const SEP = "\u0000";

/**
 * 期間の集計。主行動同士の重なりは、同時に存在する件数で等分する（分単位のスイープ）。
 * 期間内に絞ってから計算し、日の境目（0時）でも区切って日ごとの値も出す。
 * detail=false のときは、ながら・場所の集計を省く（前期間の差だけが欲しいとき）。
 */
export function computeReview(events: CalendarEvent[], nagara: Nagara[], period: Period, detail = true, cutoff?: string, settings?: Settings): ReviewStats {
  const P0 = absMin(`${period.start}T00:00`);
  const fullP1 = absMin(`${period.end}T00:00`);
  const P1 = cutoff === undefined ? fullP1 : Math.max(P0, Math.min(fullP1, absMin(cutoff)));
  const days = Math.round((fullP1 - P0) / 1440);
  const dayKeys = periodDays(period);

  const mains: MainSpan[] = [];
  for (const e of events) {
    if (!isMainEvent(e)) continue;
    const s = Math.max(absMin(e.start), P0);
    const t = Math.min(absMin(e.end), P1);
    if (t <= s) continue;
    mains.push({
      s, t, ev: e, key: colorKeyOf(e), people: e.people.length > 0, detailOverride: e.subcategory,
    });
  }
  // 継続中のセッションは、集計の終わり（現在の期間は現在時刻）まで続いているものとして数える
  const openEnd = cutoff ?? `${period.end}T00:00`;

  // ながら・場所：ラベルごとに期間内の区間をまとめる（同じラベルの重なりは1つに）
  const nagaraSpans = new Map<string, Span[]>();
  const placeSpans = new Map<string, Span[]>();
  const placeSharedSpans = new Map<string, Span[]>();
  const kindSpans = new Map<string, Span[]>();
  const kindSharedSpans = new Map<string, Span[]>();
  const kindOf = (label: string) => placeKindOf(label, settings) ?? UNCLASSIFIED;
  const pushSpan = (target: Map<string, Span[]>, label: string, sp: Span) => {
    const list = target.get(label) ?? [];
    list.push(sp);
    target.set(label, list);
  };
  if (detail) {
    // イベントの場所欄：場所が1つならその場所の時間、複数なら「複数の場所のうちの1つ」として分けて数える
    for (const m of mains) {
      const places = [...new Set(m.ev.places.map((p) => p.trim()).filter((p) => p !== ""))];
      for (const label of places) pushSpan(places.length === 1 ? placeSpans : placeSharedSpans, label, { s: m.s, t: m.t });
      const kinds = [...new Set(places.map(kindOf))];
      for (const k of kinds) pushSpan(kinds.length === 1 ? kindSpans : kindSharedSpans, k, { s: m.s, t: m.t });
    }
    const evMap = eventMap(events);
    for (const n of nagara) {
      const label = n.label.trim();
      if (label === "") continue;
      const iv = reviewNagaraInterval(n, evMap, openEnd);
      if (!iv) continue;
      const s = Math.max(absMin(iv.start), P0);
      const t = Math.min(absMin(iv.end), P1);
      if (t <= s) continue;
      pushSpan(n.type === "place" ? placeSpans : nagaraSpans, label, { s, t });
      if (n.type === "place") pushSpan(kindSpans, kindOf(label), { s, t });
    }
  }
  const mergedNagara: LabelSpan[] = [];
  const nagaraLabels: LabelMinutes[] = [];
  for (const [label, spans] of nagaraSpans) {
    let total = 0;
    for (const sp of mergeSpans(spans)) {
      mergedNagara.push({ label, s: sp.s, t: sp.t });
      total += sp.t - sp.s;
    }
    nagaraLabels.push({ label, minutes: total });
  }
  const spanTotal = (spans: Span[] | undefined) => mergeSpans(spans ?? []).reduce((sum, sp) => sum + (sp.t - sp.s), 0);
  const placeTotals: PlaceMinutes[] = [...new Set([...placeSpans.keys(), ...placeSharedSpans.keys()])].map((label) => ({
    label, minutes: spanTotal(placeSpans.get(label)), sharedMinutes: spanTotal(placeSharedSpans.get(label)),
  }));
  const placeKindTotals: PlaceMinutes[] = [...new Set([...kindSpans.keys(), ...kindSharedSpans.keys()])].map((label) => ({
    label, minutes: spanTotal(kindSpans.get(label)), sharedMinutes: spanTotal(kindSharedSpans.get(label)),
  }));
  const byMinutesDesc = (a: LabelMinutes, b: LabelMinutes) => b.minutes - a.minutes || a.label.localeCompare(b.label);
  nagaraLabels.sort(byMinutesDesc);
  const byPlaceMinutes = (a: PlaceMinutes, b: PlaceMinutes) =>
    b.minutes + b.sharedMinutes - (a.minutes + a.sharedMinutes) || b.minutes - a.minutes || a.label.localeCompare(b.label);
  placeTotals.sort(byPlaceMinutes);
  // 種類は時間の多い順。未分類は最後
  placeKindTotals.sort((a, b) => Number(a.label === UNCLASSIFIED) - Number(b.label === UNCLASSIFIED) || byPlaceMinutes(a, b));

  // スイープ（境目＝主行動・ながらの開始終了＋日の境目）
  const points = new Set<number>([P0, P1]);
  for (let d = 1; d < days; d++) if (P0 + d * 1440 < P1) points.add(P0 + d * 1440);
  for (const m of mains) {
    points.add(m.s);
    points.add(m.t);
  }
  for (const l of mergedNagara) {
    points.add(l.s);
    points.add(l.t);
  }
  const pts = [...points].sort((a, b) => a - b);
  mains.sort((a, b) => a.s - b.s);
  mergedNagara.sort((a, b) => a.s - b.s);

  const byColor: Record<string, number> = {};
  const byDetail: Record<string, number> = {};
  let unrecorded = 0;
  let peopleMinutes = 0;
  const perDay: DayStat[] = dayKeys.map((date) => ({ date, byColor: {}, byDetail: {}, byNagara: Object.create(null) as Record<string, number>, people: 0, unrecorded: 0 }));
  const activityTotals = new Map(nagaraLabels.map(({ label }) => [label, {
    byColor: {} as Record<string, number>,
    byDetail: {} as Record<string, number>,
    unrecorded: 0,
    days: new Set<string>(),
  }]));

  let mi = 0;
  let li = 0;
  let activeM: MainSpan[] = [];
  let activeL: LabelSpan[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const len = pts[i + 1] - a;
    if (len <= 0) continue;
    while (mi < mains.length && mains[mi].s <= a) activeM.push(mains[mi++]);
    while (li < mergedNagara.length && mergedNagara[li].s <= a) activeL.push(mergedNagara[li++]);
    activeM = activeM.filter((m) => m.t > a);
    activeL = activeL.filter((l) => l.t > a);
    const day = perDay[Math.min(days - 1, Math.floor((a - P0) / 1440))];
    const k = activeM.length;
    if (k === 0) {
      unrecorded += len;
      day.unrecorded += len;
    } else {
      const share = len / k;
      for (const m of activeM) {
        byColor[m.key] = (byColor[m.key] ?? 0) + share;
        day.byColor[m.key] = (day.byColor[m.key] ?? 0) + share;
        const detailName = subcategoryAt(m);
        const detailKey = `${m.key}${SEP}${detailName}`;
        byDetail[detailKey] = (byDetail[detailKey] ?? 0) + share;
        day.byDetail[detailKey] = (day.byDetail[detailKey] ?? 0) + share;
        if (m.people) {
          peopleMinutes += share;
          day.people += share;
        }
      }
    }
    for (const { label } of activeL) {
      day.byNagara[label] = (day.byNagara[label] ?? 0) + len;
      const activity = activityTotals.get(label)!;
      activity.days.add(day.date);
      if (k === 0) activity.unrecorded += len;
      for (const m of activeM) {
        const key = `${m.key}${SEP}${subcategoryAt(m)}`;
        activity.byColor[m.key] = (activity.byColor[m.key] ?? 0) + len / k;
        activity.byDetail[key] = (activity.byDetail[key] ?? 0) + len / k;
      }
    }
  }

  const nagaraTotals = nagaraLabels.map((entry) => {
    const activity = activityTotals.get(entry.label)!;
    return {
      ...entry,
      days: activity.days.size,
      activities: buildBreakdown({ ...activity, periodMinutes: entry.minutes, perDay: [] }, settings ?? defaultSettings()),
    };
  });
  return { periodMinutes: P1 - P0, unrecorded, byColor, byDetail, peopleMinutes, perDay, nagaraTotals, placeTotals, placeKindTotals };
}

/** 細分類は手で入れたものだけ（v1.8.0。題名の言葉・色・時刻から決める自動の分類は、本人前提なので外した） */
function subcategoryAt(m: MainSpan): string {
  return m.detailOverride?.trim() ?? "";
}

/** 明細で使う細分類。手で入れたものだけ（v1.8.0） */
export function eventSubcategories(e: CalendarEvent, _period?: Period, _cutoff?: string): string {
  return e.subcategory?.trim() ?? "";
}

// ---------- 階層（大分類 → カテゴリ → 細分類。v1.13.0） ----------

/** 細分類の行（カテゴリの中）。細分類が空の記録は「細分類なし」の1行 */
export interface BreakdownDetail {
  key: string;
  name: string;
  /** 手で入れた細分類か（false＝細分類なし） */
  named: boolean;
  minutes: number;
  /** その細分類があった日の数（0時をまたぐ記録は両方の日。v1.1.0） */
  days: number;
  ratio: number;
  /** カテゴリの中の割合 */
  parentRatio: number;
  color: string;
}
/** カテゴリの行（大分類の中）。細分類を手で入れた記録があれば details に内訳 */
export interface BreakdownChild {
  key: string;
  name: string;
  minutes: number;
  days: number;
  ratio: number;
  /** 大分類の中の割合 */
  parentRatio: number;
  color: string;
  /** 細分類の内訳。手で入れた細分類が1つも無ければ空（押しても開かない） */
  details: BreakdownDetail[];
}
export interface BreakdownParent {
  name: ParentCategory;
  minutes: number;
  ratio: number;
  children: BreakdownChild[];
  directDetails?: BreakdownDetail[];
}
export interface Breakdown {
  totalMinutes: number;
  parents: BreakdownParent[];
  unrecorded: { minutes: number; ratio: number };
}

type BreakdownStats = Pick<ReviewStats, "periodMinutes" | "unrecorded" | "byColor" | "byDetail" | "perDay">;

const EPS = 1e-9;

export function activeCategoryKeys(stats: Pick<ReviewStats, "byColor">, parent: ParentCategory, settings: Settings): string[] {
  return Object.keys(stats.byColor).filter((key) => stats.byColor[key] > EPS && parentOf(key, settings) === parent);
}

function singleActiveCategory(stats: Pick<ReviewStats, "byColor">, parent: ParentCategory, settings: Settings): string | undefined {
  const keys = activeCategoryKeys(stats, parent, settings);
  return keys.length === 1 ? keys[0] : undefined;
}

function unnamedDetail(category: string): string {
  return `${category}（${NO_DETAIL_LABEL}）`;
}
export const NO_DETAIL_LABEL = "細分類なし";

function detailNameOf(detailKey: string): string {
  return detailKey.split(SEP)[1] ?? "";
}

/** 色キーごと・細分類ごとの合計（期間全体） */
function liveDetailKeys(stats: BreakdownStats): string[] {
  return Object.keys(stats.byDetail).filter((k) => stats.byDetail[k] > EPS);
}

/** カテゴリ（色キー）の色：カレンダー本体で設定した色（v2.8.0。以前は大分類の中で多い順にパレットを割り当てていた） */
export function categoryColorOf(key: string): string {
  return colorHex(key);
}

function categoryColors(stats: BreakdownStats): Map<string, string> {
  return new Map(Object.keys(stats.byColor).map((key) => [key, categoryColorOf(key)]));
}

/** 細分類のキー同士の並び（名前の順。細分類なしが先）。色の割り当てと、同じ時間の行の並びに使う */
function byDetailKey(a: string, b: string): number {
  return a.localeCompare(b);
}

/**
 * カテゴリの中で、細分類へ名前の順にパレットを割り当てる（v2.8.0。時間の順位が入れ替わっても色が変わらない）。
 * 色を決めるだけで、行の並び（時間の多い順）とは別。extra（前期）にしかない細分類は、今期の細分類のあとに名前の順で続ける
 * （時間構成・積み上げ・前期間との差で、今期にある細分類の色がそろう）
 */
export function detailColors(stats: Pick<BreakdownStats, "byDetail">, extra?: Pick<BreakdownStats, "byDetail">): Map<string, string> {
  const live = (st: Pick<BreakdownStats, "byDetail">) => Object.keys(st.byDetail).filter((k) => st.byDetail[k] > EPS);
  const byColor = new Map<string, string[]>();
  const add = (keys: string[]) => {
    const fresh = keys.filter((k) => !(byColor.get(k.split(SEP)[0]) ?? []).includes(k)).sort(byDetailKey);
    for (const k of fresh) {
      const c = k.split(SEP)[0];
      byColor.set(c, [...(byColor.get(c) ?? []), k]);
    }
  };
  add(live(stats));
  if (extra) add(live(extra));
  const colors = new Map<string, string>();
  for (const list of byColor.values()) list.forEach((k, i) => colors.set(k, DETAIL_PALETTE[i % DETAIL_PALETTE.length]));
  return colors;
}

/** 日ごとの値で、その行の時間が1分以上ある日を数える（カテゴリは色キー、細分類は細分類のキー） */
function dayCounts(stats: BreakdownStats): { byColor: Map<string, number>; byDetail: Map<string, number> } {
  const byColor = new Map<string, number>();
  const byDetail = new Map<string, number>();
  for (const d of stats.perDay) {
    for (const [k, m] of Object.entries(d.byColor)) if (m >= 1 - EPS) byColor.set(k, (byColor.get(k) ?? 0) + 1);
    for (const [k, m] of Object.entries(d.byDetail)) if (m >= 1 - EPS) byDetail.set(k, (byDetail.get(k) ?? 0) + 1);
  }
  return { byColor, byDetail };
}

export function buildBreakdown(stats: BreakdownStats, settings: Settings): Breakdown {
  const total = stats.periodMinutes;
  const ratio = (m: number) => (total > 0 ? m / total : 0);
  const catColors = categoryColors(stats);
  const detColors = detailColors(stats);
  const days = dayCounts(stats);
  const parents: BreakdownParent[] = parentNamesOf(settings).map((name) => ({ name, minutes: 0, ratio: 0, children: [] }));
  const byName = new Map(parents.map((p) => [p.name as string, p]));
  const cats = new Map<string, BreakdownChild>();
  for (const k of liveDetailKeys(stats)) {
    const colorKey = k.split(SEP)[0];
    const minutes = stats.byDetail[k];
    let cat = cats.get(colorKey);
    if (!cat) {
      cat = { key: colorKey, name: categoryName(colorKey, settings), minutes: 0, days: days.byColor.get(colorKey) ?? 0, ratio: 0, parentRatio: 0, color: catColors.get(colorKey) ?? DETAIL_PALETTE[0], details: [] };
      cats.set(colorKey, cat);
      byName.get(parentOf(colorKey, settings))!.children.push(cat);
    }
    cat.minutes += minutes;
    const name = detailNameOf(k);
    cat.details.push({ key: k, name: name || NO_DETAIL_LABEL, named: name !== "", minutes, days: days.byDetail.get(k) ?? 0, ratio: ratio(minutes), parentRatio: 0, color: detColors.get(k) ?? DETAIL_PALETTE[0] });
  }
  for (const p of parents) {
    p.minutes = p.children.reduce((s, c) => s + c.minutes, 0);
    p.ratio = ratio(p.minutes);
    const direct = singleActiveCategory(stats, p.name, settings);
    for (const c of p.children) {
      c.ratio = ratio(c.minutes);
      c.parentRatio = p.minutes > 0 ? c.minutes / p.minutes : 0;
      if (c.key !== direct && !c.details.some((d) => d.named)) c.details = [];
      for (const d of c.details) d.parentRatio = c.minutes > 0 ? d.minutes / c.minutes : 0;
      c.details.sort((a, b) => b.minutes - a.minutes || byDetailKey(a.key, b.key));
    }
    if (direct) {
      const category = cats.get(direct)!;
      p.directDetails = category.details.map((d) => d.named ? d : { ...d, name: unnamedDetail(category.name) });
    }
    p.children.sort((a, b) => b.minutes - a.minutes || a.key.localeCompare(b.key));
  }
  return {
    totalMinutes: total,
    parents: parents.filter((p) => p.minutes > EPS),
    unrecorded: { minutes: stats.unrecorded, ratio: ratio(stats.unrecorded) },
  };
}

export function nagaraActivityRows(activities: Breakdown): { key: string; name: string; minutes: number; depth: number; leaf: boolean }[] {
  const rows = activities.parents.flatMap((parent) => [
    { key: parent.name, name: parent.name, minutes: parent.minutes, depth: 0, leaf: false },
    ...(parent.directDetails
      ? parent.directDetails.map((d) => ({ ...d, depth: 1, leaf: true }))
      : parent.children.flatMap((c) => [
          { ...c, depth: 1, leaf: c.details.length === 0 },
          ...c.details.map((d) => ({ ...d, depth: 2, leaf: true })),
        ])),
  ]);
  if (activities.unrecorded.minutes > EPS) rows.push({ key: "unrecorded", name: "主行動なし", minutes: activities.unrecorded.minutes, depth: 0, leaf: true });
  return rows;
}

/** 1日あたりの分（日数が0なら0） */
export function minutesPerDay(minutes: number, days: number): number {
  return days > 0 ? minutes / days : 0;
}

// ---------- 前期間との差 ----------

export interface DiffRow {
  name: string;
  now: number;
  prev: number;
  diff: number;
  /** 大分類・未記録は 0、カテゴリは 1、細分類は 2 */
  depth: 0 | 1 | 2;
  /** カテゴリ・細分類の行の大分類（v1.15.0 の横棒で使う） */
  parent?: ParentCategory;
  /** カテゴリの行の色キー（v1.15.0 の横棒の色） */
  key?: string;
  /** 細分類の行のカテゴリの色キー（v2.3.0 の横棒の3段目） */
  category?: string;
  /** 細分類の行のキー（v2.8.0。時間構成と同じ色を引く） */
  detailKey?: string;
}

/** 今期・前期・差（評価の言葉は付けない）。大分類の下にカテゴリ、その下に細分類（手で入れたものがあるときだけ）、最後に未記録。
 *  並びは時間構成（buildBreakdown）と同じ（v2.8.0で差の棒もこの順にした）：大分類は設定の順、カテゴリ・細分類は今期の多い順、同じ時間ならキーの順。
 *  前期にしかない大分類は設定の位置、前期にしかないカテゴリ・細分類は今期0なので同じ親の中の最後 */
export function buildDiffRows(cur: ReviewStats, prev: ReviewStats, settings: Settings): DiffRow[] {
  const keys = [...new Set([...Object.keys(cur.byDetail), ...Object.keys(prev.byDetail)])]
    .filter((k) => (cur.byDetail[k] ?? 0) > EPS || (prev.byDetail[k] ?? 0) > EPS);
  const cats = new Map<string, { now: number; prev: number; details: Array<{ key: string; name: string; named: boolean; now: number; prev: number }> }>();
  for (const k of keys) {
    const colorKey = k.split(SEP)[0];
    const c = cats.get(colorKey) ?? { now: 0, prev: 0, details: [] };
    const now = cur.byDetail[k] ?? 0;
    const pv = prev.byDetail[k] ?? 0;
    c.now += now;
    c.prev += pv;
    const name = detailNameOf(k);
    c.details.push({ key: k, name: name || NO_DETAIL_LABEL, named: name !== "", now, prev: pv });
    cats.set(colorKey, c);
  }
  const rows: DiffRow[] = [];
  for (const parent of parentNamesOf(settings)) {
    const kids = [...cats]
      .filter(([key]) => parentOf(key, settings) === parent)
      .map(([key, x]) => ({ key, name: categoryName(key, settings), ...x }))
      .sort((a, b) => b.now - a.now || a.key.localeCompare(b.key));
    if (kids.length === 0) continue;
    const now = kids.reduce((s, x) => s + x.now, 0);
    const pv = kids.reduce((s, x) => s + x.prev, 0);
    rows.push({ name: parent, now, prev: pv, diff: now - pv, depth: 0 });
    const direct = singleActiveCategory(cur, parent, settings);
    for (const x of kids) {
      if (x.key !== direct) rows.push({ name: x.name, now: x.now, prev: x.prev, diff: x.now - x.prev, depth: 1, parent, key: x.key });
      if (x.key !== direct && !x.details.some((d) => d.named)) continue;
      for (const d of [...x.details].sort((a, b) => b.now - a.now || byDetailKey(a.key, b.key))) {
        const directDetail = x.key === direct;
        rows.push({ name: directDetail && !d.named ? unnamedDetail(x.name) : d.name, now: d.now, prev: d.prev, diff: d.now - d.prev,
          depth: directDetail ? 1 : 2, parent, category: x.key, detailKey: d.key });
      }
    }
  }
  rows.push({ name: "未記録", now: cur.unrecorded, prev: prev.unrecorded, diff: cur.unrecorded - prev.unrecorded, depth: 0 });
  return rows;
}

// ---------- 棒グラフ ----------

export type BarTarget = { type: "parent"; name: ParentCategory } | { type: "color"; key: string } | { type: "people" } | { type: "nagara" };

/** 棒グラフの初めの対象：睡眠の役割の大分類 */
export function defaultBarTarget(settings: Settings): BarTarget {
  return { type: "parent", name: sleepParentOf(settings) };
}

export function barTargetId(t: BarTarget): string {
  return t.type === "parent" ? `parent:${t.name}` : t.type === "color" ? `color:${t.key}` : t.type;
}

export function parseBarTarget(id: string, settings: Settings): BarTarget {
  if (id === "nagara") return { type: "nagara" };
  if (id === "people") return { type: "people" };
  if (id.startsWith("color:")) return { type: "color", key: id.slice(6) };
  const name = id.slice(7);
  return parentNamesOf(settings).includes(name) ? { type: "parent", name } : defaultBarTarget(settings);
}

/** 日ごとの分（主行動のみ。ながらは含めない） */
export function barSeries(stats: ReviewStats, target: BarTarget, settings: Settings): Array<{ date: string; minutes: number }> {
  return stats.perDay.map((d) => {
    let minutes = 0;
    if (target.type === "people") minutes = d.people;
    else if (target.type === "nagara") minutes = Object.values(d.byNagara).reduce((sum, value) => sum + value, 0);
    else if (target.type === "color") minutes = d.byColor[target.key] ?? 0;
    else for (const [key, m] of Object.entries(d.byColor)) if (parentOf(key, settings) === target.name) minutes += m;
    return { date: d.date, minutes };
  });
}

export interface StackedSegment {
  key: string;
  label: string;
  minutes: number;
  color: string;
}

export interface StackedDay {
  date: string;
  segments: StackedSegment[];
}

/**
 * 日ごとの積み上げ（v1.13.0で時間構成と同じ段にした）。大分類を選ぶとその中のカテゴリ、
 * カテゴリを選ぶとその中の細分類（手で入れた細分類が無ければカテゴリ1色）、人は単色。
 */
export function stackedBarSeries(stats: ReviewStats, target: BarTarget, settings: Settings): StackedDay[] {
  const catColors = categoryColors(stats);
  const detColors = detailColors(stats);
  const namedInColor = (key: string) => liveDetailKeys(stats).some((k) => k.split(SEP)[0] === key && detailNameOf(k) !== "");
  const direct = target.type === "parent" ? singleActiveCategory(stats, target.name, settings) : undefined;
  const colorKey = target.type === "color" ? target.key : direct;
  const showDetails = colorKey !== undefined && (direct !== undefined || namedInColor(colorKey));
  const sort = (a: StackedSegment, b: StackedSegment) => b.minutes - a.minutes || a.label.localeCompare(b.label);
  return stats.perDay.map((d) => {
    if (target.type === "people") return { date: d.date, segments: [{ key: "people", label: "人がいる時間", minutes: d.people, color: "#EC407A" }] };
    if (target.type === "nagara") return { date: d.date, segments: Object.entries(d.byNagara)
      .map(([label, minutes]) => ({ key: label, label, minutes, color: detailColor(`nagara:${label}`) })).sort(sort) };
    if (colorKey !== undefined) {
      const name = categoryName(colorKey, settings);
      if (!showDetails) {
        return { date: d.date, segments: [{ key: colorKey, label: name, minutes: d.byColor[colorKey] ?? 0, color: catColors.get(colorKey) ?? detailColor(colorKey) }] };
      }
      const segments = Object.entries(d.byDetail)
        .filter(([k, m]) => m > EPS && k.split(SEP)[0] === colorKey)
        .map(([k, minutes]) => ({ key: k, label: detailNameOf(k) || (direct ? unnamedDetail(name) : NO_DETAIL_LABEL), minutes, color: detColors.get(k) ?? DETAIL_PALETTE[0] }))
        .sort(sort);
      return { date: d.date, segments };
    }
    if (target.type !== "parent") return { date: d.date, segments: [] };
    const segments = Object.entries(d.byColor)
      .filter(([k, m]) => m > EPS && parentOf(k, settings) === target.name)
      .map(([k, minutes]) => ({ key: k, label: categoryName(k, settings), minutes, color: catColors.get(k) ?? DETAIL_PALETTE[0] }))
      .sort(sort);
    return { date: d.date, segments };
  });
}

/** 集計の行に順番に割り当てる色。隣り合う順位で似た色にならない並び */
const DETAIL_PALETTE = ["#5C6BC0", "#26A69A", "#FFB300", "#EC407A", "#8D6E63", "#42A5F5", "#66BB6A", "#AB47BC", "#EF5350", "#78909C", "#26C6DA", "#D4E157"];

/** 名前から決まる色（ながらのラベル・色カテゴリ単色の棒に使う） */
export function detailColor(key: string): string {
  const palette = ["#5C6BC0", "#26A69A", "#EF5350", "#FFB300", "#8D6E63", "#42A5F5", "#AB47BC", "#66BB6A", "#EC407A"];
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

function localFromAbsMin(value: number): string {
  const d = new Date(value * 60000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 今期が途中なら現在時刻、過去なら期間末、未来なら期間初を返す。 */
export function periodCutoff(period: Period, nowLocal: string): string {
  const start = `${period.start}T00:00`;
  const end = `${period.end}T00:00`;
  if (nowLocal <= start) return start;
  if (nowLocal >= end) return end;
  return nowLocal;
}

/** 現在期間との比較用に、前期間の同じ経過時間地点を返す。 */
export function equivalentPreviousCutoff(period: Period, previous: Period, nowLocal: string): string {
  const elapsed = absMin(periodCutoff(period, nowLocal)) - absMin(`${period.start}T00:00`);
  const prevStart = absMin(`${previous.start}T00:00`);
  const prevEnd = absMin(`${previous.end}T00:00`);
  return localFromAbsMin(Math.min(prevEnd, prevStart + Math.max(0, elapsed)));
}

// ---------- 未確定・予定の変更 ----------

/** 期間にかかる未確定の予定（開始順） */
export function unconfirmedInPeriod(events: CalendarEvent[], period: Period, nowLocal: string): CalendarEvent[] {
  const linked = linkedPlanIds(events);
  return events
    .filter((e) => overlapsPeriod(e.start, e.end, period) && isUnconfirmed(e, linked, nowLocal))
    .sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

/** 期間にかかる、まだ終わっていない有効な予定（実績がリンクされたものを除く。開始順） */
export function upcomingInPeriod(events: CalendarEvent[], period: Period, nowLocal: string): CalendarEvent[] {
  const linked = linkedPlanIds(events);
  return events
    .filter((e) => e.kind === "plan" && e.status === "active" && !linked.has(e.id) && e.end >= nowLocal && overlapsPeriod(e.start, e.end, period))
    .sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

/** 期間にかかるキャンセルした予定（開始順） */
export function cancelledInPeriod(events: CalendarEvent[], period: Period): CalendarEvent[] {
  return events
    .filter((e) => e.kind === "plan" && e.status === "cancelled" && overlapsPeriod(e.start, e.end, period))
    .sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

export interface PlanChange {
  planId: string;
  title: string;
  changedAt: string;
  diffs: SnapshotDiff[];
}

/**
 * 予定の変更（変更前→後）。各履歴の「変更前」と、次の履歴（無ければ現在の予定）との差。
 * 変更前または変更後の予定が期間にかかるものだけ。変更日時の古い順。
 */
export function planChangesInPeriod(events: CalendarEvent[], revisions: PlanRevision[], period: Period): PlanChange[] {
  const evMap = eventMap(events);
  const byPlan = new Map<string, PlanRevision[]>();
  for (const r of revisions) {
    const list = byPlan.get(r.planId) ?? [];
    list.push(r);
    byPlan.set(r.planId, list);
  }
  const out: PlanChange[] = [];
  for (const [planId, list] of byPlan) {
    const ev = evMap.get(planId);
    if (!ev) continue;
    list.sort((a, b) => a.changedAt.localeCompare(b.changedAt));
    for (let i = 0; i < list.length; i++) {
      const before = list[i].snapshot;
      const after = i + 1 < list.length ? list[i + 1].snapshot : snapshotOf(ev);
      if (!overlapsPeriod(before.start, before.end, period) && !overlapsPeriod(after.start, after.end, period)) continue;
      const diffs = diffSnapshots(before, after);
      if (diffs.length > 0) out.push({ planId, title: after.title, changedAt: list[i].changedAt, diffs });
    }
  }
  return out.sort((a, b) => a.changedAt.localeCompare(b.changedAt));
}

/** ISO（UTC）の変更日時 → ローカル表示用 YYYY-MM-DDTHH:mm */
export function localFromIso(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 16) : toLocal(d);
}

// ---------- 書式 ----------

/** 例：42時間15分／168時間／15分／0分 */
export function formatDuration(minutes: number): string {
  const m = Math.round(Math.abs(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}分`;
  return r === 0 ? `${h}時間` : `${h}時間${r}分`;
}

export function formatPercent(minutes: number, total: number): string {
  return total > 0 ? `${((minutes / total) * 100).toFixed(1)}%` : "0.0%";
}

/** 例：42時間15分（25.1%）。分母は一覧の見出しに1度だけ出す。 */
export function formatShare(minutes: number, total: number): string {
  return `${formatDuration(minutes)}（${formatPercent(minutes, total)}）`;
}

/** 差：+1時間5分／−30分／±0分 */
export function formatSigned(diff: number): string {
  const m = Math.round(diff);
  if (m === 0) return "±0分";
  return `${m > 0 ? "+" : "−"}${formatDuration(m)}`;
}
