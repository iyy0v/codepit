import { cn } from "../lib/utils";

/** Codepit's mark: a white rocket on a violet tile, from public/cockpit-logo.svg. */
export function CockpitLogo({ className }: { readonly className?: string }) {
  return <img src="/cockpit-logo.svg" alt="" className={cn("shrink-0", className)} />;
}

/** Logo and name for the sidebar header. */
export function CockpitBrandMark() {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-sm font-semibold tracking-tight">
      <CockpitLogo className="size-5" />
      <span className="truncate bg-linear-to-r from-(--cockpit-brand-from) to-(--cockpit-brand-to) bg-clip-text text-transparent">
        Cockpit
      </span>
    </span>
  );
}
