// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Trash2 } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { PortalColumnsMenu } from "@/components/portal/PortalColumnsMenu";
import { Input, Select } from "@/components/portal/PortalModalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { SidePanelForm } from "@/components/portal/record/SidePanelForm";
import { PORTAL_PERMISSIONS as P, ROLE_PERMISSIONS } from "@/lib/portal/constants";
import { errorWords } from "@/lib/portal/errorWords";
import type { PortalColumnChoices } from "@/lib/portal/portalColumnChoices";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type {
  PortalTanStackEquivalenceModel,
  PortalTanStackRow,
} from "@/lib/portal/portalTanStackTableEquivalence";
import {
  fitLayout,
  LAYOUT_GONE,
  movableColumns,
  moveColumn,
  showOpenTable,
  type TableLayout,
  writeColumnOrder,
} from "@/lib/portal/tableLayout";
import { useSavedLayouts } from "./useSavedLayouts";

type SavedLayout = FunctionReturnType<typeof api.crm.tableLayouts.listForTable>[number];

const ONLY_ME = "";
const LINE =
  "flex min-h-9 pointer-coarse:min-h-11 max-md:min-h-11 w-full items-center rounded-lg px-2 text-left text-sm hover:bg-brand-light focus-visible:outline-2 focus-visible:outline-citius-blue";

function emptyWords(answered: boolean, missing: boolean) {
  if (missing) {
    return "Your layouts cannot be read right now.";
  }
  return answered ? "None yet." : "Loading…";
}

