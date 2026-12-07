export default function CustomerMenuLoading() {
  return (
    <div className="min-h-dvh bg-canvas text-text-primary">
      {/* Header Skeleton */}
      <div className="border-b border-border-subtle bg-surface px-4 pt-3 pb-4">
        <div className="mx-auto max-w-2xl space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="h-7 w-28 animate-pulse rounded-full bg-border-subtle/70" />
            <div className="h-9 w-24 animate-pulse rounded-full bg-border-subtle/70" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="flex-1 space-y-2">
              <div className="h-6 w-3/4 animate-pulse rounded-lg bg-border-subtle/80" />
              <div className="h-4 w-1/2 animate-pulse rounded-lg bg-border-subtle/60" />
            </div>
            <div className="h-14 w-14 animate-pulse rounded-2xl bg-border-subtle/70" />
          </div>
        </div>
      </div>

      {/* Sticky Tabs Skeleton */}
      <div className="border-b border-border-subtle bg-surface px-4 py-2.5">
        <div className="mx-auto flex max-w-2xl items-center gap-2">
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-border-subtle/70" />
          <div className="h-10 w-28 animate-pulse rounded-full bg-border-subtle/80" />
          <div className="h-10 w-24 animate-pulse rounded-full bg-border-subtle/60" />
          <div className="h-10 w-28 animate-pulse rounded-full bg-border-subtle/60" />
        </div>
      </div>

      {/* Menu Cards Skeleton */}
      <div className="mx-auto max-w-2xl space-y-4 px-4 py-5">
        <div className="h-5 w-40 animate-pulse rounded-lg bg-border-subtle/80" />
        {[1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="flex items-start justify-between gap-3.5 rounded-2xl border border-border-subtle bg-surface p-3.5"
          >
            <div className="flex-1 space-y-2.5">
              <div className="h-4 w-2/3 animate-pulse rounded-md bg-border-subtle/80" />
              <div className="h-3 w-full animate-pulse rounded-md bg-border-subtle/60" />
              <div className="h-3 w-4/5 animate-pulse rounded-md bg-border-subtle/50" />
              <div className="pt-2">
                <div className="h-4 w-24 animate-pulse rounded-md bg-border-subtle/80" />
              </div>
            </div>
            <div className="h-[104px] w-[104px] shrink-0 animate-pulse rounded-2xl bg-border-subtle/70" />
          </div>
        ))}
      </div>
    </div>
  );
}
