import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import { isRuntimeFunction, isRuntimeObject, isRuntimeString } from "../lib/runtimeValues";
import schema from "../schema";
import { modules } from "../test.setup";
import type { SeenValue, SeenValues } from "./seenValues";

/**
 * Two people save the same record, and the second is refused. Convex logs every thrown error with
 * its data, so neither the error nor the console may hold what somebody stored or typed.
 *
 * The forms are read from the commands themselves: every command that takes `seen` needs a case
 * here, and every text it accepts is filled with a made-up value that is easy to find again.
 */
const NOW = Date.parse("2026-12-22T06:00:00Z");
const ISSUER = "https://seen-log.test";
const stamps = { createdAt: NOW, createdBy: "someone", updatedAt: NOW };
const testDb = () => convexTest({ modules, schema, transactionLimits: true });
type TestDb = ReturnType<typeof testDb>;

/** An argument validator, as Convex exports it. */
interface ArgumentType {
  type: string;
  value?: ArgumentType[] | SeenValue;
}
interface Form {
  fields: [name: string, type: ArgumentType][];
  name: string;
  seen: ArgumentType;
}

/** Every public command that takes `seen`, with its other arguments. */
async function formsThatSendSeen(): Promise<Form[]> {
  const loaded = await Promise.all(
    Object.entries(modules)
      .filter(([path]) => !path.endsWith("convex.config.ts"))
      .map(async ([path, load]) => ({ exports: await load(), path }))
  );
  return loaded.flatMap(({ exports, path }) =>
    // SAFETY: a module's exports are always an object.
    Object.entries(exports as object).flatMap(([name, command]): Form[] => {
      if (!(command?.isPublic && isRuntimeFunction(command.exportArgs))) {
        return [];
      }
      const exported: { value?: object } | null = JSON.parse(command.exportArgs());
      const args = exported?.value;
      if (!(isRuntimeObject(args) && "seen" in args)) {
        return [];
      }
      // SAFETY: Convex exports the arguments of a function as its fields by name.
      const {
        answersClash: _flag,
        seen,
        ...fields
      } = args as Record<string, { fieldType: ArgumentType }>;
      return [
        {
          fields: Object.entries(fields).map(([field, { fieldType }]) => [field, fieldType]),
          name: `${path.replace(/^\.\/|\.[jt]s$/g, "")}:${name}`,
          seen: seen.fieldType,
        },
      ];
    })
  );
}

const PEOPLE = ["opened", "theirs", "mine"] as const;
type Person = (typeof PEOPLE)[number];
type Values = Record<string, SeenValue>;

const DATES = {
  end: { mine: "2031-04-23", opened: "2031-04-25", theirs: "2031-04-21" },
  other: { mine: "2031-05-13", opened: "2031-05-15", theirs: "2031-05-11" },
  start: { mine: "2031-03-19", opened: "2031-03-15", theirs: "2031-03-17" },
};

/** A value that only this person put in this field. */
function textOf(field: string, who: Person) {
  const at = PEOPLE.indexOf(who);
  if (/date$/i.test(field)) {
    if (/start|checkIn/i.test(field)) {
      return DATES.start[who];
    }
    return /end|checkOut/i.test(field) ? DATES.end[who] : DATES.other[who];
  }
  if (/email$/i.test(field)) {
    return `zimt.${who}@example.invalid`;
  }
  return /phone|mobile|contactNo/i.test(field)
    ? `+91 70000 4711${at}`
    : `Zimt${field.toLowerCase()}${who}`;
}

/** What a person has in one field, or undefined when only a case can know a value for it. */
function filledIn(field: string, type: ArgumentType, who: Person): SeenValue | undefined {
  const at = PEOPLE.indexOf(who);
  if (type.type === "string") {
    return /Ids?$/.test(field) ? undefined : textOf(field, who);
  }
  if (type.type === "number") {
    return at + 3;
  }
  if (type.type === "boolean") {
    return who === "theirs";
  }
  if (type.type !== "union" || !Array.isArray(type.value)) {
    return;
  }
  // SAFETY: a union's value is the list of its members; only a literal has a plain value.
  const options = (type.value as ArgumentType[]).filter((option) => option.type !== "null");
  const choices = options.flatMap((option) =>
    // SAFETY: a literal's value is a plain one.
    option.type === "literal" ? [option.value as SeenValue] : []
  );
  return choices.length === options.length
    ? choices[who === "theirs" ? 0 : 1]
    : filledIn(field, options[0], who);
}

