// Codepit: a private Linux network for one VPN, made without root; pasta connects it to the host.
// Only OpenVPN's packets carry FIREWALL_MARK and may leave through pasta. The rest follows the main
// routing table, which reaches nothing unless the VPN is up. Commands join in a user namespace of
// their own, so they can't change any of this.
import type { NetworkedCommand } from "../process/agentNetwork.ts";

const DEVICE = "codepit0";
const ADDRESS = "169.254.77.2";
const GATEWAY = "169.254.77.1";
const FIREWALL_MARK = "1";
const OUTSIDE_TABLE = "100";

export interface VpnTools {
  readonly shell: string;
  readonly nsenter: string;
  readonly unshare: string;
  readonly pasta: string;
  readonly openvpn: string;
}

/** Ends the command when stdin closes, so nothing outlives a server that was killed. */
const TIED = `exec 3<&0
"$@" </dev/null 3<&- & child=$!
{ cat <&3 >/dev/null; kill "$child"; } 2>/dev/null & watcher=$!
exec 3<&-
trap 'kill "$child" 2>/dev/null' TERM INT HUP
wait "$child"; code=$?
while kill -0 "$child" 2>/dev/null; do wait "$child"; code=$?; done
kill "$watcher" 2>/dev/null
exit "$code"`;

// Programs reach the host's resolver through systemd-resolved's socket too, so its folder is hidden
// as well as resolv.conf. Files are replaced in place: a bind mount follows the file, not its name.
const USE_RESOLVER = `if [ -d /run/systemd/resolve ]; then mount --bind "$1" /run/systemd/resolve; fi
target=$(readlink -f /etc/resolv.conf)
case "$target" in
  /run/systemd/resolve/*|"") ;;
  *) [ ! -e "$target" ] || mount --bind "$1/resolv.conf" "$target" ;;
esac`;

/** Where the file really is, for a mount or its undoing. */
const HOSTS_FILE = "$(readlink -f /etc/hosts)";

// Joined commands run in a user namespace below this one, where these mounts can't be undone.
// Avahi looks up .local names on the host's own network, and its "no such name" would end the
// search before the hosts file is read.
// ssh refuses system config that root doesn't own, and in here root's files look like nobody's.
const HOLD = `set -e
ip link set lo up
for name in all default; do echo 0 > /proc/sys/net/ipv4/conf/$name/rp_filter; done
[ ! -d "$2" ] || mount --bind "$2" /etc/ssh
[ ! -f /etc/hosts ] || mount --bind "\${1%/*}/hosts" "${HOSTS_FILE}"
[ ! -d /run/avahi-daemon ] || mount -t tmpfs -o ro,size=4k,mode=555 codepit /run/avahi-daemon
${USE_RESOLVER}
shift 2
for secret; do mount -t tmpfs -o ro,size=4k,mode=555 codepit "$secret"; done
echo "ready $$"
exec cat > /dev/null`;

const CLOSE = `ip route replace unreachable default metric 4294967295
while ip route del default metric 0 2>/dev/null; do :; done`;

const ARRANGE = `tries=0
while ! ip route show default | grep -q ${DEVICE}; do
  tries=$((tries + 1)); [ "$tries" -lt 100 ] || exit 1; sleep 0.05
done
set -e
ip route replace default via ${GATEWAY} dev ${DEVICE} table ${OUTSIDE_TABLE}
ip rule add fwmark ${FIREWALL_MARK} lookup ${OUTSIDE_TABLE} priority 100
${CLOSE}`;

// The hosts are for what the VPN leads to; OpenVPN finds its own server without them.
const RUN_OPENVPN = `umount "$1" || exit 1
shift
umount "${HOSTS_FILE}" 2>/dev/null
${USE_RESOLVER}
shift
exec "$@"`;

/** Run by OpenVPN once the tunnel has an address; its settings arrive as environment variables. */
const UP_SCRIPT = `#!/bin/sh
servers= domains=
number=1
while eval "option=\\$foreign_option_$number"; [ -n "$option" ]; do
  case "$option" in
    "dhcp-option DNS "*) servers="$servers \${option##* }" ;;
    "dhcp-option DOMAIN "*|"dhcp-option DOMAIN-SEARCH "*) domains="$domains \${option##* }" ;;
  esac
  number=$((number + 1))
done
for server in 1 2 3 4; do
  for entry in 1 2 3 4; do
    eval "address=\\$dns_server_\${server}_address_$entry"
    [ -z "$address" ] || servers="$servers $address"
  done
done
[ -n "$servers" ] || exit 0
{
  [ -z "$domains" ] || echo "search$domains"
  for server in $servers; do echo "nameserver $server"; done | awk '!seen[$0]++' | head -3
} > "$CODEPIT_VPN_RESOLVER/resolv.conf"
cat "$CODEPIT_VPN_RESOLVER/resolv.conf" > "$CODEPIT_VPN_RESOLVER/stub-resolv.conf"
`;

/** The `unreachable` twin of each route stays when the tunnel goes, and keeps its traffic in. */
const ROUTE_SCRIPT = `#!/bin/sh
number=1
while eval "network=\\$route_network_$number"; [ -n "$network" ]; do
  eval "mask=\\$route_netmask_$number; gateway=\\$route_gateway_$number"
  if [ -z "$gateway" ] || [ "$gateway" = "$route_vpn_gateway" ]; then
    ip route replace "$network/$mask" dev "$dev"
    ip route replace unreachable "$network/$mask" metric 9999
  else
    ip route replace "$network/$mask" via ${GATEWAY} dev ${DEVICE}
  fi
  number=$((number + 1))
done
if [ -n "$route_redirect_gateway_ipv4" ]; then ip route replace default dev "$dev"
else ip route replace default via ${GATEWAY} dev ${DEVICE}
fi
`;

