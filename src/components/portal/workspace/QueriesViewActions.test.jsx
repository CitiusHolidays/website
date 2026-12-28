import { beforeAll, describe, expect, mock, test } from "bun:test";
import { createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";

let QueriesView;
let ContractingRowMenu;
let PortalToastProvider;
let rowActions = [];

beforeAll(async () => {
  mock.module("@/components/portal/QueryRowActions", () => ({
    QueryRowActions: (props) => {
      rowActions.push(props);
      return null;
    },
  }));
  // Only the action column matters here; the real table also renders a mobile card per row.
  mock.module("@/components/portal/SelectableDataTable", () => ({
    SelectableDataTable: ({ columns, rows }) =>
      rows.map((row) =>
        createElement(
          "div",
          { key: row.id },
          columns.find((column) => column.id === "action").render(row)
        )
      ),
  }));
  ({ PortalToastProvider } = await import("@/components/portal/PortalToast"));
  ({ QueriesView } = await import("./QueriesView"));
  ({ ContractingRowMenu } = await import("./contractingList/ContractingRowMenu"));
});

function describeAction(action) {
  if (!isValidElement(action)) {
    return null;
  }
  return { className: action.props.className, text: renderToStaticMarkup(action) };
}

function actionText(action) {
  const described = describeAction(action);
  return described ? described.text.replace(/<[^>]+>/g, "") : null;
}

function renderActions({ permissions, roles, row }) {
  rowActions = [];
  const opened = [];
  const submitted = [];
  renderToStaticMarkup(
    createElement(
      PortalToastProvider,
      null,
      createElement(QueriesView, {
        access: { permissions, roles },
        deleteItem: () => undefined,
        getFinalizedPdfUrl: () => "",
        getQueryAttachmentUrl: () => "",
        has: (permission) => permissions.includes(permission),
        loading: true,
        openModal: (...args) => opened.push(args),
        removeQuery: () => undefined,
        rows: [{ clientName: "Acme", id: "query-1", queryCode: "Q-1", ...row }],
        submitToContracting: (args) => submitted.push(args),
      })
    )
  );
  const [props] = rowActions;
  return { opened, props, submitted };
}

describe("Query row actions", () => {
  test("Opens Assign teams with the people who already have the query", () => {
    const { opened, props } = renderActions({
      permissions: [P.MANAGE_QUERIES],
      roles: ["Admin"],
      row: {
        contractingOwnerId: "staff-1",
        salesStatus: "Proposal in discussion",
        ticketingOwnerId: "staff-2",
        ticketingScope: "Not required",
      },
    });
    const assign = [props.primaryAction, ...props.overflowActions]
      .filter(Boolean)
      .find((action) => actionText(action).startsWith("Assign"));
    assign.props.onClick();
    expect(opened).toEqual([
      [
        "assignQueryTeams",
        {
          queryId: "query-1",
          staffId: "staff-1",
          ticketingScope: "Not required",
          ticketingStaffId: "staff-2",
        },
      ],
    ]);
  });

  test("Contracting Assign opens with the people who already have the query", () => {
    rowActions = [];
    const opened = [];
    renderToStaticMarkup(
      createElement(ContractingRowMenu, {
        access: { permissions: [], roles: ["Contracting Head"] },
        canAssign: true,
        deleteItem: () => undefined,
        has: () => false,
        openModal: (...args) => opened.push(args),
        removeQuery: () => undefined,
        row: {
          clientName: "Acme",
          contractingOwnerId: "staff-1",
          id: "query-1",
          queryCode: "Q-1",
          salesStatus: "Proposal in discussion",
          ticketingOwnerId: "staff-2",
          ticketingScope: "Both",
        },
      })
    );
    const [props] = rowActions;
    const assign = [props.primaryAction, ...props.overflowActions]
      .filter(Boolean)
      .find((action) => actionText(action).startsWith("Assign"));
    assign.props.onClick();
    expect(opened).toEqual([
      [
        "assignQueryTeams",
        {
          queryId: "query-1",
          staffId: "staff-1",
          ticketingScope: "Both",
          ticketingStaffId: "staff-2",
        },
      ],
    ]);
  });

  test("Puts Submit to Contracting first before handoff, with the decision in the overflow", () => {
    const { props, submitted } = renderActions({
      permissions: [P.MANAGE_QUERIES],
      roles: ["Sales"],
      row: { salesStatus: "Proposal in discussion" },
    });
    expect(actionText(props.primaryAction)).toBe("Submit to Contracting");
    expect(props.overflowActions.map(actionText)).toEqual([
      "Files",
      "Copy query code",
      "Edit query",
      "Reference Itinerary",
      "Sales Decision",
      "Assign contracting",
      null,
    ]);
    expect(describeAction(props.overflowActions[4]).className).toBe("portal-small-btn");
    props.primaryAction.props.onClick();
    expect(submitted).toEqual([{ queryId: "query-1" }]);
  });

  test("Makes the decision primary after handoff and lets Admin delete", () => {
    const { opened, props } = renderActions({
      permissions: [P.MANAGE_QUERIES],
      roles: ["Admin"],
      row: { salesStatus: "Proposal in discussion", submittedToContractingAt: 5 },
    });
    expect(describeAction(props.primaryAction)?.className).toBe("portal-primary-btn");
    expect(actionText(props.primaryAction)).toBe("Sales Decision");
    expect(props.overflowActions.map((action) => (action ? (action.key ?? "") : null))).toEqual([
      "commercial-files",
      "copy",
      "edit",
      "reference-itinerary",
      null,
      "assign",
      "delete",
    ]);
    props.primaryAction.props.onClick();
    expect(opened.map(([modal]) => modal)).toEqual(["salesDecision"]);
  });

  test("Gives a head without query management only Assign teams, plus Files and the code", () => {
    const { opened, props } = renderActions({
      permissions: [],
      roles: ["Contracting Head"],
      row: { submittedToContractingAt: 5 },
    });
    expect(describeAction(props.primaryAction)?.className).toBe("portal-primary-btn");
    expect(actionText(props.primaryAction)).toBe("Assign teams");
    expect(props.overflowActions.map(actionText)).toEqual(["Files", "Copy query code"]);
    props.primaryAction.props.onClick();
    expect(opened).toEqual([["assignQueryTeams", { queryId: "query-1" }]]);
  });

  test("Offers only Files and the code when no workflow step is available", () => {
    const { opened, props } = renderActions({ permissions: [], roles: ["Sales"], row: {} });
    expect("primaryAction" in props).toBe(false);
    expect(props.label).toBe("Q-1");
    expect(props.overflowActions.map(actionText)).toEqual(["Files", "Copy query code"]);
    props.overflowActions[0].props.onClick();
    expect(opened).toEqual([["commercialFiles", { entityId: "query-1", entryPoint: "query" }]]);
  });
});
