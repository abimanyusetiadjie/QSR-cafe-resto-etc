export function CustomerMenuSkeleton() {
  return (
    <div className="min-h-dvh bg-canvas">
      {/* Desktop / Tablet Top Bar Shimmer */}
      <div className="hidden h-16 border-b border-border-subtle bg-surface px-6 sm:flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="skeleton-shimmer h-10 w-10 rounded-xl" />
          <div className="space-y-1.5">
            <div className="skeleton-shimmer h-4 w-40 rounded-md" />
            <div className="skeleton-shimmer h-3 w-28 rounded-md" />
          </div>
        </div>
        <div className="flex gap-2">
          <div className="skeleton-shimmer h-10 w-28 rounded-full" />
          <div className="skeleton-shimmer h-10 w-24 rounded-full" />
        </div>
      </div>

      <div className="mx-auto max-w-[1380px] sm:px-6 sm:py-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-8">
            {/* Hero Cover Shimmer */}
            <div className="skeleton-shimmer h-52 w-full sm:h-56 sm:rounded-[28px]" />

            {/* Overlapping Mobile Sheet */}
            <div className="relative -mt-6 rounded-t-[28px] bg-surface px-4 pt-5 pb-4 shadow-xs sm:mt-4 sm:rounded-[24px] sm:p-5">
              <div className="flex items-start gap-3.5">
                <div className="skeleton-shimmer h-14 w-14 shrink-0 rounded-2xl" />
                <div className="flex-1 space-y-2 pt-0.5">
                  <div className="skeleton-shimmer h-5 w-44 rounded-lg" />
                  <div className="skeleton-shimmer h-3.5 w-60 rounded-lg" />
                  <div className="flex gap-2 pt-1">
                    <div className="skeleton-shimmer h-6 w-20 rounded-full" />
                    <div className="skeleton-shimmer h-6 w-24 rounded-full" />
                  </div>
                </div>
              </div>
            </div>

            {/* Menu List / Grid Shimmer */}
            <div className="mt-5 grid grid-cols-1 gap-3 px-4 sm:grid-cols-2 sm:px-0">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="m3-card flex items-center justify-between gap-3 rounded-[22px] p-4">
                  <div className="flex-1 space-y-2">
                    <div className="skeleton-shimmer h-4 w-36 rounded-md" />
                    <div className="skeleton-shimmer h-3 w-44 rounded-md" />
                    <div className="skeleton-shimmer h-4 w-24 rounded-md" />
                  </div>
                  <div className="skeleton-shimmer h-24 w-24 shrink-0 rounded-[18px]" />
                </div>
              ))}
            </div>
          </div>

          {/* Desktop Supporting Cart Pane Shimmer */}
          <div className="hidden lg:block lg:col-span-4">
            <div className="m3-card h-[480px] rounded-[28px] p-5 space-y-4">
              <div className="skeleton-shimmer h-6 w-40 rounded-lg" />
              <div className="skeleton-shimmer h-24 w-full rounded-2xl" />
              <div className="skeleton-shimmer h-24 w-full rounded-2xl" />
              <div className="mt-auto skeleton-shimmer h-12 w-full rounded-2xl" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function OrderTrackerSkeleton() {
  return (
    <div className="min-h-dvh bg-canvas px-4 py-5 sm:px-6">
      <div className="mx-auto max-w-5xl">
        <div className="flex items-center justify-between py-2">
          <div className="skeleton-shimmer h-10 w-24 rounded-full" />
          <div className="skeleton-shimmer h-8 w-36 rounded-full" />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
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
          <div className="lg:col-span-5">
            <div className="m3-card h-80 rounded-[28px] p-5 space-y-3">
              <div className="skeleton-shimmer h-5 w-32 rounded-lg" />
              <div className="skeleton-shimmer h-14 w-full rounded-xl" />
              <div className="skeleton-shimmer h-14 w-full rounded-xl" />
            </div>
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
      <p className="mt-3 text-xs font-semibold text-text-secondary">
        Memuat tampilan...
      </p>
    </div>
  );
}
