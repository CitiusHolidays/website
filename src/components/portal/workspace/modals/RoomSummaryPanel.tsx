"use client";

export function RoomSummaryPanel({
  summary,
  jobCode,
  title = "Passengers by room type",
}: {
  jobCode?: string;
  summary: Record<string, number>;
  title?: string;
}) {
  const entries = Object.entries(summary).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    return null;
  }
  return (
    <section className="col-span-full min-w-0">
      <h3 className="font-medium text-brand-dark text-sm">
        {title}
        {jobCode ? <span className="font-normal text-brand-muted"> in {jobCode}</span> : null}
      </h3>
      <ul className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-brand-dark text-sm tabular-nums">
        {entries.map(([roomType, count]) => (
          <li key={roomType}>
            {roomType}: {count}
          </li>
        ))}
      </ul>
    </section>
  );
}
