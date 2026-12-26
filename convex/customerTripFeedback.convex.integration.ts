import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type Actor, actor, harness, seed } from "./crm/appTrip.fixture";
import { eraseFeedbackSender } from "./crm/lib/feedbackResponseDeletion";
import { TRAVELER_PHOTO_MAX_BYTES } from "./lib/travelerFeedbackValidators";

// The fixture's trip ends on 12 December 2026, which starts in India at 18:30 UTC the day before.
const LAST_DAY = Date.parse("2026-12-11T18:30:00Z");
const paginationOpts = { cursor: null, numItems: 20 };
const COMMENTS = {
  food: "",
  hotel: "",
  improvements: "",
  itinerary: "",
  overall: "  A well organised trip. ",
  whatWentWell: "",
};
const SAVED_COMMENTS = { ...COMMENTS, overall: "A well organised trip." };

type Harness = ReturnType<typeof harness>;
type Customer = "asha" | "ravi";
type TripId = Id<"customerJourneyEntitlements">;

function send(t: Harness, key: Actor, tripId: string, change: Partial<typeof COMMENTS> = {}) {
  return actor(t, key).mutation(api.customerTripFeedback.send, {
    clientFeedbackId: "phone-1",
    comments: { ...COMMENTS, ...change },
    tripId,
  });
}

async function feedbackOf(t: Harness, key: Customer, tripId: TripId, referenceNow = Date.now()) {
  const trip = await actor(t, key).query(api.customerApp.getMyTrip, { referenceNow, tripId });
  return trip?.feedback;
}

function setOpen(t: Harness, key: Actor, jobCardId: Id<"jobCards">, open: boolean) {
  return actor(t, key).mutation(api.crm.travelerFeedback.setAppFeedbackOpen, { jobCardId, open });
}

async function picture(red: number, exif = false) {
  const image = sharp({
    create: { background: { b: 20, g: 40, r: red }, channels: 3, height: 1, width: 1 },
  }).jpeg();
  return new Uint8Array(
    await (exif ? image.withExif({ IFD0: { Copyright: "Synthetic camera" } }) : image).toBuffer()
  );
}

function photo(tripId: string, body: Uint8Array<ArrayBuffer>, type = "image/jpeg") {
  return {
    body,
    headers: {
      "Content-Type": type,
      "X-Feedback-Category": "hotel",
      "X-Feedback-Trip": tripId,
      "X-File-Name": "lake.jpg",
    },
    method: "POST",
  };
}

const upload = (t: Harness, key: Actor, ...input: Parameters<typeof photo>) =>
  actor(t, key).fetch("/customer-app/feedback-photo", photo(...input));

