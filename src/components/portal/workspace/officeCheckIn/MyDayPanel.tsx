"use client";

import { type LocationReading, needsAwayReason } from "@convex/crm/officeCheckInVerification";
import { Loader2 } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";
import type { OfficeCheckInAction } from "@/lib/officeCheckIn/contracts";
import { CLOCK_OUT_WAITS, readLocation } from "@/lib/officeCheckIn/location";
import { useReloadWhenPageBlocksLocation } from "@/lib/officeCheckIn/pagePolicy";
import {
  chronological,
  dayStatusFor,
  describeCheckInError,
  describeEnforcement,
  describeLocationProblem,
  describeNextStep,
  describeRule,
  formatOfficeTime,
  formatSessionSpan,
  formatSessionsLine,
  formatWorkDate,
  type LocationHelpPlatform,
  locationHelpPlatform,
  needsLocationHelp,
  sharesApproximateLocation,
  UNCONFIRMED_CLOCK_OUT_COPY,
} from "@/lib/officeCheckIn/presentation";
import { type OfficeCheckInSubmitCode, submitOfficeCheckIn } from "@/lib/officeCheckIn/submit";
import { Panel } from "../portalWorkspaceListUi";
import { AwayLocationNote } from "./AwayLocationNote";
import { AwayReasonPicker } from "./AwayReasonPicker";
import { DeleteSessionForm } from "./DeleteSessionForm";
import { LocationHelp } from "./LocationHelp";
import {
  AttentionLine,
  DayStatusBadge,
  OfficeDialog,
  OutcomeBadge,
  SignalList,
} from "./OfficeCheckInParts";
import type { CheckInRecord, MyCheckInStatus } from "./officeCheckInTypes";

type ClockPhase = "idle" | "locating" | "sending";

/** `recheck` sends the same clock-in again while a session is open, to repeat only its check. */
type ClockPress = OfficeCheckInAction | "recheck";

interface ClockFeedback {
  /** Set when the browser didn't share a location that could have been turned on. */
  locationHelp?: { platform: LocationHelpPlatform | null };
  message: string;
  tone: "error" | "info";
}

const NOT_REQUESTED: LocationReading = { kind: "not_requested" };

function submittedRequest(
  action: OfficeCheckInAction,
  location: LocationReading,
  targetCheckInId?: string
) {
  if (action === "clock_out" && targetCheckInId !== undefined) {
    return { action, location, targetCheckInId };
  }
  return { action, location };
}

const RECORDED = {
  clock_in: "Clock-in recorded.",
  clock_out: "Clock-out recorded.",
  recheck: "Checked again. Your clock-in time hasn't changed.",
} satisfies Record<ClockPress, string>;

// A replayed answer means the page is behind the server (the server now picks
// the office day), so reloading shows the session that already exists.
const REPLAYED = {
  clock_in: "You're already clocked in. Reload the page to see your session.",
  clock_out: "You were already clocked out. Nothing changed.",
  recheck: "This check-in already passed or has been reviewed. Nothing changed.",
} satisfies Record<ClockPress, string>;

interface ClockFailureOutcome {
  feedback: ClockFeedback;
  unansweredClockOut: boolean;
}

function clockFailure(
  code: OfficeCheckInSubmitCode,
  action: OfficeCheckInAction,
  hadUnansweredClockOut: boolean
): ClockFailureOutcome {
  if (action === "clock_in") {
    return {
      feedback: { message: describeCheckInError(code), tone: "error" },
      unansweredClockOut: false,
    };
  }
  if (code === "NOT_CLOCKED_IN" && hadUnansweredClockOut) {
    return {
      feedback: { message: UNCONFIRMED_CLOCK_OUT_COPY, tone: "error" },
      unansweredClockOut: true,
    };
  }
  return {
    feedback: { message: describeCheckInError(code), tone: "error" },
    unansweredClockOut: hadUnansweredClockOut || code === "NO_CONNECTION",
  };
}

/**
 * Owns one Clock in, Clock out or Check again press: an optional single location reading,
 * then one POST to the check-in route. A second press while one is running is
 * ignored.
 */
