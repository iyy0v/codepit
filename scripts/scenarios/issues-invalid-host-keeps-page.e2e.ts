import { expect } from "e2e";

import { test, WEB } from "./codepit.ts";

test(
  "An invalid host filter keeps the Issues page open",
  WEB,
  async ({ codepit, app, browser }) => {
    await codepit.project("demo");
    await codepit.open("/issues?host=true");

    await app.screenshot("issues-invalid-host");
    await expect(browser.locator("h1")).toHaveText("Issues");
  },
);
