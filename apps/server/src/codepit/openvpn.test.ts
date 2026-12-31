import { codepitFolderChoice } from "@codepit/contracts/codepit";
import { assert, describe, it } from "@effect/vitest";

import { accountReply, cleanOpenVpnProfile, parseManagementLine } from "./openvpn.ts";

const BASE = "client\ndev tun\nremote vpn.example.com 1194\n";

describe("cleanOpenVpnProfile", () => {
  it("keeps the connection and drops what Codepit decides itself", () => {
    const cleaned = cleanOpenVpnProfile(
      `# work\r\n${BASE}user nobody\nmanagement 127.0.0.1 7505\nscript-security 3\nsetenv LD_PRELOAD /tmp/x.so\n<ca>\nup looks like an option\n</ca>\n`,
    );
    assert.deepEqual(cleaned, {
      ok: true,
      profile: `${BASE}<ca>\nup looks like an option\n</ca>\n`,
    });
  });

  it.each([
    "up /tmp/run.sh",
    "--up /tmp/run.sh",
    "\tup /tmp/run.sh",
    '"up" /tmp/run.sh',
    "u\\p /tmp/run.sh",
    "setenv opt up /tmp/run.sh",
    "plugin /tmp/x.so",
    "iproute /tmp/ip",
    "config /tmp/other.conf",
    "ca /etc/passwd",
    "dev tap0",
    "<up>",
  ])("refuses %j", (line) => {
    assert.isFalse(cleanOpenVpnProfile(`${BASE}${line}\n`).ok);
  });

  it("refuses a file that isn't a whole profile", () => {
    assert.isFalse(cleanOpenVpnProfile("client\ndev tun\n").ok);
    assert.isFalse(cleanOpenVpnProfile(`${BASE}<key>\nabc\n`).ok);
  });
});

describe("one-time codes", () => {
  const account = { username: 'a"b\\c', password: "päss", code: "123456" };

  it("answers a code asked for with the password", () => {
    const event = parseManagementLine(
      ">PASSWORD:Need 'Auth' username/password SC:1,Enter code, please:",
    );
    assert.deepEqual(event, {
      kind: "ask-account",
      challenge: { kind: "static", label: "Enter code, please:", appended: false },
    });
    assert.strictEqual(
      accountReply({
        ...account,
        challenge: event?.kind === "ask-account" ? event.challenge : null,
      }),
      'username "Auth" "a\\"b\\\\c"\npassword "Auth" "SCRV1:cMOkc3M=:MTIzNDU2"\n',
    );
  });

  it("answers a code asked for after the password", () => {
    const event = parseManagementLine(
      ">PASSWORD:Verification Failed: 'Auth' ['CRV1:R,E:state1:ZGV2:Enter: the PIN']",
    );
    assert.deepEqual(event, {
      kind: "refused",
      challenge: { kind: "dynamic", stateId: "state1", username: "dev", label: "Enter: the PIN" },
    });
    assert.strictEqual(
      accountReply({ ...account, challenge: event?.kind === "refused" ? event.challenge : null }),
      'username "Auth" "dev"\npassword "Auth" "CRV1::state1::123456"\n',
    );
  });
});

it("a folder uses the nearest choice at or above it", () => {
  const folders = [
    { path: "/work", profileId: "a" },
    { path: "/work/shop", profileId: null },
  ];
  assert.strictEqual(codepitFolderChoice(folders, "/work/shop/api")?.profileId, null);
  assert.strictEqual(codepitFolderChoice(folders, "/work/shopping/")?.profileId, "a");
  assert.isUndefined(codepitFolderChoice(folders, "/home/work"));
  assert.strictEqual(codepitFolderChoice([{ path: "/", profileId: "r" }], "/x")?.profileId, "r");
});
