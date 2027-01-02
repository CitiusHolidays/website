import { afterAll, expect, jest, vi } from "bun:test";
import childProcess from "node:child_process";
import fs, { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import util from "node:util";
import v8 from "node:v8";
import vm from "node:vm";
import workerThreads from "node:worker_threads";
import { isRuntimeFunction, isRuntimeObject, isRuntimeString } from "../../src/lib/runtimeValues";
import { readsTheSameEverywhere } from "./local-text";

/**
 * Finds the test files whose result can depend on the time zone, while they run in UTC.
 *
 * JavaScript code learns the zone only through a few calls. This file is loaded before every test file and wraps
 * those calls. It works out what each would answer in the zones named by CLOCK_WATCH_ZONES, and notes the
 * file when an answer differs. A file where every answer is the same in both zones takes the same steps in both,
 * so running it again would prove nothing new. The runner repeats the noted files in the other zones.
 *
 * A date made from local parts (`new Date(2026, 0, 31)`) is another moment in each zone, but its own year, month,
 * day and hour read the same everywhere. It counts only once something asks which moment it is.
 */

const RealDate = globalThis.Date;
const RealFormat = Intl.DateTimeFormat;
const zones = (process.env.CLOCK_WATCH_ZONES ?? "").split(",").filter(Boolean);
const HOUR = 3_600_000;

const reasonsByZone = new Map(zones.map((zone) => [zone, new Set<string>()]));
/** Notes the file for one zone, or for all of them. */
const note = (reason: string, zone?: string) => {
  for (const [name, reasons] of reasonsByZone) {
    if (zone === undefined || zone === name) {
      reasons.add(reason);
    }
  }
};

/** How far each zone is ahead of UTC at a moment. Offsets only ever change on a quarter of an hour. */
const offsetsByZone = new Map(
  zones.map((zone) => {
    const format = new RealFormat("en-US", {
      day: "numeric",
      era: "short",
      hour: "numeric",
      hourCycle: "h23",
      minute: "numeric",
      month: "numeric",
      second: "numeric",
      timeZone: zone,
      year: "numeric",
    });
    const known = new Map<number, number>();
    const offsetAt = (moment: number) => {
      const quarter = Math.floor(moment / (HOUR / 4));
      let offset = known.get(quarter);
      if (offset === undefined) {
        const start = quarter * (HOUR / 4);
        const part = Object.fromEntries(
          format.formatToParts(start).map(({ type, value }) => [type, value])
        );
        const year = part.era === "BC" ? 1 - Number(part.year) : Number(part.year);
        const there = new RealDate(0);
        there.setUTCFullYear(year, Number(part.month) - 1, Number(part.day));
        there.setUTCHours(Number(part.hour), Number(part.minute), Number(part.second));
        offset = there.getTime() - start;
        known.set(quarter, offset);
      }
      return offset;
    };
    return [zone, offsetAt] as const;
  })
);

/** Dates made from local parts, whose moment nobody has asked for yet. */
const madeHere = new WeakSet<object>();
let someMadeHere = false;
/** The moments they stand for here. A test can set the clock to one, which Bun does out of sight. */
const momentsMadeHere = new Set<number>();
/** Notes the file when the clock that is read stands on a local date: in another zone that is another moment. */
const noteClock = () => {
  if (someMadeHere && momentsMadeHere.has(RealDate.now())) {
    note("a clock set to a local date");
  }
};

const proto = RealDate.prototype;
const momentOf = proto.getTime;
const isValid = (moment: number) => !Number.isNaN(moment);

/** A clock change can skip an hour, and then these parts name another time there. The tests run in UTC. */
function noteWhereSkipped(moment: number, reason: string) {
  for (const [zone, offsetAt] of offsetsByZone) {
    const there = moment - offsetAt(moment - offsetAt(moment));
    if (there + offsetAt(there) !== moment) {
      note(`${reason} in a skipped hour`, zone);
    }
  }
}

function keepAsMadeHere(date: Date, reason: string) {
  const moment = momentOf.call(date);
  if (!isValid(moment)) {
    return;
  }
  noteWhereSkipped(moment, reason);
  madeHere.add(date);
  momentsMadeHere.add(moment);
  someMadeHere = true;
}

type Answer = number | string | null | undefined;
type Argument = Intl.DateTimeFormatOptions | number | string | undefined;
type Method = (this: Date, ...args: Argument[]) => Answer;
function wrap(name: string | symbol, make: (real: Method) => Method) {
  const described = Object.getOwnPropertyDescriptor(proto, name);
  if (!described) {
    return;
  }
  const real: Method = described.value;
  const wrapped = make(real);
  Object.defineProperty(wrapped, "name", { value: real.name });
  Object.defineProperty(proto, name, { ...described, value: wrapped });
}

for (const part of ["Date", "Day", "FullYear", "Hours", "Minutes", "Month", "Seconds", "Year"]) {
  const inUtc: Method | undefined = Object.getOwnPropertyDescriptor(proto, `getUTC${part}`)?.value;
  wrap(
    `get${part}`,
    (real) =>
      function (this: Date) {
        const moment = momentOf.call(this);
        if (isValid(moment) && !madeHere.has(this)) {
          const here = inUtc?.call(this);
          for (const [zone, offsetAt] of offsetsByZone) {
            if (!inUtc || inUtc.call(new RealDate(moment + offsetAt(moment))) !== here) {
              note(`get${part}`, zone);
            }
          }
        }
        return real.call(this);
      }
  );
}

for (const name of ["Date", "FullYear", "Hours", "Milliseconds", "Minutes", "Month", "Seconds"]) {
  wrap(
    `set${name}`,
    (real) =>
      function (this: Date, ...args) {
        const wasMoment = isValid(momentOf.call(this)) && !madeHere.has(this);
        const answer = real.apply(this, args);
        if (wasMoment) {
          // Moving a moment by local parts gives another moment wherever a clock change lies between.
          note(`set${name}`);
        } else {
          keepAsMadeHere(this, `set${name}`);
        }
        return answer;
      }
  );
}

// From here on it is that moment, and its parts are read from it.
wrap(
  "setTime",
  (real) =>
    function (this: Date, ...args) {
      const answer = real.apply(this, args);
      madeHere.delete(this);
      return answer;
    }
);

// These ask which moment a date is, or print the zone.
for (const name of [
  "getTime",
  "valueOf",
  "toISOString",
  "toJSON",
  "toUTCString",
  "toTemporalInstant",
  "getUTCDate",
  "getUTCDay",
  "getUTCFullYear",
  "getUTCHours",
  "getUTCMilliseconds",
  "getUTCMinutes",
  "getUTCMonth",
  "getUTCSeconds",
  "setUTCDate",
  "setUTCFullYear",
  "setUTCHours",
  "setUTCMilliseconds",
  "setUTCMinutes",
  "setUTCMonth",
  "setUTCSeconds",
]) {
  wrap(
    name,
    (real) =>
      function (this: Date, ...args) {
        if (madeHere.has(this)) {
          note(`${name} of a local date`);
        }
        return real.apply(this, args);
      }
  );
}
for (const name of ["getTimezoneOffset", "setYear", "toString", "toTimeString"]) {
  wrap(
    name,
    (real) =>
      function (this: Date, ...args) {
        if (isValid(momentOf.call(this))) {
          note(name);
        }
        return real.apply(this, args);
      }
  );
}
wrap(
  "toDateString",
  (real) =>
    function (this: Date) {
      if (isValid(momentOf.call(this)) && !madeHere.has(this)) {
        note("toDateString");
      }
      return real.call(this);
    }
);
wrap(
  Symbol.toPrimitive,
  (real) =>
    function (this: Date, hint) {
      if (isValid(momentOf.call(this)) && (hint !== "number" || madeHere.has(this))) {
        note("a date used as text or number");
      }
      return real.call(this, hint);
    }
);

const namesZone = (options?: Intl.DateTimeFormatOptions) => Boolean(options?.timeZone);
const showsZone = (options?: Intl.DateTimeFormatOptions) =>
  Boolean(options?.timeZoneName) || options?.timeStyle === "full" || options?.timeStyle === "long";

type ShowMethod = (
  this: Date,
  locales?: Intl.LocalesArgument,
  options?: Intl.DateTimeFormatOptions
) => string;
for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"] as const) {
  const real: ShowMethod = proto[name];
  proto[name] = function (
    this: Date,
    locales?: Intl.LocalesArgument,
    options?: Intl.DateTimeFormatOptions
  ) {
    const here = real.call(this, locales, options);
    const isLocal = madeHere.has(this);
    if (!isValid(momentOf.call(this))) {
      return here;
    }
    if (isLocal && (namesZone(options) || showsZone(options))) {
      note(`${name} of a local date`);
    } else if (!(isLocal || namesZone(options))) {
      for (const timeZone of zones) {
        if (real.call(this, locales, { ...options, timeZone }) !== here) {
          note(name, timeZone);
        }
      }
    }
    return here;
  };
}