function SavedLayouts({
  apply,
  onApplied,
  onReset,
  onSave,
  tableId,
}: {
  apply: (layout: TableLayout) => boolean;
  onApplied: () => void;
  onReset: () => void;
  onSave: () => void;
  tableId: string;
}) {
  const { layouts, missing } = useSavedLayouts(tableId);
  const remove = useMutation(api.crm.tableLayouts.remove);
  const toast = usePortalToast();
  const choose = (layout: SavedLayout) => {
    if (apply(layout)) {
      toast.success(`${layout.name} is on`);
      onApplied();
    } else {
      toast.error(LAYOUT_GONE);
    }
  };
  const drop = async ({ id, name }: SavedLayout) => {
    try {
      await remove({ id });
      toast.success(`${name} was deleted`);
    } catch (cause) {
      toast.error(errorWords(cause) || "The layout was not deleted. Try again.");
    }
  };
  return (
    <div className="mt-1.5 shrink-0 border-brand-border border-t pt-1.5">
      <p className="px-2 py-1 font-semibold text-brand-dark text-sm">Saved layouts</p>
      {layouts?.length ? (
        <ul className="max-h-28 overflow-y-auto">
          {layouts.map((layout) => (
            <li className="flex items-center gap-1" key={layout.id}>
              <button
                className={`${LINE} min-w-0 flex-1`}
                onClick={() => choose(layout)}
                type="button"
              >
                <span className="min-w-0 py-1">
                  <span className="block break-words text-brand-dark">{layout.name}</span>
                  {layout.sharedRole ? (
                    <span className="block text-[length:var(--portal-meta-size)] text-brand-muted">
                      For {layout.sharedRole}
                    </span>
                  ) : null}
                </span>
              </button>
              {layout.canDelete ? (
                <button
                  aria-label={`Delete the layout ${layout.name}${layout.sharedRole ? ` for ${layout.sharedRole}` : ""}`}
                  className="inline-flex pointer-coarse:size-11 size-8 shrink-0 items-center justify-center rounded-md text-brand-muted hover:bg-brand-light hover:text-portal-danger focus-visible:outline-2 focus-visible:outline-citius-blue"
                  onClick={() => drop(layout)}
                  type="button"
                >
                  <Trash2 aria-hidden size={14} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-2 py-1 text-[length:var(--portal-meta-size)] text-brand-muted">
          {emptyWords(layouts !== undefined, missing)}
        </p>
      )}
      <button className={`${LINE} font-medium text-citius-blue`} onClick={onSave} type="button">
        Save this layout
      </button>
      <button className={`${LINE} text-brand-dark`} onClick={onReset} type="button">
        Back to the usual columns
      </button>
    </div>
  );
}

function SaveLayoutForm({
  layout,
  onClose,
  open,
  tableId,
}: {
  layout: TableLayout;
  onClose: () => void;
  open: boolean;
  tableId: string;
}) {
  const save = useMutation(api.crm.tableLayouts.save);
  const toast = usePortalToast();
  const mayShare = usePortalServerAccess()?.permissions?.includes(P.MANAGE_STAFF) ?? false;
  const [name, setName] = useState("");
  const [role, setRole] = useState(ONLY_ME);
  const submit = async () => {
    await save({
      columns: [...layout.columns],
      hidden: [...layout.hidden],
      name,
      // SAFETY: the options are the roles of the shared role table, and the server checks the value.
      sharedRole: (role || undefined) as Parameters<typeof save>[0]["sharedRole"],
      sort: layout.sort ?? undefined,
      tableId,
    });
    toast.success(role ? `${name.trim()} is saved for ${role}` : `${name.trim()} is saved`);
  };
  return (
    <SidePanelForm
      help="Keeps the columns, their order and the sorting of this list. Search and filters are not part of it."
      onClose={onClose}
      open={open}
      save={submit}
      saveLabel="Save layout"
      savingLabel="Saving…"
      title="Save this layout"
      unsaved={name.trim() !== "" || role !== ONLY_ME}
    >
      <Input
        fieldKey="name"
        help="The same name again replaces the layout."
        label="Name"
        maxLength={60}
        onChange={setName}
        required
        value={name}
      />
      {mayShare ? (
        <Select
          help="People with this role can use it. It shows nobody a column they do not have already."
          label="For"
          onChange={setRole}
          options={[
            { label: "Only me", value: ONLY_ME },
            ...Object.keys(ROLE_PERMISSIONS).map((value) => ({ label: value, value })),
          ]}
          value={role}
        />
      ) : null}
    </SidePanelForm>
  );
}

/** The Columns menu of a table. A page's main table also keeps its order and has saved layouts. */
export function TableColumns<Row extends PortalTanStackRow>({
  choose,
  columns,
  columnsId,
  table,
  visibleColumnIds,
}: {
  /** Takes the place of every choice of a column. */
  choose: (choices: PortalColumnChoices) => void;
  columns: PortalGridColumn<Row>[];
  columnsId: string | undefined;
  table: PortalTanStackEquivalenceModel<Row>;
  visibleColumnIds: ReadonlySet<string>;
}) {
  const [form, setForm] = useState<{ layout: TableLayout; open: boolean; round: number }>();
  const apply = (layout: TableLayout) => {
    const fit = fitLayout(
      columns.map((column) => ({
        ...column,
        sortable: Boolean(column.sortValue ?? column.semanticValue),
      })),
      layout
    );
    if (!(fit && columnsId)) {
      return false;
    }
    writeColumnOrder(columnsId, fit.order);
    choose(fit.shown);
    table.setSort(fit.sort);
    return true;
  };
  const applyNow = useEffectEvent(apply);
  useEffect(
    () =>
      columnsId
        ? showOpenTable({ apply: (next) => applyNow(next), tableId: columnsId })
        : undefined,
    [columnsId]
  );
  if (!columnsId) {
    return (
      <PortalColumnsMenu
        columns={columns.filter((column) => column.hideable)}
        onToggle={table.toggleColumn}
        visibleColumnIds={visibleColumnIds}
      />
    );
  }
  const save = () =>
    setForm((last) => ({
      layout: {
        columns: columns.map(({ id }) => id),
        hidden: columns.flatMap(({ id }) => (visibleColumnIds.has(id) ? [] : [id])),
        sort: table.sort,
      },
      open: true,
      round: (last?.round ?? 0) + 1,
    }));
  const reset = () => {
    writeColumnOrder(columnsId, []);
    choose({});
    table.setSort(null);
  };
  return (
    <>
      <PortalColumnsMenu
        columns={movableColumns(columns)}
        footer={(close) => (
          <SavedLayouts
            apply={apply}
            onApplied={close}
            onReset={reset}
            onSave={() => {
              close();
              save();
            }}
            tableId={columnsId}
          />
        )}
        onMove={(id, by) => writeColumnOrder(columnsId, moveColumn(columns, id, by))}
        onToggle={table.toggleColumn}
        visibleColumnIds={visibleColumnIds}
      />
      {form ? (
        <SaveLayoutForm
          key={form.round}
          layout={form.layout}
          onClose={() => setForm((last) => last && { ...last, open: false })}
          open={form.open}
          tableId={columnsId}
        />
      ) : null}
    </>
  );
}
