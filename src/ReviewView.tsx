import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { savedRecordItems } from "./recordItems";
import { parentColorOf, parentNamesOf } from "./parentLogic";
import { formatShortDate } from "./dateUtils";
import { displayTitle } from "./eventLogic";
import { Icon } from "./Icon";
import { detourThreshold, formatClock, markerTimeRows, pairSummaries, sleepStarts, suggestPairs, pairEndLabel } from "./markerLogic";
import { newId } from "./storage";
import { diffBars, type DiffBar } from "./diffBars";
import { initialTrendDate, monthlyTrend, yearMonths, yearPeople, yearPlaces } from "./yearLogic";
import { placeReviewHiddenOf } from "./placeLogic";
import { PieChart, StackedBarChart, StackedDetailPanel, type PieSlice } from "./ReviewCharts";
import { availableReviewSections, hiddenReviewSections, isReviewSectionVisible, moveReviewSection, reviewSectionOrder, REVIEW_SECTIONS } from "./reviewSections";
import {
  activeCategoryKeys, nagaraActivityRows, defaultBarTarget, barTargetId, buildBreakdown, minutesPerDay, buildDiffRows, categoryName, computeReview, formatDuration, formatPercent, formatShare,
  categoryColorOf, detailColor, detailColors, equivalentPreviousCutoff, formatSigned, parentOf, periodCutoff, periodLabel, periodOf, planOnlyReviewEvents, shiftPeriod, stackedBarSeries,
  unconfirmedInPeriod, type BarTarget, type PeriodKind,
} from "./reviewLogic";
import type { ActiveSleep, CalendarEvent, Marker, Nagara, ParentCategory, Settings } from "./types";

interface Props {
  events: CalendarEvent[];
  nagara: Nagara[];
  markers: Marker[];
  /** 記録中の睡眠（区間の「就寝」に使う。v1.9.0） */
  activeSleep?: ActiveSleep | null;
  settings: Settings;
  nowLocal: string;
  kind: PeriodKind;
  anchor: string;
  onChange: (kind: PeriodKind, anchor: string) => void;
  onOpenEvent: (event: CalendarEvent) => void;
  /** 人の名前を押したとき：その人との記録を検索画面で開く */
  onOpenPerson: (name: string) => void;
  onSaveSettings: (settings: Settings) => Promise<void>;
}

const KIND_LABEL: Record<PeriodKind, string> = { week: "週", month: "月", year: "年" };