async function stored(t: Harness) {
  return await t.run(async (ctx) => ({
    files: (await ctx.db.system.query("_storage").collect()).length,
    photos: await ctx.db.query("travelerFeedbackPhotos").collect(),
    requests: await ctx.db.query("travelerFeedbackRequests").collect(),
    responses: await ctx.db.query("travelerFeedbackResponses").collect(),
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(LAST_DAY);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("sending feedback from the customer app", () => {
  test("opens on the trip's last day in India, and is sent once per traveller", async () => {
    const t = harness();
    const { jobCardId, travellerOf, tripOf } = await seed(t);

    vi.setSystemTime(LAST_DAY - 1);
    expect(await feedbackOf(t, "asha", tripOf.asha)).toEqual({ closesAt: null, state: "closed" });
    await expect(send(t, "asha", tripOf.asha)).rejects.toThrow("FEEDBACK_CLOSED");

    vi.setSystemTime(LAST_DAY);
    expect(await feedbackOf(t, "asha", tripOf.asha)).toEqual({ closesAt: null, state: "open" });
    expect(await send(t, "asha", tripOf.asha)).toEqual({ photoCount: 0, success: true });
    expect(await feedbackOf(t, "asha", tripOf.asha)).toEqual({ closesAt: null, state: "sent" });
    expect(await feedbackOf(t, "ravi", tripOf.ravi)).toEqual({ closesAt: null, state: "open" });

    // A retry of the same press succeeds; anything else is a second one.
    expect(await send(t, "asha", tripOf.asha)).toEqual({ photoCount: 0, success: true });
    await expect(send(t, "asha", tripOf.asha, { food: "Fresh." })).rejects.toThrow(
      "FEEDBACK_ALREADY_SENT"
    );
    await expect(
      actor(t, "asha").mutation(api.customerTripFeedback.send, {
        clientFeedbackId: "phone-2",
        comments: COMMENTS,
        tripId: tripOf.asha,
      })
    ).rejects.toThrow("FEEDBACK_ALREADY_SENT");

    // Months later it is still open to someone who has not sent theirs.
    vi.setSystemTime(LAST_DAY + 90 * 24 * 60 * 60 * 1000);
    await send(t, "ravi", tripOf.ravi);
    const { requests, responses } = await stored(t);
    expect(requests).toHaveLength(1);
    expect(responses).toMatchObject([
      { comments: SAVED_COMMENTS, jobCardId, source: "app", travellerId: travellerOf.asha },
      { jobCardId, source: "app", travellerId: travellerOf.ravi },
    ]);
  });

  test("a group's own end date decides, and a trip without dates never opens", async () => {
    const t = harness();
    const { batchA, batchB, jobCardId, tripOf } = await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("travelBatches", batchA, { travelEndDate: "2026-12-13" });
      await ctx.db.patch("travelBatches", batchB, { travelStartDate: undefined });
      await ctx.db.patch("jobCards", jobCardId, {
        travelEndDate: undefined,
        travelStartDate: undefined,
      });
    });
    expect(await feedbackOf(t, "asha", tripOf.asha)).toEqual({ closesAt: null, state: "closed" });
    expect(await feedbackOf(t, "ravi", tripOf.ravi)).toEqual({ closesAt: null, state: "closed" });
    vi.setSystemTime(LAST_DAY + 24 * 60 * 60 * 1000);
    await send(t, "asha", tripOf.asha);
    await expect(send(t, "ravi", tripOf.ravi)).rejects.toThrow("FEEDBACK_CLOSED");
  });

  test("the name and email are the Traveller row's, and no marketing permission is recorded", async () => {
    const t = harness();
    const { travellerOf, tripOf } = await seed(t);
    const readTravellers = () => t.run((ctx) => ctx.db.query("travellers").collect());
    await t.run(async (ctx) => {
      await ctx.db.patch("travellers", travellerOf.asha, { email: " Asha@Family.test " });
      // Imported sheets hold addresses that cannot be right, and very long names.
      await ctx.db.patch("travellers", travellerOf.ravi, {
        email: "ravi at work",
        fullName: "R".repeat(200),
      });
    });
    const before = await readTravellers();
    await send(t, "asha", tripOf.asha);
    await send(t, "ravi", tripOf.ravi);
    expect((await stored(t)).responses).toMatchObject([
      { respondentEmail: "asha@family.test", respondentName: "asha" },
      { respondentEmail: "", respondentName: "R".repeat(120) },
    ]);
    expect(await readTravellers()).toEqual(before);
  });

  test("keeps the public form's limits", async () => {
    const t = harness();
    const { tripOf } = await seed(t);
    await expect(send(t, "asha", tripOf.asha, { overall: " \n" })).rejects.toThrow(
      "Add a comment in at least one section."
    );
    await expect(send(t, "asha", tripOf.asha, { food: "a".repeat(2001) })).rejects.toThrow(
      "Keep each comment to 2,000 characters or fewer."
    );
    expect((await stored(t)).responses).toEqual([]);
  });

  test("refuses another traveller's trip, a caller without a Traveller row and a signed-out one", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    await expect(send(t, "ravi", tripOf.asha)).rejects.toThrow("FEEDBACK_NOT_YOURS");
    await expect(send(t, "tm", tripOf.asha)).rejects.toThrow("FEEDBACK_NOT_YOURS");
    await expect(send(t, "asha", jobCardId)).rejects.toThrow("FEEDBACK_NOT_YOURS");
    await expect(
      t.mutation(api.customerTripFeedback.send, {
        clientFeedbackId: "phone-1",
        comments: COMMENTS,
        tripId: tripOf.asha,
      })
    ).rejects.toThrow("UNAUTHORIZED");
    await t.run((ctx) =>
      ctx.db.patch("customerJourneyEntitlements", tripOf.ravi, {
        role: "organizer",
        travellerId: undefined,
      })
    );
    expect(await feedbackOf(t, "ravi", tripOf.ravi)).toEqual({ closesAt: null, state: "closed" });
    await expect(send(t, "ravi", tripOf.ravi)).rejects.toThrow("FEEDBACK_NOT_YOURS");
    expect((await stored(t)).responses).toEqual([]);
  });

  test("nothing works while the trip is not in the app", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    await send(t, "asha", tripOf.asha);
    await t.run((ctx) => ctx.db.patch("jobCards", jobCardId, { appPilot: undefined }));
    await expect(send(t, "ravi", tripOf.ravi)).rejects.toThrow("FEEDBACK_NOT_YOURS");
    await expect(send(t, "asha", tripOf.asha)).rejects.toThrow("FEEDBACK_NOT_YOURS");
    expect((await upload(t, "asha", tripOf.asha, await picture(1))).status).toBe(403);
    expect(
      await actor(t, "ops-head").query(api.crm.travelerFeedback.getAppFeedback, { jobCardId })
    ).toEqual({ closedAt: null, inApp: false });
  });
});