interface Case {
  /** Arguments that name the record. */
  record: Record<string, string>;
  /** Fields that the command cannot compare, or that need a whole other record. */
  skip?: string[];
  /** Values that the field's type does not tell. */
  values?: Partial<Record<Person, Values>>;
}

async function person(t: TestDb, name: string) {
  const email = `${name}@example.invalid`;
  const tokenIdentifier = `${ISSUER}|${name}`;
  const id = await t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: tokenIdentifier,
      createdAt: NOW,
      legacyAuthUserId: name,
      status: "linked",
      updatedAt: NOW,
    });
    return await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: tokenIdentifier,
      createdAt: NOW,
      email,
      emailNormalized: email,
      name,
      roles: ["Admin", "Sales", "Contracting", "Operations", "Ticketing"],
      updatedAt: NOW,
    });
  });
  return { actor: t.withIdentity({ email, issuer: ISSUER, subject: name, tokenIdentifier }), id };
}

async function office() {
  const t = testDb();
  const [asha, bina, chitra, jobCardId] = await Promise.all([
    person(t, "asha"),
    person(t, "bina"),
    person(t, "chitra"),
    t.run((ctx) =>
      ctx.db.insert("jobCards", {
        ...stamps,
        clientName: "Acme",
        confirmedPax: 2,
        jobCode: "JC-1",
        status: "Open",
      })
    ),
  ]);
  const add = <Table extends TableNames>(
    table: Table,
    fields: Omit<Doc<Table>, "_creationTime" | "_id">
  ) =>
    // SAFETY: `fields` are this table's own; the compiler cannot follow that through the type.
    t.run(async (ctx) => String(await ctx.db.insert(table, fields as never)));
  const call = async (name: string, args: SeenValues) =>
    await asha.actor.mutation(makeFunctionReference<"mutation">(name), args);
  const query = (queryCode: string) =>
    add("queries", {
      ...stamps,
      clientName: "Acme",
      contractingStatus: "Query Received",
      destination: "Bali",
      paxCount: 2,
      queryCode,
      queryType: "MICE",
      salesStatus: "Proposal in discussion",
      submittedToContractingAt: NOW,
      travelType: "Domestic Travel",
    });
  const traveller = () =>
    add("travellers", {
      ...stamps,
      callingStatus: "Pending",
      foodPreference: "Veg",
      fullName: "Guest",
      guestType: "Client",
      isMinor: true,
      jobCardId,
      paymentType: "Company Paid",
      roomType: "Twin",
      ticketStatus: "Pending Issue",
      visaRequired: true,
      visaStatus: "Not Started",
    });
  return { add, asha, bina, call, chitra, jobCardId, query, t, traveller };
}
type Office = Awaited<ReturnType<typeof office>>;

const SERIES_OWNERS = ["contractingOwnerId", "operationsOwnerId", "ticketingOwnerId"];
const people = ({ asha, bina, chitra }: Office, fields: string[]) => {
  const all = (id: string) => Object.fromEntries(fields.map((field) => [field, id]));
  return { mine: all(asha.id), opened: all(chitra.id), theirs: all(bina.id) };
};

/** A session of chitra's, which bina and asha look at. */
const session = async ({ add, chitra }: Office) => {
  const officeId = await add("offices", {
    active: true,
    code: "PUNE",
    createdAt: NOW,
    name: "Pune",
    updatedAt: NOW,
  });
  return await add("officeCheckIns", {
    admission: "admitted",
    clockIn: {
      enforcementMode: "report_only",
      evaluatedAt: NOW,
      outcome: "pass",
      requirement: "network",
      wouldBlock: false,
    },
    clockInAt: NOW - 5 * 3_600_000,
    createdAt: NOW,
    // SAFETY: `add` returns the id of the row it added.
    officeId: officeId as Id<"offices">,
    source: "self",
    staffId: chitra.id,
    status: "open",
    updatedAt: NOW,
    workDate: "2026-12-22",
  });
};
const hoursAgo = (clockInAt: number, clockOutAt: number) => ({
  clockInAt: NOW - clockInAt * 3_600_000,
  clockOutAt: NOW - clockOutAt * 3_600_000,
});

