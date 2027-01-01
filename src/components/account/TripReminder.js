"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/application-button";
import { isTripOver } from "@/lib/account/arrivalPack";
import { PRIVATE_FORM } from "@/lib/privateForm";
import { ProfileInput, Toggle } from "./AccountUi";

const FAILED = "That did not go through. Please try again.";
const REFUSALS = {
  not_available: "Reminders cannot be switched on right now. Please try again later.",
  number_not_reachable: "We cannot send messages to numbers in this country yet.",
  number_stopped:
    "This number has asked us not to send messages. Call a Citius office and we will sort it out.",
  number_unreadable: "Start with the country code, for example +91 98765 43210.",
  too_many: "Too many codes were asked for today. Please try again tomorrow.",
};

async function send(body) {
  try {
    const response = await fetch("/api/account/reminders", {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/**
 * The proved number and the trips with a reminder, shared by every trip on the page. News from the
 * server replaces what was chosen here: a stop under Profile switches reminders off as well.
 */
export function useTripReminders({ available = false, phone = null, tripsOn = [] }) {
  const [provedPhone, setProvedPhone] = useState(phone);
  const [on, setOn] = useState(() => new Set(tripsOn));
  const given = JSON.stringify([phone, tripsOn]);
  const [last, setLast] = useState(given);
  if (last !== given) {
    setLast(given);
    setProvedPhone(phone);
    setOn(new Set(tripsOn));
  }
  return {
    available,
    choose: async (confirmedOfferId, wanted) => {
      const answer = await send({ action: "choose", confirmedOfferId, wanted });
      if (!answer) {
        return false;
      }
      setOn((current) => {
        const next = new Set(current);
        next[answer.isOn ? "add" : "delete"](confirmedOfferId);
        return next;
      });
      return answer.isOn === wanted;
    },
    isOn: (confirmedOfferId) => on.has(confirmedOfferId),
    phone: provedPhone,
    // The server says what is still on: two numbers can end in the same four digits.
    prove: ({ phone: nextPhone, tripsOn: stillOn }) => {
      setOn(new Set(stillOn));
      setProvedPhone(nextPhone);
    },
  };
}

const STEP_BOX = { code: "reminderCode", phone: "reminderPhone" };

const LINE_BUTTON =
  "inline-flex min-h-11 items-center font-semibold text-[var(--account-ink)] text-sm underline underline-offset-4";
const MAIN_BUTTON =
  "inline-flex min-h-11 items-center rounded-full bg-[var(--account-night)] px-5 font-semibold text-sm text-white";

/** Asks for a number, sends a code to it, and takes the code. */
function ProvePhone({ onCancel, onProved }) {
  const [phone, setPhone] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState("");
  const [isBusy, startWork] = useTransition();
  const formRef = useRef(null);
  const step = sentTo ? "code" : "phone";

  // Each step has one box, and the keyboard belongs in it.
  useEffect(() => {
    formRef.current?.querySelector(`[name="${STEP_BOX[step]}"]`)?.focus();
  }, [step]);

  const askForCode = async () => {
    const answer = await send({ action: "request_code", phone });
    if (answer?.status === "sent") {
      setSentTo(answer.phone);
      setCode("");
      return "";
    }
    return REFUSALS[answer?.reason] ?? FAILED;
  };
  const enterCode = async () => {
    const answer = await send({ action: "confirm_code", code });
    if (answer?.status === "verified") {
      onProved(answer);
      return "";
    }
    if (answer?.status === "ended") {
      setSentTo("");
      return "That code no longer works. Ask for a new one.";
    }
    return answer?.status === "wrong"
      ? `That is not the code. You can try ${answer.triesLeft} more ${answer.triesLeft === 1 ? "time" : "times"}.`
      : FAILED;
  };
  const handleSubmit = (event) => {
    event.preventDefault();
    setProblem("");
    startWork(async () => {
      setProblem(await (sentTo ? enterCode() : askForCode()));
    });
  };

  return (
    <form
      {...PRIVATE_FORM}
      className="mt-4 grid max-w-sm gap-4"
      onSubmit={handleSubmit}
      ref={formRef}
    >
      {sentTo ? (
        <>
          <p className="text-[var(--account-muted)] text-sm leading-6">
            We sent six digits to {sentTo}. They work for ten minutes.
          </p>
          <ProfileInput
            autoComplete="one-time-code"
            key="code"
            label="Code"
            name="reminderCode"
            onChange={setCode}
            placeholder="123456"
            value={code}
          />
        </>
      ) : (
        <ProfileInput
          autoComplete="tel"
          key="phone"
          label="Mobile number, with country code"
          name="reminderPhone"
          onChange={setPhone}
          placeholder="+91 98765 43210"
          type="tel"
          value={phone}
        />
      )}
      {problem ? (
        <p className="text-[#9b3d32] text-sm leading-6" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button className={MAIN_BUTTON} loading={isBusy} surface="account" type="submit">
          {sentTo ? "Confirm" : "Send me a code"}
        </Button>
        <Button className={LINE_BUTTON} onClick={onCancel} surface="account" type="button">
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** One trip's choice to hear of a new day plan by phone. Off can be chosen whatever else is wrong. */
export function TripReminder({ referenceNow, reminders, trip }) {
  const { available, choose, isOn: isOnFor, phone, prove } = reminders;
  const [isProving, setIsProving] = useState(false);
  const [isBusy, startWork] = useTransition();
  const [problem, setProblem] = useState("");
  const noteId = useId();
  const isOn = isOnFor(trip.confirmedOfferId);
  if (!(isOn || (available && !isTripOver(trip, referenceNow)))) {
    return null;
  }

  const save = (wanted) => {
    setProblem("");
    startWork(async () => {
      const isSaved = await choose(trip.confirmedOfferId, wanted);
      setProblem(isSaved ? "" : FAILED);
    });
  };
  const handleToggle = (wanted) => {
    if (wanted && !phone) {
      setIsProving(true);
      return;
    }
    save(wanted);
  };
  const handleProved = (answer) => {
    prove(answer);
    setIsProving(false);
    save(true);
  };
  const closeProving = () => setIsProving(false);
  const openProving = () => setIsProving(true);

  return (
    <div className="mt-5 border-[var(--account-border)] border-t pt-5">
      <div className="flex items-start justify-between gap-5">
        <div>
          <h4 className="font-medium text-[var(--account-ink)] text-sm">Day plan reminders</h4>
          <p className="mt-1 text-[var(--account-muted)] text-sm leading-6" id={noteId}>
            {phone
              ? `A message to ${phone} when the day plan is published or changed.`
              : "A message to your phone when the day plan is published or changed."}
          </p>
        </div>
        <Toggle
          checked={isOn}
          disabled={isBusy}
          label={`Day plan reminders for ${trip.destination}`}
          onChange={handleToggle}
        />
      </div>
      {isProving ? <ProvePhone onCancel={closeProving} onProved={handleProved} /> : null}
      {phone && available && !isProving ? (
        <Button className={LINE_BUTTON} onClick={openProving} surface="account" type="button">
          Use another number
        </Button>
      ) : null}
      {problem ? (
        <p className="mt-2 text-[#9b3d32] text-sm" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
