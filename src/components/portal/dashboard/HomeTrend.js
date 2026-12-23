"use client";

import { formatMoney } from "@convex/lib/money";
import { HomeEmptyLine, HomeSection } from "./HomeSection";
import { HomeTrendChart } from "./HomeTrendChart";
import { formatCount, longMonth, plural, shortAmount, shortMonth } from "./homeFormat";

const MEASURES = {
  confirmed: {
    caption: "Confirmed orders by month, last six months",
    empty: "No order was confirmed in the last six months.",
    series: [{ format: formatCount, id: "confirmed", label: "Confirmed orders", tone: "accent" }],
    tickFormat: formatCount,
    title: "Confirmed orders, last six months",
    whole: true,
  },
  invoices: {
    caption: "Invoices by the month they were raised: received and outstanding, last six months",
    empty: "No invoice was raised in the last six months.",
    series: [
      { format: formatMoney, id: "received", label: "Received", tone: "accent" },
      { format: formatMoney, id: "outstanding", label: "Outstanding", tone: "quiet" },
    ],
    tickFormat: shortAmount,
    title: "Received against outstanding, last six months",
    whole: false,
  },
};

function trendNotes(data) {
  return [
    data.measure === "invoices" ? "Each month counts the invoices raised in it." : "",
    data.complete ? "" : "Older records are left out, so early months may be low.",
    data.undated
      ? `${plural(data.undated, "confirmed order")} without a confirmation date ${data.undated === 1 ? "is" : "are"} not drawn.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function HomeTrend({ data, today }) {
  const measure = MEASURES[data.measure];
  const series = measure.series.map((entry) => ({
    ...entry,
    values: data.points.map((point) => point[entry.id]),
  }));
  if (series.every((entry) => entry.values.every((value) => value === 0))) {
    return <HomeEmptyLine>{measure.empty}</HomeEmptyLine>;
  }
  const currentMonth = today.slice(0, 7);
  const points = data.points.map(({ month }) => ({
    date: `${month}-01`,
    name: `${longMonth(month)}${month === currentMonth ? " so far" : ""}`,
    tick: shortMonth(month),
  }));
  return (
    <HomeSection note={trendNotes(data)} title={measure.title}>
      <HomeTrendChart
        caption={measure.caption}
        points={points}
        series={series}
        tickFormat={measure.tickFormat}
        whole={measure.whole}
      />
    </HomeSection>
  );
}
