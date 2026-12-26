"use client";

import { useId } from "react";

/**
 * One group of fields: heading, one line of help, then the fields. A hairline parts it from the
 * group above. `readOnly` is for a group of fixed values, which sits closer together.
 */
export function EntityModalFieldSection({
  children,
  columns = 2,
  description,
  readOnly = false,
  title,
}) {
  const helpId = useId();
  return (
    <div className="col-span-full mt-2 border-brand-border border-t pt-6 first:mt-0 first:border-t-0 first:pt-0">
      <fieldset aria-describedby={description ? helpId : undefined} className="min-w-0">
        <legend className="font-heading font-semibold text-base text-brand-dark">{title}</legend>
        {description ? (
          <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted" id={helpId}>
            {description}
          </p>
        ) : null}
        <div
          className={`mt-4 grid gap-4 ${readOnly ? "portal-form-facts" : ""} ${columns === 1 ? "grid-cols-1" : "md:grid-cols-2"}`}
        >
          {children}
        </div>
      </fieldset>
    </div>
  );
}
