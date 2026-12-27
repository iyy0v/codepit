import { assert, it } from "@effect/vitest";

import { packageInstall } from "./vpnPackages.ts";

it.each([
  ["ID=arch\n", "/usr/bin/pacman -S --needed --noconfirm passt iproute2"],
  ["ID=pop\nID_LIKE='ubuntu debian'\n", "/usr/bin/apt-get install --yes passt iproute2"],
  ['ID="rocky"\nID_LIKE="rhel centos fedora"\n', "/usr/bin/dnf install --assumeyes passt iproute"],
  [
    'ID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"\n',
    "/usr/bin/zypper --non-interactive install passt iproute2",
  ],
  ["ID=nixos\nBUILD_ID=arch\n", null],
])("picks the package manager for %j", (osRelease, expected) => {
  const install = packageInstall(osRelease, ["passt", "iproute2"]);
  assert.equal(install && [install.command, ...install.args].join(" "), expected);
});
