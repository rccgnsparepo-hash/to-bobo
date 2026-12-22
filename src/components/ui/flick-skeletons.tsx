import { Skeleton } from "@/components/ui/skeleton";

export function FeedSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="lg:grid lg:grid-cols-2 2xl:grid-cols-3 lg:gap-5 space-y-4 lg:space-y-0">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-3xl border border-border/60 bg-card/60 p-4 space-y-3"
        >
          <div className="flex items-center gap-3">
            <Skeleton className="w-10 h-10 rounded-full shrink-0 bg-foreground/[0.08]" />
            <div className="space-y-1.5 flex-1">
              <Skeleton className="h-3.5 w-32 rounded-md bg-foreground/[0.08]" />
              <Skeleton className="h-2.5 w-20 rounded-md bg-foreground/[0.06]" />
            </div>
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-full rounded-md bg-foreground/[0.07]" />
            <Skeleton className="h-3.5 w-4/5 rounded-md bg-foreground/[0.07]" />
          </div>
          <Skeleton className="h-44 w-full rounded-2xl bg-foreground/[0.06]" />
          <div className="flex items-center gap-6 pt-1">
            <Skeleton className="h-4 w-12 rounded-md bg-foreground/[0.06]" />
            <Skeleton className="h-4 w-12 rounded-md bg-foreground/[0.06]" />
            <Skeleton className="h-4 w-12 rounded-md bg-foreground/[0.06]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ChatListSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="divide-y divide-border/50">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3.5 px-4 py-3.5">
          <Skeleton className="w-12 h-12 rounded-full shrink-0 bg-foreground/[0.08]" />
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-4">
              <Skeleton className="h-3.5 w-28 rounded-md bg-foreground/[0.08]" />
              <Skeleton className="h-2.5 w-10 rounded-md bg-foreground/[0.06]" />
            </div>
            <Skeleton className="h-3 w-44 rounded-md bg-foreground/[0.06]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function AnonCardSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-6">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="space-y-2.5">
          <div className="rounded-[28px] overflow-hidden border border-border bg-card">
            <Skeleton className="h-16 w-full rounded-none bg-snap/25" />
            <div className="bg-background/95 p-7 space-y-2.5 flex flex-col items-center">
              <Skeleton className="h-5 w-4/5 rounded-md bg-foreground/[0.09]" />
              <Skeleton className="h-5 w-3/5 rounded-md bg-foreground/[0.09]" />
            </div>
          </div>
          <Skeleton className="h-11 w-full rounded-2xl bg-foreground/[0.07]" />
          <div className="flex items-center justify-between px-1">
            <div className="flex gap-1.5">
              <Skeleton className="h-8 w-14 rounded-full bg-foreground/[0.07]" />
              <Skeleton className="h-8 w-14 rounded-full bg-foreground/[0.07]" />
              <Skeleton className="h-8 w-14 rounded-full bg-foreground/[0.07]" />
            </div>
            <Skeleton className="h-8 w-16 rounded-full bg-foreground/[0.07]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ListRowSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="divide-y divide-border/50">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 p-3.5">
          <Skeleton className="w-10 h-10 rounded-full shrink-0 bg-foreground/[0.08]" />
          <div className="flex-1 min-w-0 space-y-1.5">
            <Skeleton className="h-3.5 w-32 rounded-md bg-foreground/[0.08]" />
            <Skeleton className="h-2.5 w-48 rounded-md bg-foreground/[0.06]" />
          </div>
          <Skeleton className="h-7 w-16 rounded-full shrink-0 bg-foreground/[0.07]" />
        </div>
      ))}
    </div>
  );
}

export function ProfilePostsSkeleton({ count = 2 }: { count?: number }) {
  return (
    <div className="space-y-4">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-3xl border border-border/60 bg-card/60 p-4 space-y-3"
        >
          <div className="flex items-center gap-3">
            <Skeleton className="w-9 h-9 rounded-full bg-foreground/[0.08]" />
            <div className="space-y-1.5">
              <Skeleton className="h-3 w-28 rounded-md bg-foreground/[0.08]" />
              <Skeleton className="h-2.5 w-16 rounded-md bg-foreground/[0.06]" />
            </div>
          </div>
          <Skeleton className="h-3.5 w-3/4 rounded-md bg-foreground/[0.07]" />
          <Skeleton className="h-40 w-full rounded-2xl bg-foreground/[0.06]" />
        </div>
      ))}
    </div>
  );
}

export function NewsDrawerSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="p-4 space-y-3">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-2xl border border-border/60 bg-secondary/40 p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-3 w-24 rounded-md bg-foreground/[0.08]" />
            <Skeleton className="h-2.5 w-12 rounded-md bg-foreground/[0.06]" />
          </div>
          <Skeleton className="h-4 w-5/6 rounded-md bg-foreground/[0.08]" />
          <Skeleton className="h-3 w-full rounded-md bg-foreground/[0.06]" />
          <Skeleton className="h-3 w-2/3 rounded-md bg-foreground/[0.06]" />
        </div>
      ))}
    </div>
  );
}

export function FullPageSkeleton() {
  return (
    <div className="min-h-[100dvh] w-full bg-background p-4 md:p-8 space-y-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-28 rounded-xl bg-foreground/[0.08]" />
          <div className="flex items-center gap-2">
            <Skeleton className="w-9 h-9 rounded-full bg-foreground/[0.08]" />
            <Skeleton className="w-9 h-9 rounded-full bg-foreground/[0.08]" />
          </div>
        </div>
        <div className="flex gap-3 overflow-hidden">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="w-16 h-16 rounded-full shrink-0 bg-foreground/[0.08]" />
          ))}
        </div>
        <FeedSkeleton count={3} />
      </div>
    </div>
  );
}