/** 振り返り画面：時間構成（円グラフ）・前期間との差・棒グラフ・ながら/場所・未確定の予定 */
export default function ReviewView({ events, nagara, markers, activeSleep = null, settings, nowLocal, kind, anchor, onChange, onOpenEvent, onOpenPerson, onSaveSettings }: Props) {
  const [drill, setDrill] = useState<ParentCategory | null>(null);
  // 時間構成の3段目（v1.13.0）：大分類の中で押したカテゴリ（色キー）
  const [drillCat, setDrillCat] = useState<string | null>(null);
  const [target, setTarget] = useState<BarTarget>(() => defaultBarTarget(settings));
  const [openTravel, setOpenTravel] = useState<string | null>(null);
  const [openTime, setOpenTime] = useState<string | null>(null);
  const [showAllTimes, setShowAllTimes] = useState(false);
  const [includeRoutine, setIncludeRoutine] = useState(false);
  const [showAllPeople, setShowAllPeople] = useState(false);
  const [showAllPlaces, setShowAllPlaces] = useState(false);
  const [editingSections, setEditingSections] = useState(false);
  const [sectionOrder, setSectionOrder] = useState(() => reviewSectionOrder(settings.reviewSectionOrder));
  const sectionOrderRef = useRef(sectionOrder);
  const draggedSection = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  useEffect(() => {
    const next = reviewSectionOrder(settings.reviewSectionOrder);
    sectionOrderRef.current = next;
    setSectionOrder(next);
  }, [settings.reviewSectionOrder]);
  // 推移グラフで押した日・月（v1.5.0）。期間や対象を切り替えたら外れるよう、そのときの条件ごと覚える
  const [trendPick, setTrendPick] = useState<{ ctx: string; date: string | null } | null>(null);
  const [monthPick, setMonthPick] = useState<string | null>(null);
  const [openNagara, setOpenNagara] = useState<string | null>(null);
  const nagaraListScroll = useRef(0);
  const overviewBody = useRef<HTMLDivElement>(null);
  const detailBody = useRef<HTMLDivElement>(null);
  const nagaraOpened = useRef(false);
  const [nagaraPick, setNagaraPick] = useState<{ ctx: string; date: string | null } | null>(null);

  const period = useMemo(() => periodOf(kind, anchor, settings.weekStartDay), [kind, anchor, settings.weekStartDay]);
  const reviewEvents = useMemo(() => settings.planOnly ? planOnlyReviewEvents(events) : events, [events, settings.planOnly]);
  const reviewNagara = useMemo(() => settings.planOnly ? [] : nagara, [settings.planOnly, nagara]);
  const prevPeriod = useMemo(() => shiftPeriod(period, -1), [period]);
  const cutoff = useMemo(() => periodCutoff(period, nowLocal), [period, nowLocal]);
  const prevCutoff = useMemo(() => equivalentPreviousCutoff(period, prevPeriod, nowLocal), [period, prevPeriod, nowLocal]);
  const stats = useMemo(() => computeReview(reviewEvents, reviewNagara, period, true, cutoff, settings), [reviewEvents, reviewNagara, period, cutoff, settings]);
  const prevStats = useMemo(() => computeReview(reviewEvents, reviewNagara, prevPeriod, false, prevCutoff, settings), [reviewEvents, reviewNagara, prevPeriod, prevCutoff, settings]);
  const breakdown = useMemo(() => buildBreakdown(stats, settings), [stats, settings]);
  const diffRows = useMemo(() => buildDiffRows(stats, prevStats, settings), [stats, prevStats, settings]);
  const bars = useMemo(() => diffBars(diffRows), [diffRows]);
  const [showDiffTable, setShowDiffTable] = useState(false);
  // 差の横棒で開いている大分類（v1.15.0。押すとその中のカテゴリの棒が開く）
  const [openDiff, setOpenDiff] = useState<string | null>(null);
  // 差の横棒で開いているカテゴリ（v2.3.0。押すとその中の細分類の棒が開く）
  const [openDiffCategory, setOpenDiffCategory] = useState<string | null>(null);
  // v2.8.0：差の棒の色は時間構成と同じ。カテゴリは設定色、細分類はカテゴリの中の名前の順（前期にしかない細分類は今期の細分類のあと）
  const diffDetailColors = useMemo(() => detailColors(stats, prevStats), [stats, prevStats]);
  const effectiveTarget = target.type === "color" && activeCategoryKeys(stats, parentOf(target.key, settings), settings).length <= 1
    ? { type: "parent" as const, name: parentOf(target.key, settings) }
    : target;
  const stackedBars = useMemo(() => stackedBarSeries(stats, effectiveTarget, settings), [stats, effectiveTarget, settings]);
  const trendBars = useMemo(() => kind === "year" ? monthlyTrend(stackedBars) : stackedBars, [kind, stackedBars]);
  const months = useMemo(() => kind === "year" ? yearMonths(stats, settings) : [], [kind, stats, settings]);
  const topPeople = useMemo(() => yearPeople(reviewEvents, period, cutoff, nowLocal, includeRoutine, settings), [reviewEvents, period, cutoff, nowLocal, includeRoutine, settings]);
  const topPlaces = useMemo(() => yearPlaces(stats, reviewEvents, reviewNagara, period, cutoff, includeRoutine, settings), [stats, reviewEvents, reviewNagara, period, cutoff, includeRoutine, settings]);
  // マーカー（v1.9.0）：名前ごとの時刻と、自分で持つ区間。区間が無ければ、続けて打っている組を1つ勧める
  const sleeps = useMemo(() => sleepStarts(events, settings, activeSleep), [events, settings, activeSleep]);
  const travel = useMemo(
    () => pairSummaries(markers, settings.markerPairs ?? [], sleeps, period.start, period.end).filter((r) => r.rows.length > 0),
    [markers, settings.markerPairs, sleeps, period],
  );
  const markerTimes = useMemo(() => markerTimeRows(markers, settings, period.start, period.end, nowLocal.slice(0, 10)), [markers, settings, period, nowLocal]);
  const pairSuggestion = useMemo(
    () => travel.length === 0 ? suggestPairs(markers, settings.markerPairs ?? [], sleeps, nowLocal.slice(0, 10))[0] ?? null : null,
    [travel.length, markers, settings.markerPairs, sleeps, nowLocal],
  );
  const selectedNagara = stats.nagaraTotals.find((n) => n.label === openNagara);
  const nagaraTrend = useMemo(() => {
    const days = stackedBarSeries(stats, { type: "nagara" }, settings).map((day) => ({
      ...day, segments: day.segments.filter((segment) => segment.key === openNagara),
    }));
    return kind === "year" ? monthlyTrend(days) : days;
  }, [stats, settings, openNagara, kind]);
  const trendCtx = `${kind}|${period.start}|${barTargetId(target)}|${settings.planOnly ? 1 : 0}`;
  const nagaraCtx = `${kind}|${period.start}|${openNagara}`;
  const todayKey = nowLocal.slice(0, 10);
  const firstTrendSelection = (days: typeof trendBars) => initialTrendDate(days, period, todayKey);
  const trendSelected = trendPick?.ctx === trendCtx ? trendPick.date : firstTrendSelection(trendBars);
  const nagaraSelected = nagaraPick?.ctx === nagaraCtx ? nagaraPick.date : firstTrendSelection(nagaraTrend);
  useEffect(() => setTrendPick(null), [trendCtx]);
  useEffect(() => setNagaraPick(null), [nagaraCtx]);
  useEffect(() => {
    if (selectedNagara) {
      detailBody.current?.scrollTo(0, 0);
      nagaraOpened.current = true;
    } else if (nagaraOpened.current) {
      // 詳細から戻ったときだけ。開いた直後は、下部タブで離れる前の位置（navigation.ts）を崩さない
      nagaraOpened.current = false;
      overviewBody.current?.scrollTo(0, nagaraListScroll.current);
    }
  }, [selectedNagara?.label]);
  const trendDay = trendBars.find((d) => d.date === trendSelected);
  const nagaraDay = nagaraTrend.find((d) => d.date === nagaraSelected);
  const unconfirmed = useMemo(() => settings.planOnly ? [] : unconfirmedInPeriod(events, period, nowLocal), [events, period, nowLocal, settings.planOnly]);

  const total = breakdown.totalMinutes;
  const isCurrent = periodOf(kind, todayKey, settings.weekStartDay).start === period.start;
  const partialPeriod = cutoff < `${period.end}T00:00`;
  const drilled = drill ? breakdown.parents.find((p) => p.name === drill) ?? null : null;
  const drilledCat = drilled && drillCat ? drilled.children.find((c) => c.key === drillCat && c.details.length > 0) ?? null : null;
  const openParent = (name: ParentCategory | null) => { setDrill(name); setDrillCat(null); };

  const changePeriod = (nextKind: PeriodKind, nextAnchor: string) => {
    setMonthPick(null);
    if (nextKind !== kind) overviewBody.current?.scrollTo(0, 0);
    onChange(nextKind, nextAnchor);
  };
  const move = (dir: 1 | -1) => changePeriod(kind, shiftPeriod(period, dir).start);

  // 予定だけで使うときは「記録していない」ではなく「予定が無い」時間なので、名前だけ変える（数え方は同じ）
  const unrecordedLabel = settings.planOnly ? "予定なし" : "未記録";
  const shownMonth = months.find((m) => m.month === monthPick);
  const monthCategories = [...parentNamesOf(settings), "未記録"];
  const detailRows = drilled?.directDetails ?? drilledCat?.details;
  const slices: PieSlice[] = detailRows
    ? detailRows.map((d) => ({ key: d.key, label: d.name, value: d.minutes, color: d.color }))
    : drilled
    ? drilled.children.map((c) => ({ key: c.key, label: c.name, value: c.minutes, color: c.color }))
    : [
        ...breakdown.parents.map((p) => ({ key: p.name, label: p.name, value: p.minutes, color: parentColorOf(p.name, settings) })),
        { key: "未記録", label: unrecordedLabel, value: breakdown.unrecorded.minutes, color: parentColorOf("未記録", settings) },
      ];

  const visible = (key: string) => isReviewSectionVisible(settings, key);
  const selectedParent = target.type === "parent" ? target.name : target.type === "color" ? parentOf(target.key, settings) : null;
  const parentColors = selectedParent ? activeCategoryKeys(stats, selectedParent, settings) : [];
  const showNagaraTarget = !settings.planOnly && savedRecordItems(settings).nagara;
  const toggleSection = (key: string) => {
    const current = hiddenReviewSections(settings);
    const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
    void onSaveSettings({ ...settings, hiddenReviewSections: next });
  };
  const onOrderPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!draggedSection.current) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-review-key]")?.dataset.reviewKey;
    setDropTarget(target && target !== draggedSection.current ? target : null);
  };
  const onOrderPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const from = draggedSection.current;
    if (!from) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-review-key]")?.dataset.reviewKey;
    event.currentTarget.releasePointerCapture(event.pointerId);
    draggedSection.current = null;
    setDropTarget(null);
    if (!target || target === from) return;
    const next = moveReviewSection(sectionOrderRef.current, from, target);
    sectionOrderRef.current = next;
    setSectionOrder(next);
    void onSaveSettings({ ...settings, reviewSectionOrder: next });
  };

  // 人・場所の「除く／含める」（v1.0.0で上の段から各節の中へ移した。本人「人と場所を含めるの機能の違い意味がわかんない」）
  // 外す場所の種類は設定で選ぶ（v2.0.0。初めは家・職場・移動）
  const routineWords = ["仕事の記録", "通勤", ...placeReviewHiddenOf(settings)].join("・");
  const routineFilter = (
    <div className="review-routine-filter">
      <span>いつもの記録を</span>
      <div className="segmented" role="group" aria-label={`${routineWords}を数えるか`}>
        <button type="button" className={!includeRoutine ? "on" : ""} aria-pressed={!includeRoutine} onClick={() => { setIncludeRoutine(false); setShowAllPeople(false); setShowAllPlaces(false); }}>除く</button>
        <button type="button" className={includeRoutine ? "on" : ""} aria-pressed={includeRoutine} onClick={() => { setIncludeRoutine(true); setShowAllPeople(false); setShowAllPlaces(false); }}>含める</button>
      </div>
      <p className="hint">{includeRoutine ? `${routineWords}もすべて数えます。` : `${routineWords}を数えず、誰と・どこで過ごしたかを見やすくします。外す場所の種類は、設定の「場所の種類」で変えられます。`}</p>
    </div>
  );

  if (selectedNagara) {
    return <div className="review">
      <header className="topbar">
        <div className="topbar-row">
          <button type="button" className="text-btn" data-page-back onClick={() => setOpenNagara(null)}><Icon name="arrow-left" size={18} />戻る</button>
          <h1 className="settings-title">{selectedNagara.label}</h1>
        </div>
      </header>
      <div className="settings-body review-body" ref={detailBody}>
        <section>
          <h2>{kind === "year" ? "月ごとの推移" : "日ごとの推移"}</h2>
          <StackedBarChart days={nagaraTrend} monthly={kind === "year"} selected={nagaraSelected} onSelect={(date) => setNagaraPick({ ctx: nagaraCtx, date })} />
          {nagaraDay && <StackedDetailPanel day={nagaraDay} monthly={kind === "year"} />}
        </section>
        <section>
          <h2>そのときの行動</h2>
          <table className="data-table">
            <thead><tr><th>分類</th><th>時間</th></tr></thead>
            <tbody>{nagaraActivityRows(selectedNagara.activities).map((row) => (
              <tr key={row.key} className={row.depth > 0 ? "child" : ""}>
                <td>{row.depth === 2 ? "　└ " : row.depth === 1 ? "└ " : ""}{row.name}</td>
                <td className="nw">{formatDuration(row.minutes)}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      </div>
    </div>;
  }
  return (
    <div className="review">
      <header className="topbar">
        <div className="topbar-row">
          <h1 className="settings-title">振り返り</h1>
        </div>
        <div className="review-nav">
          <div className="segmented" role="group" aria-label="期間の単位">
            {(["week", "month", "year"] as PeriodKind[]).map((k) => (
              <button key={k} type="button" className={kind === k ? "on" : ""} aria-pressed={kind === k} onClick={() => { openParent(null); changePeriod(k, anchor); }}>
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <div className="review-period">
          <button type="button" className="icon-btn" aria-label={`前の${KIND_LABEL[kind]}`} onClick={() => move(-1)}><Icon name="chevron-left" /></button>
          <span className="review-label">{periodLabel(period)}</span>
          <button type="button" className="icon-btn" aria-label={`次の${KIND_LABEL[kind]}`} onClick={() => move(1)}><Icon name="chevron-right" /></button>
          <button type="button" className="text-btn review-today" onClick={() => changePeriod(kind, todayKey)} disabled={isCurrent}>今日</button>
          </div>
        </div>
      </header>

      <div className="settings-body review-body" ref={overviewBody}>
        {settings.planOnly && <p className="hint">予定で数えています（中止した予定を除く）。</p>}
        {kind === "year" && <section>
          <h2>12か月の時間構成</h2>
          <div className="year-months">
            {months.map((m) => <button type="button" key={m.month} className="year-month" onClick={() => setMonthPick(monthPick === m.month ? null : m.month)} aria-expanded={monthPick === m.month} aria-label={`${Number(m.month.slice(5))}月の時間構成`}>
              <span className="year-month-bar">{monthCategories.map((name) => {
                const minutes = name === "未記録" ? m.unrecorded : m.parents[name];
                return <i key={name} title={`${name === "未記録" ? unrecordedLabel : name} ${formatDuration(minutes)}`} style={{ height: `${m.total ? minutes / m.total * 100 : 0}%`, background: parentColorOf(name, settings) }} />;
              })}</span>
              <span>{Number(m.month.slice(5))}月</span>
            </button>)}
          </div>
          {shownMonth && <div className="bar-detail year-month-detail">
            <div className="bar-detail-head">
              <strong>{Number(shownMonth.month.slice(5))}月</strong>
              <button type="button" className="text-btn" onClick={() => changePeriod("month", `${shownMonth.month}-01`)}>この月を開く</button>
            </div>
            <ul className="share-list">{monthCategories.map((name) => (
              <li key={name} className="share-row">
                <i className="dot" style={{ background: parentColorOf(name, settings) }} />
                <span className="month-category">{name === "未記録" ? unrecordedLabel : name}</span>
                <span className="share-val nw">{formatDuration(name === "未記録" ? shownMonth.unrecorded : shownMonth.parents[name])}</span>
              </li>
            ))}</ul>
          </div>}
          {/* 凡例（推移グラフと同じ見た目） */}
          <div className="stack-legend year-legend">
            {monthCategories.map((name) => (
              <span key={name}><i style={{ background: parentColorOf(name, settings) }} />{name === "未記録" ? unrecordedLabel : name}</span>
            ))}
          </div>
          <p className="hint">月を押すと時間の内訳が出ます。</p>
        </section>}
        <section>
          <h2>時間構成{drilled ? `：${drilled.name}` : ""}{drilledCat ? `＞${drilledCat.name}` : ""}</h2>
          {drilled && (
            <button type="button" className="secondary-btn small" data-page-back onClick={() => drilledCat ? setDrillCat(null) : openParent(null)}><Icon name="arrow-left" size={16} />戻る</button>
          )}
          <PieChart slices={slices} onSelect={detailRows ? undefined : drilled
            ? (key) => { if (drilled.children.some((c) => c.key === key && c.details.length > 0)) setDrillCat(key); }
            : (key) => { if (key !== "未記録") openParent(key as ParentCategory); }} />
          {!drilled && <p className="hint">全体 <span className="nw">{formatDuration(total)}</span></p>}
          <ul className="share-list">
            {detailRows && drilled
              ? detailRows.map((d) => (
                  <li key={d.key}>
                    <ShareDetail color={d.color} name={d.name} minutes={d.minutes} days={d.days} total={total} scopeName={drilledCat?.name ?? drilled.name} scopeMinutes={drilledCat?.minutes ?? drilled.minutes} />
                  </li>
                ))
              : drilled
              ? drilled.children.map((c) => (
                  <li key={c.key}>
                    {c.details.length > 0
                      ? <button type="button" className="share-btn" onClick={() => setDrillCat(c.key)} aria-label={`${c.name}の細分類を見る`}>
                          <ShareDetail color={c.color} name={c.name} minutes={c.minutes} days={c.days} total={total} scopeName={drilled.name} scopeMinutes={drilled.minutes} />
                          <span className="share-chev"><Icon name="chevron-right" size={16} /></span>
                        </button>
                      : <ShareDetail color={c.color} name={c.name} minutes={c.minutes} days={c.days} total={total} scopeName={drilled.name} scopeMinutes={drilled.minutes} />}
                  </li>
                ))
              : [
                  ...breakdown.parents.map((p) => (
                    <li key={p.name}>
                      <button type="button" className="share-btn" onClick={() => openParent(p.name)} aria-label={`${p.name}の内訳を見る`}>
                        <i className="dot" style={{ background: parentColorOf(p.name, settings) }} />
                        <span className="share-name">{p.name}</span>
                        <span className="share-val"><span className="nw">{formatShare(p.minutes, total)}</span></span>
                        <span className="share-chev"><Icon name="chevron-right" size={16} /></span>
                      </button>
                    </li>
                  )),
                  <li key="未記録" className="unrecorded">
                    <span className="share-row">
                      <i className="dot" style={{ background: parentColorOf("未記録", settings) }} />
                      <span className="share-name">{unrecordedLabel}</span>
                      <span className="share-val"><span className="nw">{formatShare(breakdown.unrecorded.minutes, total)}</span></span>
                    </span>
                  </li>,
                ]}
          </ul>
          <p className="hint">
            {settings.planOnly ? "予定" : "実績"}の時間です（終日は除く）。重なった時間は等分しています。
            {partialPeriod ? "今の期間は現在時刻までです。" : ""}
          </p>
        </section>

        {visible("diff") && <section style={{ order: sectionOrder.indexOf("diff") + 1 }}>
          <h2>前期間との差</h2>
          <p className="hint">前期間：{periodLabel(prevPeriod)}{partialPeriod ? "（今期と同じ経過時間まで）" : ""}</p>
          {/* v1.10.0：大分類ごとの横棒（v1.15.0：押すとカテゴリの棒）。枠＝前期、塗り＝今期、はみ出た斜線＝増えた分。v2.8.0：時間構成と同じ順・同じ色 */}
          <ul className="diff-bars">
            {bars.map((b) => {
              const color = parentColorOf(b.name, settings);
              const label = b.name === "未記録" ? unrecordedLabel : b.name;
              const open = openDiff === b.name && b.children.length > 0;
              return (
                <li key={b.name} className="diff-bar">
                  {b.children.length > 0
                    ? <button type="button" className="diff-bar-btn" aria-expanded={open} aria-label={`${label}の内訳を${open ? "閉じる" : "見る"}`} onClick={() => setOpenDiff(open ? null : b.name)}>
                        <DiffBarBody bar={b} label={label} color={color} chevron={open ? "chevron-up" : "chevron-down"} />
                      </button>
                    : <DiffBarBody bar={b} label={label} color={color} />}
                  {open && <ul className="diff-bars diff-children">
                    {b.children.map((c) => {
                      const cColor = c.key ? categoryColorOf(c.key) : (c.detailKey && diffDetailColors.get(c.detailKey)) || detailColor(c.name);
                      const cId = c.key ?? c.name;
                      const cOpen = openDiffCategory === cId && c.children.length > 0;
                      // v2.3.0：カテゴリの棒を押すと、その中の細分類の棒（細分類を入れた記録があるカテゴリだけ）
                      return (
                        <li key={cId} className="diff-bar">
                          {c.children.length > 0
                            ? <button type="button" className="diff-bar-btn" aria-expanded={cOpen} aria-label={`${c.name}の中の細分類を${cOpen ? "閉じる" : "見る"}`} onClick={() => setOpenDiffCategory(cOpen ? null : cId)}>
                                <DiffBarBody bar={c} label={c.name} color={cColor} chevron={cOpen ? "chevron-up" : "chevron-down"} />
                              </button>
                            : <DiffBarBody bar={c} label={c.name} color={cColor} />}
                          {cOpen && <ul className="diff-bars diff-children">
                            {c.children.map((d) => <li key={d.name} className="diff-bar"><DiffBarBody bar={d} label={d.name} color={(d.detailKey && diffDetailColors.get(d.detailKey)) || cColor} /></li>)}
                          </ul>}
                        </li>
                      );
                    })}
                  </ul>}
                </li>
              );
            })}
          </ul>
          <p className="diff-legend hint">
            <span><i className="swatch fill" />今期</span><span><i className="swatch frame" />前期</span><span><i className="swatch over" />増えた分</span>
          </p>
          <button type="button" className="text-btn diff-more" aria-expanded={showDiffTable} onClick={() => setShowDiffTable((v) => !v)}>
            数字で見る<Icon name={showDiffTable ? "chevron-up" : "chevron-down"} size={16} />
          </button>
          {showDiffTable && <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr><th>大分類</th><th>今期</th><th>前期</th><th>差</th></tr>
              </thead>
              <tbody>
                {diffRows.map((r, i) => (
                  <tr key={i} className={r.depth > 0 ? "child" : ""}>
                    <td>{r.depth === 2 ? "　└ " : r.depth === 1 ? "└ " : ""}{r.name}</td>
                    <td>{formatDuration(r.now)}</td>
                    <td>{formatDuration(r.prev)}</td>
                    <td>{formatSigned(r.diff)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
        </section>}

        {visible("trend") && <section style={{ order: sectionOrder.indexOf("trend") + 1 }}>
          <h2>{kind === "year" ? "月ごとの推移" : "日ごとの推移"}</h2>
          <div className="trend-target">
            {/* 標準の選択欄をやめ、押して選ぶチップにした（v1.3.0）。1段目で大分類、2段目でその中のカテゴリを選ぶ（カテゴリを選ぶと細分類を積み上げる。v1.13.0） */}
            <div className="filter-chips" role="group" aria-label="棒グラフの対象">
              {parentNamesOf(settings).map((p) => (
                <button key={p} type="button" className={selectedParent === p ? "on" : ""} aria-pressed={selectedParent === p} onClick={() => setTarget({ type: "parent", name: p })}>{p}</button>
              ))}
              <button type="button" className={target.type === "people" ? "on" : ""} aria-pressed={target.type === "people"} onClick={() => setTarget({ type: "people" })}>人</button>
              {showNagaraTarget && <button type="button" className={target.type === "nagara" ? "on" : ""} aria-pressed={target.type === "nagara"} onClick={() => setTarget({ type: "nagara" })}>同時行動</button>}
            </div>
            {selectedParent && parentColors.length > 1 && (
              <div className="filter-chips sub" role="group" aria-label={`${selectedParent}の中のカテゴリ`}>
                <button type="button" className={effectiveTarget.type === "parent" ? "on" : ""} aria-pressed={effectiveTarget.type === "parent"} onClick={() => setTarget({ type: "parent", name: selectedParent })}>すべて</button>
                {parentColors.map((k) => (
                  <button key={k} type="button" className={barTargetId(target) === `color:${k}` ? "on" : ""} aria-pressed={barTargetId(target) === `color:${k}`} onClick={() => setTarget({ type: "color", key: k })}>{categoryName(k, settings)}</button>
                ))}
              </div>
            )}
          </div>
          <StackedBarChart days={trendBars} monthly={kind === "year"} selected={trendSelected} onSelect={(date) => setTrendPick({ ctx: trendCtx, date })} />
          {trendDay && <StackedDetailPanel day={trendDay} monthly={kind === "year"} />}
          <div className="stack-legend">
            {[...new Map(trendBars.flatMap((d) => d.segments).map((s) => [s.key, s])).values()].map((s) => (
              <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>
            ))}
          </div>
          <p className="hint">{target.type === "nagara" ? "同時行動の時間（主の記録とは別に数えます）" : "主行動のみ。日をまたぐ予定は0時で分けて数えます。"} {kind === "year" ? "月" : "日"}を押すと、その{kind === "year" ? "月" : "日"}の内訳が出ます。</p>
        </section>}

        {visible("nagara") && <section style={{ order: sectionOrder.indexOf("nagara") + 1 }}>
          <h2>同時行動</h2>
          {stats.nagaraTotals.length === 0 ? <p className="hint">この期間の同時行動はありません。</p> : (
            <ul className="share-list">{stats.nagaraTotals.map((n) => {
              const top = nagaraActivityRows(n.activities).filter((row) => row.depth > 0 && row.leaf)
                .sort((a, b) => b.minutes - a.minutes).slice(0, 2);
              return <li key={n.label}>
                <button type="button" className="share-btn" onClick={() => {
                  nagaraListScroll.current = overviewBody.current?.scrollTop ?? 0;
                  setOpenNagara(n.label);
                }}>
                  <span className="nagara-label">{n.label}
                    {top.length > 0 && <small className="nagara-summary">{top.map((row) => `${row.name} ${formatDuration(row.minutes)}`).join("／")}</small>}
                  </span>
                  <span className="share-val nw">{formatDuration(n.minutes)}・{n.days}日</span>
                  <span className="share-chev"><Icon name="chevron-right" size={16} /></span>
                </button>
              </li>;
            })}</ul>
          )}
        </section>}

        {visible("place") && <section style={{ order: sectionOrder.indexOf("place") + 1 }}>
          <h2>場所</h2>
          <h3>場所の種類ごとの時間</h3>
          <p className="hint">入力で選んだ種類と、設定の「場所の種類」で名前に付けた種類でまとめます。</p>
          {stats.placeKindTotals.length === 0 ? <p className="hint">この期間の場所はありません。</p> : (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>場所の種類</th><th>その種類だけ</th><th>複数のうち</th></tr></thead>
                <tbody>
                  {stats.placeKindTotals.map((p) => (
                    <tr key={p.label}>
                      <td>{p.label}</td>
                      <td>{formatDuration(p.minutes)}（{formatPercent(p.minutes, total)}）</td>
                      <td>{p.sharedMinutes > 0 ? formatDuration(p.sharedMinutes) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h3>場所・移動ごとの時間</h3>
          {routineFilter}
          <p className="hint">その場所だけ＝場所が1つの記録。複数のうち＝場所が複数ある記録（足し合わせません）。</p>
          {topPlaces.length === 0 ? <p className="hint">この条件の場所はありません。</p> : (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>場所</th><th>その場所だけ</th><th>複数のうち</th></tr></thead>
                <tbody>
                  {(showAllPlaces ? topPlaces : topPlaces.slice(0, 10)).map((p) => (
                    <tr key={p.label}>
                      <td>{p.label}</td>
                      <td>{formatDuration(p.minutes)}（{formatPercent(p.minutes, total)}）</td>
                      <td>{p.sharedMinutes > 0 ? formatDuration(p.sharedMinutes) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {topPlaces.length > 10 && <button type="button" className="text-btn" onClick={() => setShowAllPlaces(!showAllPlaces)}>{showAllPlaces ? "上位10件" : `すべて見る（${topPlaces.length}件）`}</button>}
        </section>}

        {visible("travel") && (markerTimes.length > 0 || travel.length > 0) && <section style={{ order: sectionOrder.indexOf("travel") + 1 }}>
          <h2>マーカー</h2>
          {markerTimes.length > 0 && <>
            <h3>時刻</h3>
            <div className="table-scroll"><table className="data-table"><thead><tr><th>名前</th><th>回数</th><th>ふだん</th><th>早い</th><th>遅い</th></tr></thead><tbody>
              {(markerTimes.length > 6 && !showAllTimes ? markerTimes.slice(0, 5) : markerTimes).map((r) => <tr key={r.label}><td><button type="button" className="person-link" onClick={() => setOpenTime(openTime === r.label ? null : r.label)}>{r.label}</button></td><td>{r.count}</td><td>{formatClock(r.usual)}</td><td>{formatClock(r.earliest)}</td><td>{formatClock(r.latest)}</td></tr>)}
            </tbody></table></div>
            {markerTimes.length > 6 && !showAllTimes && <button type="button" className="text-btn" onClick={() => setShowAllTimes(true)}>ほか{markerTimes.length - 5}件</button>}
            {markerTimes.filter((r) => r.label === openTime).map((r) => <div key={r.label} className="table-scroll"><h3>{r.label}：日ごとの一覧</h3><table className="data-table"><thead><tr><th>日付</th><th>時刻</th></tr></thead><tbody>
              {r.markers.map((m) => <tr key={m.id}><td>{formatShortDate(m.at.slice(0, 10))}</td><td>{m.at.slice(11)}</td></tr>)}
            </tbody></table></div>)}
            <p className="hint">ふだん＝時刻の真ん中の値。0時〜5時は前の夜の続きとして並べます。</p>
          </>}
          <h3>区間</h3>
          {travel.length > 0 ? <>
            <div className="table-scroll"><table className="data-table"><thead><tr><th>区間</th><th>回数</th><th>平均</th><th>最短</th><th>最長</th><th>寄り道あり</th></tr></thead><tbody>
              {travel.map((r) => <tr key={r.key}><td><button type="button" className="person-link" onClick={() => setOpenTravel(openTravel === r.key ? null : r.key)}>{r.name}</button></td><td>{r.count}</td><td>{formatDuration(r.average)}</td><td>{formatDuration(r.shortest)}</td><td>{formatDuration(r.longest)}</td><td>{r.detourCount > 0 ? `${r.detourCount}回・平均${formatDuration(r.detourAverage)}` : "—"}</td></tr>)}
            </tbody></table></div>
            {travel.filter((r) => r.key === openTravel).map((r) => <div key={r.key} className="table-scroll"><h3>{r.name}：日ごとの一覧</h3><table className="data-table"><thead><tr><th>日付</th><th>時刻</th><th>かかった時間</th></tr></thead><tbody>
              {r.rows.map((p) => <tr key={p.start.id}><td>{formatShortDate(p.start.at.slice(0, 10))}</td><td>{p.start.at.slice(11)}〜{p.endAt.slice(11)}</td><td>{formatDuration(p.minutes)}{p.detour ? "（寄り道あり）" : ""}</td></tr>)}
            </tbody></table></div>)}
            {/* 寄り道の基準（v1.15.0。本人「面白そうだしそのままする」。なぜその回が寄り道かを画面で分かるように） */}
            <ul className="detour-rules hint">
              {travel.map((r) => {
                const limit = detourThreshold(r.usual);
                return <li key={r.key}>{r.name}：{limit !== null && r.usual !== null ? <>ふだん <span className="nw">{formatDuration(r.usual)}</span>・<span className="nw">{formatDuration(limit)}</span>を超えたら寄り道</> : "直近90日が5回未満なので、寄り道を分けていません"}</li>;
              })}
            </ul>
            <p className="hint">始まりのあと、最初に来た終わりまでの時間です（24時間以内）。ふだん＝直近90日の真ん中の値で、その1.5倍を超えた回は「寄り道あり」です。区間は設定の「マーカー」で足せます。</p>
          </> : <>
            <p className="hint">打った点がたまると、ここに区間（点と点の間の時間）が出ます。区間は設定の「マーカー」で足せます。</p>
            {pairSuggestion && <div className="inline-actions">
              <span>{pairSuggestion.start} → {pairEndLabel(pairSuggestion.end)} を{pairSuggestion.count}回続けて打っています</span>
              <button type="button" className="secondary-btn small" onClick={() => void onSaveSettings({ ...settings, markerPairs: [...(settings.markerPairs ?? []), { id: newId(), start: pairSuggestion.start, end: pairSuggestion.end, name: "" }] })}>区間にする</button>
            </div>}
          </>}
        </section>}

        {visible("people") && <section style={{ order: sectionOrder.indexOf("people") + 1 }}>
          <h2>人</h2>
          {routineFilter}
          <p className="hint">人を入れた{settings.planOnly ? "予定" : "実績"}を人ごとにまとめます。名前を押すと、その人との記録を開きます。</p>
          {topPeople.length === 0 ? <p className="hint">この条件に、人を入れた記録はありません。</p> : (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>人</th><th>時間</th><th>日数（件数）</th><th>最後に会った日</th></tr></thead>
                <tbody>
                  {(showAllPeople ? topPeople : topPeople.slice(0, 10)).map((p) => (
                    <tr key={p.name}>
                      <td><button type="button" className="person-link" onClick={() => onOpenPerson(p.name)}>{p.name}</button></td>
                      <td>{formatDuration(p.minutes)}</td>
                      <td>{p.days}日（{p.count}件）</td>
                      <td>{p.lastDate ? formatShortDate(p.lastDate) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {topPeople.length > 10 && <button type="button" className="text-btn" onClick={() => setShowAllPeople(!showAllPeople)}>{showAllPeople ? "上位10件" : `すべて見る（${topPeople.length}件）`}</button>}
        </section>}

        {visible("unconfirmed") && <section style={{ order: sectionOrder.indexOf("unconfirmed") + 1 }}>
          <h2>未確定の予定（{unconfirmed.length}件）</h2>
          {unconfirmed.length === 0 ? <p className="hint">この期間に未確定の予定はありません。</p> : (
            <ul className="unconfirmed-list">
              {unconfirmed.map((e) => (
                <li key={e.id}>
                  <button type="button" onClick={() => onOpenEvent(e)}>
                    <span className="uc-time">{formatShortDate(e.start.slice(0, 10))} {e.allDay ? "終日" : e.start.slice(11)}</span>
                    <span className="uc-title">{displayTitle(e)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>}

        <section className="review-section-choices" style={{ order: 8 }}>
          <button type="button" className="review-choice-trigger" onClick={() => setEditingSections(!editingSections)}>表示する項目<Icon name="chevron-right" size={16} /></button>
          {editingSections && <div className="review-choice-list">
            {sectionOrder.filter((key) => availableReviewSections(settings).some(([item]) => item === key)).map((key) => {
              const label = REVIEW_SECTIONS.find(([item]) => item === key)?.[1] ?? key;
              return <div className={`review-order-row${dropTarget === key ? " drop-target" : ""}`} data-review-key={key} key={key}>
                <button type="button" className="review-choice-row" aria-pressed={visible(key)} onClick={() => toggleSection(key)}><span>{label}</span><span>{visible(key) ? "オン" : "オフ"}</span></button>
                <button type="button" className="review-drag-handle" aria-label={`${label}を並べ替える`} onPointerDown={(event) => { draggedSection.current = key; event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={onOrderPointerMove} onPointerUp={onOrderPointerUp} onPointerCancel={() => { draggedSection.current = null; setDropTarget(null); }}>≡</button>
              </div>;
            })}
            <button type="button" className="review-order-reset" onClick={() => { const next = reviewSectionOrder(); sectionOrderRef.current = next; setSectionOrder(next); void onSaveSettings({ ...settings, reviewSectionOrder: undefined }); }}>最初の並びに戻す</button>
          </div>}
        </section>
      </div>
    </div>
  );
}

/** 時間構成の行の中身（カテゴリ・細分類）：時間・日数と1日あたり・全体と上の段の中の割合 */
function ShareDetail({ color, name, minutes, days, total, scopeName, scopeMinutes }: { color: string; name: string; minutes: number; days: number; total: number; scopeName: string; scopeMinutes: number }) {
  return (
    <>
      <i className="dot" style={{ background: color }} />
      <span className="share-name">{name}</span>
      <span className="share-val">
        <span className="nw">{formatDuration(minutes)}</span>
        {days > 0 && (
          <>
            <br />
            <span className="nw">{days}日</span>・1日あたり <span className="nw">{formatDuration(minutesPerDay(minutes, days))}</span>
          </>
        )}
        <br />
        <span className="share-sub">全体 <span className="nw">{formatPercent(minutes, total)}</span>／{scopeName}内 <span className="nw">{formatPercent(minutes, scopeMinutes)}</span></span>
      </span>
    </>
  );
}

/** 差の横棒の1本（頭の行と棒）。v1.10.0、v1.15.0でカテゴリの棒にも使う */
function DiffBarBody({ bar, label, color, chevron }: { bar: DiffBar; label: string; color: string; chevron?: "chevron-up" | "chevron-down" }) {
  return (
    <>
      <div className="diff-bar-head">
        <span className="diff-bar-name"><i className="dot" style={{ background: color }} />{label}{chevron && <Icon name={chevron} size={14} />}</span>
        <span className="diff-bar-value">{formatDuration(bar.now)}<b className={bar.diff > 0.5 ? "up" : bar.diff < -0.5 ? "down" : ""}>{formatSigned(bar.diff)}</b></span>
      </div>
      <div className="diff-track" role="img" aria-label={`${label}：今期 ${formatDuration(bar.now)}、前期 ${formatDuration(bar.prev)}、差 ${formatSigned(bar.diff)}`}>
        <span className="diff-prev" style={{ width: `${bar.prevPct}%` }} />
        <span className="diff-fill" style={{ width: `${bar.fillPct}%`, background: color }} />
        {bar.overPct > 0 && <span className="diff-over" style={{ left: `${bar.prevPct}%`, width: `${bar.overPct}%`, backgroundColor: color }} />}
      </div>
    </>
  );
}