function useClockAction(needsLocation: boolean) {
  const [phase, setPhase] = useState<ClockPhase>("idle");
  const [pressed, setPressed] = useState<ClockPress | null>(null);
  const [feedback, setFeedback] = useState<ClockFeedback | null>(null);
  const inFlightRef = useRef(false);
  // A clock-out that got no answer may still have been recorded; if the next
  // press finds nothing open, the page tells the person to reload, not that
  // they were never clocked in.
  const unansweredClockOutRef = useRef(false);

  const run = async (press: ClockPress, targetCheckInId?: string) => {
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setPressed(press);
    setFeedback(null);
    const action = press === "clock_out" ? "clock_out" : "clock_in";
    let location = NOT_REQUESTED;
    if (needsLocation) {
      setPhase("locating");
      location = await readLocation(action === "clock_out" ? CLOCK_OUT_WAITS : {});
    }
    setPhase("sending");
    const result = await submitOfficeCheckIn(submittedRequest(action, location, targetCheckInId));
    inFlightRef.current = false;
    setPhase("idle");
    if (!result.ok) {
      const failure = clockFailure(result.code, action, unansweredClockOutRef.current);
      unansweredClockOutRef.current = failure.unansweredClockOut;
      setFeedback(failure.feedback);
      return;
    }
    unansweredClockOutRef.current = false;
    const message = (result.replayed ? REPLAYED : RECORDED)[press];
    if (location.kind !== "error") {
      const platform = locationHelpPlatform(navigator);
      setFeedback(
        sharesApproximateLocation(location, platform)
          ? { locationHelp: { platform }, message, tone: "info" }
          : { message, tone: "info" }
      );
      return;
    }
    const next: ClockFeedback = {
      message: `${message} ${describeLocationProblem(location.code)}`,
      tone: "info",
    };
    if (needsLocationHelp(location.code)) {
      next.locationHelp = { platform: locationHelpPlatform(navigator) };
    }
    setFeedback(next);
  };

  return { feedback, phase, pressed, run };
}

function busyLabel(phase: ClockPhase) {
  return phase === "locating" ? "Getting your location…" : "Recording…";
}

type ClockState = ReturnType<typeof useClockAction>;

const LOCATION_NOTE_ID = "office-check-in-location-note";

const MAIN_BUTTON = "portal-primary-btn min-h-12! w-full px-6 text-base sm:w-auto sm:min-w-48";

/**
 * A button for one press. `busy` is the one that is running; while any is running the others wait,
 * so two presses never cross.
 */
function ClockButton({
  busy,
  className,
  clock,
  describedBy,
  idleLabel,
  press,
  targetCheckInId,
}: {
  busy: boolean;
  className: string;
  clock: ClockState;
  describedBy?: string;
  idleLabel: string;
  press: ClockPress;
  targetCheckInId?: string;
}) {
  const waiting = clock.phase !== "idle";
  const text = busy ? busyLabel(clock.phase) : idleLabel;
  // Stays focusable while busy (aria-disabled, not disabled) so keyboard focus
  // is not dropped to the page when the press starts; useClockAction ignores
  // repeat presses until the first one finishes.
  const handlePress = () => {
    if (!waiting) {
      clock.run(press, targetCheckInId);
    }
  };
  return (
    <button
      aria-busy={busy || undefined}
      aria-describedby={describedBy}
      aria-disabled={waiting || undefined}
      className={`${className} aria-disabled:cursor-progress aria-disabled:opacity-80 sm:justify-self-start`}
      onClick={handlePress}
      type="button"
    >
      {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
      {text}
    </button>
  );
}

function reviewNote(record: CheckInRecord) {
  if (record.source === "manager_entry") {
    return record.review
      ? `Entered by ${record.review.reviewerName}: ${record.review.reason}`
      : "Entered by a manager.";
  }
  if (record.admission === "pending_review") {
    return "A manager will review this check-in before it counts.";
  }
  if (record.review) {
    const verb = record.review.decision === "accepted" ? "Accepted" : "Rejected";
    return `${verb} by ${record.review.reviewerName}: ${record.review.reason}`;
  }
  return null;
}

function TimeFigure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[length:var(--portal-meta-size)] text-brand-muted">{label}</dt>
      <dd className="mt-0.5 font-heading font-semibold text-2xl text-brand-dark tabular-nums">
        {value}
      </dd>
    </div>
  );
}

