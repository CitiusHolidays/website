const FORMULA_PREFIX_RE = /^[\t\n\r ]*[=+\-@]/;

const LEFT_OUT = "left out";

function commitReportRow(row, index) {
  return {
    disposition: row.disposition === "leftOut" ? LEFT_OUT : row.disposition,
    message: row.message ?? "",
    rowNumber: row.sourceRowNumber ?? index + 1,
    travellerName: row.fullName ?? "",
  };
}

function guardianWarningRow(warning, index) {
  return {
    disposition: "warning",
    message: warning.message ?? "",
    rowNumber: warning.sourceRowNumber ?? index + 1,
    travellerName: warning.fullName ?? "",
  };
}

/**
 * Build per-row import reconciliation rows from commit rowResults or preview + batch errors,
 * followed by any guardian references the import could not link (ADR 0018). A guest who had all of
 * the row already (`unchangedIds`) reads "unchanged".
 */
export function buildPassengerImportReportRows(
  previewRows,
  batches,
  rowResults,
  guardianWarnings,
  unchangedIds = new Set()
) {
  const unchanged = (row, index) => {
    const isUnchanged = unchangedIds.has(previewRows?.[index]?.id);
    if (!(isUnchanged && ["replayed", "updated"].includes(row.disposition))) {
      return row;
    }
    // An earlier upload answered for this row; that is nothing the reader has to know.
    const message = row.disposition === "replayed" ? "" : row.message;
    return { ...row, disposition: "unchanged", message };
  };
  return [
    ...buildCommittedReportRows(previewRows, batches, rowResults).map(unchanged),
    ...(guardianWarnings ?? []).map(guardianWarningRow),
  ];
}

function buildCommittedReportRows(previewRows, batches, rowResults) {
  if (rowResults?.length) {
    const committedById = new Map(rowResults.map((row) => [row.id, row]));
    const matchedIds = new Set();
    const reportRows = (previewRows ?? []).map((row, index) => {
      const committed = committedById.get(row.id);
      if (committed) {
        matchedIds.add(row.id);
        // The server does not say where a row stood in the file; the preview does.
        const { sourceRowNumber = row.sourceRowNumber } = committed;
        return commitReportRow({ ...committed, sourceRowNumber }, index);
      }
      return {
        disposition: "replayed",
        message: "Already saved by an earlier upload",
        rowNumber: row.sourceRowNumber ?? index + 1,
        travellerName: row.travellerName ?? "",
      };
    });
    for (const [index, row] of rowResults.entries()) {
      if (!matchedIds.has(row.id)) {
        reportRows.push(commitReportRow(row, index));
      }
    }
    return reportRows;
  }

  const errorById = new Map();
  for (const batch of batches ?? []) {
    for (const error of batch.errors ?? []) {
      errorById.set(error.id, error);
    }
  }

  return (previewRows ?? []).map((row, index) => {
    const error = errorById.get(row.id);
    if (error) {
      return {
        disposition: "failed",
        message: error.message,
        rowNumber: error.sourceRowNumber ?? index + 1,
        travellerName: row.travellerName ?? "",
      };
    }
    return {
      disposition: row.action === "update" ? "updated" : "created",
      message: "",
      rowNumber: row.sourceRowNumber ?? index + 1,
      travellerName: row.travellerName ?? "",
    };
  });
}

export function passengerImportReportToCsv(rows) {
  const header = ["Row", "Traveller", "Disposition", "Message"];
  const lines = [
    header.join(","),
    ...rows.map((row) =>
      [row.rowNumber, row.travellerName, row.disposition, row.message]
        .map((value) => {
          const text = String(value ?? "");
          // Spreadsheet clients may execute cells beginning with formula prefixes.
          // Prefixing the cell with an apostrophe keeps the value visible as text.
          const safeText = FORMULA_PREFIX_RE.test(text) ? `'${text}` : text;
          return `"${safeText.replace(/"/g, '""')}"`;
        })
        .join(",")
    ),
  ];
  return lines.join("\n");
}

export function downloadPassengerImportReportCsv(rows, filename = "import-reconciliation.csv") {
  const csv = passengerImportReportToCsv(rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
