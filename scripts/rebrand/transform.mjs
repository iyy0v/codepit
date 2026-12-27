// The naming rules that turn the upstream source into Codepit. Pure functions, no I/O,
// so the same rules apply to a checkout today and to upstream's next release.

/** Kept as written: files hosted by others that the app downloads, and look-alike names. */
const PROTECTED = [
  /pingdotgg\/audio\.cpp/g, // voice clips and sidecar releases are downloaded from here
  /t3-20\d\d\.\d\d\.\d\d[\w.-]*/g, // release tags of those downloads
  /\bt3a?\.(?:nano|micro|small|medium|large|x?large|\d+xlarge)\b/g, // AWS instance types
  /(?![A-Za-z0-9+/]*(?:t3code|t3tools))(?=(?:[A-Za-z+/]*[0-9]){5})[A-Za-z0-9+/]{60,}={0,2}/g, // encoded data, not long paths
];

const RULES = [
  // React Native codegen protocols, derived from the component name.
  [/RCTT3/g, "RCTCodepit"],

  // The same names written inside regular expressions.
  [/\bt3\\\.(?:codes|chat|gg)\b/g, "codepit\\.invalid"],
  [/t3\[[-_ ]+\]\??code/g, "codepit"],

  // Possessive in Swedish catalogs.
  [/T3 Codes\b/g, "Codepits"],

  // Upstream's hosted services. `.invalid` is reserved and never resolves, so nothing connects.
  [/pk_live_Y2xlcmsudDMuY29kZXMk/g, "pk_live_Y2xlcmsuY29kZXBpdC5pbnZhbGlkJA"],
  [/\b(?:t3\.codes|t3\.gg|t3\.tools|t3tools\.com|t3\.chat|ping\.gg)\b/gi, "codepit.invalid"],
  [/hzxSgY2cH10sDU2r/g, ""],
  [/\bt3_write_pty\b/g, "cp_write_pty"], // same length: patched into a prebuilt binary
  [/d763fcb8-d37c-41ea-a773-b54a0ab4a454/g, "00000000-0000-0000-0000-000000000000"],
  [/ARK85ZXQ4Z/g, "0000000000"],
  [/https:\/\/discord\.(?:gg|com\/invite)\/jn4EGJjrvv/g, "https://github.com/iyy0v/codepit"],
  [/\bid6787819824\b/g, "id0000000000"],
  // No Codepit package is published to npm; never fetch or run one that someone else owns.
  [/https:\/\/registry\.npmjs\.org\/t3\//g, "https://registry.codepit.invalid/codepit/"],

  // Repository and people.
  [/pingdotgg\/(?:t3code|codething-mvp)/gi, "iyy0v/codepit"],
  [/\b(?:pingdotgg(?!\/audio\.cpp)|juliusmarminge|t3dotgg)\b/gi, "iyy0v"],

  // The previous fork name, and the old app ID that would otherwise repeat the word.
  [/com\.t3tools\.t3code|com\.codepit\.cockpit/g, "com.codepit.app"],
  [/com\.codepit\.Cockpit/g, "com.codepit.App"],
  [/COCKPIT/g, "CODEPIT"],
  [/Cockpit/g, "Codepit"],
  [/cockpit/g, "codepit"],

  // Product names. "T3 tools" and t3Tools mean the product's tools, so they keep the word.
  [/T3[ _.-]{0,3}CODE(?![a-z])/g, "CODEPIT"],
  [/T3[ _.-]{0,3}[Cc]ode(?![a-z])/g, "Codepit"],
  [/t3[ _.-]{0,3}[Cc]ode(?![a-z])/g, "codepit"],
  [/t3tools/g, "codepit"],
  [/(?<![A-Za-z])T3Tools(?![a-z])/g, "Codepit"],
  [/T3Tools(?=[./\\])|T3 Tools,? Inc\.?/g, "Codepit"],

  // Everything else. The guards keep uint32, INT32, default32 and similar intact.
  [/(?:(?<![A-Za-z0-9])|(?<=\\[ntrb]))T3_(?=[A-Z0-9])/g, "CODEPIT_"],
  [/(?<![A-Z0-9])T3(?![0-9])/g, "Codepit"],
  [/(?:(?<![A-Za-z0-9])|(?<=\\[ntrb])|(?<=%[0-9A-F]{2}))t3(?![0-9])/g, "codepit"],
];

export function transform(text) {
  const kept = [];
  let out = text;
  for (const pattern of PROTECTED) {
    out = out.replace(pattern, (match) => `\u0001${kept.push(match) - 1}\u0001`);
  }
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
  return out.replace(/\u0001(\d+)\u0001/g, (_, index) => kept[Number(index)]);
}

/** Lockfiles carry package names and local paths; everything else in them must not move. */
export function transformLockfile(text) {
  return text
    .split("\n")
    .map((line) =>
      /sha(?:1|256|512)-/.test(line)
        ? line
        : line
            .replace(/@t3tools\//g, "@codepit/")
            .replace(/oxlint-plugin-t3code/g, "oxlint-plugin-codepit")
            .replace(/\/t3-(?=[a-z])/g, "/codepit-")
            .replace(/\/T3(?=[A-Z])/g, "/Codepit")
            .replace(/^name = "t3-/, 'name = "codepit-'),
    )
    .join("\n");
}

/** Only the lines a dependency patch adds are ours; the rest must still match the package. */
export function transformPatch(text) {
  return text
    .split("\n")
    .map((line) =>
      line.startsWith("+") && !line.startsWith("+++")
        ? line
            .replace(/__t3/g, "__codepit")
            .replace(/T3(?=UIKit|Split)/g, "Codepit")
            .replace(/ic_t3_|t3_custom_title/g, (name) => name.replace("t3", "codepit"))
        : line,
    )
    .join("\n");
}

/** Names compiled into committed binaries. Replacements must keep the byte length. */
export const BINARY_RENAMES = [["t3_write_pty", "cp_write_pty"]];

/** Docs only: nothing is published to npm, so `npx` commands become the installed one. */
export function transformDocs(text) {
  return text.replace(/\bnpx (?:--yes )?codepit(?:@[\w.-]+)?/g, "codepit");
}