/** One record for every form, as little of it as the form needs. */
const CASES = {
  "crm/commercialFiles:updateNote": async ({ add, query, t }) => {
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["x"])));
    const id = await add("queryAttachments", {
      createdAt: NOW,
      createdBy: "someone",
      fileName: "brief.pdf",
      fileSize: 1,
      mimeType: "application/pdf",
      // SAFETY: `query` returns the id of the row it added.
      queryId: (await query("Q-1")) as Id<"queries">,
      storageId,
    });
    return { record: { fileId: `legacy-query:${id}` } };
  },
  "crm/externalTourManagerProfiles:update": async ({ call }) => {
    const { id } = await call("crm/externalTourManagerProfiles:create", {
      destinations: [],
      email: "guide@example.invalid",
      name: "Guide",
    });
    return {
      record: { profileId: id },
      values: {
        mine: { destinations: ["Zimtplacemine"] },
        opened: { destinations: ["Zimtplaceopened"] },
        theirs: { destinations: ["Zimtplacetheirs"] },
      },
    };
  },
  "crm/finance:updateExpense": async ({ add }) => ({
    record: {
      expenseId: await add("expenseEntries", {
        ...stamps,
        amount: 7,
        approvalStatus: "Pending",
        category: "Hotel",
        expenseDate: "2026-12-20",
        paidBy: "x",
        reimbursementStatus: "Not Submitted",
      }),
    },
    // The total is worked out from the three amounts.
    skip: ["amount"],
  }),
  "crm/finance:updateInvoice": async ({ add, jobCardId }) => ({
    record: {
      invoiceId: await add("invoices", {
        ...stamps,
        balanceAmount: 9,
        dueDate: "",
        expectedAmount: 9,
        hasOutstandingBalance: true,
        invoiceNumber: "INV-1",
        jobCardId,
        receivedAmount: 0,
        status: "Generated",
      }),
    },
  }),
  "crm/jobCards:assignContractingOwner": async (o) => ({
    record: { jobCardId: o.jobCardId },
    values: people(o, ["staffId"]),
  }),
  "crm/jobCards:assignOperationsOwner": async (o) => ({
    record: { jobCardId: o.jobCardId },
    values: people(o, ["staffId"]),
  }),
  "crm/jobCards:update": async ({ jobCardId }) => ({ record: { jobCardId } }),
  "crm/jobCards:updateTravelBatch": async (o) => ({
    record: {
      travelBatchId: await o.add("travelBatches", {
        ...stamps,
        batchCode: "A",
        batchReference: "JC-1-A",
        confirmedPax: 1,
        jobCardId: o.jobCardId,
        status: "Open",
      }),
    },
    values: {
      ...people(o, SERIES_OWNERS),
    },
  }),
  "crm/leave:update": async ({ add, chitra }) => ({
    record: {
      leaveId: await add("staffLeaveRecords", {
        ...stamps,
        endDate: "2027-01-05",
        reason: "",
        staffId: chitra.id,
        startDate: "2027-01-05",
        status: "Pending",
      }),
    },
  }),
  "crm/officeCheckInAdmin:assignStaffOffice": async ({ add, chitra }) => {
    const [mine, opened, theirs] = await Promise.all(
      PEOPLE.map((name) =>
        add("offices", {
          active: true,
          code: name.toUpperCase(),
          createdAt: NOW,
          name: `Zimt${name}`,
          updatedAt: NOW,
        })
      )
    );
    return {
      record: { reason: "Made up", staffId: chitra.id },
      values: {
        mine: { officeId: mine },
        opened: { officeId: opened },
        theirs: { officeId: theirs },
      },
    };
  },
  "crm/officeCheckIns:correctTimes": async (o) => ({
    record: { checkInId: await session(o), reason: "Made up" },
    values: { mine: hoursAgo(4, 1), opened: hoursAgo(5, 1.5), theirs: hoursAgo(3, 2) },
  }),
  "crm/officeCheckIns:review": async (o) => ({ record: { checkInId: await session(o) } }),
  "crm/ops:updateHotel": async ({ add, jobCardId }) => ({
    record: { hotelId: await add("hotels", { ...stamps, jobCardId, name: "Inn" }) },
    skip: ["travelBatchId"],
  }),
  "crm/ops:updateTourManager": async ({ add, jobCardId }) => ({
    record: {
      tourManagerId: await add("tourManagerAssignments", {
        ...stamps,
        callingStatus: "Pending",
        jobCardId,
        name: "Guide",
        status: "Assigned",
      }),
    },
    // Changed from the calling board and the list, one press at a time, so no form compares them.
    skip: [
      "callingStatus",
      "externalProfileId",
      "jobCardId",
      "languages",
      "staffId",
      "status",
      "travelBatchId",
    ],
  }),
  "crm/postTourFeedback:update": async ({ add, asha, jobCardId }) => ({
    record: {
      feedbackId: await add("postTourFeedback", {
        authorAuthUserId: `${ISSUER}|asha`,
        authorName: "asha",
        authorStaffId: asha.id,
        category: "overall",
        comment: "x",
        createdAt: NOW,
        jobCardId,
        updatedAt: NOW,
        vendorName: "",
        vendorRating: null,
      }),
    },
  }),
  "crm/proposals:update": async ({ add, query }) => {
    const [first, second, third] = [await query("Q-1"), await query("Q-2"), await query("Q-3")];
    return {
      record: {
        proposalId: await add("proposals", {
          ...stamps,
          clientName: "Acme",
          preparedBy: "someone",
          proposalCode: "P-1",
          // SAFETY: `query` returns the id of the row it added.
          queryId: first as Id<"queries">,
          status: "Draft",
        }),
      },
      skip: ["queryId"],
      values: {
        mine: { queryIds: [second] },
        opened: { queryIds: [third] },
        theirs: { queryIds: [first] },
      },
    };
  },
  "crm/queries:applySalesDecision": async ({ query }) => ({
    record: { queryId: await query("Q-1"), salesStatus: "Date/Destination Change Required" },
    // These go with another decision than a changed trip, which is the one that compares most.
    skip: [
      "approxMargin",
      "commandId",
      "confirmedPax",
      "lostReason",
      "lostReasonOther",
      "proposalId",
      "proposalRevision",
    ],
  }),
  "crm/queries:assignContracting": async (o) => ({
    record: { queryId: await o.query("Q-1") },
    values: people(o, ["staffId"]),
  }),
  "crm/queries:assignQueryTeams": async (o) => ({
    record: { queryId: await o.query("Q-1") },
    values: people(o, ["contractingStaffId", "ticketingStaffId"]),
  }),
  "crm/queries:assignQueryTicketing": async (o) => ({
    record: { queryId: await o.query("Q-1") },
    values: people(o, ["staffId"]),
  }),
  "crm/queries:update": async ({ query }) => ({
    record: { queryId: await query("Q-1") },
    skip: ["salesOwnerStaffId"],
    values: {
      mine: { salesOwnerName: "asha" },
      opened: { salesOwnerName: "chitra" },
      theirs: { salesOwnerName: "bina" },
    },
  }),
  "crm/queries:updateContractingProgress": async ({ query }) => ({
    record: { queryId: await query("Q-1") },
  }),
  "crm/staff:upsertStaff": async (o) => {
    const { id } = await person(o.t, "dev");
    const links = people(o, ["leaveHeadApproverId", "reportingManagerStaffId"]);
    const roles = (role: string) => ({ emailAlertRoles: [role], roles: [role] });
    return {
      record: { staffId: id },
      // The server writes the manager's name from the link.
      skip: ["reportingManagerName"],
      values: {
        mine: { ...links.mine, ...roles("HR") },
        opened: { ...links.opened, ...roles("Sales") },
        theirs: { ...links.theirs, ...roles("Finance") },
      },
    };
  },
  "crm/staffTravel:update": async ({ add, asha }) => ({
    record: {
      travelId: await add("staffTravelPlans", {
        ...stamps,
        destination: "Goa",
        endDate: "2027-01-09",
        staffId: asha.id,
        startDate: "2027-01-03",
        status: "planned",
        updatedBy: "someone",
      }),
    },
    skip: ["jobCardId"],
  }),
  "crm/ticketing:assignTicketingOwner": async (o) => ({
    record: { jobCardId: o.jobCardId },
    values: people(o, ["staffId"]),
  }),
  "crm/ticketing:updatePnr": async ({ add, jobCardId }) => ({
    record: {
      pnrId: await add("pnrs", {
        ...stamps,
        airline: "x",
        issuedSeats: 0,
        jobCardId,
        pnrCode: "ABCDEF",
        route: "x",
        totalSeats: 9,
      }),
    },
    skip: ["flightGroupId", "status"],
  }),
  "crm/ticketing:updateSeatAllocation": async ({ add, jobCardId }) => ({
    record: {
      seatAllocationId: await add("seatAllocations", {
        ...stamps,
        jobCardId,
        seatNumber: "1A",
        status: "Held",
      }),
    },
    skip: ["pnrId", "travellerId"],
  }),
  "crm/ticketing:updateTicket": async ({ add, jobCardId }) => ({
    record: {
      ticketId: await add("tickets", {
        ...stamps,
        jobCardId,
        paymentType: "Company Paid",
        ticketStatus: "Pending Issue",
      }),
    },
    skip: ["pnrId", "travellerId"],
  }),
  "crm/travellers:update": async ({ traveller }) => ({
    record: { travellerId: await traveller() },
    // A minor throughout, because only a minor has a consent note.
    skip: ["guardianTravellerIds", "isMinor", "travelBatchId"],
    values: {
      mine: { parentalConsentReceived: true },
      opened: { parentalConsentReceived: true },
      theirs: { parentalConsentReceived: true },
    },
  }),
  "crm/travellers:updateCallingStatus": async ({ traveller }) => ({
    record: { travellerId: await traveller() },
  }),
  "crm/visa:updateRecord": async ({ add, jobCardId, traveller }) => ({
    record: {
      visaRecordId: await add("visaRecords", {
        createdAt: NOW,
        jobCardId,
        status: "Not Started",
        // SAFETY: `traveller` returns the id of the row it added.
        travellerId: (await traveller()) as Id<"travellers">,
        updatedAt: NOW,
        updatedBy: "someone",
      }),
    },
  }),
} satisfies Record<string, (o: Office) => Promise<Case>>;
const caseOf = new Map<string, (o: Office) => Promise<Case>>(Object.entries(CASES));

