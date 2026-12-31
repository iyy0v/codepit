// Codepit: where the mail servers of an address are.
import type { MailServer } from "@codepit/contracts/codepitMail";

export interface MailProvider {
  readonly id: string;
  readonly name: string;
  readonly domains: ReadonlyArray<string>;
  readonly imap: MailServer;
  readonly smtp: MailServer;
  /** What to know before typing the password. */
  readonly note?: string;
  readonly help?: string;
  /** Why it can't be connected. */
  readonly refused?: string;
}

const tls = (host: string, port: number): MailServer => ({ host, port, security: "tls" });
const starttls = (host: string, port: number): MailServer => ({ host, port, security: "starttls" });

const appPassword = (name: string) =>
  `${name} doesn't take your normal password here. Create an app password in your account's security settings and use that.`;

export const MAIL_PROVIDERS: ReadonlyArray<MailProvider> = [
  {
    id: "gmail",
    name: "Gmail or Google Workspace",
    domains: ["gmail.com", "googlemail.com"],
    imap: tls("imap.gmail.com", 993),
    smtp: tls("smtp.gmail.com", 465),
    note: appPassword("Google"),
    help: "https://support.google.com/accounts/answer/185833",
  },
  {
    id: "icloud",
    name: "iCloud",
    domains: ["icloud.com", "me.com", "mac.com"],
    imap: tls("imap.mail.me.com", 993),
    smtp: starttls("smtp.mail.me.com", 587),
    note: appPassword("Apple"),
    help: "https://support.apple.com/102654",
  },
  {
    id: "yahoo",
    name: "Yahoo",
    domains: ["yahoo.com", "ymail.com", "yahoo.fr", "yahoo.co.uk", "yahoo.de", "yahoo.es"],
    imap: tls("imap.mail.yahoo.com", 993),
    smtp: tls("smtp.mail.yahoo.com", 465),
    note: appPassword("Yahoo"),
    help: "https://help.yahoo.com/kb/SLN15241.html",
  },
  {
    id: "fastmail",
    name: "Fastmail",
    domains: ["fastmail.com", "fastmail.fm"],
    imap: tls("imap.fastmail.com", 993),
    smtp: tls("smtp.fastmail.com", 465),
    note: appPassword("Fastmail"),
  },
  {
    id: "proton",
    name: "Proton Mail",
    domains: ["proton.me", "protonmail.com", "pm.me"],
    imap: starttls("127.0.0.1", 1143),
    smtp: starttls("127.0.0.1", 1025),
    note: "Needs Proton Mail Bridge running on the machine that runs Codepit. Use the password Bridge shows you.",
  },
  {
    id: "outlook",
    name: "Outlook or Microsoft 365",
    domains: ["outlook.com", "hotmail.com", "live.com", "msn.com", "outlook.fr", "hotmail.fr"],
    imap: tls("outlook.office365.com", 993),
    smtp: starttls("smtp-mail.outlook.com", 587),
    refused:
      "Microsoft only lets apps in through its own sign-in page, which Codepit doesn't support yet. A password won't work here, not even an app password.",
  },
];

export const providerOf = (address: string): MailProvider | null => {
  const domain = address.split("@")[1]?.trim().toLowerCase() ?? "";
  return MAIL_PROVIDERS.find(({ domains }) => domains.includes(domain)) ?? null;
};

/** What most mail hosts call their servers. */
export const usualServers = (address: string): Pick<MailProvider, "imap" | "smtp"> => {
  const domain = address.split("@")[1]?.trim().toLowerCase() || "example.com";
  return { imap: tls(`imap.${domain}`, 993), smtp: tls(`smtp.${domain}`, 465) };
};