const isLocalText = (text: string) =>
  !readsTheSameEverywhere(text) && isValid(RealDate.parse(text));

type DatePart = Date | number | string;
function WatchedDate(...args: DatePart[]) {
  if (!new.target) {
    note("Date()");
    return RealDate();
  }
  const date: Date = Reflect.construct(
    RealDate,
    args,
    new.target === WatchedDate ? RealDate : new.target
  );
  if (args.length === 0) {
    noteClock();
  }
  const [first] = args;
  const isMoment = first instanceof RealDate && !madeHere.has(first);
  const isObject = first !== undefined && first !== null && isRuntimeObject(first);
  if (
    args.length > 1 ||
    (isObject && !isMoment) ||
    (isRuntimeString(first) && isLocalText(first))
  ) {
    keepAsMadeHere(date, "a local date");
  }
  return date;
}
for (const key of Reflect.ownKeys(RealDate)) {
  const described = Object.getOwnPropertyDescriptor(RealDate, key);
  if (described) {
    Object.defineProperty(WatchedDate, key, described);
  }
}
Object.defineProperty(WatchedDate, "parse", {
  configurable: true,
  value(text: string) {
    if (isLocalText(String(text))) {
      note("Date.parse of a local time");
    }
    return RealDate.parse(text);
  },
  writable: true,
});
Object.defineProperty(WatchedDate, "now", {
  configurable: true,
  value() {
    noteClock();
    return RealDate.now();
  },
  writable: true,
});
Object.defineProperty(proto, "constructor", {
  configurable: true,
  value: WatchedDate,
  writable: true,
});
Object.assign(globalThis, { Date: WatchedDate });

