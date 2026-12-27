# Project VPNs

Give each workspace a VPN of its own. Several can be connected at the same time, so agents and
terminals in different projects keep working without you switching between VPNs. Your browser and
other apps keep the machine's own connection.

Project VPNs work when Codepit runs on Linux, with OpenVPN profiles (`.ovpn`). The machine needs
OpenVPN 2.7 or newer and `passt` installed.

## Set one up

1. Open **VPN** in the tool rail on the right and import your `.ovpn` file.
2. Pick it under **This workspace**, or under **Default for everything else** to use it everywhere.
3. Open a terminal or start a Claude session. The VPN connects by itself and asks for your login,
   including a one-time code if it uses one.

The choice covers every folder inside the workspace's folder, and its Git worktrees. Terminals and
sessions that were already open keep the network they started with; open them again to switch.

## When the VPN is down

Terminals and agents that use a VPN never fall back to the machine's own network. If the connection
drops they lose their network until it is back, and then carry on.

If the VPN carries all traffic, the agent's own connection to its AI provider goes through it too.

## What doesn't use the VPN yet

- Agents other than Claude
- Git actions in Codepit's own panels, such as push and pull. Run them from a terminal instead.
- The preview browser. Servers you start in a VPN terminal still open at `localhost`, but the
  **Servers** panel doesn't list them.
- Docker containers

`sudo` doesn't work in a terminal that uses a VPN.
