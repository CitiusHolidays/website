import { normalizeSentryDsn, resolveSentryEnvironment } from "./policy.mjs";

/**
 * Build-time Sentry decisions for next.config.mjs.
 *
 * - No valid DSN: the Next config is not wrapped at all, so the build has no Sentry plugin,
 *   no injected values, no tunnel rewrite, and no source-map handling.
 * - A DSN without all three of SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT: wrapped, but
 *   source maps are neither generated for upload nor uploaded, and no release is created.
 * - A DSN with all three: client source maps are generated, uploaded privately, then deleted
 *   from the build output so they are never served.
 *
 * @param {Record<string, string | undefined>} env
 */
export function resolveSentryBuildPlan(env) {
  const browserDsn = normalizeSentryDsn(env.NEXT_PUBLIC_SENTRY_DSN);
  const serverDsn = normalizeSentryDsn(env.SENTRY_DSN);
  const invalid = [
    ["NEXT_PUBLIC_SENTRY_DSN", env.NEXT_PUBLIC_SENTRY_DSN, browserDsn],
    ["SENTRY_DSN", env.SENTRY_DSN, serverDsn],
  ]
    .filter(([, raw, parsed]) => raw?.trim() && !parsed)
    .map(([name]) => name);
  const authToken = env.SENTRY_AUTH_TOKEN?.trim();
  const org = env.SENTRY_ORG?.trim();
  const project = env.SENTRY_PROJECT?.trim();
  return {
    // Always a string so Next inlines it: without a valid DSN the browser bundle sees "" and
    // the bundler drops every Sentry import behind it.
    browserDsn: browserDsn ?? "",
    enabled: Boolean(browserDsn || serverDsn),
    environment: resolveSentryEnvironment(env.VERCEL_ENV),
    invalidDsnKeys: invalid,
    sourceMapUpload: authToken && org && project ? { authToken, org, project } : null,
  };
}

/**
 * Options for withSentryConfig from @sentry/nextjs/config. Only called when the plan is enabled.
 *
 * @param {ReturnType<typeof resolveSentryBuildPlan>} plan
 * @param {string} release exact Git revision of this build
 */
export function sentryBuildOptions(plan, release) {
  const upload = plan.sourceMapUpload;
  return {
    authToken: upload?.authToken,
    // Cron monitoring would send check-ins for vercel.json crons; only errors are in scope.
    automaticVercelMonitors: false,
    bundleSizeOptimizations: {
      excludeDebugStatements: true,
      excludeReplayIframe: true,
      excludeReplayShadowDom: true,
      excludeReplayWorker: true,
      excludeTracing: true,
    },
    org: upload?.org,
    project: upload?.project,
    // Releases are created only together with a private source-map upload.
    release: { create: Boolean(upload), finalize: Boolean(upload), name: release },
    silent: true,
    sourcemaps: upload
      ? { deleteSourcemapsAfterUpload: true }
      : { deleteSourcemapsAfterUpload: false, disable: true },
    suppressOnRouterTransitionStartWarning: true,
    // The Sentry bundler plugin otherwise reports its own usage to Sentry during the build.
    telemetry: false,
    // The tunnel is the checked-in src/app/monitoring route, which strips client identity.
    // `false` also stops the SDK writing a route file and a catch-all rewrite on Vercel.
    tunnelRoute: false,
    widenClientFileUpload: false,
  };
}
