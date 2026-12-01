import { describe, expect, test } from "bun:test";
import { PUBLIC_SERVICES } from "@/data/publicServices";
import { GROUPED_SERVICE_IDS, SERVICE_GROUPS } from "./serviceGroups";

describe("Services page groups", () => {
  test("every public service appears in exactly one group", () => {
    const ids = PUBLIC_SERVICES.map((service) => service.id);
    expect([...GROUPED_SERVICE_IDS].sort()).toEqual([...ids].sort());
    expect(new Set(GROUPED_SERVICE_IDS).size).toBe(GROUPED_SERVICE_IDS.length);
  });

  test("groups resolve to the real service records", () => {
    const resolved = SERVICE_GROUPS.flatMap((group) => group.services);
    expect(resolved).toHaveLength(PUBLIC_SERVICES.length);
    for (const service of resolved) {
      expect(PUBLIC_SERVICES).toContain(service);
    }
  });
});
