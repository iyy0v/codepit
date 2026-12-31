# Project VPNs

Give each workspace a VPN of its own. Several can be connected at the same time, so agents and
terminals in different projects keep working without you switching between VPNs. Your own browser
and other apps keep the machine's own connection.

Project VPNs work when Codepit runs on Linux, with OpenVPN profiles (`.ovpn`). The machine needs
OpenVPN 2.7 or newer. The desktop app brings everything else; a server you run yourself also needs
`passt`.

If something is missing, the **VPN** panel says so and offers to install it on Arch, Debian, Ubuntu,
Fedora, openSUSE and their relatives. The password prompt opens on the screen of the machine running
Codepit. On a machine without a screen, run the command the panel shows in a terminal instead.

## Set one up

1. Open **VPN** in the tool rail on the right and import your `.ovpn` file.
2. Pick it under **This workspace**, or under **Default for everything else** to use it everywhere.
3. Open a terminal or start a Claude session. The VPN connects by itself and asks for your login,
   including a one-time code if it uses one.

The choice covers every folder inside the workspace's folder, and its Git worktrees. Terminals,
sessions and browser tabs that were already open keep the network they started with; open them again
to switch.

Git actions in Codepit, such as push, pull and pull requests, use the VPN too. So does the
[built-in browser](./browser.md): a project with a VPN always gets the browser that runs on the
Codepit machine, also in the desktop app, with sign-ins of its own for each VPN. The same goes for
the project's [databases](./databases.md), except those on the Codepit machine itself.

## Your login

The profile, and your username and password if you choose **Remember**, are saved on the machine
running Codepit. Only your user account can read them, but they are not encrypted, so other programs
you run there can. Terminals and agents that use a VPN can't see them. One-time codes are never
saved. **Forget** under the VPN removes the username and password.

## When the VPN is down

Terminals and agents that use a VPN never fall back to the machine's own network. If the connection
drops they lose their network until it is back, and then carry on.

If the VPN carries all traffic, the agent's own connection to its AI provider goes through it too.

## What doesn't use the VPN yet

- Agents other than Claude
- Docker containers
- The [email](./email.md) panel
- Git LFS downloads while switching branches, and forges Codepit reaches without their command-line
  tool, such as Bitbucket
- The **Servers** panel, which doesn't list servers you start in a VPN terminal. They still open at
  `localhost`.

`sudo` doesn't work in a terminal that uses a VPN.
