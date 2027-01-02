/**
 * The line under a form's title that names its record, for a form that shows none of its fields: the
 * panel covers the record behind it. `facts` are written as its row writes them, and one that is not
 * known is left out. The form keeps the line in `_subject`, which is only shown and never sent.
 */
export const formSubject = (...facts: (string | null | undefined)[]) =>
  facts
    .map((fact) => fact?.trim())
    .filter(Boolean)
    .join(" · ");

/** A query in a form of its own: its code and its client. */
export const querySubject = ({
  clientName,
  queryCode,
}: {
  clientName?: string | null;
  queryCode?: string | null;
}) => formSubject(queryCode, clientName);
