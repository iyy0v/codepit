import { useEffect } from "react";

import { useTheme } from "../hooks/useTheme";
import { readCockpitState } from "./cockpitStore";
import { COCKPIT_DEFAULT_THEME_ID } from "./cockpitThemes";

/** Once per install, a user still on the standard look gets Cockpit's theme for dark mode. */
export function useCockpitDefaultTheme() {
  const { theme, themeHalves, setThemeHalf } = useTheme();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the stored theme choice once, on first launch
  useEffect(() => {
    if (readCockpitState().defaultThemeApplied) return;
    readCockpitState().setDefaultThemeApplied();
    const onStandardLook = theme === "system" || theme === "light" || theme === "dark";
    if (onStandardLook && !themeHalves?.dark) setThemeHalf("dark", COCKPIT_DEFAULT_THEME_ID);
  }, [theme, themeHalves, setThemeHalf]);
}
