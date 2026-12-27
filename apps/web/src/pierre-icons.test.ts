import { assert, describe, it } from "vite-plus/test";

import { CODEPIT_PIERRE_ICONS } from "./pierre-icons";

describe("Pierre file icons", () => {
  it("ships every custom icon referenced by the extended resolver", () => {
    const customIconNames = new Set(
      [
        ...Object.values(CODEPIT_PIERRE_ICONS.byFileName),
        ...Object.values(CODEPIT_PIERRE_ICONS.byFileExtension),
      ].filter((name) => name.startsWith("codepit-")),
    );
    for (const iconName of customIconNames) {
      assert.include(CODEPIT_PIERRE_ICONS.spriteSheet, `id="${iconName}"`);
    }
  });
});
