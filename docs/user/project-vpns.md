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
2. Choose **Use here** next to it, or pick it under **Default for everything else** to use it
   everywhere. It connects right away and asks for your login, including a one-time code if it uses
   one.

Importing or connecting a VPN isn't enough on its own: a workspace uses it only once you choose it
there. The choice covers every folder inside the workspace's folder, and its Git worktrees.

What was already open when you chose:

- **Terminals** keep the network they started with. A bar above the terminal says so and offers
  **Restart terminal**, which stops what is running in it.
- **Chats** switch with your next message, whichever agent they use. If something the agent started
  is still running, the chat switches once that has ended.
- **Browser tabs** need to be opened again.

Git actions in Codepit, such as push, pull and pull requests, use the VPN too, along with commit
hooks and Git LFS. So does the
[built-in browser](./browser.md): a project with a VPN always gets the browser that runs on the
Codepit machine, also in the desktop app, with sign-ins of its own for each VPN. The same goes for
the project's [databases](./databases.md), except those on the Codepit machine itself. Servers you
start in a VPN terminal still open at `localhost`.

## Your login

The profile, and your username and password if you choose **Remember**, are saved on the machine
running Codepit. Only your user account can read them, but they are not encrypted, so other programs
you run there can. Terminals and agents that use a VPN can't see them. One-time codes are never
saved. **Forget** under the VPN removes the username and password.

## When the VPN is down

Terminals and agents that use a VPN never fall back to the machine's own network. If the connection
drops they lose their network until it is back, and then carry on.

If the VPN carries all traffic, the agent's own connection to its AI provider goes through it too.

## What doesn't use the VPN

- Docker containers, and downloading or building Docker images
- The [email](./email.md) panel
- Code hosts and issue trackers that Codepit reaches without a command-line tool, such as Bitbucket
  and Jira
- An OpenCode server you run yourself and connect Codepit to

`sudo` doesn't work in a terminal that uses a VPN.
