import { afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { act } from "react";
import { findButton, installPortalDom, openDialog, typeInto } from "./officeCheckInTestHarness";

// A colleague saves the settings while this form is open. Documentation addresses only (RFC 5737).
const dom = installPortalDom("https://citiusholidays.com/portal/office-check-in");
const saveRule = mock(async () => 4);
let root;
let show;
const net = (cidr, label) => ({ cidr, kind: "office", label });
const office = (version, networks) => ({
  active: true,
  assignedStaff: 2,
  city: "Pune",
  code: "PUN",
  id: "offices_pune",
  name: "Pune office",
  rule: {
    _creationTime: 1,
    _id: "r",
    enforcementMode: "report_only",
    geofence: { latitude: 18.5204, longitude: 73.8567, maxAccuracyMeters: 75, radiusMeters: 150 },
    networks,
    officeId: "offices_pune",
    requirement: "network_and_geofence",
    timeZone: "Asia/Kolkata",
    updatedAt: version,
    version,
  },
});

beforeAll(async () => {
  mock.module("convex/react", () => ({
    useAction: () => async () => null,
    useConvex: () => ({}),
    useMutation: (ref) => (getFunctionName(ref).endsWith("saveRule") ? saveRule : async () => null),
    useQuery: () => undefined,
  }));
  const { createRoot } = await import("react-dom/client");
  const { OfficeSettingsDialog } = await import("./OfficeSettingsDialog");
  const { PortalConfirmProvider } = await import("../../PortalConfirmDialog");
  const { PortalToastProvider } = await import("../../PortalToast").catch(() => ({}));
  const Toast = PortalToastProvider ?? (({ children }) => children);
  show = async (value) => {
    if (!root) {
      const box = document.body.appendChild(document.createElement("div"));
      root = createRoot(box);
    }
    await act(async () =>
      root.render(
        <Toast>
          <PortalConfirmProvider>
            <OfficeSettingsDialog office={value} onClose={() => undefined} />
          </PortalConfirmProvider>
        </Toast>
      )
    );
    return await openDialog();
  };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
});
const ADDRESS = /^(198|203|192)\./;
const cidrs = () =>
  [...document.querySelectorAll('[role="dialog"] input')]
    .map(({ value }) => value)
    .filter((v) => ADDRESS.test(v));
const field = (value) =>
  [...document.querySelectorAll('[role="dialog"] input')].find((one) => one.value === value);

const A = net("203.0.113.0/24", "Main line");
const B = net("198.51.100.0/24", "New line");

test("An address that a colleague added meanwhile can be typed in", async () => {
  await show(office(2, [A]));
  await show(office(3, [A, B]));
  expect(cidrs()).toEqual([A.cidr, B.cidr]);
  await act(async () => typeInto(dom, field(B.cidr), "198.51.100.7/32"));
  expect(cidrs()).toEqual([A.cidr, "198.51.100.7/32"]);
});

test("Add address still adds a line after a colleague changed only the radius", async () => {
  await show(office(2, [A]));
  const other = office(3, [A]);
  other.rule.geofence.radiusMeters = 200;
  await show(other);
  const lines = () =>
    document.querySelectorAll('[role="dialog"] button[aria-label^="Remove"]').length;
  const before = lines();
  expect(before).toBeGreaterThan(0);
  await act(async () =>
    findButton(document.querySelector('[role="dialog"]'), "Add address").click()
  );
  expect(lines()).toBe(before + 1);
});

test("Control: Add address adds a line when nobody saved meanwhile", async () => {
  await show(office(2, [A]));
  const lines = () =>
    document.querySelectorAll('[role="dialog"] button[aria-label^="Remove"]').length;
  const before = lines();
  await act(async () =>
    findButton(document.querySelector('[role="dialog"]'), "Add address").click()
  );
  expect(lines()).toBe(before + 1);
});
