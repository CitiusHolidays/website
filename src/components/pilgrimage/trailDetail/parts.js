import { cn } from "@/lib/utils";

/** A plain readable list with a small accent marker. `tone="night"` is for dark cards. */
export function TrailList({ items, tone = "paper", lead = false, className }) {
  if (!items?.length) {
    return null;
  }
  const onNight = tone === "night";
  return (
    <ul className={cn("space-y-2.5", className)}>
      {items.map((item) => (
        <li
          className={cn(
            "flex items-start gap-3 leading-relaxed",
            lead ? "text-[1.0625rem]" : "text-[0.95rem]",
            onNight ? "text-white/80" : "text-public-ink/80"
          )}
          key={item}
        >
          <span
            aria-hidden="true"
            className={cn(
              "mt-[0.6em] size-1.5 shrink-0 rounded-full",
              onNight ? "bg-citius-orange" : "bg-public-orange-ink"
            )}
          />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Label/value rows for facts such as transport, medical support, or refund windows. */
export function TrailFactRows({ rows, tone = "paper" }) {
  const visible = rows.filter((row) => Boolean(row.value));
  if (visible.length === 0) {
    return null;
  }
  const onNight = tone === "night";
  return (
    <dl className={cn("divide-y", onNight ? "divide-white/10" : "divide-public-ink/10")}>
      {visible.map((row) => (
        <div
          className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,10rem)_1fr] sm:gap-5"
          key={row.label}
        >
          <dt className={cn("font-medium", onNight ? "text-white" : "text-public-ink")}>
            {row.label}
          </dt>
          <dd className={cn("leading-relaxed", onNight ? "text-white/70" : "text-public-ink/75")}>
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A titled group on paper. `lead` is for the groups a reader must not miss. */
export function TrailBlock({ title, lead = false, children }) {
  return (
    <section>
      <h3
        className={cn(
          "font-heading font-semibold text-public-night",
          lead ? "text-2xl tracking-[-0.02em]" : "text-lg tracking-[-0.01em]"
        )}
      >
        {title}
      </h3>
      <div className={lead ? "mt-4" : "mt-3"}>{children}</div>
    </section>
  );
}
