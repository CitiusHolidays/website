"use client";

import { useId, useState } from "react";

const PLOT_HEIGHT = 176;
const TICK_STEPS = [1, 2, 2.5, 5, 10];

/** Four or fewer even steps from zero to just above the highest value. */
export function axisTicks(highest, whole) {
  if (highest <= 0) {
    return [0, 1];
  }
  const rough = highest / 3;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(
    TICK_STEPS.map((factor) => factor * size).find((candidate) => candidate >= rough) ?? size * 10,
    whole ? 1 : 0
  );
  const rounded = whole ? Math.ceil(step) : step;
  return Array.from({ length: Math.ceil(highest / rounded) + 1 }, (_, index) => index * rounded);
}

/** Each point sits where its date falls between the first and the last date. */
export function placePoints(points) {
  const times = points.map((point) => Date.parse(`${point.date}T00:00:00Z`));
  const [start] = times;
  const span = Math.max((times.at(-1) ?? 0) - start, 1);
  return times.map((time) => ((time - start) / span) * 100);
}

const linePath = (xs, ys) =>
  xs
    .map((x, index) => `${index === 0 ? "M" : "L"}${x.toFixed(3)} ${ys[index].toFixed(3)}`)
    .join(" ");

function nearestIndex(xs, percent) {
  return xs.reduce(
    (best, x, index) => (Math.abs(x - percent) < Math.abs(xs[best] - percent) ? index : best),
    0
  );
}

const SERIES_LOOK = {
  accent: { dot: "bg-citius-blue", line: "stroke-citius-blue" },
  quiet: { dot: "bg-brand-muted", line: "stroke-brand-muted" },
};

function Plot({ activeIndex, series, ticks, xs }) {
  const top = ticks.at(-1) || 1;
  const yOf = (value) => 100 - (value / top) * 100;
  return (
    <>
      <svg
        aria-hidden="true"
        className="absolute inset-0 size-full overflow-visible"
        preserveAspectRatio="none"
        viewBox="0 0 100 100"
      >
        {ticks.map((tick) => (
          <line
            className="stroke-brand-border"
            key={tick}
            vectorEffect="non-scaling-stroke"
            x1="0"
            x2="100"
            y1={yOf(tick)}
            y2={yOf(tick)}
          />
        ))}
        <line
          className="stroke-portal-control"
          vectorEffect="non-scaling-stroke"
          x1={xs[activeIndex]}
          x2={xs[activeIndex]}
          y1="0"
          y2="100"
        />
        {series.map((entry) => {
          const path = linePath(xs, entry.values.map(yOf));
          return (
            <g key={entry.id}>
              {entry.tone === "accent" ? (
                <path className="fill-citius-blue/10" d={`${path} L100 100 L0 100 Z`} />
              ) : null}
              <path
                className={`fill-none ${SERIES_LOOK[entry.tone].line}`}
                d={path}
                strokeLinejoin="round"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
      </svg>
      {series.map((entry) => (
        <span
          aria-hidden
          className={`absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-portal-panel ${SERIES_LOOK[entry.tone].dot}`}
          key={entry.id}
          style={{ left: `${xs[activeIndex]}%`, top: `${yOf(entry.values[activeIndex])}%` }}
        />
      ))}
    </>
  );
}

/** For a screen reader. A table takes the height of its rows even when hidden, so a box cuts it off. */
function ValueTable({ caption, points, series }) {
  return (
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            {series.map((entry) => (
              <th key={entry.id} scope="col">
                {entry.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {points.map((point, index) => (
            <tr key={point.date}>
              <th scope="row">{point.name}</th>
              {series.map((entry) => (
                <td key={entry.id}>{entry.format(entry.values[index])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A dated area chart. The pointer, a finger or the arrow keys pick a point; its values stand above
 * the plot and its date is marked on the axis, so nothing is available on hover alone.
 */
export function HomeTrendChart({ caption, points, series, tickFormat, whole }) {
  const [picked, setPicked] = useState(null);
  const captionId = useId();
  const last = points.length - 1;
  const activeIndex = Math.min(picked ?? last, last);
  const active = points[activeIndex];
  const xs = placePoints(points);
  const ticks = axisTicks(Math.max(...series.flatMap((entry) => entry.values)), whole);
  const topTick = ticks.at(-1) || 1;
  const spoken = series
    .map((entry) => `${entry.label} ${entry.format(entry.values[activeIndex])}`)
    .join(", ");
  const pickFromKeys = (event) => setPicked(Number(event.currentTarget.value));
  const pickFromPointer = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width) {
      setPicked(nearestIndex(xs, ((event.clientX - box.left) / box.width) * 100));
    }
  };
  const showLatest = () => setPicked(null);

  return (
    <figure aria-labelledby={captionId} className="mt-3">
      <figcaption className="sr-only" id={captionId}>
        {caption}
      </figcaption>
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        {series.map((entry) => (
          <p className="flex items-baseline gap-2 text-sm" key={entry.id}>
            <span
              aria-hidden
              className={`size-2.5 self-center rounded-full ${SERIES_LOOK[entry.tone].dot}`}
            />
            <span className="text-brand-muted">{entry.label}</span>
            <span className="font-semibold text-brand-dark tabular-nums">
              {entry.format(entry.values[activeIndex])}
            </span>
          </p>
        ))}
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted">{active.name}</p>
      </div>
      <div className="mt-4 flex gap-3 pe-4">
        <div
          aria-hidden
          className="relative w-14 shrink-0 text-right text-brand-muted text-xs tabular-nums"
          style={{ height: PLOT_HEIGHT }}
        >
          {ticks.map((tick) => (
            <span
              className="absolute right-0 -translate-y-1/2 whitespace-nowrap"
              key={tick}
              style={{ top: `${100 - (tick / topTick) * 100}%` }}
            >
              {tickFormat(tick)}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div
            className="relative rounded-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-citius-blue has-[:focus-visible]:outline-offset-4"
            style={{ height: PLOT_HEIGHT }}
          >
            <Plot activeIndex={activeIndex} series={series} ticks={ticks} xs={xs} />
            <input
              aria-label={`${caption}. Use the arrow keys to read each month.`}
              aria-valuetext={`${active.name}: ${spoken}`}
              className="absolute inset-0 size-full cursor-crosshair touch-pan-y opacity-0"
              max={last}
              min={0}
              onChange={pickFromKeys}
              onPointerDown={pickFromPointer}
              onPointerLeave={showLatest}
              onPointerMove={pickFromPointer}
              step={1}
              type="range"
              value={activeIndex}
            />
          </div>
          <div aria-hidden className="relative mt-2 h-6 text-xs">
            {points.map((point, index) => (
              <span
                className={`absolute -translate-x-1/2 whitespace-nowrap rounded-full px-2 py-1 leading-none ${
                  index === activeIndex
                    ? "bg-portal-accent-soft font-semibold text-citius-blue"
                    : "text-brand-muted"
                }`}
                key={point.date}
                style={{ left: `${xs[index]}%` }}
              >
                {point.tick}
              </span>
            ))}
          </div>
        </div>
      </div>
      <ValueTable caption={caption} points={points} series={series} />
    </figure>
  );
}