/** The same format in each other zone, for the formats that take the zone of the machine. */
const elsewhere = new WeakMap<object, (readonly [string, Intl.DateTimeFormat])[]>();
function WatchedFormat(locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
  const format = new RealFormat(locales, options);
  if (!namesZone(options)) {
    elsewhere.set(
      format,
      zones.map((timeZone) => [timeZone, new RealFormat(locales, { ...options, timeZone })])
    );
  }
  return format;
}
for (const key of Reflect.ownKeys(RealFormat)) {
  const described = Object.getOwnPropertyDescriptor(RealFormat, key);
  if (described) {
    Object.defineProperty(WatchedFormat, key, described);
  }
}
const formatProto = RealFormat.prototype;
type Moment = Date | bigint | number | undefined;
/** `answerOf` gives the answer of one format as text. */
function checkFormat(
  format: Intl.DateTimeFormat,
  name: string,
  moments: readonly Moment[],
  answerOf: (format: Intl.DateTimeFormat) => string
) {
  if (moments.some((moment) => moment instanceof RealDate && madeHere.has(moment))) {
    note(`Intl ${name} of a local date`);
  }
  if (moments.includes(undefined)) {
    noteClock();
  }
  const others = elsewhere.get(format) ?? [];
  const here = others.length > 0 ? answerOf(format) : "";
  for (const [zone, other] of others) {
    if (answerOf(other) !== here) {
      note(`Intl ${name}`, zone);
    }
  }
}
const formatGetter = Object.getOwnPropertyDescriptor(formatProto, "format");
const getFormat: ((this: Intl.DateTimeFormat) => Intl.DateTimeFormat["format"]) | undefined =
  formatGetter?.get;
