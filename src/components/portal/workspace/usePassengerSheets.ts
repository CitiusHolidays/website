import { api } from "@convex/_generated/api";
import { useAction } from "convex/react";
import { type RefObject, useRef } from "react";
import {
  combinePassengerImportBatchResults,
  groupsOfBatches,
  inTurns,
  type PassengerImportBatchProgress,
  passengerImportCommitRequests,
  passengerImportPreviewRequests,
  runPassengerImportBatchSequence,
} from "@/lib/portal/passengerImportClient";

/** The same command id for a repeat of the same submission, so the server does it once. */
export function useReplaySafeCommands(sent: RefObject<Map<string, string>>) {
  return (signature: string) => {
    const existing = sent.current.get(signature);
    if (existing) {
      return existing;
    }
    const commandId = crypto.randomUUID();
    sent.current.set(signature, commandId);
    if (sent.current.size > 20) {
      const oldest = sent.current.keys().next().value;
      if (oldest) {
        sent.current.delete(oldest);
      }
    }
    return commandId;
  };
}

/** Reading a sheet into a Job Card and making one from it, for the lists and the Operations area. */
export function usePassengerSheets() {
  const commandIdsBySubmission = useRef(new Map<string, string>());
  const replaySafeCommandId = useReplaySafeCommands(commandIdsBySubmission);
  const previewPassengerImportBatch = useAction(api.crm.importActions.previewPassengerImport);
  const commitPassengerImportBatch = useAction(api.crm.importActions.commitPassengerImport);
  const startPassengerExportAction = useAction(api.crm.importActions.startPassengerExport);
  const getPassengerExportDownload = useAction(api.crm.importActions.getPassengerExportDownload);

  const startPassengerExport = async (
    args: Omit<Parameters<typeof startPassengerExportAction>[0], "commandId"> & {
      commandId?: string;
    }
  ) => {
    const { commandId: persistedCommandId, ...exportArgs } = args;
    // The server refuses one command with two passport choices, so each choice is its own command.
    const signature = `passenger.export:${exportArgs.exportKind}:${exportArgs.jobCardId}:${exportArgs.verifiedPassportsOnly}`;
    const result = await startPassengerExportAction({
      ...exportArgs,
      commandId: persistedCommandId ?? replaySafeCommandId(signature),
    });
    commandIdsBySubmission.current.delete(signature);
    return result;
  };

  const previewPassengerImport = async (
    args: Parameters<typeof previewPassengerImportBatch>[0]
  ) => {
    const requests = await passengerImportPreviewRequests(args.jobCardId, args.rows);
    const results = await inTurns(requests, (request) => previewPassengerImportBatch(request));
    const roomSummary: Record<string, number> = {};
    for (const result of results) {
      // SAFETY: previewPassengerImportBatch validates roomSummary as a numeric count dictionary.
      for (const [roomType, count] of Object.entries(
        result.roomSummary as Record<string, number>
      )) {
        roomSummary[roomType] = (roomSummary[roomType] ?? 0) + count;
      }
    }
    const rows = results.flatMap((result) => result.rows);
    return {
      // The upload brings this back, so that nothing saved after the check is overwritten unseen.
      check: {
        id: crypto.randomUUID(),
        rows: rows.map(({ check: seen, id, travellerId }) => ({ id, seen, travellerId })),
      },
      groupsNotFound: groupsOfBatches(results.map((result) => result.groupsNotFound ?? [])),
      groupsOnJobCard: results.find((result) => result.groupsOnJobCard?.length)?.groupsOnJobCard,
      roomSummary,
      rows,
    };
  };

  const commitPassengerImport = async (
    args: Parameters<typeof commitPassengerImportBatch>[0],
    onBatchCompleted?: (progress: PassengerImportBatchProgress) => Promise<void> | void
  ) => {
    const requests = await passengerImportCommitRequests(
      args.jobCardId,
      args.rows,
      crypto.randomUUID(),
      args.choices,
      args.check
    );
    const results = await runPassengerImportBatchSequence(
      requests,
      async (request) => await commitPassengerImportBatch(request),
      onBatchCompleted
    );
    return combinePassengerImportBatchResults(results, args.rows.length);
  };

  return {
    commitPassengerImport,
    getPassengerExportDownload,
    previewPassengerImport,
    startPassengerExport,
  };
}
