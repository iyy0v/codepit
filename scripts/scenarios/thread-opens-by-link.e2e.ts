import { expect } from "e2e";

import { test, WEB } from "./codepit.ts";

test(
  "A seeded thread opens by its link and shows its history",
  WEB,
  async ({ codepit, app, screen }) => {
    const project = await codepit.project("demo");
    const thread = await codepit.thread({
      project,
      title: "Earlier work",
      messages: ["first", "second"],
    });
    await codepit.open(thread);

    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();
    await app.screenshot("thread");
  },
);
