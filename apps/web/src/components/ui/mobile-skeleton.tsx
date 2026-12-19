export function CustomerMenuSkeleton() {
  return (
    <div className="android-app-backdrop">
      <div className="android-app-shell pb-24">
        {/* Hero Cover Shimmer */}
        <div className="skeleton-shimmer h-52 w-full" />

        {/* Overlapping Sheet */}
        <div className="relative -mt-6 rounded-t-[28px] bg-surface px-4 pt-5 pb-4 shadow-xs">
          <div className="flex items-start gap-3.5">
            <div className="skeleton-shimmer h-14 w-14 shrink-0 rounded-2xl" />
            <div className="flex-1 space-y-2 pt-0.5">
              <div className="skeleton-shimmer h-5 w-44 rounded-lg" />
              <div className="skeleton-shimmer h-3.5 w-56 rounded-lg" />
              <div className="flex gap-2 pt-1">
                <div className="skeleton-shimmer h-6 w-20 rounded-full" />
                <div className="skeleton-shimmer h-6 w-24 rounded-full" />
              </div>
            </div>
          </div>

          {/* Category Pills Shimmer */}
          <div className="mt-5 flex gap-2 overflow-hidden">
            <div className="skeleton-shimmer h-9 w-24 shrink-0 rounded-full" />
            <div className="skeleton-shimmer h-9 w-28 shrink-0 rounded-full" />
            <div className="skeleton-shimmer h-9 w-24 shrink-0 rounded-full" />
            <div className="skeleton-shimmer h-9 w-20 shrink-0 rounded-full" />
          </div>
        </div>

        {/* Featured Carousel Shimmer */}
        <div className="mt-4 space-y-3 px-4">
          <div className="skeleton-shimmer h-4 w-36 rounded-lg" />
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2].map((i) => (
              <div key={i} className="m3-card w-38 shrink-0 overflow-hidden rounded-[22px]">
                <div className="skeleton-shimmer h-28 w-full" />
                <div className="space-y-2 p-3">
                  <div className="skeleton-shimmer h-3.5 w-28 rounded" />
                  <div className="skeleton-shimmer h-4 w-20 rounded" />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Menu List Shimmer */}
        <div className="mt-6 space-y-3 px-4">
          <div className="skeleton-shimmer h-4 w-32 rounded-lg" />
          <div className="m3-card divide-y divide-border-subtle/70 overflow-hidden rounded-[24px]">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-3 p-4">
                <div className="flex-1 space-y-2">
                  <div className="skeleton-shimmer h-4 w-40 rounded-md" />
                  <div className="skeleton-shimmer h-3 w-48 rounded-md" />
                  <div className="skeleton-shimmer h-4 w-24 rounded-md" />
                </div>
                <div className="skeleton-shimmer h-24 w-24 shrink-0 rounded-[18px]" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function OrderTrackerSkeleton() {
  return (
    <div className="android-app-backdrop">
      <div className="android-app-shell px-4 pt-4 pb-20">
        <div className="flex items-center justify-between py-2">
          <div className="skeleton-shimmer h-10 w-24 rounded-full" />
          <div className="skeleton-shimmer h-8 w-32 rounded-full" />
        </div>
        <div className="mt-4 space-y-4">
          <div className="m3-card rounded-[24px] p-5">
            <div className="grid grid-cols-4 gap-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex flex-col items-center gap-2">
                  <div className="skeleton-shimmer h-10 w-10 rounded-full" />
                  <div className="skeleton-shimmer h-3 w-12 rounded" />
                </div>
              ))}
            </div>
          </div>
          <div className="m3-card rounded-[28px] p-6">
            <div className="mx-auto skeleton-shimmer h-6 w-48 rounded-lg" />
            <div className="mx-auto mt-5 skeleton-shimmer h-56 w-56 rounded-3xl" />
            <div className="mt-5 skeleton-shimmer h-12 w-full rounded-2xl" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function AppRouteFallback() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-6 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-primary text-white shadow-md">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
      </div>
      <p className="mt-3 text-xs font-semibold text-text-secondary">Memuat tampilan...</p>
    </div>
  );
}
