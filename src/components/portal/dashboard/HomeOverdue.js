"use client";

import { formatMoney } from "@convex/lib/money";
import { formatDisplayDate } from "@/lib/formatDate";
import { buildDashboardListUrl } from "@/lib/portal/dashboardLinks";
import { HomeQueueList, HomeQueueRow } from "./HomeQueue";
import { HomeEmptyLine, HomeSection } from "./HomeSection";
import { daysBetween, formatTotal, HOME_ROWS, plural, wholeText } from "./homeFormat";

export function HomeOverdue({ data, today }) {
  const href = buildDashboardListUrl({ view: "finance" });
  if (!data.total) {
    return <HomeEmptyLine>No invoice is past its due date.</HomeEmptyLine>;
  }
  return (
    <HomeSection
      count={formatTotal(data.total, data.complete)}
      link={{ all: "invoices", href }}
      note={`${formatMoney(data.amount)} overdue${data.complete ? "" : " on the invoices counted"}`}
      title="Overdue balances"
    >
      <HomeQueueList>
        {data.rows.slice(0, HOME_ROWS).map((invoice) => (
          <HomeQueueRow
            amount={formatMoney(invoice.balanceAmount)}
            detail={`${invoice.invoiceNumber} · ${invoice.jobCode} · due ${formatDisplayDate(invoice.dueDate)}`}
            href={href}
            key={invoice.id}
            remark={wholeText(`${plural(daysBetween(invoice.dueDate, today), "day")} overdue`)}
            remarkTone="attention"
            title={invoice.clientName}
          />
        ))}
      </HomeQueueList>
    </HomeSection>
  );
}
