import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Skeleton as StaffSkeleton } from "@/components/ui/skeleton";
import { PortalViewLoading } from "../../portal/workspace/portalAdminHelpers";
import { Skeleton, SkeletonMobileCards, SkeletonTable } from "./index";

const classesOf = (element) =>
  [...renderToStaticMarkup(element).matchAll(/class="([^"]*)"/g)].map(([, value]) =>
    value.split(" ")
  );

describe("Placeholders", () => {
  test.each([
    ["one block", <Skeleton key="block" />],
    ["the table", <SkeletonTable key="table" />],
    ["the phone cards", <SkeletonMobileCards key="cards" />],
    ["a home block", <StaffSkeleton key="home" />],
    ["a page", <PortalViewLoading key="page" />],
  ])("%s waits with the one pulse, and is still under reduced motion", (_name, element) => {
    const classes = classesOf(element);
    expect(classes.some((names) => names.includes("motion-safe:animate-pulse"))).toBe(true);
    // Neither an unguarded pulse nor a band of light that slides over the block.
    expect(classes.flat()).not.toContain("animate-pulse");
    expect(classes.flat().filter((name) => name.startsWith("bg-linear"))).toEqual([]);
  });
});