describe("staff and feedback from the app", () => {
  test("Operations close and reopen it, and what was sent stays sent", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    await expect(setOpen(t, "sales", jobCardId, false)).rejects.toThrow("FORBIDDEN");
    await expect(setOpen(t, "tm", jobCardId, false)).rejects.toThrow("FORBIDDEN");

    vi.setSystemTime(LAST_DAY + 1000);
    expect(await setOpen(t, "ops-head", jobCardId, false)).toEqual({
      closedAt: LAST_DAY + 1000,
      inApp: true,
    });
    expect(await feedbackOf(t, "asha", tripOf.asha)).toEqual({ closesAt: null, state: "closed" });
    await expect(send(t, "asha", tripOf.asha)).rejects.toThrow("FEEDBACK_CLOSED");

    expect(await setOpen(t, "ops-head", jobCardId, true)).toEqual({ closedAt: null, inApp: true });
    await setOpen(t, "ops-head", jobCardId, true);
    await send(t, "asha", tripOf.asha);

    await setOpen(t, "ops-head", jobCardId, false);
    expect(await feedbackOf(t, "asha", tripOf.asha)).toEqual({ closesAt: null, state: "sent" });
    // The phone may retry a press whose answer was lost, but adds nothing new.
    expect(await send(t, "asha", tripOf.asha)).toEqual({ photoCount: 0, success: true });
    expect((await upload(t, "asha", tripOf.asha, await picture(1))).status).toBe(410);

    const { requests } = await stored(t);
    expect(requests).toHaveLength(1);
    const messages = await t.run(async (ctx) =>
      (await ctx.db.query("activityLogs").collect()).map((row) => row.message)
    );
    expect(messages).toEqual([
      "JC-DAY-01 feedback from the app closed",
      "JC-DAY-01 feedback from the app reopened",
      "JC-DAY-01 feedback from the app closed",
    ]);
  });

  test("after the account that sent it is deleted, the traveller can send again beside it", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    await send(t, "asha", tripOf.asha);
    await upload(t, "asha", tripOf.asha, await picture(1));
    const [first] = (await stored(t)).responses;
    await t.run(async (ctx) => {
      expect(await eraseFeedbackSender(ctx, first)).toBe(1);
    });

    // The same phone's id starts a new one; it never reaches the old row.
    expect(await feedbackOf(t, "asha", tripOf.asha)).toEqual({ closesAt: null, state: "open" });
    expect((await upload(t, "asha", tripOf.asha, await picture(2))).status).not.toBe(200);
    expect(await send(t, "asha", tripOf.asha)).toEqual({ photoCount: 0, success: true });
    const { page } = await actor(t, "sales").query(api.crm.travelerFeedback.listResponses, {
      jobCardId,
      paginationOpts,
    });
    expect(page).toMatchObject([
      { comments: SAVED_COMMENTS, photos: [], respondentName: "asha", source: "app" },
      { comments: SAVED_COMMENTS, id: first._id, photos: [], respondentName: "", source: "app" },
    ]);
    expect((await stored(t)).responses[0]).toMatchObject({ _id: first._id, photoCount: 0 });
  });

  test("staff read it with the links' feedback, marked as from the app", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    await send(t, "asha", tripOf.asha);
    await upload(t, "asha", tripOf.asha, await picture(1));
    const { page } = await actor(t, "sales").query(api.crm.travelerFeedback.listResponses, {
      jobCardId,
      paginationOpts,
    });
    expect(page).toMatchObject([
      {
        comments: SAVED_COMMENTS,
        job: { jobCode: "JC-DAY-01" },
        photos: [{ category: "hotel", fileName: "lake.jpg" }],
        respondentName: "asha",
        source: "app",
      },
    ]);
  });

  test("the app's request is not a link: not listed, not revocable, never openable", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    const ops = actor(t, "ops-head");
    await send(t, "asha", tripOf.asha);
    const link = await ops.action(api.crm.travelerFeedbackActions.createRequest, {
      jobCardId,
      publicTripLabel: "Your Srinagar trip",
    });
    const listed = await ops.query(api.crm.travelerFeedback.listRequests, {
      jobCardId,
      paginationOpts,
    });
    expect(listed.page.map((row) => row.id)).toEqual([link.id]);
    const { requests, responses } = await stored(t);
    const appRequest = requests.find((row) => row.source === "app");
    if (!appRequest) {
      throw new Error("No app request");
    }
    await expect(
      ops.mutation(api.crm.travelerFeedback.revokeRequest, { requestId: appRequest._id })
    ).rejects.toThrow("FORBIDDEN");
    await expect(
      t.mutation(internal.crm.travelerFeedback.openForm, { tokenHash: appRequest.tokenHash })
    ).rejects.toThrow("unavailable");
    // Not even a real link of the same trip reaches the response a traveller sent from the app.
    const linkHash = requests.find((row) => row._id === link.id)?.tokenHash ?? "";
    await expect(
      t.mutation(internal.crm.travelerFeedback.authorizePhoto, {
        responseTokenHash: responses[0].responseTokenHash,
        tokenHash: linkHash,
      })
    ).rejects.toThrow("unavailable");
    // Closing the app's feedback leaves the link open.
    await setOpen(t, "ops-head", jobCardId, false);
    const form = await t.fetch("/traveler-feedback/form", {
      headers: { Authorization: `Bearer ${link.token}` },
      method: "POST",
    });
    expect(form.status).toBe(200);
  });
});