if (!getFormat) {
  throw new Error("Intl.DateTimeFormat's format is no longer a getter: update clock-watch.ts");
}
Object.defineProperty(formatProto, "format", {
  ...formatGetter,
  get(this: Intl.DateTimeFormat) {
    const real = getFormat.call(this);
    return (moment?: Date | number) => {
      checkFormat(this, "format", [moment], (format) => getFormat.call(format)(moment));
      return real(moment);
    };
  },
});
const { formatRange, formatRangeToParts, formatToParts } = formatProto;
formatProto.formatToParts = function (this: Intl.DateTimeFormat, moment) {
  checkFormat(this, "formatToParts", [moment], (format) =>
    JSON.stringify(formatToParts.call(format, moment))
  );
  return formatToParts.call(this, moment);
};
formatProto.formatRange = function (this: Intl.DateTimeFormat, from, to) {
  checkFormat(this, "formatRange", [from, to], (format) => formatRange.call(format, from, to));
  return formatRange.call(this, from, to);
};
formatProto.formatRangeToParts = function (this: Intl.DateTimeFormat, from, to) {
  checkFormat(this, "formatRangeToParts", [from, to], (format) =>
    JSON.stringify(formatRangeToParts.call(format, from, to))
  );
  return formatRangeToParts.call(this, from, to);
};
const resolved = formatProto.resolvedOptions;
formatProto.resolvedOptions = function resolvedOptions() {
  if (elsewhere.has(this)) {
    note("the zone's name");
  }
  return resolved.call(this);
};
Object.defineProperty(formatProto, "constructor", {
  configurable: true,
  value: WatchedFormat,
  writable: true,
});
Object.assign(Intl, { DateTimeFormat: WatchedFormat });

// Bun compares and copies dates without calling any of the above.
const MOST_VALUES = 5000;
/** What expect.objectContaining and its like gave back for a date. They do not show what they hold. */
const holdsDate = new WeakSet<object>();
/** Whether a value holds a date, as far as Bun would look. A value too big to search counts as holding one. */
function isDateInside<Value>(value: Value) {
  const seen = new Set<Value | Value[keyof Value]>();
  const waiting: (Value | Value[keyof Value])[] = [value];
  while (waiting.length > 0) {
    const next = waiting.pop();
    if (next instanceof RealDate || seen.size > MOST_VALUES) {
      return true;
    }
    if (next !== undefined && next !== null && isRuntimeObject(next) && !seen.has(next)) {
      if (holdsDate.has(next)) {
        return true;
      }
      seen.add(next);
      waiting.push(...Object.values(next));
      if (next instanceof Map || next instanceof Set) {
        waiting.push(...next.keys(), ...next.values());
      }
    }
  }
  return false;
}
// These two compare which object it is, or its kind, and never look at the moment.
const NEVER_LOOKS_INSIDE = new Set(["toBe", "toBeInstanceOf"]);
const matchers = Object.getPrototypeOf(expect(0));
for (const name of Object.getOwnPropertyNames(matchers)) {
  const described = Object.getOwnPropertyDescriptor(matchers, name);
  const real = described?.value;
  if (name.startsWith("to") && !NEVER_LOOKS_INSIDE.has(name) && isRuntimeFunction(real)) {
    Object.defineProperty(matchers, name, {
      ...described,
      value: new Proxy(real, {
        apply(matcher, received, args) {
          if (
            someMadeHere &&
            (name.includes("Snapshot") || args.some((arg) => isDateInside(arg)))
          ) {
            note(`${name} with a local date about`);
          }
          return matcher.apply(received, args);
        },
      }),
    });
  }
}
for (const owner of [expect, Object.getPrototypeOf(expect.not)]) {
  for (const name of ["arrayContaining", "objectContaining"]) {
    const described = Object.getOwnPropertyDescriptor(owner, name);
    if (described) {
      Object.defineProperty(owner, name, {
        ...described,
        value: new Proxy(described.value, {
          apply(make, self, args) {
            const matcher = make.apply(self, args);
            if (args.some((arg) => isDateInside(arg))) {
              holdsDate.add(matcher);
            }
            return matcher;
          },
        }),
      });
    }
  }
}

