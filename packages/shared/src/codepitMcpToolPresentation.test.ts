import { describe, expect, it } from "vite-plus/test";

import {
  CODEPIT_MCP_TOOL_NAMES,
  resolveCodepitMcpSummaryAction,
  resolveCodepitMcpToolPresentation,
} from "./codepitMcpToolPresentation.ts";

describe("resolveCodepitMcpToolPresentation", () => {
  it("recognizes every Codepit tool across provider prefixes and completion suffixes", () => {
    for (const tool of CODEPIT_MCP_TOOL_NAMES) {
      const presentation = resolveCodepitMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__codepit__",
        "mcp__codepit__",
        "mcp__codepit__",
        "Codepit.",
        "codepit.",
        "codepit-direct.",
        "mcp__codepit_direct__",
        "codepit/",
        "codepit:",
        "mcp_codepit_",
        "Codepit ",
        "codepit · ",
      ]) {
        expect(resolveCodepitMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveCodepitMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("resolveCodepitMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveCodepitMcpSummaryAction("mcp__codepit__codepit_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveCodepitMcpSummaryAction("codepit_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveCodepitMcpSummaryAction("codepit_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveCodepitMcpSummaryAction("codepit_thread_configure", {})).toBe(
      "thread-configuration",
    );
    expect(
      resolveCodepitMcpSummaryAction("codepit_thread_configure", {
        toolName: "codepit_thread_configure",
        args: { modelSelection: { provider: "codex", model: "gpt-5" } },
      }),
    ).toBe("thread-configure");
    expect(resolveCodepitMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveCodepitMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
