// Codepit: what the VPN service needs to know about OpenVPN itself: which profiles are safe to run,
// and the text protocol of its management socket.

/** Hold a file's contents in the profile, between `<ca>` and `</ca>`. */
const INLINE_FILES = new Set([
  "auth-user-pass",
  "ca",
  "cert",
  "crl-verify",
  "dh",
  "extra-certs",
  "http-proxy-user-pass",
  "key",
  "peer-fingerprint",
  "pkcs12",
  "secret",
  "tls-auth",
  "tls-crypt",
  "tls-crypt-v2",
]);

/** Run a program or load a library, so a profile from someone else must not have them. */
const RUNS_CODE = new Set([
  "auth-user-pass-verify",
  "client-connect",
  "client-crresponse",
  "client-disconnect",
  "config",
  "dns-updown",
  "down",
  "engine",
  "ipchange",
  "iproute",
  "learn-address",
  "pkcs11-providers",
  "plugin",
  "providers",
  "route-pre-down",
  "route-up",
  "tls-crypt-v2-verify",
  "tls-export-cert",
  "tls-verify",
  "up",
]);

/** Codepit decides these itself, or they need the root user the tunnel does without. */
const DROPPED = new Set([
  "auth-retry",
  "cd",
  "chroot",
  "daemon",
  "down-pre",
  "group",
  "log",
  "log-append",
  "mark",
  "nice",
  "route-noexec",
  "script-security",
  "setenv",
  "setenv-safe",
  "status",
  "syslog",
  "tmp-dir",
  "up-delay",
  "up-restart",
  "user",
  "writepid",
]);

export type CleanedProfile =
  | { readonly ok: true; readonly profile: string }
  | { readonly ok: false; readonly problem: string };

/** Keeps what describes the connection, and refuses what would run code or read other files. */
export function cleanOpenVpnProfile(text: string): CleanedProfile {
  const refuse = (problem: string): CleanedProfile => ({ ok: false, problem });
  const kept: Array<string> = [];
  let inside: string | null = null;
  let hasRemote = false;
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (inside !== null) {
      kept.push(line);
      if (line === `</${inside}>`) inside = null;
      continue;
    }
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const block = /^<(\/?)([a-z0-9-]+)>$/.exec(line);
    if (block !== null) {
      const name = block[2]!;
      if (block[1] === "" && INLINE_FILES.has(name)) inside = name;
      else if (name !== "connection") return refuse(`"${name}" isn't supported in a profile.`);
      kept.push(line);
      continue;
    }
    let words = line.split(/\s+/);
    // `setenv opt` marks an option that older versions may ignore; the rest is that option.
    while (words[0]?.replace(/^--/, "") === "setenv" && words[1] === "opt") words = words.slice(2);
    const option = (words[0] ?? "").replace(/^--/, "");
    // OpenVPN also reads quoted and escaped names, which would hide one from the lists above.
    if (!/^[a-z0-9-]+$/.test(option)) return refuse("This doesn't look like an OpenVPN profile.");
    if (RUNS_CODE.has(option)) {
      return refuse(`The profile runs a program of its own ("${option}"), which isn't allowed.`);
    }
    if (DROPPED.has(option) || option.startsWith("management")) continue;
    if (INLINE_FILES.has(option) && words.length > 1 && words[1] !== "[inline]") {
      return refuse(
        `The profile needs another file ("${option} ${words[1]}"). Ask for one with everything inside it.`,
      );
    }
    if ((option === "dev" || option === "dev-type") && words[1]?.startsWith("tap")) {
      return refuse('Profiles that bridge networks ("dev tap") aren\'t supported.');
    }
    if (option === "remote") hasRemote = true;
    kept.push(words.join(" "));
  }
  if (inside !== null) return refuse(`The profile is cut off inside "${inside}".`);
  if (!hasRemote) return refuse("The profile names no VPN server.");
  return { ok: true, profile: `${kept.join("\n")}\n` };
}

/** How OpenVPN wants a one-time code sent back with the password. */
export type OpenVpnChallenge =
  | { readonly kind: "static"; readonly label: string; readonly appended: boolean }
  | {
      readonly kind: "dynamic";
      readonly label: string;
      readonly stateId: string;
      readonly username: string;
    };

export type OpenVpnEvent =
  | { readonly kind: "hold"; readonly seconds: number }
  | {
      readonly kind: "ask-account";
      readonly challenge: Extract<OpenVpnChallenge, { kind: "static" }> | null;
    }
  | { readonly kind: "ask-key" }
  | {
      readonly kind: "refused";
      readonly challenge: Extract<OpenVpnChallenge, { kind: "dynamic" }> | null;
    }
  | {
      readonly kind: "state";
      readonly name: string;
      readonly reason: string;
      readonly address: string;
    }
  | { readonly kind: "fatal"; readonly message: string };

const decodeBase64 = (text: string) => Buffer.from(text, "base64").toString("utf8");
const encodeBase64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

export function parseManagementLine(line: string): OpenVpnEvent | null {
  if (line.startsWith(">HOLD:")) {
    return { kind: "hold", seconds: Number(/:(\d+)$/.exec(line)?.[1] ?? 0) };
  }
  if (line.startsWith(">FATAL:")) return { kind: "fatal", message: line.slice(7) };
  if (line.startsWith(">STATE:")) {
    const [, name = "", reason = "", address = ""] = line.slice(7).split(",");
    return { kind: "state", name, reason, address };
  }
  if (line.startsWith(">PASSWORD:Need 'Auth'")) {
    const asked = / SC:(\d+),(.*)$/.exec(line);
    if (asked === null) return { kind: "ask-account", challenge: null };
    // Bit 0 says whether to show the code while typing; bit 1 asks for it glued to the password.
    const appended = (Number(asked[1]) & 2) !== 0;
    return { kind: "ask-account", challenge: { kind: "static", label: asked[2]!, appended } };
  }
  if (line.startsWith(">PASSWORD:Need 'Private Key'")) return { kind: "ask-key" };
  if (line.startsWith(">PASSWORD:Verification Failed:")) {
    const next = /\['CRV1:[^:]*:([^:]*):([^:]*):(.*)'\]$/.exec(line);
    if (next === null) return { kind: "refused", challenge: null };
    const [, stateId = "", username = "", label = ""] = next;
    return {
      kind: "refused",
      challenge: { kind: "dynamic", stateId, username: decodeBase64(username), label },
    };
  }
  return null;
}

const quote = (text: string) => `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
/** A line break would end the command and start another. */
export const fitsManagementLine = (text: string) => !/[\r\n\0]/.test(text);

export function accountReply(input: {
  readonly username: string;
  readonly password: string;
  readonly code: string;
  readonly challenge: OpenVpnChallenge | null;
}): string {
  const { challenge, code, password } = input;
  const username = challenge?.kind === "dynamic" ? challenge.username : input.username;
  const secret =
    challenge === null
      ? password
      : challenge.kind === "dynamic"
        ? `CRV1::${challenge.stateId}::${code}`
        : challenge.appended
          ? `${password}${code}`
          : `SCRV1:${encodeBase64(password)}:${encodeBase64(code)}`;
  return `username "Auth" ${quote(username)}\npassword "Auth" ${quote(secret)}\n`;
}

export const keyReply = (password: string) => `password "Private Key" ${quote(password)}\n`;
