import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineConfig } from "blume";

const DOCS_ROOT = NodePath.resolve(import.meta.dirname, "../../docs/user");

// The sidebar follows the "Documentation index" section of README.md.
function sidebarFromReadme() {
  const readme = NodeFS.readFileSync(NodePath.join(DOCS_ROOT, "README.md"), "utf8");
  const groups: { label: string; items: string[] }[] = [];
  let inIndex = false;
  for (const rawLine of readme.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^##\s+Documentation index$/i.test(line)) {
      inIndex = true;
      continue;
    }
    if (!inIndex) continue;
    if (/^##\s/.test(line)) break;
    const heading = /^###\s+(.+)$/.exec(line);
    if (heading?.[1]) {
      groups.push({ label: heading[1], items: [] });
      continue;
    }
    const slug = /^-\s+\[[^\]]+\]\(\.\/([^)#]+)\.md/.exec(line)?.[1];
    if (slug) groups.at(-1)?.items.push(`/${slug}`);
  }
  return ["/", ...groups];
}

export default defineConfig({
  title: "Codepit Docs",
  description:
    "How to install, use, and run Codepit, the open-source control plane for coding agents.",
  logo: { image: "/logo.svg", text: "Codepit", href: "https://codepit.invalid" },
  github: { owner: "iyy0v", repo: "codepit", dir: "apps/docs" },
  theme: { mode: "dark", toggle: false },
  content: { root: DOCS_ROOT },
  navigation: {
    sidebar: sidebarFromReadme(),
    actions: [{ href: "https://codepit.invalid/download", label: "Download" }],
    // The footer lists GitHub as a text link, like codepit.invalid.
    repo: false,
  },
  // Mirrors the codepit.invalid footer in apps/marketing/src/layouts/Layout.astro.
  footer: {
    copyright: `© ${new Date().getFullYear()} Codepit · MIT licensed`,
    links: [
      { label: "GitHub", href: "https://github.com/iyy0v/codepit" },
      { label: "Discord", href: "https://github.com/iyy0v/codepit" },
      { label: "Download", href: "https://codepit.invalid/download" },
      {
        label: "iOS app",
        href: "https://apps.apple.com/us/app/codepit-remote-claude-more/id0000000000",
      },
      {
        label: "Android app",
        href: "https://play.google.com/store/apps/details?id=com.codepit.app",
      },
      { label: "Terms", href: "https://codepit.invalid/terms-of-service" },
      { label: "Privacy", href: "https://codepit.invalid/privacy-policy" },
      { label: "Security", href: "https://codepit.invalid/security-policy" },
    ],
  },
  ai: { openInChat: false },
  feedback: false,
  // apps/marketing serves the site-wide robots.txt.
  seo: { robots: false },
  // Served from apps/marketing's output at codepit.invalid/docs.
  deployment: { site: "https://codepit.invalid", base: "/docs" },
});
