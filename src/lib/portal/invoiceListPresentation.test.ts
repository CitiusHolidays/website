import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { getInvoiceAttention, invoiceDueDatePresentation } from "./invoiceListPresentation";

afterEach(() => {
  setSystemTime();
});

describe("Invoice list presentation", () => {
  test("An invoice is late from midnight in India on the day after it was due", () => {
    const isLateAt = (time: string) => {
      setSystemTime(new Date(`${time}+05:30`));
      return getInvoiceAttention({ balanceAmount: 500, dueDate: "2026-12-21" })?.tone === "warning";
    };
    expect(isLateAt("2026-12-21T23:59:59")).toBe(false);
    for (const time of ["00:00:00", "02:00:00", "05:30:00"]) {
      expect(isLateAt(`2026-12-22T${time}`)).toBe(true);
    }
  });

  test("Separates DD/MM/YYYY display from ISO sorting", () => {
    expect(invoiceDueDatePresentation("2026-07-09")).toEqual({
      display: "09/07/2026",
      sortValue: "2026-07-09",
    });
    expect(invoiceDueDatePresentation("")).toEqual({ display: "—", sortValue: null });
  });

  test("Warns about a late balance and only notes one that is not due yet", () => {
    expect(
      getInvoiceAttention({ balanceAmount: 5000, dueDate: "2026-07-09" }, "2026-07-13")
    ).toEqual({ label: "Overdue: due 09/07/2026", tone: "warning" });
    expect(
      getInvoiceAttention({ balanceAmount: 5000, dueDate: "2026-07-20" }, "2026-07-13")
    ).toEqual({ label: "Outstanding balance: due 20/07/2026", tone: "neutral" });
    expect(getInvoiceAttention({ balanceAmount: 5000, dueDate: "" }, "2026-07-13")).toEqual({
      label: "Outstanding balance: due —",
      tone: "warning",
    });
    expect(
      getInvoiceAttention({ balanceAmount: 0, dueDate: "2026-07-09" }, "2026-07-13")
    ).toBeUndefined();
  });
});
