import { formatMoney, formatMoneyByCurrency } from "@convex/lib/money";
import { Skeleton } from "@/components/motion-ui/skeleton";
import { PortalFigureStrip } from "@/components/portal/PortalFigureStrip";
import type { PortalFinanceOverview } from "../../portalViewTypes";

type FinanceTotalsProps = Pick<PortalFinanceOverview, "fundProjections" | "summary">;

function amount(value: number | undefined) {
  return Number(value ?? 0).toLocaleString("en-IN");
}

function FundProjections({
  projections,
}: {
  /** Undefined holds the place of each amount while the totals load. */
  projections: PortalFinanceOverview["fundProjections"];
}) {
  const items = [
    {
      label: "Advance pipeline",
      value: projections ? formatMoney(projections.advancePipeline) : null,
    },
    {
      label: "Pending reimbursements",
      value: projections
        ? formatMoneyByCurrency(
            projections.pendingReimbursements,
            projections.pendingReimbursementsOtherCurrencies
          )
        : null,
    },
    {
      label: "Expense approvals due",
      value: projections
        ? formatMoneyByCurrency(
            projections.pendingExpenseApprovals,
            projections.pendingExpenseApprovalsOtherCurrencies
          )
        : null,
    },
  ];
  return (
    <dl aria-label="Fund projections" className="contents">
      {items.map((item) => (
        <div
          className="flex items-baseline gap-1.5 max-md:w-full max-md:justify-between"
          key={item.label}
        >
          <dt className="text-brand-muted">{item.label}</dt>
          <dd className="text-right font-medium text-brand-dark tabular-nums">
            {item.value ?? <Skeleton className="h-3 w-20" />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The three totals, then the projections as smaller facts of the same box. Without totals it holds
 * their place. "Total revenue" adds the expected amount of every invoice, paid or not.
 */
export function FinanceTotals({ fundProjections, summary }: Partial<FinanceTotalsProps>) {
  const figure = (value: number | undefined) => (summary ? amount(value) : null);
  const otherExpenses = summary?.approvedExpensesOtherCurrencies;
  return (
    <PortalFigureStrip
      figures={[
        { currency: "INR", label: "Total revenue", value: figure(summary?.totalRevenue) },
        { currency: "INR", label: "Client outstanding", value: figure(summary?.clientOutstanding) },
        {
          currency: "INR",
          label: "Approved expenses",
          remark: otherExpenses?.length
            ? `+ ${formatMoneyByCurrency(0, otherExpenses)}`
            : undefined,
          value: figure(summary?.approvedExpenses),
        },
      ]}
      footer={
        fundProjections || !summary ? <FundProjections projections={fundProjections} /> : null
      }
      label="Finance totals"
      stacked
    />
  );
}
