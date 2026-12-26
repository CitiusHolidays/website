import Image from "next/image";
import { CITIUS_CONNECT_LOGO_HEIGHT, CITIUS_CONNECT_LOGO_WIDTH } from "@/lib/citiusConnectLogo";
import ConnectLogo from "@/static/logos/citiusconnect.png";
import { PortalMenuLink } from "./PortalMenuLink";

/** The file has a white ground. Multiply hides it, so the parent must paint the canvas itself. */
export function PortalConnectLogo({ className, size }: { className: string; size: string }) {
  return (
    // The mark is only 25px tall in the rail; the overlay makes the target 44px without moving anything.
    <PortalMenuLink
      className={`relative flex shrink-0 items-center rounded-lg after:absolute after:inset-x-0 after:-inset-y-2.5 ${className}`}
      href="/portal"
    >
      <Image
        alt="Citius Connect"
        className={`${size} mix-blend-multiply`}
        height={CITIUS_CONNECT_LOGO_HEIGHT}
        priority
        src={ConnectLogo}
        width={CITIUS_CONNECT_LOGO_WIDTH}
      />
    </PortalMenuLink>
  );
}
