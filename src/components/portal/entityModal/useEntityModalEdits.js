"use client";

import { useState } from "react";
import { isRuntimeObject } from "../../../lib/runtimeValues";

function comparableValue(value) {
  if (Array.isArray(value) && value.length === 0) {
    return "";
  }
  return isRuntimeObject(value) ? JSON.stringify(value) : String(value ?? "");
}

/**
 * Remembers what each field held before a person changed it. Prefilled values and values linked
 * by the workspace are not edits, and changing a field back again leaves the form clean. A name
 * that starts with "_" is the form's own note and no field.
 */
export function useEntityModalEdits({ form, modal, patchForm, updateForm }) {
  const record = `${modal ?? ""}:${form.entityId ?? ""}`;
  const [startingValues, setStartingValues] = useState({});
  const [trackedRecord, setTrackedRecord] = useState(record);
  if (trackedRecord !== record) {
    setTrackedRecord(record);
    setStartingValues({});
  }

  const rememberStartingValues = (fields) =>
    setStartingValues((current) => ({
      ...Object.fromEntries(fields.map((field) => [field, comparableValue(form[field])])),
      ...current,
    }));

  return {
    edited: Object.entries(startingValues).some(
      ([field, startingValue]) => comparableValue(form[field]) !== startingValue
    ),
    patchForm: (patch) => {
      rememberStartingValues(Object.keys(patch).filter((field) => !field.startsWith("_")));
      patchForm(patch);
    },
    updateForm: (field, value) => {
      rememberStartingValues([field]);
      updateForm(field, value);
    },
  };
}
