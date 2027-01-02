import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { usePathname } from "next/navigation";
import type { ComponentType, ReactNode } from "react";
import { expect } from "vitest";
import { openAppPage } from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { type OperationsCompany, openOperationsCompany } from "./operationsCompany";
import { AREA, tripKeyOf } from "./operationsPage";
import { onceStill } from "./stillness";

/**
 * A bookmark, bell or link of each page from before the Operations area leads on to the same work: the
 * same person, hotel or tour manager, the trip it names, or the page that has the work now.
 */
const pages = {
  "external-tour-managers": () => import("@/app/portal/external-tour-managers/page"),
  hotels: () => import("@/app/portal/hotels/page"),
  passport: () => import("@/app/portal/passport/page"),
  "tour-managers": () => import("@/app/portal/tour-managers/page"),
  travellers: () => import("@/app/portal/travellers/page"),
  visa: () => import("@/app/portal/visa/page"),
} satisfies Record<string, () => Promise<{ default: ComponentType }>>;
type OldPage = keyof typeof pages;

const WITHOUT_RECORD = {
  "external-tour-managers": "managers",
  hotels: "hotels",
  passport: "people",
  "tour-managers": "managers",
  travellers: "people",
  visa: "people",
} satisfies Record<OldPage, string>;

const leadsTo = (company: OperationsCompany): [OldPage, string, string][] => {
  const { ids } = company;
  const beside = (kind: string, id: string | undefined = "", key = tripKeyOf(company)) =>
    `${AREA}/trip/${ids.jobCardId}?thing=${[kind, key, id].filter(Boolean).join(".")}`;
  const whole = tripKeyOf(company, "");
  const named = (kind: string, id: string | undefined) => `?open=${kind}&id=${id}`;
  return [
    ...Object.entries(WITHOUT_RECORD).flatMap(([page, now]): [OldPage, string, string][] => {
      const [old] = Object.keys(pages).filter((each): each is OldPage => each === page);
      return [
        [old, "", `${AREA}/${now}`],
        [old, `?jc=${ids.jobCardId}`, `${AREA}/trip/${ids.jobCardId}`],
        // A new one of the old forms names nothing that is there.
        [old, "?open=traveller&id=new", `${AREA}/${now}`],
      ];
    }),
    ["travellers", named("traveller", ids.companionId), beside("person", ids.companionId)],
    ["travellers", named("rooming", ids.childId), beside("person", ids.childId)],
    ["passport", named("passport", ids.companionId), beside("person", ids.companionId)],
    ["visa", named("visa", ids.visaRecordId), beside("person", ids.travellerId)],
    ["hotels", named("hotel", ids.hotelId), beside("hotel", ids.hotelId, whole)],
    ["tour-managers", named("tourManager", ids.tourManagerId), beside("tourManager", "", whole)],
    [
      "external-tour-managers",
      named("externalTourManager", ids.externalProfileId),
      `${AREA}/managers?thing=manager.profile.${ids.externalProfileId}`,
    ],
    [
      "external-tour-managers",
      named("externalTourManager", "new"),
      `${AREA}/managers?thing=manager.profile.new`,
    ],
    ["visa", "?f_show=pending", `${AREA}/people?f_show=visaPending`],
    ["travellers", "?f_show=withoutPassport", `${AREA}/people?f_show=withoutPassport`],
  ];
};

/** The old page stands only under its own address, as Next.js shows another one once it has led on. */
function OnlyAt({ children, page }: { children: ReactNode; page: OldPage }) {
  const pathname = usePathname();
  return pathname === `/portal/${page}` ? children : null;
}
function onlyAt(page: OldPage) {
  return async () => {
    const { default: Old } = await pages[page]();
    return {
      default: () => (
        <OnlyAt page={page}>
          <Old />
        </OnlyAt>
      ),
    };
  };
}

async function whereItLeads(
  company: OperationsCompany,
  who: string,
  page: OldPage,
  search: string
) {
  const old = `/portal/${page}${search}`;
  const { backend, close } = await openAppPage(company, { address: old, page: onlyAt(page), who });
  const now = await onceStill(backend.idle, () => [
    `${window.location.pathname}${window.location.search}`,
  ]);
  close();
  return { now, refused: backend.failures.map(({ message, name }) => `${name}: ${message}`) };
}

defineFlow("Every old address of Operations leads to the same work", () =>
  onTheMadeUpDate(async () => {
    const company = await openOperationsCompany();
    const wrong: string[] = [];
    for (const [page, search, wanted] of leadsTo(company)) {
      // biome-ignore lint/performance/noAwaitInLoops: one address after another
      const { now, refused } = await whereItLeads(company, "Operations", page, search);
      if (now !== wanted || refused.length > 0) {
        wrong.push(
          `/portal/${page}${search}\n  leads to ${now}\n  and not to ${wanted} ${refused}`
        );
      }
    }
    if (wrong.length > 0) {
      throw new Error(wrong.join("\n"));
    }
  })
);

defineFlow("An old address asks for nothing that somebody may not see", () =>
  onTheMadeUpDate(async () => {
    const company = await openOperationsCompany();
    for (const [page, search] of leadsTo(company)) {
      // biome-ignore lint/performance/noAwaitInLoops: one address after another
      const { refused } = await whereItLeads(company, "Sales", page, search);
      expect(refused, `${page}${search}`).toEqual([]);
    }
  })
);
