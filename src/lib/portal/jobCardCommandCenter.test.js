import { describe, expect, test } from "bun:test";
import { buildJobCardCommandCenter } from "./jobCardCommandCenter.js";

describe("JobCardCommandCenter", () => {
  test("Builds readiness sections and blockers", () => {
    const model = buildJobCardCommandCenter({
      checklistTasks: [{ _id: "t1", completed: false, title: "Briefing" }],
      jobCard: { confirmedPax: 2, tourManagerName: "", travelStartDate: "2026-07-01" },
      tickets: [{ ticketStatus: "Pending Issue" }],
      travellers: [{ passportStatus: "Received" }],
      visaRecords: [{ status: "Approved" }],
    });
    expect(model.readinessSections.some((section) => section.key === "tickets")).toBe(true);
    expect(model.blockers.length).toBeGreaterThan(0);
    expect(model.ownerLanes[0].label).toBe("Contracting SPOC");
  });

  test("Counts people with a room, never the hotels", () => {
    const rooms = (payload) =>
      buildJobCardCommandCenter({
        jobCard: { confirmedPax: 30 },
        ...payload,
      }).readinessSections.find(({ key }) => key === "hotels");
    const hotels = [{ id: "h1" }, { id: "h2" }];
    expect(rooms({ hotels, rooming: [], withRoom: 20 })).toMatchObject({ done: 20, total: 30 });
    expect(rooms({ hotels, rooming: [], withRoom: 0 }).done).toBe(0);
    expect(rooms({ hotels, rooming: [] }).done).toBe(0);
  });
});
