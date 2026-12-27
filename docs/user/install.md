# Install Codepit

Codepit runs coding agents on your computer (or server) and lets you control them from the desktop app, web app, or mobile app. Install Codepit on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Codepit first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

Install the `codepit` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://codepit.invalid/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://codepit.invalid/install.ps1 | iex
```

Set `CODEPIT_CHANNEL=nightly` for nightly builds or `CODEPIT_VERSION=<ver>` to pin a version. To try once without installing, run `codepit` (requires Node.js; always runs the latest stable release).

| Task                          | Command                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------- |
| Start server and open web app | `codepit` (or `codepit ./my-project`)                                        |
| Start server without browser  | `codepit serve`                                                              |
| Set up remote access          | `codepit up` ([Remote access](./remote-access.md))                           |
| Run in the background         | `codepit service install` ([Background service](./background-service.md))    |
| Update                        | `codepit update`                                                             |
| Reclaim database space        | `codepit doctor` ([Details](./background-service.md#reclaim-database-space)) |
| Uninstall                     | `codepit uninstall`                                                          |

If `codepit` reports a server is already running, connect with `codepit pair` or pass a separate `--base-dir`. Run `codepit --help` for all commands.

### Intel Macs

There is no standalone `codepit` binary for Intel Macs—use the desktop app, or build a server from source with `vp` ([development runbook](https://github.com/iyy0v/codepit/blob/main/docs/operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/iyy0v/codepit
cd codepit && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Desktop app

Choose your installer on the [download page](https://codepit.invalid/download) or install via a package manager:

| Platform                | Command                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| macOS                   | `brew install --cask codepit`                                      |
| Windows                 | `winget install Codepit.Codepit` or `scoop install extras/codepit` |
| Debian / Ubuntu         | `sudo apt install ./Codepit-*.deb`                                 |
| Arch Linux              | `yay -S codepit-bin` (or `yay -S codepit-nightly-bin`)             |
| Nix (flakes, Nix 2.30+) | `nix profile add github:NixOS/nixpkgs/nixos-unstable#codepit`      |

If you haven't added the Extras bucket, run `scoop bucket add extras` before installing with Scoop.

- **Ubuntu and Debian**: Install the `.deb` package. Codepit asks for your password when it installs an update.
- **Linux AppImage**: Make the file executable and run it directly (`chmod +x ./Codepit-*.AppImage && ./Codepit-*.AppImage`). Extracted copies cannot update themselves. If you already extracted the app, point your shortcut to the original AppImage. On Ubuntu or Debian, you can also install the `.deb` and use its launcher.
- **Arch Linux**: Update AUR packages with your AUR helper (`yay -Syu`).
- **NixOS / Home Manager**: Add `pkgs.codepit` to `environment.systemPackages` or `home.packages` (`codepit-desktop` launches the app; `codepit` is included). Update via Nix rather than the in-app updater.

### The `codepit` command

The desktop app bundles `codepit` and sets it up on first launch (manage anytime under **Settings → About → codepit command**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `codepit app` (or `codepit app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Codepit manages its own server runtime inside WSL automatically. With **WSL only** on, the `codepit` command installs inside that distro, where it uses the same server and data as the app.

## Mobile app

Install from the [App Store](https://apps.apple.com/us/app/codepit-remote-claude-more/id0000000000) or [Google Play](https://play.google.com/store/apps/details?id=com.codepit.app) (QR codes are also in **Settings → About → Mobile app**). The mobile app connects to a server on another machine via [remote access](./remote-access.md).

- Store builds work with both Stable and Nightly servers. Optional Android beta APKs are under [Android beta releases](https://github.com/iyy0v/codepit/releases?q=android-beta-).
- If the mobile app crashes on launch, open **Settings → Diagnostics** on the next launch to copy recent startup crash reports.

## Providers

Open **Settings → Providers**, select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**. The mobile app lists each account once for all your environments: tap one, then an environment, to turn it on, sign in, or change its settings and environment variables. **Add provider** adds another account or provider to the environments you choose. If Codex, Claude or Antigravity is missing on an environment, you can install it there as you sign in. The same page updates a provider that is behind, or shows the command to run when Codepit can't update that installation.

| Provider           | Install and authenticate                                                                                                                | Guide                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**          | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**         | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**     | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**    | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**       | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**           | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**             | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**      | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**             | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **GitHub Copilot** | Install the [Copilot CLI](./providers-copilot.md) (`npm install -g @github/copilot`), then sign in from the Welcome page or Settings.   | [GitHub Copilot](./providers-copilot.md)  |
| **ACP Registry**   | Add other agents in **Settings → Providers → Add provider → More agents**.                                                              | [ACP](./providers-acp.md)                 |

- **Command**: If a CLI isn't on the server's `PATH` (common with version managers), set **Command** in the provider's settings.
- **Updates**: Select an outdated provider and click **Update** (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Codepit's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
CODEPIT_CODEX_PROBE_TIMEOUT_MS=60000 CODEPIT_CLAUDE_PROBE_TIMEOUT_MS=60000 codepit serve
```

| Provider     | Environment variable                    |
| ------------ | --------------------------------------- |
| Codex        | `CODEPIT_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `CODEPIT_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `CODEPIT_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `CODEPIT_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `CODEPIT_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `CODEPIT_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `CODEPIT_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `CODEPIT_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `CODEPIT_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `CODEPIT_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how Codepit works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating Codepit](./updating.md): keep apps, servers, and providers up to date.
