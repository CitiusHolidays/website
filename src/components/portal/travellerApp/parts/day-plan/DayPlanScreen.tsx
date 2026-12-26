import { MapPin, Users } from "lucide-react";
import {
  PhoneCard,
  PhoneFrame,
  PhoneHeading,
  PhoneNote,
  PhonePill,
  PhoneText,
  PhoneTimed,
} from "../../phone/PhoneFrame";

export interface DayPlanScreenStop {
  hasMap: boolean;
  id: string;
  meetingPoint?: string;
  note?: string;
  /** Empty for a stop without a time. */
  time: string;
  title: string;
  until?: string;
}

export interface DayPlanScreenDay {
  /** As the app writes it, for example "Sat, 16 Jan". */
  date: string;
  number: number;
  stops: DayPlanScreenStop[];
  title?: string;
}

/** A stop of the day, as the app draws it. */
export function ScreenStop({ stop }: { stop: DayPlanScreenStop }) {
  return (
    <PhoneCard>
      <PhoneTimed time={stop.time}>
        <PhoneText size="strong">{stop.title}</PhoneText>
        {stop.until ? <PhoneText muted>Until {stop.until}</PhoneText> : null}
        {stop.note ? <PhoneText muted>{stop.note}</PhoneText> : null}
        {stop.meetingPoint ? (
          <PhoneText muted>
            <Users className="mr-1.5 inline" size={16} />
            Meet: {stop.meetingPoint}
          </PhoneText>
        ) : null}
        {stop.hasMap ? (
          <div className="mt-2.5">
            <PhonePill>
              <MapPin size={17} />
              Map
            </PhonePill>
          </div>
        ) : null}
      </PhoneTimed>
    </PhoneCard>
  );
}

/** A day of the plan: its number and date, its title and its stops. */
export function ScreenDay({ day }: { day: DayPlanScreenDay }) {
  return (
    <>
      <PhoneHeading aside={day.date}>Day {day.number}</PhoneHeading>
      {day.title ? <PhoneText muted>{day.title}</PhoneText> : null}
      {day.stops.map((stop) => (
        <ScreenStop key={stop.id} stop={stop} />
      ))}
    </>
  );
}

/** One day of the trip's plan, with what the last version changed above it. */
export function DayPlanScreen({
  caption,
  changed,
  day,
  text,
}: {
  caption?: string;
  /** What travellers were told about the last version. */
  changed?: string | null;
  day: DayPlanScreenDay | null;
  /** A plan from before day plans: its words, as they are. */
  text?: string | null;
}) {
  return (
    <PhoneFrame caption={caption} title="Day-by-day plan">
      {changed ? <PhoneNote title="What changed">{changed}</PhoneNote> : null}
      {text ? <PhoneText>{text}</PhoneText> : null}
      {day ? <ScreenDay day={day} /> : null}
    </PhoneFrame>
  );
}
