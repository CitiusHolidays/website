interface DatedItem {
  createdAt?: string;
}

export interface DayGroup<Item> {
  items: Item[];
  key: string;
  label: string;
}

const UNDATED_GROUP_KEY = "undated";

const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  weekday: "short",
});

function parseCreatedAt(createdAt?: string) {
  if (!createdAt) {
    return null;
  }
  const date = new Date(createdAt);
  return Number.isNaN(date.valueOf()) ? null : date;
}

function localDayKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function dayLabel(date: Date, now: Date) {
  const today = localDayKey(now);
  const yesterday = localDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const key = localDayKey(date);
  if (key === today) {
    return "Today";
  }
  if (key === yesterday) {
    return "Yesterday";
  }
  const day = dayFormat.format(date);
  return date.getFullYear() === now.getFullYear() ? day : `${day} ${date.getFullYear()}`;
}

/** The reader's local time of day, or nothing when the item has no usable date. */
export function timeOfDay(createdAt?: string): string {
  const date = parseCreatedAt(createdAt);
  return date ? timeFormat.format(date) : "";
}

/** Groups newest-first items by the reader's local calendar day, keeping the order they came in. */
export function groupByDay<Item extends DatedItem>(
  items: readonly Item[],
  now: Date
): DayGroup<Item>[] {
  const groups = new Map<string, DayGroup<Item>>();
  for (const item of items) {
    const date = parseCreatedAt(item.createdAt);
    const key = date ? localDayKey(date) : UNDATED_GROUP_KEY;
    const group = groups.get(key) ?? {
      items: [],
      key,
      label: date ? dayLabel(date, now) : "Earlier",
    };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Neighbours with the same title, in the order they came in. An item without a title stands alone. */
export function runsByTitle<Item extends { title?: string }>(items: readonly Item[]): Item[][] {
  const runs: Item[][] = [];
  for (const item of items) {
    const run = runs.at(-1);
    if (run && item.title && run[0]?.title === item.title) {
      run.push(item);
    } else {
      runs.push([item]);
    }
  }
  return runs;
}