/** One check's result: a badge, and the reasons only when it didn't pass. */
function CheckResult({
  awayReason,
  label,
  record,
}: {
  awayReason: CheckInRecord["awayReason"];
  label: string;
  record: CheckInRecord["clockIn"];
}) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-brand-dark text-sm">{label}</span>
        <OutcomeBadge awayReason={awayReason} outcome={record.outcome} />
      </div>
      {record.outcome === "pass" ? null : <SignalList awayReason={awayReason} record={record} />}
    </div>
  );
}

/** The away question shows only while clocked in, and until a manager has reviewed the session. */
function asksWhereWorking(record: CheckInRecord) {
  return record.status === "open" && needsAwayReason(record) && !record.review;
}

function TodayRecord({ record, timeZone }: { record: CheckInRecord; timeZone: string }) {
  const note = reviewNote(record);
  return (
    <div className="grid content-start gap-4">
      <dl className="grid grid-cols-2 gap-4">
        <TimeFigure label="Clocked in" value={formatOfficeTime(record.clockInAt, timeZone)} />
        <TimeFigure label="Clocked out" value={formatOfficeTime(record.clockOutAt, timeZone)} />
      </dl>
      {record.source === "self" ? (
        <CheckResult
          awayReason={record.awayReason}
          label="Clock-in check"
          record={record.clockIn}
        />
      ) : null}
      {record.clockOut ? (
        <CheckResult
          awayReason={record.awayReason}
          label="Clock-out check"
          record={record.clockOut}
        />
      ) : null}
      <AwayLocationNote record={record} timeZone={timeZone} viewer="self" />
      {note ? (
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted">{note}</p>
      ) : null}
      {record.correctedAt ? (
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted">
          A manager corrected these times.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Today's sessions in one line ("09:12 → 13:00 · 14:05 → open"). An Admin
 * gets one row per session with a small Delete, so test data can be wiped.
 */
function TodaySessions({
  onDelete,
  status,
}: {
  onDelete: ((session: CheckInRecord) => void) | null;
  status: MyCheckInStatus;
}) {
  const { sessions, timeZone } = status;
  if (!onDelete) {
    return sessions.length > 1 ? (
      <p className="text-brand-dark text-sm tabular-nums">
        <span className="text-brand-muted">Today: </span>
        {formatSessionsLine(sessions, timeZone)}
      </p>
    ) : null;
  }
  return (
    <div className="grid gap-1">
      <p className="text-[length:var(--portal-meta-size)] text-brand-muted" id={SESSIONS_LABEL_ID}>
        Today's sessions
      </p>
      <ul aria-labelledby={SESSIONS_LABEL_ID} className="grid gap-1">
        {chronological(sessions).map((session) => {
          const span = formatSessionSpan(session, timeZone);
          const remove = () => onDelete(session);
          return (
            <li className="flex items-center justify-between gap-3" key={session._id}>
              <span className="text-brand-dark text-sm tabular-nums">{span}</span>
              <button
                aria-label={`Delete session ${span}`}
                className="portal-quiet-btn"
                onClick={remove}
                type="button"
              >
                Delete
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const SESSIONS_LABEL_ID = "office-check-in-today-sessions";

function DeleteOwnSessionDialog({
  onClose,
  session,
  timeZone,
  workDate,
}: {
  onClose: () => void;
  session: CheckInRecord | null;
  timeZone: string;
  workDate: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <OfficeDialog busy={busy} onClose={onClose} open={Boolean(session)}>
      {session ? (
        <DeleteSessionForm
          deletion="erase"
          onBack={null}
          onBusyChange={setBusy}
          onDone={onClose}
          personName={null}
          session={session}
          subtitle={`Your session on ${formatWorkDate(workDate)} · times in ${timeZone}`}
          timeZone={timeZone}
        />
      ) : null}
    </OfficeDialog>
  );
}

function blockedReason(status: MyCheckInStatus) {
  if (!status.hasStaffProfile) {
    return "Your staff profile isn't active, so you can't clock in. Contact an admin.";
  }
  if (!status.office) {
    return "You aren't assigned to an office yet. Ask an admin to assign you, then come back to clock in.";
  }
  if (!status.office.active) {
    return "Your office is marked inactive. Ask an admin to check your office assignment.";
  }
  return null;
}

/** Clock out while a session is open; otherwise clock in, or clock in again after a break. */
function nextAction(status: MyCheckInStatus) {
  if (status.hasOpenSession) {
    return { action: "clock_out", label: "Clock out" } as const;
  }
  const label = status.sessions.length > 0 ? "Clock in again" : "Clock in";
  return { action: "clock_in", label } as const;
}

function DayAction({ status, clock }: { clock: ClockState; status: MyCheckInStatus }) {
  const blocked = blockedReason(status);
  if (blocked) {
    return <p className="text-brand-dark text-sm">{blocked}</p>;
  }
  const { action, label } = nextAction(status);
  // Clocking out from "Clock in" is the earlier day's button, not this one.
  const lateClockOut = clock.pressed === "clock_out" && status.sessions.length === 0;
  const showLocationNote = status.rule.needsLocation;
  return (
    <div className="grid gap-2">
      <ClockButton
        // The day can update before the answer arrives, so the label may already have moved on.
        busy={clock.phase !== "idle" && clock.pressed !== "recheck" && !lateClockOut}
        className={MAIN_BUTTON}
        clock={clock}
        describedBy={showLocationNote ? LOCATION_NOTE_ID : undefined}
        idleLabel={label}
        press={action}
        targetCheckInId={action === "clock_out" ? status.today?._id : undefined}
      />
      {showLocationNote ? (
        <p
          className="max-w-prose text-[length:var(--portal-meta-size)] text-brand-muted"
          id={LOCATION_NOTE_ID}
        >
          Your browser asks for your location once, when you press the button. It isn't tracked
          after that.
        </p>
      ) : null}
    </div>
  );
}

const subscribeStaticPlatform = () => () => undefined;
const getServerLocationHelpPlatform = (): LocationHelpPlatform | null => null;
const getClientLocationHelpPlatform = (): LocationHelpPlatform | null =>
  globalThis.navigator === undefined ? null : locationHelpPlatform(globalThis.navigator);

/** What to do when the clock-in check didn't pass, and a button that repeats the check. */
function CheckAgain({ clock, record }: { clock: ClockState; record: CheckInRecord }) {
  const platform = useSyncExternalStore(
    subscribeStaticPlatform,
    getClientLocationHelpPlatform,
    getServerLocationHelpPlatform
  );
  return (
    <div className="grid justify-items-start gap-2 border-brand-border border-t pt-4">
      <p className="max-w-prose text-pretty text-brand-dark text-sm">
        {describeNextStep(record.clockIn, platform)}
      </p>
      <ClockButton
        busy={clock.phase !== "idle" && clock.pressed === "recheck"}
        className="portal-outline-btn"
        clock={clock}
        idleLabel="Check again"
        press="recheck"
      />
    </div>
  );
}

/** A session from before midnight: clock out now, or leave a forgotten one to a manager. */
function EarlierSession({
  clock,
  clockOutOpen,
  session,
  timeZone,
}: {
  clock: ClockState;
  clockOutOpen: boolean;
  session: CheckInRecord;
  timeZone: string;
}) {
  const day = formatWorkDate(session.workDate);
  if (!clockOutOpen) {
    return (
      <AttentionLine>
        Your check-in from {day} has no clock-out. A manager can add the time.
      </AttentionLine>
    );
  }
  return (
    <div className="grid justify-items-start gap-2">
      <AttentionLine>
        You're still clocked in from {day}, {formatOfficeTime(session.clockInAt, timeZone)}. If you
        stopped earlier than now, ask a manager to add the time instead.
      </AttentionLine>
      <ClockButton
        busy={clock.phase !== "idle" && clock.pressed === "clock_out"}
        className="portal-outline-btn"
        clock={clock}
        idleLabel="Clock out now"
        press="clock_out"
        targetCheckInId={session._id}
      />
    </div>
  );
}

/** Whether I'm in, and since when. The badge beside it says whether the check-in counts. */
function dayHeadline({ timeZone, today }: MyCheckInStatus) {
  if (!today) {
    return "Not clocked in yet";
  }
  return today.status === "open"
    ? `In since ${formatOfficeTime(today.clockInAt, timeZone)}`
    : `Out since ${formatOfficeTime(today.clockOutAt, timeZone)}`;
}

/** "Pune office" rather than "Pune office, Pune" when the name already says the city. */
function officeLabel(office: { city: string | null; name: string }) {
  const { city, name } = office;
  if (!city || name.toLowerCase().includes(city.toLowerCase())) {
    return name;
  }
  return `${name}, ${city}`;
}

export function MyDayPanel({
  earlierDayClockOutOpen = false,
  status,
}: {
  earlierDayClockOutOpen?: boolean;
  status: MyCheckInStatus;
}) {
  // On tour and Sales call need location at every office that checks anything.
  useReloadWhenPageBlocksLocation(status.rule.configured);
  const clock = useClockAction(status.rule.needsLocation);
  const [deleting, setDeleting] = useState<CheckInRecord | null>(null);
  // Only Admin may delete their own sessions; Directors never delete their own.
  const onDelete = status.deletion === "erase" ? setDeleting : null;
  const closeDelete = () => setDeleting(null);
  const officeName = status.office ? officeLabel(status.office) : "No office assigned";
  return (
    <Panel subtitle={`${officeName} · ${formatWorkDate(status.workDate)}`} title="My day">
      <div className="grid gap-6 md:grid-cols-2 md:gap-8">
        <div className="grid content-start gap-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="font-heading font-semibold text-2xl text-brand-dark tabular-nums">
              {dayHeadline(status)}
            </p>
            {status.today ? <DayStatusBadge status={dayStatusFor(status.today)} /> : null}
          </div>
          <DayAction clock={clock} status={status} />
          <div aria-live="polite" className="text-sm empty:-mt-4" role="status">
            {clock.feedback?.tone === "info" ? (
              <p className="text-brand-dark">{clock.feedback.message}</p>
            ) : null}
          </div>
          {clock.feedback?.tone === "error" ? (
            <p className="portal-form-alert" role="alert">
              {clock.feedback.message}
            </p>
          ) : null}
          {status.office ? (
            <div className="grid gap-1">
              <p className="text-pretty text-[length:var(--portal-meta-size)] text-brand-dark">
                {describeRule(status.rule.requirement)}
              </p>
              <p className="text-[length:var(--portal-meta-size)] text-brand-muted">
                {describeEnforcement(status.rule.enforcementMode)}
              </p>
            </div>
          ) : null}
          {status.today && asksWhereWorking(status.today) ? (
            <>
              <CheckAgain clock={clock} record={status.today} />
              <AwayReasonPicker session={status.today} />
            </>
          ) : null}
          {clock.feedback?.locationHelp ? (
            <LocationHelp platform={clock.feedback.locationHelp.platform} />
          ) : null}
          {status.openFromEarlierDay && !status.today ? (
            <EarlierSession
              clock={clock}
              clockOutOpen={earlierDayClockOutOpen}
              session={status.openFromEarlierDay}
              timeZone={status.timeZone}
            />
          ) : null}
        </div>
        <div className="min-w-0 border-brand-border border-t pt-5 md:border-s md:border-t-0 md:ps-8 md:pt-0">
          {status.today ? (
            <div className="grid gap-4">
              <TodayRecord record={status.today} timeZone={status.timeZone} />
              <TodaySessions onDelete={onDelete} status={status} />
            </div>
          ) : (
            <p className="text-brand-muted text-sm">
              Your times and the result show here after you clock in.
            </p>
          )}
          <p className="mt-4 text-[length:var(--portal-meta-size)] text-brand-muted">
            Times in {status.timeZone}.
          </p>
        </div>
      </div>
      <DeleteOwnSessionDialog
        onClose={closeDelete}
        session={deleting}
        timeZone={status.timeZone}
        workDate={status.workDate}
      />
    </Panel>
  );
}