export const OUTSIDE_RESOLVER = `nameserver ${GATEWAY}\n`;
export const NETWORK_SCRIPTS = { "up.sh": UP_SCRIPT, "route-up.sh": ROUTE_SCRIPT } as const;

const tied = (shell: string, command: string, args: ReadonlyArray<string>): NetworkedCommand => ({
  command: shell,
  args: ["-c", TIED, "codepit-vpn", command, ...args],
});

/**
 * Prints `ready <pid>` once other processes can join. Ends when its stdin closes. What joins finds
 * the `hidden` folders empty.
 */
export const holdNetwork = (
  tools: VpnTools,
  folder: string,
  hidden: ReadonlyArray<string>,
): NetworkedCommand => ({
  command: tools.unshare,
  args: [
    "--user",
    "--map-root-user",
    "--net",
    "--mount",
    "--",
    tools.shell,
    "-c",
    HOLD,
    "codepit-vpn",
    `${folder}/resolve`,
    `${folder}/ssh`,
    ...hidden,
  ],
});

/** Servers started inside show up on the host's loopback, and the host's loopback inside. */
export const connectToHost = (tools: VpnTools, pid: number): NetworkedCommand =>
  tied(tools.shell, tools.pasta, [
    "--config-net",
    "--foreground",
    "--quiet",
    "-4",
    "--ns-ifname",
    DEVICE,
    "--address",
    ADDRESS,
    "--netmask",
    "30",
    "--gateway",
    GATEWAY,
    "--dns-forward",
    GATEWAY,
    "--no-map-gw",
    "--host-lo-to-ns-lo",
    "--tcp-ports",
    "127.0.0.1/auto",
    "--tcp-ns",
    "auto",
    "--udp-ports",
    "none",
    "--udp-ns",
    "none",
    String(pid),
  ]);

const asNetworkRoot = (tools: VpnTools, pid: number): ReadonlyArray<string> => [
  `--target=${pid}`,
  "--user",
  "--net",
  "--mount",
  "--preserve-credentials",
  "--",
  tools.shell,
  "-c",
];

export const arrangeNetwork = (tools: VpnTools, pid: number): NetworkedCommand => ({
  command: tools.nsenter,
  args: [...asNetworkRoot(tools, pid), ARRANGE],
});

export const closeNetwork = (tools: VpnTools, pid: number): NetworkedCommand => ({
  command: tools.nsenter,
  args: [...asNetworkRoot(tools, pid), CLOSE],
});

// Its own resolver view: after the VPN's DNS is in place, a reconnect still has to find the server.
export const runOpenVpn = (
  tools: VpnTools,
  pid: number,
  folder: string,
  hiddenParent: string,
): NetworkedCommand =>
  tied(tools.shell, tools.nsenter, [
    ...asNetworkRoot(tools, pid),
    'exec "$@"',
    "codepit-vpn",
    tools.unshare,
    "--mount",
    "--",
    tools.shell,
    "-c",
    RUN_OPENVPN,
    "codepit-vpn",
    hiddenParent,
    `${folder}/outside`,
    tools.openvpn,
    "--suppress-timestamps",
    "--cd",
    folder,
    "--config",
    "profile.ovpn",
    "--dev",
    "tun0",
    "--mark",
    FIREWALL_MARK,
    "--persist-tun",
    "--route-noexec",
    "--disable-dco",
    // Its own updater would talk to the host's resolver.
    "--dns-updown",
    "disable",
    "--script-security",
    "2",
    "--setenv",
    "CODEPIT_VPN_RESOLVER",
    `${folder}/resolve`,
    "--up",
    `${folder}/up.sh`,
    "--route-up",
    `${folder}/route-up.sh`,
    "--auth-retry",
    "interact",
    "--management",
    `${folder}/control`,
    "unix",
    "--management-query-passwords",
    "--management-hold",
  ]);

// Every step is an exec, so the command keeps the pid its launcher sees. Joining a mount namespace
// moves to its root folder, hence --wdns.
const JOIN = `nsenter=$1 pid=$2 unshare=$3 user=$(id -u) group=$(id -g)
shift 3
exec "$nsenter" "--target=$pid" --user --net --mount --preserve-credentials "--wdns=$PWD" -- \\
  "$unshare" --user "--map-user=$user" "--map-group=$group" -- "$@"`;

export const joinNetwork = (
  tools: VpnTools,
  pid: number,
  { command, args }: NetworkedCommand,
): NetworkedCommand => ({
  command: tools.shell,
  args: ["-c", JOIN, "codepit-vpn", tools.nsenter, String(pid), tools.unshare, command, ...args],
});

/** Runs above what joined, so it can tell their processes. */
export const inspectNetwork = (
  tools: VpnTools,
  pid: number,
  { command, args }: NetworkedCommand,
): NetworkedCommand => ({
  command: tools.nsenter,
  args: [`--target=${pid}`, "--user", "--net", "--preserve-credentials", "--", command, ...args],
});

/** Stands in for a command that must not run on the wrong network. */
export const refuseCommand = (shell: string, message: string): NetworkedCommand => ({
  command: shell,
  args: ["-c", 'printf "%s\\n" "$1" >&2; exit 1', "codepit-vpn", message],
});
