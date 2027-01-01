"use client";

import { ShortText } from "@/components/portal/ShortText";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { buildContractingSurfaceStatusAction } from "@/lib/portal/contractingQueryActions";
import { buildDashboardListUrl, buildFigureHref } from "@/lib/portal/dashboardLinks";
import { buildQueryStatusAction } from "@/lib/portal/queryStatusAction";
import { shortDestination } from "@/lib/portal/shortText";
import { HomeAction, HomeQueueList, HomeQueueRow } from "./HomeQueue";
import { HomeEmptyLine, HomeSection } from "./HomeSection";
import { formatCount, formatTotal, HOME_ROWS, waitingText } from "./homeFormat";

/** What each reason asks for, in the words the Queries and Contracting pages already use. */
const REASON_TEXT = {
  costing: "Waiting for costing",
  dates: "Travel dates need confirmation",
  decision: "Proposal sent: Sales Decision needed",
  destination: "Destination needs confirmation",
  handoff: "Contracting handoff pending",
  revision: "Dates or destination changed: check for the new Proposal, then decide",
  send: "Costed: proposal not sent yet",
};

const LANES = {
  contracting: {
    all: "queries to cost or send",
    empty: "No query is waiting to be costed or sent.",
    figure: "queriesToCost",
    title: "To cost or send",
    view: "contracting",
  },
  sales: {
    all: "queries that need you",
    empty: "None of your open queries needs a decision or a detail.",
    figure: "queriesNeedingYou",
    title: "Your queries that need you",
    view: "queries",
  },
};

function QueryAction({ has, openModal, query, reason, submitToContracting }) {
  if (reason === "costing" || reason === "send") {
    const status = buildContractingSurfaceStatusAction(query, has);
    const openStatus = () => openModal(status.modal, status.initial);
    return status ? (
      <HomeAction
        label={status.label}
        name={`${status.label} for ${query.queryCode}`}
        onClick={openStatus}
      />
    ) : null;
  }
  if (!has(P.MANAGE_QUERIES)) {
    return null;
  }
  if (reason === "handoff") {
    const submit = () => submitToContracting({ queryId: query.id });
    return (
      <HomeAction
        label="Submit to Contracting"
        name={`Submit ${query.queryCode} to Contracting`}
        onClick={submit}
      />
    );
  }
  if (reason === "decision") {
    const decision = buildQueryStatusAction(query, has);
    const openDecision = () => openModal(decision.modal, decision.initial);
    return decision ? (
      <HomeAction
        label={decision.label}
        name={`${decision.label} for ${query.queryCode}`}
        onClick={openDecision}
      />
    ) : null;
  }
  const editQuery = () => openModal("query", { entityId: query.id, focusedDetailType: "query" });
  return (
    <HomeAction label="Edit query" name={`Edit query ${query.queryCode}`} onClick={editQuery} />
  );
}

/** The place is shortened, with its whole name behind it. */
function QueryFacts({ query, reason }) {
  const destination = shortDestination(query.destination);
  return (
    <>
      {query.queryCode}
      {destination.short ? (
        <>
          {" · "}
          <ShortText {...destination} />
        </>
      ) : null}
      {query.paxCount ? ` · ${formatCount(query.paxCount)} pax` : null}
      {` · ${REASON_TEXT[reason]}`}
    </>
  );
}

export function HomeNeeds({ data, has, lane, openModal, submitToContracting, today }) {
  const words = LANES[lane];
  if (!data.needsTotal) {
    return <HomeEmptyLine>{words.empty}</HomeEmptyLine>;
  }
  return (
    <HomeSection
      count={formatTotal(data.needsTotal, data.complete)}
      link={{ all: words.all, href: buildFigureHref(words.figure) }}
      title={words.title}
    >
      <HomeQueueList>
        {data.needs.slice(0, HOME_ROWS).map(({ query, reason, since }) => (
          <HomeQueueRow
            actions={
              <QueryAction
                has={has}
                openModal={openModal}
                query={query}
                reason={reason}
                submitToContracting={submitToContracting}
              />
            }
            detail={<QueryFacts query={query} reason={reason} />}
            href={buildDashboardListUrl({
              deepLink: { id: query.id, open: "query" },
              view: words.view,
            })}
            key={query.id}
            remark={waitingText(since, today)}
            title={query.clientName}
          />
        ))}
      </HomeQueueList>
    </HomeSection>
  );
}
