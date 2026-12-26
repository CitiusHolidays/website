import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { RuntimeValue } from "../../lib/runtimeValues";
import { isRuntimeString } from "../../lib/runtimeValues";

const CODE_FIELD_BY_TABLE = {
  approvalRequests: "requestCode",
  jobCards: "jobCode",
  proposals: "proposalCode",
  queries: "queryCode",
} satisfies Record<string, string>;
const CODE_NUMBER_PATTERN = /-(\d+)$/;
const NON_LETTER_PATTERN = /[^A-Za-z]/g;
const WHITESPACE_PATTERN = /\s+/;

export function creatorInitials(name: string) {
  const parts = name
    .trim()
    .split(WHITESPACE_PATTERN)
    .flatMap((part) => {
      const cleaned = part.replace(NON_LETTER_PATTERN, "");
      return cleaned ? [cleaned] : [];
    });

  if (parts.length >= 2) {
    const [first] = parts;
    const [last] = parts.slice(-1);
    return `${first[0]}${last[0]}`.toUpperCase();
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase().padEnd(2, "X");
  }
  return "XX";
}

type CodeTableName = "approvalRequests" | "jobCards" | "proposals" | "queries";

interface CodeRow {
  jobCode?: string;
  proposalCode?: string;
  queryCode?: string;
  requestCode?: string;
}

function codeFromRow(row: CodeRow, codeField: string): string | null {
  if (codeField === "requestCode" && "requestCode" in row && isRuntimeString(row.requestCode)) {
    return row.requestCode;
  }
  if (codeField === "jobCode" && "jobCode" in row && isRuntimeString(row.jobCode)) {
    return row.jobCode;
  }
  if (codeField === "proposalCode" && "proposalCode" in row && isRuntimeString(row.proposalCode)) {
    return row.proposalCode;
  }
  if (codeField === "queryCode" && "queryCode" in row && isRuntimeString(row.queryCode)) {
    return row.queryCode;
  }
  return null;
}

async function retiredCode(ctx: QueryCtx | MutationCtx, tableName: CodeTableName) {
  return await ctx.db
    .query("retiredCodes")
    .withIndex("by_table", (q) => q.eq("table", tableName))
    .unique();
}

/** Remembers a deleted record's number, so `nextCode` never gives it to another record. */
export async function retireCode(ctx: MutationCtx, tableName: "proposals", code: string) {
  const number = Number(code.match(CODE_NUMBER_PATTERN)?.[1] ?? 0);
  const retired = await retiredCode(ctx, tableName);
  if (number <= (retired?.highest ?? 0)) {
    return;
  }
  if (retired) {
    await ctx.db.patch("retiredCodes", retired._id, { highest: number });
  } else {
    await ctx.db.insert("retiredCodes", { highest: number, table: tableName });
  }
}

export async function nextCode(
  ctx: QueryCtx | MutationCtx,
  tableName: CodeTableName,
  prefix: string,
  options?: { suffix?: string; fiscalYear?: string }
) {
  const codeField = CODE_FIELD_BY_TABLE[tableName];
  const rows = await ctx.db.query(tableName).collect();
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const suffix = options?.suffix
    ?.trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  const pattern = suffix
    ? new RegExp(
        `^(?:${escapedPrefix}-(\\d+)(?:-[A-Z]{1,4})?|${escapedPrefix}/[A-Z]{1,4}/(\\d+)/\\d{2}-\\d{2})$`
      )
    : new RegExp(`^${escapedPrefix}-(\\d+)$`);
  const retired = await retiredCode(ctx, tableName);
  let max = retired?.highest ?? 0;

  for (const row of rows) {
    const code = codeField ? codeFromRow(row, codeField) : null;
    if (!code) {
      continue;
    }
    const match = code.match(pattern);
    if (match) {
      max = Math.max(max, Number.parseInt(match[1] ?? match[2], 10));
    }
  }

  if (suffix && options?.fiscalYear) {
    return `${prefix}/${suffix}/${String(max + 1).padStart(3, "0")}/${options.fiscalYear}`;
  }
  const baseCode = `${prefix}-${String(max + 1).padStart(4, "0")}`;
  return suffix ? `${baseCode}-${suffix}` : baseCode;
}

export async function deleteStorageFile(ctx: MutationCtx, storageId: RuntimeValue, label: string) {
  if (!storageId) {
    return;
  }
  try {
    // SAFETY: storageId was loaded from a schema-owned attachment storageId field.
    await ctx.storage.delete(storageId as Id<"_storage">);
  } catch (cause) {
    console.error(`Failed to delete ${label} from storage:`, cause);
  }
}
