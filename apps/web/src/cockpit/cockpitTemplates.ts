const RUN_DEV_SCRIPT =
  "if [ -f pnpm-lock.yaml ]; then pnpm dev; elif [ -f yarn.lock ]; then yarn dev; " +
  "elif [ -f bun.lock ] || [ -f bun.lockb ]; then bun run dev; else npm run dev; fi";

export interface CockpitTemplate {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly agent: boolean;
  readonly terminals: ReadonlyArray<{
    readonly title: string;
    readonly startupCommand?: string;
    /** Run the startup command again whenever Cockpit starts with the shell idle. */
    readonly restore?: boolean;
  }>;
}

export const COCKPIT_TEMPLATES = [
  {
    id: "agent-terminal",
    label: "Agent + terminal",
    description: "An agent chat and a shell in the project folder",
    agent: true,
    terminals: [{ title: "Terminal" }],
  },
  {
    id: "web-dev",
    label: "Web dev",
    description: "Agent, dev server (pnpm, yarn, bun or npm) and a git shell",
    agent: true,
    terminals: [
      { title: "Dev server", startupCommand: RUN_DEV_SCRIPT, restore: true },
      { title: "Git", startupCommand: "git status -sb" },
    ],
  },
  {
    id: "agent",
    label: "Agent only",
    description: "Just an agent chat",
    agent: true,
    terminals: [],
  },
  {
    id: "terminal",
    label: "Terminal only",
    description: "Just a shell",
    agent: false,
    terminals: [{ title: "Terminal" }],
  },
] as const satisfies ReadonlyArray<CockpitTemplate>;

export type CockpitTemplateId = (typeof COCKPIT_TEMPLATES)[number]["id"];
