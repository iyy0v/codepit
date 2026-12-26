import { useRouter } from "@tanstack/react-router";
import { CheckIcon } from "lucide-react";
import { useMessages } from "gt-react";

import {
  APPEARANCE_OPTIONS,
  notifyThemeSaveFailure,
  useThemeCards,
} from "../../components/CommandPaletteThemeItems";
import { useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { getThemeDefinition } from "../../themePalette";

type ThemeCardData = ReturnType<typeof useThemeCards>[number];

function ThemeCard(props: {
  readonly card: ThemeCardData;
  readonly resolvedTheme: "light" | "dark";
  readonly active: boolean;
  readonly onPick: () => void;
}) {
  const { card, active } = props;
  const preview =
    card.previews.find((candidate) => candidate.mode === props.resolvedTheme) ?? card.previews[0];
  if (!preview) return null;
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "group/theme flex cursor-pointer flex-col overflow-hidden rounded-lg border text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        active
          ? "border-primary ring-1 ring-primary ring-inset"
          : "border-border hover:border-muted-foreground/40",
      )}
      onClick={props.onPick}
    >
      <span
        className="relative flex h-14 w-full"
        style={{ backgroundColor: preview.colors.canvas }}
        aria-hidden
      >
        <span className="h-full w-1/4" style={{ backgroundColor: preview.colors.sidebar }} />
        <span className="flex flex-1 flex-col justify-end gap-1 p-2">
          <span
            className="h-2 w-3/5 self-end rounded-full"
            style={{ backgroundColor: preview.colors.messageSurface }}
          />
          <span className="flex items-center gap-1">
            <span
              className="h-2 flex-1 rounded-full"
              style={{ backgroundColor: preview.colors.surface }}
            />
            <span
              className="size-2.5 rounded-full"
              style={{ backgroundColor: preview.colors.accent }}
            />
            <span
              className="size-2.5 rounded-full"
              style={{ backgroundColor: preview.colors.messageAction }}
            />
          </span>
        </span>
      </span>
      <span className="flex h-8 items-center gap-1 px-2 text-xs">
        <span className="min-w-0 flex-1 truncate">{card.label}</span>
        {active ? <CheckIcon className="size-3.5 shrink-0 text-primary" /> : null}
      </span>
    </button>
  );
}

/** Every theme as a clickable swatch card, and the light/dark/system switch. */
export function ThemesTool() {
  const router = useRouter();
  const messages = useMessages();
  const {
    theme,
    themeHalves,
    resolvedTheme,
    appearanceMode,
    setAppearanceMode,
    setTheme,
    setThemeHalf,
  } = useTheme();
  const cards = useThemeCards();
  const activeId = themeHalves?.[resolvedTheme] ?? getThemeDefinition(theme)?.id ?? null;
  const modesOf = (card: ThemeCardData) => card.previews.map((preview) => preview.mode);
  const sections = [
    {
      label: "Dark",
      cards: cards.filter((card) => modesOf(card).join() === "dark"),
    },
    {
      label: "Light",
      cards: cards.filter((card) => modesOf(card).join() === "light"),
    },
    {
      label: "Light and dark",
      cards: cards.filter((card) => card.previews.length > 1),
    },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
      <div
        className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
        role="radiogroup"
        aria-label="Appearance"
      >
        {APPEARANCE_OPTIONS.map(({ mode, label, icon: Icon }) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={appearanceMode === mode}
            className={cn(
              "flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md text-xs",
              appearanceMode === mode
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => {
              if (!setAppearanceMode(mode)) notifyThemeSaveFailure(messages);
            }}
          >
            <Icon className="size-3.5" />
            {messages(label)}
          </button>
        ))}
      </div>

      {sections.map((section) =>
        section.cards.length === 0 ? null : (
          <section key={section.label} className="flex flex-col gap-2">
            <h3 className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">
              {section.label} · {section.cards.length}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {section.cards.map((card) => {
                const onlyMode = card.previews.length === 1 ? card.previews[0]!.mode : null;
                return (
                  <ThemeCard
                    key={card.id ?? "standard"}
                    card={card}
                    resolvedTheme={resolvedTheme}
                    active={activeId === card.id}
                    onPick={() => {
                      const saved =
                        onlyMode !== null && card.id !== null
                          ? setThemeHalf(onlyMode, card.id)
                          : setTheme(card.id ?? appearanceMode);
                      // A light-only theme picked while the app is dark would not show at all.
                      if (saved && onlyMode !== null && onlyMode !== resolvedTheme) {
                        setAppearanceMode(onlyMode);
                      }
                      if (!saved) notifyThemeSaveFailure(messages);
                    }}
                  />
                );
              })}
            </div>
          </section>
        ),
      )}

      <button
        type="button"
        className="cursor-pointer self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        onClick={() => void router.navigate({ to: "/settings/appearance" })}
      >
        Edit or import themes in Settings
      </button>
    </div>
  );
}
