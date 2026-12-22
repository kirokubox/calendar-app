// 実績の分割の純粋ロジック（v3.0.0）。区切りの追加・移動・削除、同時行動の配分、保存内容の組み立て。
import { addDays, addMinutes, datePart, diffMinutes, joinLocal } from "./dateUtils.js";
import { eventDefaults } from "./migrate.js";
import type { CalendarEvent, ColorId, Nagara } from "./types.js";

/** 1つの区間で直せる内容。時刻は区切りから決まる */
export interface SplitPart {
  key: string;
  title: string;
  colorId: ColorId;
  subcategory: string | null;
  people: string[];
  places: string[];
}

export interface SplitDraft {
  start: string;
  end: string;
  /** 区切りの時刻（早い順）。区間はこれより1つ多い */
  cuts: string[];
  parts: SplitPart[];
}

/** 時刻のある実績・種別不明で、1分より長いものだけ分けられる */
export function canSplit(e: CalendarEvent): boolean {
  return e.kind !== "plan" && !e.allDay && diffMinutes(e.start, e.end) > 1;
}

export function initialSplit(e: CalendarEvent): SplitDraft {
  return {
    start: e.start,
    end: e.end,
    cuts: [],
    parts: [{ key: "0", title: e.title, colorId: e.colorId, subcategory: e.subcategory, people: [...e.people], places: [...e.places] }],
  };
}

export function partRange(d: SplitDraft, index: number): { start: string; end: string } {
  return { start: index === 0 ? d.start : d.cuts[index - 1], end: index === d.cuts.length ? d.end : d.cuts[index] };
}

/** 区切りに選べる範囲（両端を含む）。index＝動かす区切り、null＝新しく足す */
export function cutLimits(d: SplitDraft, index: number | null): { min: string; max: string } {
  const lo = index === null || index === 0 ? d.start : d.cuts[index - 1];
  const hi = index === null || index === d.cuts.length - 1 ? d.end : d.cuts[index + 1];
  return { min: addMinutes(lo, 1), max: addMinutes(hi, -1) };
}

/** 時刻だけを選んだときに当てはまる日。2つ以上なら日付も選んでもらう。範囲の外なら空 */
export function cutDatesFor(limits: { min: string; max: string }, time: string): string[] {
  if (time === "") return [];
  const days: string[] = [];
  for (let day = datePart(limits.min); day <= datePart(limits.max); day = addDays(day, 1)) {
    const at = joinLocal(day, time);
    if (at >= limits.min && at <= limits.max) days.push(day);
  }
  return days;
}

/** その時刻に区切れるか。index＝動かす区切り、null＝新しく足す */
export function isValidCut(d: SplitDraft, index: number | null, at: string): boolean {
  const { min, max } = cutLimits(d, index);
  return at >= min && at <= max && !d.cuts.some((c, i) => i !== index && c === at);
}

/** 区切りを足す。その時刻を含む区間を2つに分け、後ろは同じ内容を引き継ぐ */
export function addCut(d: SplitDraft, at: string, key: string): SplitDraft {
  if (!isValidCut(d, null, at)) return d;
  const index = d.cuts.filter((c) => c < at).length;
  const source = d.parts[index];
  const back: SplitPart = { ...source, key, people: [...source.people], places: [...source.places] };
  return {
    ...d,
    cuts: [...d.cuts.slice(0, index), at, ...d.cuts.slice(index)],
    parts: [...d.parts.slice(0, index + 1), back, ...d.parts.slice(index + 1)],
  };
}

/** 区切りを動かす。区間の内容は変えない。隣の区切りは越えられない */
export function moveCut(d: SplitDraft, index: number, at: string): SplitDraft {
  if (!isValidCut(d, index, at)) return d;
  return { ...d, cuts: d.cuts.map((c, i) => (i === index ? at : c)) };
}

/** 区切りを消す。前の区間の内容を残し、後ろの内容は消える */
export function removeCut(d: SplitDraft, index: number): SplitDraft {
  return { ...d, cuts: d.cuts.filter((_, i) => i !== index), parts: d.parts.filter((_, i) => i !== index + 1) };
}

export function samePart(a: SplitPart, b: SplitPart): boolean {
  const pick = (p: SplitPart) => JSON.stringify([p.title.trim(), p.colorId, p.subcategory, p.people, p.places]);
  return pick(a) === pick(b);
}

/**
 * 元の記録に付いた同時行動（昔の「場所」の種類も含む）を区間へ配る。
 * 全体の物は全区間へ。時間指定の物は区間ごとに切り、記録の外にはみ出した分は前を先頭・後ろを末尾に残す（合計は変わらない）。
 * いつも元の記録から配り直すので、区切りを何度動かしても減らない。独立したセッションには触れない。
 */
export function distributeNagara(d: SplitDraft, own: Nagara[]): Array<Array<{ source: Nagara; start: string | null; end: string | null }>> {
  return d.parts.map((_, i) => {
    const range = partRange(d, i);
    const out: Array<{ source: Nagara; start: string | null; end: string | null }> = [];
    for (const n of own) {
      if (n.start === null || n.end === null) {
        // 開始か終了の片方だけの壊れた記録は、増やさず先頭に残す
        if ((n.start === null && n.end === null) || i === 0) out.push({ source: n, start: n.start, end: n.end });
        continue;
      }
      const start = i === 0 || n.start > range.start ? n.start : range.start;
      const end = i === d.parts.length - 1 || n.end < range.end ? n.end : range.end;
      if (start < end) out.push({ source: n, start, end });
    }
    return out;
  });
}

/**
 * 保存する内容。先頭は元の記録をそのまま使い（id・写真・メモ・取り込みと繰り返しの印が残る）、終わりだけ縮める。
 * 後ろは新しい記録。元の予定とのひもづけは全区間に入れる。
 */
export function buildSplit(event: CalendarEvent, d: SplitDraft, nagara: Nagara[], stamp: string, newId: () => string): { putEvents: CalendarEvent[]; putNagara: Nagara[] } {
  const putEvents = d.parts.map((p, i): CalendarEvent => {
    const content = {
      title: p.title.trim(), colorId: p.colorId, subcategory: p.subcategory, people: [...p.people], places: [...p.places],
      ...partRange(d, i), updatedAt: stamp,
    };
    if (i === 0) return { ...event, ...content };
    return {
      ...eventDefaults(), ...content,
      id: newId(), allDay: false, kind: event.kind, planId: event.planId, status: event.status, cancelReason: event.cancelReason, createdAt: stamp,
    };
  });
  const own = nagara.filter((n) => n.eventId === event.id);
  const used = new Set<string>();
  const putNagara: Nagara[] = [];
  distributeNagara(d, own).forEach((items, i) => {
    for (const { source, start, end } of items) {
      const eventId = putEvents[i].id;
      // 1つ目の区間は元の記録を使い、2つ目からは写しを作る
      if (!used.has(source.id)) {
        used.add(source.id);
        if (source.eventId !== eventId || source.start !== start || source.end !== end) putNagara.push({ ...source, eventId, start, end, updatedAt: stamp });
      } else putNagara.push({ ...source, id: newId(), eventId, start, end, createdAt: stamp, updatedAt: stamp });
    }
  });
  return { putEvents, putNagara };
}
