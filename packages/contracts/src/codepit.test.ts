import { describe, expect, it } from "vite-plus/test";

import { codepitVpnHostProblem, parseCodepitVpnHosts } from "./codepit.ts";

describe("VPN hosts", () => {
  it("reads lines as people copy them from a hosts file", () => {
    const text =
      "# office\r\n10.0.0.5\tintra.corp  intra # main\n\nplease add:\n10.0.0.6\nfd00::1 v6.corp";
    expect(parseCodepitVpnHosts(text)).toEqual([
      { address: "10.0.0.5", names: ["intra.corp", "intra"] },
      { address: "fd00::1", names: ["v6.corp"] },
    ]);
  });

  // What passes is written to a hosts file as is, so a line break would add a line of its own.
  it.each([
    ["1.2.3", "a"],
    ["256.0.0.1", "a"],
    ["1.2.3.4\n6.6.6.6", "a"],
    ["1.2.3.4", "a\n6.6.6.6 bank.com"],
    ["1.2.3.4", "*.corp"],
    ["1.2.3.4", "https://a.corp"],
    ["1.2.3.4", ""],
  ])("refuses %j %j", (address, name) => {
    expect(codepitVpnHostProblem([{ address, names: [name] }], 0)).not.toBeNull();
  });

  it("refuses a name that an earlier line already has, except for its other address family", () => {
    const hosts = [
      { address: "10.0.0.5", names: ["a.corp"] },
      { address: "fd00::5", names: ["a.corp"] },
      { address: "10.0.0.6", names: ["A.corp"] },
    ];
    expect(hosts.map((_, index) => codepitVpnHostProblem(hosts, index) === null)).toEqual([
      true,
      true,
      false,
    ]);
  });
});