describe("photos from the customer app", () => {
  test("holds eight cleaned photos, and a repeat of one adds nothing", async () => {
    const t = harness();
    const { tripOf } = await seed(t);
    const before = await upload(t, "asha", tripOf.asha, await picture(1));
    expect(before.status).toBe(409);
    expect(await before.json()).toEqual({ error: "FEEDBACK_NOT_SENT" });
    await send(t, "asha", tripOf.asha);

    const pictures = await Promise.all(
      Array.from({ length: 9 }, (_, index) => picture(index * 25, true))
    );
    for (const [index, body] of pictures.slice(0, 8).entries()) {
      const response = await upload(t, "asha", tripOf.asha, body);
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({ photoCount: index + 1, success: true });
    }
    const repeat = await upload(t, "asha", tripOf.asha, pictures[0]);
    expect(await repeat.json()).toEqual({ photoCount: 8, success: true });
    const ninth = await upload(t, "asha", tripOf.asha, pictures[8]);
    expect(ninth.status).toBe(400);
    expect(await ninth.json()).toEqual({
      error: "You have already added the maximum of 8 photos.",
    });
    expect(await send(t, "asha", tripOf.asha)).toEqual({ photoCount: 8, success: true });

    const { files, photos, responses } = await stored(t);
    expect(photos).toHaveLength(8);
    expect(photos.every((row) => row.responseId === responses[0]._id)).toBe(true);
    expect(files).toBe(16);
    const [file, thumbnail] = await Promise.all([
      actor(t, "sales").action(api.crm.travelerFeedbackActions.getPhotoFile, {
        photoId: photos[0]._id,
      }),
      actor(t, "sales").action(api.crm.travelerFeedbackActions.getPhotoThumbnail, {
        photoId: photos[0]._id,
      }),
    ]);
    expect((await sharp(Buffer.from(pictures[0])).metadata()).exif).toBeDefined();
    expect((await sharp(Buffer.from(file.bytes)).metadata()).exif).toBeUndefined();
    expect((await sharp(Buffer.from(thumbnail.bytes)).metadata()).exif).toBeUndefined();
  });

  test("refuses files that are not a photo or too large, and keeps none of them", async () => {
    const t = harness();
    const { tripOf } = await seed(t);
    await send(t, "asha", tripOf.asha);
    const jpeg = await picture(1);
    const statuses = await Promise.all(
      [
        photo(tripOf.asha, jpeg, "image/png"),
        photo(tripOf.asha, jpeg, "image/gif"),
        photo(tripOf.asha, new TextEncoder().encode("<svg>not a photo</svg>")),
        photo(tripOf.asha, new Uint8Array(TRAVELER_PHOTO_MAX_BYTES + 1)),
      ].map(async (input) => {
        const response = await actor(t, "asha").fetch("/customer-app/feedback-photo", input);
        return response.status;
      })
    );
    expect(statuses).toEqual([400, 400, 400, 413]);
    expect(await stored(t)).toMatchObject({ files: 0, photos: [] });
  });

  test("only the account that sent the feedback adds to it", async () => {
    const t = harness();
    const { travellerOf, tripOf } = await seed(t);
    await send(t, "asha", tripOf.asha);
    const body = await picture(1);
    expect((await upload(t, "ravi", tripOf.asha, body)).status).toBe(403);
    expect((await t.fetch("/customer-app/feedback-photo", photo(tripOf.asha, body))).status).toBe(
      401
    );
    // The Traveller row passes to another account: that account's feedback is not this one.
    await t.run((ctx) =>
      ctx.db.patch("customerJourneyEntitlements", tripOf.ravi, { travellerId: travellerOf.asha })
    );
    expect((await upload(t, "ravi", tripOf.ravi, body)).status).toBe(409);
    await expect(send(t, "ravi", tripOf.ravi)).rejects.toThrow("FEEDBACK_ALREADY_SENT");
    expect((await stored(t)).photos).toEqual([]);
  });

  test("checks again after processing, and limits attempts per minute", async () => {
    const t = harness();
    const { jobCardId, tripOf } = await seed(t);
    await send(t, "asha", tripOf.asha);
    const storageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob([await picture(1)], { type: "image/jpeg" }))
    );
    await setOpen(t, "ops-head", jobCardId, false);
    await expect(
      actor(t, "asha").action(internal.crm.travelerFeedbackActions.normalizeAndSaveAppPhoto, {
        category: "hotel",
        fileName: "lake.jpg",
        mimeType: "image/jpeg",
        storageId,
        tripId: tripOf.asha,
      })
    ).rejects.toThrow("FEEDBACK_CLOSED");
    expect(await stored(t)).toMatchObject({ files: 0, photos: [] });

    await setOpen(t, "ops-head", jobCardId, true);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await actor(t, "asha").mutation(internal.customerTripFeedback.authorizePhoto, {
        tripId: tripOf.asha,
      });
    }
    expect((await upload(t, "asha", tripOf.asha, await picture(1))).status).toBe(429);
    vi.setSystemTime(LAST_DAY + 60_001);
    expect((await upload(t, "asha", tripOf.asha, await picture(1))).status).toBe(201);
  });
});

