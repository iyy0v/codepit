import { cn } from "../lib/utils";

/** Codepit's mark: a white rocket on a violet tile, from public/codepit-logo.svg. */
export function CodepitLogo({ className }: { readonly className?: string }) {
  return <img src="/codepit-logo.svg" alt="" className={cn("shrink-0", className)} />;
}

/** Logo and name for the sidebar header. */
export function CodepitBrandMark() {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-sm font-semibold tracking-tight">
      <CodepitLogo className="size-5" />
      <span className="truncate bg-linear-to-r from-(--codepit-brand-from) to-(--codepit-brand-to) bg-clip-text text-transparent">
        Codepit
      </span>
    </span>
  );
}
