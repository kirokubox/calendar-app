import { useMemo } from "react";
import { ChipRow } from "./ChipInput";
import ColorRow from "./ColorRow";
import { FIXED_PLACES } from "./constants";
import { colorRecentSuggestions, peopleSuggestions, placeSuggestions, previousActualPlaces } from "./eventLogic";
import { parsePlace, placeKindsOf } from "./placeLogic";
import PlaceInput from "./PlaceInput";
import { recordItemsOf } from "./recordItems";
import RowField, { SuggestButton } from "./RowField";
import { subcategoryNamesOf } from "./subcategoryLogic";
import { TEXT_MAX } from "./textLimits";
import type { CalendarEvent, ColorId, Settings } from "./types";

export interface DetailValues {
  colorId: ColorId;
  subcategory: string;
  people: string[];
  places: string[];
}

interface Props {
  values: DetailValues;
  onChange: (patch: Partial<DetailValues>) => void;
  events: CalendarEvent[];
  settings: Settings;
  /** 今日（YYYY-MM-DD） */
  today: string;
  /** 記録の開始。直前の場所の候補に使う。null＝候補を出さない（繰り返しルール） */
  start: string | null;
  plain?: boolean;
}

/** カテゴリ・細分類・人・場所の行。入力画面・分割の区間・繰り返しルールで共通 */
export default function DetailRows({ values, onChange, events, settings, today, start, plain = false }: Props) {
  const { colorId, subcategory, people, places } = values;
  // オフの項目でも、その記録にもう入っていれば出す（見えないまま残らないように）
  const items = recordItemsOf(settings);
  const kinds = placeKindsOf(settings);
  const peopleList = useMemo(() => peopleSuggestions(events), [events]);
  const placeList = useMemo(() => placeSuggestions(events), [events]);
  const subcategories = useMemo(() => subcategoryNamesOf(settings, events, [], colorId ?? "default"), [settings, events, colorId]);
  const colorPeople = useMemo(() => colorRecentSuggestions(events, colorId, today, (e) => e.people), [events, colorId, today]);
  const colorPlaces = useMemo(() => colorRecentSuggestions(events, colorId, today, (e) => e.places), [events, colorId, today]);
  const sub = subcategory.trim();
  const placeRow = (items.places || places.length > 0)
    && <PlaceInput icon={plain ? "pin" : undefined} values={places} onChange={(v) => onChange({ places: v })} suggestions={placeList} priority={colorPlaces} previous={start === null ? [] : previousActualPlaces(events, start, places)} fixed={FIXED_PLACES.filter((p) => parsePlace(p, kinds).kind !== null)} kinds={kinds} listId="place-suggestions" />;
  return (
    <>
      <ColorRow colorId={colorId} onPick={(c) => onChange({ colorId: c })} settings={settings} plain={plain} />
      {(items.subcategory || subcategory !== "") && <>
        <RowField
          label="細分類"
          icon={plain ? "corner" : undefined}
          showLabel
          text={subcategory}
          onText={(v) => onChange({ subcategory: v })}
          placeholder="例：ランニング"
          ariaLabel="細分類"
          listId="subcategory-suggestions"
          maxLength={TEXT_MAX.short}
          suggest={subcategories.length > 0 && <div className="quick-list">{subcategories.map((name) => <SuggestButton key={name} selected={name === sub} onPick={() => onChange({ subcategory: name === sub ? "" : name })}>{name}</SuggestButton>)}</div>}
          below={sub !== "" && !subcategories.includes(sub) && <p className="entry-note">「{sub}」を新しい細分類として足します</p>}
        />
        <datalist id="subcategory-suggestions">{subcategories.map((name) => <option key={name} value={name} />)}</datalist>
      </>}
      {plain && placeRow}
      {(items.people || people.length > 0) && <ChipRow label="人" icon={plain ? "user" : undefined} values={people} onChange={(v) => onChange({ people: v })} suggestions={peopleList} priority={colorPeople} placeholder={plain ? "人を追加" : "一緒にいた人"} listId="people-suggestions" />}
      {!plain && placeRow}
    </>
  );
}