describe("removing records", () => {
  async function sentWithPhotos() {
    vi.useFakeTimers();
    vi.setSystemTime(LAST_DAY);
    const t = harness();
    const seeded = await seed(t);
    await send(t, "asha", seeded.tripOf.asha);
    await send(t, "ravi", seeded.tripOf.ravi);
    await upload(t, "asha", seeded.tripOf.asha, await picture(1));
    await upload(t, "ravi", seeded.tripOf.ravi, await picture(2));
    return { ...seeded, t };
  }

  test("deleting a traveller deletes their feedback, photos and files, and nobody else's", async () => {
    const { t, travellerOf } = await sentWithPhotos();
    await actor(t, "ops-head").mutation(api.crm.travellers.remove, {
      travellerId: travellerOf.asha,
    });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const { files, photos, responses } = await stored(t);
    expect(responses.map((row) => row.travellerId)).toEqual([travellerOf.ravi]);
    expect(photos.map((row) => row.responseId)).toEqual([responses[0]._id]);
    expect(files).toBe(2);
  });

  test("deleting the Job Card leaves nothing", async () => {
    const { jobCardId, t } = await sentWithPhotos();
    await actor(t, "ops-head").mutation(api.crm.jobCards.remove, { jobCardId });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(await stored(t)).toEqual({ files: 0, photos: [], requests: [], responses: [] });
  });
});
