import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Badge, StatusBadge } from "./portalWorkspaceListUi";

describe("Badges", () => {
  test("A badge is not a live region, and says its meaning only when it adds something", () => {
    const plain = renderToStaticMarkup(<Badge label="Veg" tone="green" />);
    expect(plain).not.toContain("role=");
    expect(plain).not.toContain("aria-label");
    const explained = renderToStaticMarkup(<Badge label="Minor" meaning="Under 18" tone="amber" />);
    expect(explained).toContain('role="img"');
    expect(explained).toContain('aria-label="Under 18"');
  });

  test("Amber is kept for what needs attention: progress is blue", () => {
    const progress = renderToStaticMarkup(
      <StatusBadge domain="queryContracting" status="Proposal in progress" />
    );
    expect(progress).toContain("text-citius-blue");
    expect(progress).not.toContain("attention");
    const waiting = renderToStaticMarkup(<StatusBadge domain="approval" status="Pending" />);
    expect(waiting).toContain("text-portal-attention");
  });

  test("A purple status takes the colour of what it means", () => {
    const blocked = renderToStaticMarkup(
      <StatusBadge domain="ticketing" status="Reissue Required" />
    );
    expect(blocked).toContain("text-portal-danger");
  });
});
