import { useMemo, useState } from "react";
import ChipInput from "./ChipInput";
import { subcategorySuggestions, titleSuggestions } from "./eventLogic";
import type { CalendarEvent, Settings } from "./types";
import { commuteSubcategoriesOf, holidaysOffOf, leaveSubcategoriesOf, workWeekdaysOf } from "./workdayLogic";

interface Props {
  settings: Settings;
  events: CalendarEvent[];
  onSaveSettings: (settings: Settings) => Promise<void>;
}

const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"];
/** 表示は月曜始まり */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/**
 * 設定の「仕事と休み」（v1.3.0。05側 00_共通/39 の G1・G2）。
 * 就寝予定の「休日前」、通勤マーカーの次の候補、振り返りで通勤を除くときの判定に使う。既定は今までと同じ。
 */
export default function WorkdaySettings({ settings, events, onSaveSettings }: Props) {
  const [weekdays, setWeekdays] = useState<number[]>(() => workWeekdaysOf(settings));
  const [holidaysOff, setHolidaysOff] = useState(() => holidaysOffOf(settings));
  const [byPlan, setByPlan] = useState(settings.workByPlan === true);
  const [leave, setLeave] = useState<string[]>(() => leaveSubcategoriesOf(settings));
  const [commute, setCommute] = useState<string[]>(() => commuteSubcategoriesOf(settings));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // 候補は細分類と題名（v1.14.0。どちらに当たっても数える）
  const suggestions = useMemo(() => [...new Set([...subcategorySuggestions(events), ...titleSuggestions(events, 100)])], [events]);

  const touch = () => setMessage("");
  const toggleDay = (d: number) => {
    setWeekdays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort((a, b) => a - b)));
    touch();
  };

  const save = async () => {
    setBusy(true);
    try {
      await onSaveSettings({ ...settings, workWeekdays: weekdays, holidaysOff, workByPlan: byPlan, leaveSubcategories: leave, commuteSubcategories: commute });
      setMessage("保存しました");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "保存できませんでした");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="workday-settings">
      <p className="hint">就寝予定の「休日前」と、振り返りの「仕事・通勤を除く」に使います。</p>

      <div className="settings-menu">
        <label className="setting-row switch-row">
          <span className="setting-row-name">仕事の予定から判定</span>
          <input type="checkbox" role="switch" className="switch" checked={byPlan} disabled={busy} onChange={(e) => { setByPlan(e.target.checked); touch(); }} />
        </label>
      </div>
      <p className="settings-foot">シフト勤務・休みが不定期の人向け。オンにすると、大分類が仕事の予定がある日を仕事の日にします。</p>

      {!byPlan && <>
        <h3 className="workday-head">仕事の曜日</h3>
        <div className="weekday-chips" role="group" aria-label="仕事の曜日">
          {WEEKDAY_ORDER.map((d) => (
            <button key={d} type="button" className={weekdays.includes(d) ? "on" : ""} aria-pressed={weekdays.includes(d)} disabled={busy} onClick={() => toggleDay(d)}>{WEEKDAY_LABELS[d]}</button>
          ))}
        </div>
        <div className="settings-menu">
          <label className="setting-row switch-row">
            <span className="setting-row-name">祝日は休み</span>
            <input type="checkbox" role="switch" className="switch" checked={holidaysOff} disabled={busy} onChange={(e) => { setHolidaysOff(e.target.checked); touch(); }} />
          </label>
        </div>
      </>}

      <ChipInput label="休みとして扱う名前" values={leave} onChange={(v) => { setLeave(v); touch(); }} suggestions={suggestions} placeholder="例：有休" listId="leave-subcategory-suggestions" />
      <p className="settings-foot">大分類が仕事で、細分類か題名がこの名前の記録がある日は、休みの日になります。</p>

      <ChipInput label="通勤として扱う名前" values={commute} onChange={(v) => { setCommute(v); touch(); }} suggestions={suggestions} placeholder="例：通勤" listId="commute-subcategory-suggestions" />
      <p className="settings-foot">細分類か題名がこの名前の記録を、振り返りで「仕事・通勤を除く」ときに除きます。</p>

      <div className="inline-actions">
        <button type="button" className="primary-btn" onClick={() => void save()} disabled={busy}>保存</button>
        {message && <span className="hint" role="status">{message}</span>}
      </div>
    </section>
  );
}
