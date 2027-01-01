import { ConvexError, v } from "convex/values";
import { isCalendarDate } from "../crm/referenceTimePolicy";

export const staffTravelStatusValidator = v.union(v.literal("planned"), v.literal("cancelled"));
export const tourExperienceSourceValidator = v.union(
  v.literal("self_reported"),
  v.literal("staff_recorded")
);
export const staffTravelOutputValidator = v.object({
  canManage: v.boolean(),
  createdAt: v.number(),
  destination: v.string(),
  endDate: v.string(),
  id: v.id("staffTravelPlans"),
  isCurrent: v.boolean(),
  /** Sent only as true: the trip has a Job Card that this reader may not open. */
  jobCardHidden: v.optional(v.boolean()),
  jobCardId: v.union(v.id("jobCards"), v.null()),
  jobCode: v.string(),
  personName: v.string(),
  staffId: v.id("staffUsers"),
  startDate: v.string(),
  status: staffTravelStatusValidator,
  updatedAt: v.number(),
});
export const externalTourManagerAppAccessValidator = v.object({
  onboarding: v.union(v.literal("not_started"), v.literal("pending"), v.literal("ready")),
  status: v.union(v.literal("none"), v.literal("enabled"), v.literal("disabled")),
});
export const externalTourManagerOutputValidator = v.object({
  active: v.boolean(),
  appAccess: externalTourManagerAppAccessValidator,
  canManage: v.boolean(),
  createdAt: v.number(),
  destinations: v.array(v.string()),
  email: v.string(),
  experienceSummary: v.string(),
  experienceYears: v.union(v.number(), v.null()),
  id: v.id("externalTourManagerProfiles"),
  name: v.string(),
  phone: v.string(),
  reportedPastTours: v.union(v.number(), v.null()),
  reportedPastToursNote: v.string(),
  reportedPastToursSource: tourExperienceSourceValidator,
  updatedAt: v.number(),
});
export const externalTourManagerFields = {
  destinations: v.array(v.string()),
  email: v.optional(v.string()),
  experienceSummary: v.optional(v.string()),
  experienceYears: v.optional(v.union(v.number(), v.null())),
  name: v.string(),
  phone: v.optional(v.string()),
  reportedPastTours: v.optional(v.union(v.number(), v.null())),
  reportedPastToursNote: v.optional(v.string()),
  reportedPastToursSource: v.optional(tourExperienceSourceValidator),
};

export function checkedTravelDates(startDate: string, endDate: string) {
  for (const date of [startDate, endDate]) {
    if (!isCalendarDate(date)) {
      throw new ConvexError("Enter valid travel dates in YYYY-MM-DD format");
    }
  }
  if (startDate > endDate) {
    throw new ConvexError("Travel start date must be on or before the end date");
  }
}
