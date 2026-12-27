# CLI reference (`codepit`)

The `codepit` command runs and manages Codepit servers, background services, remote access, threads, workflows, and diagnostics. Run `codepit --help` or `codepit <command> --help` for full flags.

See [Install Codepit](./install.md#command-line) for installation (`curl -fsSL https://codepit.invalid/install.sh | sh`, `irm https://codepit.invalid/install.ps1 | iex`, or `codepit`).

## Running and connecting

| Command                            | Description                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `codepit [path]` / `codepit start` | Start a foreground server and open the web app (optionally in a project directory).                                                   |
| `codepit serve`                    | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                          |
| `codepit app [path]`               | Open a directory as a project/thread in the running desktop app.                                                                      |
| `codepit up`                       | Interactive setup for remote access (Codepit Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `codepit connect`                  | Manage Codepit Connect (`codepit connect`, `--for <email>`, `request`, `status`, `login`, `logout`, `link`, `unlink`).                |
| `codepit status`                   | Show how other devices can reach this host (`--json`).                                                                                |
| `codepit pair`                     | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                         |

## Background service and updates

| Command                    | Description                                                                                                                                         |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `codepit service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `codepit update [version]` | Update `codepit` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                               |
| `codepit install`          | Install this version as the `codepit` command. To install the background service, run `codepit service install`.                                    |
| `codepit uninstall`        | Remove the launcher, background service, and downloaded versions (keeps `~/.codepit/userdata` and `service.env`).                                   |

## Threads, projects, and workflows

| Command            | Description                                                                                                                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `codepit thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `settle`, `unsettle`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-codepit-thread). |
| `codepit project`  | Manage projects on the host (e.g. `codepit project add <path> --track <folder>`).                                                                                                                                                                     |
| `codepit workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                                                |

## Environments, auth, themes, and policy

| Command               | Description                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `codepit environment` | Name this environment on every device (`codepit environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `codepit auth`        | Manage pairing codes, sessions, and Codepit Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                |
| `codepit theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                        |
| `codepit policy`      | Validate, inspect, sign, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`, `sign`).                                    |

## Diagnostics and maintenance

| Command                 | Description                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| `codepit doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `codepit browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `codepit browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.   |
| `codepit trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `codepit triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Codepit triage playbook.               |
| `codepit feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
