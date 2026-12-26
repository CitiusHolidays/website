import { type RefObject, useEffect, useRef, useState } from "react";
import {
  isCalendarMonth,
  monthBounds,
  monthOfDay,
  shiftCalendarMonth,
} from "@/lib/portal/travelCalendar";
import { calendarMonthParam } from "@/lib/portal/urlFilterState";

/** The month lives in the address, so Back, a reload and a shared link return to it. */
function writeMonth(month: string | null) {
  const params = new URLSearchParams(window.location.search);
  if (month) {
    params.set("month", month);
  } else {
    params.delete("month");
  }
  window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
}

function sameDayIn(month: string, day: string) {
  const { lastDay } = monthBounds(month);
  const wanted = `${month}${day.slice(7)}`;
  return wanted > lastDay ? lastDay : wanted;
}

function focusDayIn(calendar: HTMLElement | null, day: string) {
  calendar?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus();
}

/** Moving between days and months, with the keyboard's day kept on screen. */
export function useCalendarNavigation(
  calendarRef: RefObject<HTMLElement | null>,
  month: string,
  today: string
) {
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const focusAfterMonthRef = useRef<string | null>(null);

  const focusDayButton = (day: string) => focusDayIn(calendarRef.current, day);

  // The day to focus exists once its month is on screen.
  useEffect(() => {
    const day = focusAfterMonthRef.current;
    focusAfterMonthRef.current = null;
    if (day && monthOfDay(day) === month) {
      focusDayIn(calendarRef.current, day);
    }
  }, [calendarRef, month]);

  const moveToDay = (day: string) => {
    const target = monthOfDay(day);
    if (!isCalendarMonth(target)) {
      return;
    }
    setFocusDay(day);
    if (target === month) {
      focusDayButton(day);
    } else {
      focusAfterMonthRef.current = day;
      writeMonth(target);
    }
  };

  /** Presses can come faster than the router answers, so each one starts from the address bar. */
  const stepMonth = (months: number) => {
    const inAddress = calendarMonthParam(new URLSearchParams(window.location.search));
    const target = shiftCalendarMonth(inAddress ?? monthOfDay(today), months);
    if (isCalendarMonth(target)) {
      writeMonth(target);
    }
  };

  const showToday = () => {
    setFocusDay(null);
    writeMonth(null);
  };

  const defaultDay = monthOfDay(today) === month ? today : `${month}-01`;
  return {
    activeDay: focusDay && monthOfDay(focusDay) === month ? focusDay : defaultDay,
    focusDayButton,
    moveToDay,
    moveToSameDay: (months: number, day: string) =>
      moveToDay(sameDayIn(shiftCalendarMonth(monthOfDay(day), months), day)),
    showToday,
    stepMonth,
  };
}
