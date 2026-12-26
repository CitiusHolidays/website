import Link from "next/link";
import type { ReactNode } from "react";

/** A link inside a sentence to the page where something is put right. */
export function WayLink({ children, href }: { children: ReactNode; href: string }) {
  return (
    <Link className="font-medium text-citius-blue hover:underline" href={href} prefetch={false}>
      {children}
    </Link>
  );
}