/** Puts a watched function in the place of a real one. `see` looks at what it is given before it runs. */
function watch<Owner extends object>(
  owner: Owner,
  name: string & keyof Owner,
  see: (args: readonly object[]) => void
) {
  const real = Object.getOwnPropertyDescriptor(owner, name)?.value;
  if (!real) {
    throw new Error(`${name} is not there to be watched: update clock-watch.ts`);
  }
  const watched = new Proxy(real, {
    apply(target, self, args) {
      see(args);
      // Bun's shell has no `apply` of its own.
      return Function.prototype.apply.call(target, self, args);
    },
    construct(target, args, newTarget) {
      see(args);
      return Reflect.construct(target, args, newTarget);
    },
  });
  if (!Reflect.set(owner, name, watched)) {
    throw new Error(`${name} can no longer be watched: update clock-watch.ts`);
  }
}

/** Notes the file when something under this name is given a date while a local one is about. */
const noteDatesGivenTo = <Owner extends object>(owner: Owner, name: string & keyof Owner) =>
  watch(owner, name, (args) => {
    if (someMadeHere && args.some((arg) => isDateInside(arg))) {
      note(`${name} with a local date about`);
    }
  });
noteDatesGivenTo(globalThis, "structuredClone");
noteDatesGivenTo(globalThis.Bun, "deepEquals");
noteDatesGivenTo(globalThis.Bun, "deepMatch");
noteDatesGivenTo(util, "isDeepStrictEqual");
noteDatesGivenTo(v8, "serialize");
for (const name of [
  "futimes",
  "futimesSync",
  "lutimes",
  "lutimesSync",
  "utimes",
  "utimesSync",
] as const) {
  noteDatesGivenTo(fs, name);
}
noteDatesGivenTo(fs.promises, "lutimes");
noteDatesGivenTo(fs.promises, "utimes");
noteDatesGivenTo(MessagePort.prototype, "postMessage");
noteDatesGivenTo(BroadcastChannel.prototype, "postMessage");
const assert = process.getBuiltinModule("node:assert");
for (const checks of [assert, assert.strict]) {
  for (const name of [
    "deepEqual",
    "deepStrictEqual",
    "notDeepEqual",
    "notDeepStrictEqual",
    "partialDeepStrictEqual",
  ] as const) {
    noteDatesGivenTo(checks, name);
  }
}

const MOVES_THE_CLOCK = [
  "advanceTimersByTime",
  "advanceTimersByTimeAsync",
  "advanceTimersToNextFrame",
  "advanceTimersToNextTimer",
  "advanceTimersToNextTimerAsync",
  "runAllTimers",
  "runAllTimersAsync",
  "runOnlyPendingTimers",
  "runOnlyPendingTimersAsync",
  "useFakeTimers",
] as const;
// Bun's own clock for tests. What moves it on from a local date is asked before, since it then stands elsewhere.
for (const clock of [jest, vi]) {
  noteDatesGivenTo(clock, "setSystemTime");
  noteDatesGivenTo(clock, "useFakeTimers");
  for (const name of MOVES_THE_CLOCK) {
    watch(clock, name, noteClock);
  }
}

