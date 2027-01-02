import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";

/**
 * The memory this computer can give now without pushing other programs out, in MB. os.freemem() does not say so:
 * macOS and Linux both keep files in memory that nobody needs, and count that as used.
 */

const MB = 1_048_576;
const KB_IN_MB = 1024;
/** When nothing can be read, a check still runs, as on a small computer. */
const PART_WHEN_UNKNOWN = 4;

const ONLY_NUMBER = /^(\d+)\s*$/;
const GROUP_LINE = /^\d+:([^:]*):(.*)$/;
const INACTIVE_FILES = /^inactive_file (\d+)$/m;
const INACTIVE_FILES_V1 = /^total_inactive_file (\d+)$/m;
const AVAILABLE_KB = /^MemAvailable:\s+(\d+) kB$/m;
const PAGE_SIZE = /page size of (\d+) bytes/;
const FREE_PERCENT = /free percentage:\s*(\d+)%/;

type Read = (path: string) => string | null;
const readOrNull: Read = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

const numberIn = (text: string | null, pattern: RegExp) => {
  const found = text?.match(pattern)?.[1];
  return found === undefined ? null : Number(found);
};

/** What `limit` leaves over `used`, when files kept in memory are given back. "max" is no limit. */
function leftUnder(
  read: Read,
  folder: string,
  names: { files: RegExp; limit: string; used: string }
) {
  const limit = numberIn(read(join(folder, names.limit)), ONLY_NUMBER);
  const used = numberIn(read(join(folder, names.used)), ONLY_NUMBER);
  if (limit === null || used === null) {
    return Number.POSITIVE_INFINITY;
  }
  const files = numberIn(read(join(folder, "memory.stat")), names.files) ?? 0;
  return (limit - (used - files)) / MB;
}

/** The tightest limit on this process: a container, or a group it was put in, or any group around that. */
function leftInGroups(read: Read) {
  const left = [Number.POSITIVE_INFINITY];
  for (const line of (read("/proc/self/cgroup") ?? "").split("\n")) {
    const [, controllers, path] = GROUP_LINE.exec(line) ?? [];
    const isNew = controllers === "";
    if (path !== undefined && (isNew || controllers?.split(",").includes("memory"))) {
      const base = isNew ? "/sys/fs/cgroup" : "/sys/fs/cgroup/memory";
      const names = isNew
        ? { files: INACTIVE_FILES, limit: "memory.max", used: "memory.current" }
        : {
            files: INACTIVE_FILES_V1,
            limit: "memory.limit_in_bytes",
            used: "memory.usage_in_bytes",
          };
      const steps = path.split("/").filter(Boolean);
      for (let depth = steps.length; depth >= 0; depth -= 1) {
        left.push(leftUnder(read, join(base, ...steps.slice(0, depth)), names));
      }
    }
  }
  return Math.min(...left);
}

export function availableOnLinux(read: Read = readOrNull) {
  const kilobytes = numberIn(read("/proc/meminfo"), AVAILABLE_KB);
  return kilobytes === null ? null : Math.min(kilobytes / KB_IN_MB, leftInGroups(read));
}

/**
 * As Activity Monitor counts it: what is neither held by programs, nor wired down, nor taken by the compressor.
 * `pressure` is the free part that memory_pressure reports. The smaller answer counts.
 */
export function availableOnMac(vmStat: string, pressure: string, totalMb: number) {
  const pageSize = numberIn(vmStat, PAGE_SIZE);
  const pages = (name: string) => numberIn(vmStat, new RegExp(`^"?${name}"?:\\s+(\\d+)\\.?$`, "m"));
  const held = pages("Anonymous pages");
  const wired = pages("Pages wired down");
  const compressor = pages("Pages occupied by compressor");
  if (pageSize === null || held === null || wired === null || compressor === null) {
    return null;
  }
  const purgeable = pages("Pages purgeable") ?? 0;
  const left = totalMb - ((held - purgeable + wired + compressor) * pageSize) / MB;
  const freePercent = numberIn(pressure, FREE_PERCENT);
  return Math.min(left, freePercent === null ? left : (totalMb * freePercent) / 100);
}

const outputOf = (command: string, args: readonly string[]) =>
  spawnSync(command, args, { encoding: "utf8", timeout: 5000 }).stdout ?? "";

export function availableMemoryMb() {
  const totalMb = totalmem() / MB;
  const known =
    process.platform === "darwin"
      ? availableOnMac(
          outputOf("/usr/bin/vm_stat", []),
          outputOf("/usr/bin/memory_pressure", ["-Q"]),
          totalMb
        )
      : availableOnLinux();
  return Math.max(0, Math.floor(known ?? totalMb / PART_WHEN_UNKNOWN));
}
