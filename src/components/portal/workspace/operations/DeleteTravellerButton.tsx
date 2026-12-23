import { Trash2 } from "lucide-react";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/application-button";

/** For the lists that show a traveller's room or passport: the label names what Delete takes. */
export function DeleteTravellerButton({
  className = "portal-danger-btn",
  fullName,
  ...buttonProps
}: Omit<ComponentProps<typeof Button>, "children"> & { fullName: string }) {
  return (
    <Button
      {...buttonProps}
      aria-label={`Delete traveller ${fullName}`}
      className={className}
      type="button"
    >
      <Trash2 aria-hidden="true" size={13} />
      Delete traveller
    </Button>
  );
}