// A cookie takes a date as it is made, and the class itself cannot be replaced. So whatever tells its end is watched.
const { Cookie, CookieMap } = globalThis.Bun;
const end = Object.getOwnPropertyDescriptor(Cookie.prototype, "expires");
if (!(end?.get && end.set)) {
  throw new Error("A cookie's expires can no longer be watched: update clock-watch.ts");
}
const { get: readEnd, set: writeEnd } = end;
const noteCookie = (cookie: InstanceType<typeof Cookie>) => {
  if (someMadeHere && readEnd.call(cookie) !== undefined) {
    note("a cookie's end with a local date about");
  }
};
Object.defineProperty(Cookie.prototype, "expires", {
  ...end,
  get() {
    noteCookie(this);
    return readEnd.call(this);
  },
  set(value) {
    writeEnd.call(this, value);
    noteCookie(this);
  },
});
for (const name of ["isExpired", "serialize", "toJSON", "toString"] as const) {
  const real = Cookie.prototype[name];
  Object.defineProperty(Cookie.prototype, name, {
    configurable: true,
    value(this: InstanceType<typeof Cookie>) {
      noteCookie(this);
      return real.call(this);
    },
    writable: true,
  });
}
noteDatesGivenTo(Cookie, "from");
noteDatesGivenTo(CookieMap.prototype, "set");
watch(CookieMap.prototype, "set", ([given]) => {
  if (given instanceof Cookie) {
    noteCookie(given);
  }
});

/** Notes the file whenever something under this name is called or made. */
const noteUseOf = <Owner extends object>(owner: Owner, name: string & keyof Owner) =>
  watch(owner, name, () => note(name));

const temporal = Object.getOwnPropertyDescriptor(globalThis, "Temporal")?.value;
const temporalNow = temporal?.Now;
if (temporalNow) {
  for (const name of [
    "plainDateISO",
    "plainDateTimeISO",
    "plainTimeISO",
    "timeZoneId",
    "zonedDateTimeISO",
  ]) {
    noteUseOf(temporalNow, name);
  }
}

const instantProto = temporal?.Instant?.prototype;
if (instantProto) {
  const show = instantProto.toLocaleString;
  // Shown by a method, so that `this` is the moment asked about.
  Object.assign(instantProto, {
    toLocaleString(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
      const here = show.call(this, locales, options);
      if (!namesZone(options)) {
        for (const timeZone of zones) {
          if (show.call(this, locales, { ...options, timeZone }) !== here) {
            note("Temporal.Instant.toLocaleString", timeZone);
          }
        }
      }
      return here;
    },
  });
}

// A matcher or an equality of a test's own compares dates out of sight.
noteUseOf(expect, "extend");
noteUseOf(expect, "addEqualityTesters");

// A new context has a Date of its own.
noteUseOf(vm, "createContext");
noteUseOf(vm, "runInNewContext");
noteUseOf(vm, "Script");

// A program or worker started by a test reads the clock out of sight.
for (const name of [
  "exec",
  "execFile",
  "execFileSync",
  "execSync",
  "fork",
  "spawn",
  "spawnSync",
] as const) {
  noteUseOf(childProcess, name);
}
noteUseOf(workerThreads, "Worker");
noteUseOf(globalThis, "Worker");
noteUseOf(globalThis.Bun, "$");
noteUseOf(globalThis.Bun, "spawn");
noteUseOf(globalThis.Bun, "spawnSync");
syncBuiltinESMExports();

const report = process.env.CLOCK_WATCH_REPORT;
/** The files that name TZ, or something else that cannot be watched. The runner finds them once for all tests. */
const outOfSight = new Set(
  JSON.parse(process.env.CLOCK_WATCH_OUT_OF_SIGHT ?? "[]").map((file: string) =>
    fs.realpathSync(file)
  )
);
/** A module's own name or a built-in one. Two names can lead to one file through a link, as /var does on a Mac. */
const realNameOf = (name: string) => (fs.existsSync(name) ? fs.realpathSync(name) : name);
if (report) {
  afterAll(() => {
    const loaded =
      outOfSight.size > 0 &&
      Object.keys(require.cache).find((file) => outOfSight.has(realNameOf(file)));
    if (loaded) {
      note(`${loaded} reads the zone out of sight`);
    }
    const zonesNoted = [...reasonsByZone].map(([zone, reasons]) => [zone, [...reasons].sort()]);
    appendFileSync(
      report,
      `${JSON.stringify({ file: globalThis.Bun.main, zones: Object.fromEntries(zonesNoted) })}\n`
    );
  });
}
