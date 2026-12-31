import { plural } from "@/lib/portal/tripNeeds";

/** "18 twin, 1 family room" */
export function roomCountWords(rooms: readonly { kind: string }[], extraBeds: number) {
  const counts = new Map<string, number>();
  for (const { kind } of rooms) {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const words = [...counts].map(([kind, count]) => `${count} ${kind.toLowerCase()}`);
  return [...words, ...(extraBeds > 0 ? [plural(extraBeds, "extra bed")] : [])].join(", ");
}
