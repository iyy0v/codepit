import { useEffect } from "react";

import { useTheme } from "../hooks/useTheme";
import { readCodepitState } from "./codepitStore";
import { CODEPIT_DEFAULT_THEME_ID } from "./codepitThemes";

/** Once per install, a user still on the standard look gets Codepit's theme for dark mode. */
export function useCodepitDefaultTheme() {
  const { theme, themeHalves, setThemeHalf } = useTheme();
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- writes the stored theme choice once, on first launch
  useEffect(() => {
    if (readCodepitState().defaultThemeApplied) return;
    readCodepitState().setDefaultThemeApplied();
    const onStandardLook = theme === "system" || theme === "light" || theme === "dark";
    if (onStandardLook && !themeHalves?.dark) setThemeHalf("dark", CODEPIT_DEFAULT_THEME_ID);
  }, [theme, themeHalves, setThemeHalf]);
}
