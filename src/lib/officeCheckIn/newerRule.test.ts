import { expect, test } from "bun:test";
import { draftFromRule, type NetworkDraft, overNewerRule } from "./ruleDraft";

// Documentation addresses only (RFC 5737).
const line = (cidr: string, label: string) => ({ cidr, kind: "office" as const, label });
const MAIN = line("203.0.113.0/24", "Main line");
const SPARE = line("198.51.100.0/24", "Spare line");
const NEW = line("192.0.2.0/24", "New line");
const draft = (...networks: (typeof MAIN)[]) =>
  draftFromRule(
    {
      enforcementMode: "report_only",
      networks,
      requirement: "network",
      timeZone: "Asia/Kolkata",
    },
    "Pune"
  );
/** What is on the screen after a colleague saved `now` over what this person made of `opened`. */
function after(
  opened: ReturnType<typeof draft>,
  mine: (networks: NetworkDraft[]) => NetworkDraft[],
  now: ReturnType<typeof draft>
) {
  const newer = overNewerRule({ ...opened, networks: mine(opened.networks) }, opened, now);
  return { lines: newer.draft.networks.map(({ cidr }) => cidr), newer, told: newer.told };
}

test("a colleague's new address stands beside the one that this person typed", () => {
  const { lines, told } = after(
    draft(MAIN),
    (all) => [...all, { ...SPARE, key: "mine" }, { ...line("", ""), key: "empty" }],
    draft(MAIN, NEW)
  );
  expect(lines).toEqual([MAIN.cidr, NEW.cidr, SPARE.cidr, ""]);
  expect(told).toBe("");
});

test("an address that a colleague removed goes, and one that this person removed stays away", () => {
  const gone = after(draft(MAIN, SPARE), (all) => all, draft(MAIN));
  expect([gone.lines, gone.told]).toEqual([[MAIN.cidr], ""]);
  const away = after(draft(MAIN, SPARE), ([main]) => [main], draft(MAIN, SPARE, NEW));
  expect([away.lines, away.told]).toEqual([[MAIN.cidr, NEW.cidr], ""]);
});

test("the same line changed by both keeps what this person typed, and tells it", () => {
  const { lines, newer } = after(
    draft(MAIN),
    ([main]) => [{ ...main, label: "Mine" }],
    draft(line(MAIN.cidr, "Theirs"))
  );
  expect(lines).toEqual([MAIN.cidr]);
  expect(newer.draft.networks[0]?.label).toBe("Mine");
  expect(newer.told).toContain("is now Theirs 203.0.113.0/24");
});

test("the same new address from both is one line", () => {
  const { lines, told } = after(
    draft(MAIN),
    (all) => [...all, { ...NEW, key: "mine" }],
    draft(MAIN, NEW)
  );
  expect([lines, told]).toEqual([[MAIN.cidr, NEW.cidr], ""]);
});

test("the form goes on from what is saved now, so a second save of a colleague is laid over that", () => {
  const first = overNewerRule(draft(MAIN), draft(MAIN), draft(MAIN, NEW));
  const second = overNewerRule(first.draft, first.opened, draft(MAIN, SPARE));
  expect(second.draft.networks.map(({ cidr }) => cidr)).toEqual([MAIN.cidr, SPARE.cidr]);
  expect(second.told).toBe("");
});
