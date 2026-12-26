export function NotificationsLoading() {
  return (
    <div aria-label="Loading notifications" className="space-y-5 px-5 py-6" role="status">
      {[1, 2, 3].map((row) => (
        <div aria-hidden className="space-y-2 motion-safe:animate-pulse" key={row}>
          <div className="h-4 w-3/4 rounded bg-brand-border" />
          <div className="h-3 w-full rounded bg-brand-light" />
          <div className="h-3 w-1/2 rounded bg-brand-light" />
        </div>
      ))}
      <span className="sr-only">Loading notifications</span>
    </div>
  );
}
