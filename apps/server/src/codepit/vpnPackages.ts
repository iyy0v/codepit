// Codepit: how to install what project VPNs need with the machine's own package manager.
import type { NetworkedCommand } from "../process/agentNetwork.ts";

/** As most distributions call them. */
export type VpnPackage = "passt" | "openvpn" | "util-linux" | "iproute2";

// Full paths: these run as root, so the user's PATH has no say, and other package managers with the
// same name (Debian has a game called pacman) are never picked.
const MANAGERS: ReadonlyArray<{
  readonly distributions: ReadonlyArray<string>;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly names?: Partial<Record<VpnPackage, string>>;
}> = [
  {
    distributions: ["arch"],
    command: "/usr/bin/pacman",
    args: ["-S", "--needed", "--noconfirm"],
  },
  {
    distributions: ["debian", "ubuntu"],
    command: "/usr/bin/apt-get",
    args: ["install", "--yes"],
  },
  {
    distributions: ["fedora", "rhel"],
    command: "/usr/bin/dnf",
    args: ["install", "--assumeyes"],
    names: { iproute2: "iproute" },
  },
  {
    distributions: ["suse", "opensuse"],
    command: "/usr/bin/zypper",
    args: ["--non-interactive", "install"],
  },
];

/** The command to run as root, from the text of /etc/os-release; null on other distributions. */
export function packageInstall(
  osRelease: string,
  packages: ReadonlyArray<VpnPackage>,
): NetworkedCommand | null {
  const distributions = [...osRelease.matchAll(/^ID(?:_LIKE)?=(.*)$/gm)].flatMap(([, value]) =>
    (value ?? "").replace(/["']/g, "").trim().split(/\s+/),
  );
  const manager = MANAGERS.find((known) =>
    known.distributions.some((name) => distributions.includes(name)),
  );
  if (manager === undefined || packages.length === 0) return null;
  return {
    command: manager.command,
    args: [...manager.args, ...packages.map((name) => manager.names?.[name] ?? name)],
  };
}
