import { createLucideIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { PUBLIC_DOODLE_LAYER } from "@/components/ui/publicFrame";
import { getPublicOffices } from "@/data/publicContacts";

import Logo from "@/static/logos/logo.webp";
import IATA from "@/static/partners/iata.webp";
import IncredibleIndia from "@/static/partners/incredibleindiafooter.webp";
import { SACRED_PASSPORT_LINK } from "./sacredPassportLink";

const brandFill = { fill: "currentColor", stroke: "none" };

const XIcon = createLucideIcon("X", [
  [
    "path",
    {
      d: "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z",
      key: "x-brand-path",
      ...brandFill,
    },
  ],
]);

/** Lucide dropped brand icons; keep glyphs in-repo (same pattern as X). */
const FacebookIcon = createLucideIcon("FacebookBrand", [
  [
    "path",
    {
      d: "M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z",
      key: "fb",
      ...brandFill,
    },
  ],
]);

const InstagramIcon = createLucideIcon("InstagramBrand", [
  [
    "path",
    {
      d: "M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z",
      key: "ig",
      ...brandFill,
    },
  ],
]);

const LinkedinIcon = createLucideIcon("LinkedinBrand", [
  [
    "path",
    {
      d: "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z",
      key: "li",
      ...brandFill,
    },
  ],
]);

const offices = getPublicOffices("footer");

const quickLinks = [
  { href: "/", label: "Home" },
  { href: "/about", label: "About Us" },
  { href: "/services", label: "Services" },
  { href: "/mice", label: "MICE" },
  { href: "/pilgrimage", label: "Spiritual Trails" },
  SACRED_PASSPORT_LINK,
  { href: "/gallery", label: "Gallery" },
  { href: "/blog", label: "Blog" },
  { href: "/contact", label: "Contact" },
  { href: "/policies", label: "Legal & Policies" },
];

// biome-ignore lint/suspicious/useAwait: Next.js requires cached components to be async.
export default async function Footer() {
  "use cache";

  const currentYear = new Date().getFullYear();
  return (
    <footer className="relative isolate overflow-hidden bg-brand-dark text-brand-light">
      {/* The doodles are drawn at low alpha; two plain layers make the lines read on the dark
          ground, where a multiply blend would darken them into it. */}
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10`} />
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10`} />
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-12 px-4 py-16 sm:grid-cols-2 sm:px-6 md:grid-cols-4 lg:px-8">
        <div>
          <Image alt="Citius Logo" className="mb-2 h-auto" height={48} src={Logo} width={140} />
          <p className="text-citius-orange text-sm">We Inspire to Travel</p>
          <div className="mx-auto mt-4 flex flex-col">
            <div className="px-8">
              <Image alt="IATA Logo" className="h-auto" height={60} src={IATA} width={60} />
            </div>
            <div className="px-3">
              <Image
                alt="Incredible India Logo"
                className="h-auto"
                height={100}
                src={IncredibleIndia}
                width={100}
              />
            </div>
          </div>
        </div>

        <div>
          <h3 className="mb-4 font-semibold text-lg">Our Offices</h3>
          <ul className="space-y-4 text-sm">
            {offices.map((office) => (
              <li key={office.city}>
                <p className="font-medium text-brand-light">{office.city}</p>
                <p className="whitespace-pre-line text-brand-muted-on-dark">
                  {office.address.footer}
                </p>
                <a className="block text-brand-muted-on-dark" href={`tel:${office.dialPhone}`}>
                  {office.displayPhone}
                </a>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3 className="mb-4 font-semibold text-lg">Quick Links</h3>
          <ul className="space-y-2 text-sm">
            {quickLinks.map((link) => (
              <li key={link.href}>
                <Link
                  className="inline-block transition-[translate,color] duration-200 fine-hover:hover:translate-x-1 hover:text-brand-light"
                  href={link.href}
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3 className="mb-2 font-semibold text-lg">Follow Us</h3>
          <div className="flex flex-wrap gap-4">
            <div className="transition-transform duration-200 fine-hover:hover:-translate-y-0.5">
              <Link
                aria-label="Instagram"
                className="text-brand-muted-on-dark transition-colors hover:text-white"
                href="https://www.instagram.com/citius_holidays/?hl=en"
              >
                <InstagramIcon className="size-6" />
              </Link>
            </div>
            <div className="transition-transform duration-200 fine-hover:hover:-translate-y-0.5">
              <Link
                aria-label="Twitter"
                className="text-brand-muted-on-dark transition-colors hover:text-white"
                href="https://x.com/citiusholidays"
              >
                <XIcon className="size-6" />
              </Link>
            </div>
            <div className="transition-transform duration-200 fine-hover:hover:-translate-y-0.5">
              <Link
                aria-label="Facebook"
                className="text-brand-muted-on-dark transition-colors hover:text-white"
                href="https://www.facebook.com/citiusholidays"
              >
                <FacebookIcon className="size-6" />
              </Link>
            </div>
            <div className="transition-transform duration-200 fine-hover:hover:-translate-y-0.5">
              <Link
                aria-label="LinkedIn"
                className="text-brand-muted-on-dark transition-colors hover:text-white"
                href="https://linkedin.com/company/citius-holidays"
              >
                <LinkedinIcon className="size-6" />
              </Link>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-brand-dark/20 py-4">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between px-4 text-brand-muted-on-dark text-sm sm:flex-row">
          <p>© {currentYear} Citius. All Rights Reserved.</p>
          <div className="mt-2 flex flex-wrap justify-center gap-4 sm:mt-0 sm:gap-6">
            <Link
              className="transition-colors hover:text-citius-orange"
              href="/policies?view=terms"
              target="_blank"
            >
              Terms & Conditions
            </Link>
            <Link
              className="transition-colors hover:text-citius-orange"
              href="/policies?view=billing"
              target="_blank"
            >
              Billing Policy
            </Link>
            <Link
              className="transition-colors hover:text-citius-orange"
              href="/policies?view=privacy"
              target="_blank"
            >
              Privacy Policy
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
