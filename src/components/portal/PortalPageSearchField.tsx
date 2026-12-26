"use client";

import type { ChangeEvent, ComponentProps, KeyboardEvent } from "react";
import { useSyncExternalStore } from "react";
import { PortalSearchField } from "@/components/portal/PortalSearchField";
import type { PortalSearchInput } from "@/lib/portal/searchInput";

/** Handlers and value that connect any text field to the workspace search. */
function usePortalSearchInputProps(searchInput: PortalSearchInput) {
  const value = useSyncExternalStore(
    searchInput.subscribe,
    searchInput.getText,
    searchInput.getText
  );
  return {
    onBlur: searchInput.commitNow,
    onChange: (event: ChangeEvent<HTMLInputElement>) => searchInput.type(event.target.value),
    onCompositionEnd: () => searchInput.setComposing(false),
    onCompositionStart: () => searchInput.setComposing(true),
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      // Enter that confirms an IME candidate is not a request to search.
      if (event.key === "Enter" && !event.nativeEvent.isComposing) {
        searchInput.commitNow();
      }
    },
    value,
  };
}

/** The search box for the current page: shows text at once, commits it after a pause. */
export function PortalPageSearchField({
  searchInput,
  ...fieldProps
}: Pick<
  ComponentProps<typeof PortalSearchField>,
  "className" | "id" | "label" | "placeholder" | "wrapperClassName"
> & { searchInput: PortalSearchInput }) {
  return <PortalSearchField {...fieldProps} {...usePortalSearchInputProps(searchInput)} />;
}