/**
 * These look for a clash their own way and refuse it in one fixed sentence, or not at all.
 * config/release/log-values.test.ts reads their errors.
 */
const FIXED_WORDS = [
  "crm/destinationGuides:setForTrip",
  "crm/tripContacts:remove",
  "crm/tripContacts:save",
  "crm/tripPhotos:setFocus",
  "crm/tripSacredPlaces:setForTrip",
  "sacredBharat:clearMyPassport",
  "sacredBharat:markTempleVisited",
  "sacredBharat:mergeGuestProgress",
  "sacredBharat:toggleWishlistItem",
  "sacredBharat:unmarkTempleVisited",
];

const byText = (one: string, other: string) => one.localeCompare(other);
const isRecordOfFields = ({ seen }: Form) => seen.type === "record";

/** All that is kept of an error: its words, its data, where it came from, and what caused it. */
function wholeError<Cause>(error: Cause): string {
  if (!(error instanceof Error)) {
    return isRuntimeString(error) ? error : (JSON.stringify(error) ?? "");
  }
  const own = Object.values(Object.getOwnPropertyDescriptors(error));
  return [String(error), ...own.map(({ value }) => wholeError(value))].join("\n");
}

let printed: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  printed = [];
  for (const level of ["debug", "error", "info", "log", "trace", "warn"] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => {
      printed.push(args.map(wholeError).join(" "));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const inWords = (text: string) => text.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1");
/** The made-up texts of these values, in every way a message writes them. */
const textsOf = (values: Values) =>
  Object.values(values)
    .flat()
    .filter(isRuntimeString)
    .filter((text) => /zimt|^2031-|^\+91/i.test(text))
    .flatMap((text) => [text, inWords(text)]);

const plain = (text: string) => text.toLowerCase().replaceAll(" ", "");
/** Those of the texts that stand in `whole`, whatever their capitals and spaces. */
const foundIn = (whole: string, texts: string[]) => texts.filter((text) => stands(text, whole));
const stands = (text: string, whole: string) => plain(whole).includes(plain(text));

const everything = (t: TestDb) =>
  t.run(async (ctx) => {
    // SAFETY: the schema's keys are its table names.
    const tables = Object.keys(schema.tables) as TableNames[];
    return Object.fromEntries(
      await Promise.all(
        tables.map(async (table) => [table, await ctx.db.query(table).collect()] as const)
      )
    );
  });

const forms = await formsThatSendSeen();

test("Every form that sends what its person saw has a case here", () => {
  const names = forms.map(({ name }) => name).sort(byText);
  expect(names).toEqual([...Object.keys(CASES), ...FIXED_WORDS].sort(byText));
  expect(
    forms
      .filter(isRecordOfFields)
      .map(({ name }) => name)
      .sort(byText)
  ).toEqual(Object.keys(CASES).sort(byText));
});

describe.each(forms.filter(isRecordOfFields))("$name", ({ fields, name }) => {
  async function clash() {
    const o = await office();
    const { record, skip = [], values = {} } = (await caseOf.get(name)?.(o)) ?? { record: {} };
    const skipped = new Set(skip);
    const unknown: string[] = [];
    const of = (who: Person) =>
      Object.fromEntries(
        fields.flatMap(([field, type]): [string, SeenValue][] => {
          if (field in record || skipped.has(field)) {
            return [];
          }
          const value = values[who]?.[field] ?? filledIn(field, type, who);
          if (value === undefined) {
            unknown.push(field);
            return [];
          }
          return [[field, value]];
        })
      );
    const [opened, theirs, mine] = PEOPLE.map(of);
    expect(unknown, "fields that need a value in the case, or a reason to skip them").toEqual([]);
    const command = makeFunctionReference<"mutation">(name);
    // A colleague saves the whole form, as a page without `seen` does.
    await o.bina.actor.mutation(command, { ...record, ...theirs });
    const save = (seen: SeenValues, asked: { answersClash?: true } = {}) =>
      o.asha.actor.mutation(command, {
        ...record,
        ...mine,
        ...asked,
        seen,
      });
    return { mine, o, opened, save, theirs };
  }

  test("a clash puts no stored and no typed value into the error or the console", async () => {
    const { mine, opened, save, theirs } = await clash();
    const error = await save(opened).then(
      () => null,
      (cause) => cause
    );
    const kept = [wholeError(error), ...printed].join("\n");
    expect(foundIn(kept, [mine, opened, theirs].flatMap(textsOf))).toEqual([]);
    expect(kept).toContain("Someone else changed");
  });

  test("the page reads what is saved now, nothing is written, and saving again keeps mine", async () => {
    const { mine, o, opened, save, theirs } = await clash();
    const { changedMeanwhile } = await everything(o.t).then(async (before) => {
      const answer = await save(opened, { answersClash: true });
      expect(await everything(o.t)).toEqual(before);
      return answer;
    });
    expect(printed).toEqual([]);
    const moved = Object.keys(theirs).filter((field) => theirs[field] !== mine[field]);
    expect(Object.keys(changedMeanwhile.now).sort(byText)).toEqual(moved.sort(byText));
    for (const field of moved) {
      const text = changedMeanwhile.now[field];
      if (isRuntimeString(text) && /zimt|^2031-/i.test(text)) {
        expect(changedMeanwhile.message).toContain(inWords(text));
      }
    }
    const again = await save({ ...opened, ...changedMeanwhile.now }, { answersClash: true });
    // Some commands answer with nothing.
    expect(again ?? {}).not.toHaveProperty("changedMeanwhile");
    const typed = textsOf(mine).filter((text) => !/^\d{2}\//.test(text));
    expect(foundIn(JSON.stringify(await everything(o.t)), typed)).toEqual(typed);
  });
});
