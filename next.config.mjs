import { execFileSync } from "node:child_process";
import { yearsInBusiness } from "./src/data/yearsInBusiness.mjs";
import {
  buildContentSecurityPolicy,
  CONTENT_SECURITY_POLICY_REPORT_ONLY_HEADER,
  CSP_REPORTING_ENDPOINTS,
} from "./src/lib/security/contentSecurityPolicy.mjs";

const EXACT_REVISION_PATTERN = /^[a-f0-9]{40}$/;
const REACT_INSPECTION_MODULE = "./src/lib/dev/react-inspection-client.ts";

export function resolveBuildRevision(env = process.env) {
  const configured = env.CITIUS_BUILD_REVISION?.trim() || env.VERCEL_GIT_COMMIT_SHA?.trim();
  const revision =
    configured || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (!EXACT_REVISION_PATTERN.test(revision)) {
    throw new Error("Next build requires an exact 40-character Git revision");
  }
  return revision;
}

export function resolveReactInspectionModules(env = process.env) {
  return env.NODE_ENV === "development" && env.CITIUS_REACT_INSPECTION === "1"
    ? [REACT_INSPECTION_MODULE]
    : [];
}

/**
 * `bun run test:e2e:signed-in` sets CITIUS_TEST_BUILD_DIR for its own build: a folder apart from
 * `.next`, so a dev server beside it keeps working, and no second type check, because the required
 * type gates check the same files. A build that people visit never takes this path.
 */
export function resolveTestBuildConfig(env = process.env) {
  const distDir = env.CITIUS_TEST_BUILD_DIR;
  if (!distDir) {
    return {};
  }
  if (env.VERCEL_ENV) {
    throw new Error("CITIUS_TEST_BUILD_DIR is for local and CI tests, never for a Vercel build");
  }
  // Next writes its output folder into the tsconfig it reads, so the test build reads its own.
  const tsconfigPath = `${distDir}/../tsconfig.json`;
  return { distDir, typescript: { ignoreBuildErrors: true, tsconfigPath } };
}

/** That build also starts no more workers than its run may, or Next starts one for each core. */
export function resolveTestBuildWorkers(env = process.env) {
  const cpus = env.CITIUS_TEST_BUILD_DIR ? Number(env.CITIUS_TEST_BUILD_WORKERS) : 0;
  return cpus > 0 ? { cpus } : {};
}

/** @type {import('next').NextConfig} */
// biome-ignore assist/source/useSortedKeys: Cache Components and Partial Prefetching stay adjacent for adoption review.
const nextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  env: {
    NEXT_PUBLIC_CITIUS_YEARS_IN_BUSINESS: String(yearsInBusiness()),
    NEXT_PUBLIC_CONVEX_SITE_URL: process.env.NEXT_PUBLIC_CONVEX_SITE_URL,
    NEXT_PUBLIC_CONVEX_URL: process.env.NEXT_PUBLIC_CONVEX_URL,
  },
  experimental: {
    // Upgrades are the owner's call: keep `next dev` from adding upgrade instructions to AGENTS.md.
    agentUpgrade: false,
    optimizePackageImports: ["lucide-react"],
    ...resolveTestBuildWorkers(),
  },
  generateBuildId: async () => resolveBuildRevision(),

  // Security headers
  async headers() {
    return [
      {
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
        source: "/photo-booth/vendor/:path*",
      },
      {
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
        source: "/images/event-photo-booth/:path*",
      },
      {
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
        // Emails already sent keep these addresses, so a changed picture gets a new file name. Each file
        // is named, so that no host can keep the answer to a missing picture for a year.
        source:
          "/images/email/:picture(citius-logo-v1\\.jpg|citius-logo-on-blue-v1\\.png|planes-and-passport-v1\\.png)",
      },
      // Authenticated and session-aware routes must never be stored by a CDN
      // or replayed across users. Keep this explicit even when Cache Components
      // is enabled; request-time rendering and response caching are separate
      // controls at the hosting edge.
      {
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
          {
            key: "Vary",
            value: "Cookie",
          },
        ],
        source: "/portal/:path*",
      },
      {
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
          {
            key: "Vary",
            value: "Cookie",
          },
        ],
        source: "/account/:path*",
      },
      {
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
          {
            key: "Vary",
            value: "Cookie",
          },
        ],
        source: "/auth/:path*",
      },
      {
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, max-age=0, must-revalidate",
          },
          {
            key: "Vary",
            value: "Cookie",
          },
        ],
        source: "/api/auth/:path*",
      },
      {
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
        source: "/gallery/:path*",
      },
      {
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
        source: "/noise.svg",
      },
      {
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
        source: "/hero.mp4",
      },
      {
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
        source: "/hero-sm.mp4",
      },
      {
        headers: [
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          // Report-only: browsers report would-be violations and block nothing. The policy
          // module explains every source and how to switch this to an enforcing policy.
          {
            key: CONTENT_SECURITY_POLICY_REPORT_ONLY_HEADER,
            value: buildContentSecurityPolicy({
              convexSiteUrl: process.env.NEXT_PUBLIC_CONVEX_SITE_URL,
              convexUrl: process.env.NEXT_PUBLIC_CONVEX_URL,
              development: process.env.NODE_ENV === "development",
            }),
          },
          {
            key: "Reporting-Endpoints",
            value: CSP_REPORTING_ENDPOINTS,
          },
        ],
        source: "/(.*)",
      },
      // Staff Workspace only: office check-in may ask for location, from this
      // origin, when someone presses Clock in or Clock out. The portal
      // navigates client-side, so the policy of whichever /portal document
      // loaded first governs the check-in view; every /portal document
      // (including /portal itself, matched by :path*) carries the same
      // allowance. Must stay after "/(.*)" so it overrides that rule. Camera
      // and microphone stay blocked; the public site keeps geolocation=().
      {
        headers: [
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(self)",
          },
        ],
        source: "/portal/:path*",
      },
      {
        headers: [
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
        ],
        source: "/api/(.*)",
      },
    ];
  },
  instrumentationClientInject: resolveReactInspectionModules(),
  images: {
    // Omitted `quality` is handled as 75 internally, then snapped to the nearest
    // value below — excluding 75 makes the effective default ~85 site-wide.
    qualities: [85, 90, 95, 100],
    remotePatterns: [
      {
        // Public staff-uploaded scene artwork only; participant photos remain browser blobs.
        hostname: "*.convex.cloud",
        pathname: "/api/storage/**",
        protocol: "https",
        search: "",
      },
      {
        hostname: "cdn.sanity.io",
        protocol: "https",
      },
      {
        hostname: "lh3.googleusercontent.com",
        pathname: "/**",
        protocol: "https",
      },
    ],
  },
  reactCompiler: true,
  ...resolveTestBuildConfig(),
};

export default nextConfig;
