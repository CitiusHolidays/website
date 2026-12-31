"use client";

import { Download } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/application-button";

const FILE_NAME = /filename="([^"]+)"/;
const PROBLEM = "The Arrival Pack could not be downloaded. Please try again.";

async function saveArrivalPack(tripKey) {
  const response = await fetch(`/api/account/trips/${tripKey}/arrival-pack`, { cache: "no-store" });
  if (!response.ok) {
    return response.status === 404
      ? "There is no Arrival Pack for this trip in your account any more."
      : PROBLEM;
  }
  const address = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = address;
  link.download =
    FILE_NAME.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "arrival-pack.html";
  link.click();
  // Safari still reads the address for a moment after the click.
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
  return "";
}

/** Fetched by a button and not a plain link, so a refusal is said here and never saved as a file. */
export function ArrivalPackButton({ tripKey }) {
  const [isLoading, startLoading] = useTransition();
  const [problem, setProblem] = useState("");
  const [isSaved, setIsSaved] = useState(false);
  const handleClick = () => {
    setProblem("");
    setIsSaved(false);
    startLoading(async () => {
      const failure = await saveArrivalPack(tripKey).catch(() => PROBLEM);
      setProblem(failure);
      setIsSaved(!failure);
    });
  };
  return (
    <div>
      <Button
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--account-night)] px-5 font-semibold text-[var(--account-night)] text-sm transition-colors hover:bg-[var(--account-night)] hover:text-white"
        loading={isLoading}
        onClick={handleClick}
        surface="account"
        type="button"
      >
        <Download aria-hidden="true" size={16} />
        Download Arrival Pack
      </Button>
      {problem ? (
        <p className="mt-2 text-[#9b3d32] text-sm" role="alert">
          {problem}
        </p>
      ) : (
        <p className="mt-2 text-[var(--account-muted)] text-sm" role="status">
          {isSaved
            ? "Saved. It opens without internet, and you can print it."
            : "One file with your plan, for reading without internet or printing."}
        </p>
      )}
    </div>
  );
}
