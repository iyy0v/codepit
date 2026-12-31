import { runAtomCommand } from "@codepit/client-runtime/state/runtime";
import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { MailAccount, MailSecurity, MailServer } from "@codepit/contracts/codepitMail";
import { MAIL_PROVIDERS, providerOf, usualServers } from "@codepit/shared/mailProviders";
import * as Redacted from "effect/Redacted";
import { useId, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { mailSave } from "../codepitRpc";
import { failureText } from "../database/databaseClient";
import { Choice } from "../database/DatabaseParts";
import { actOnMail } from "./mailClient";

const OTHER = "other";
const SECURITY: ReadonlyArray<{ readonly value: MailSecurity; readonly label: string }> = [
  { value: "tls", label: "TLS" },
  { value: "starttls", label: "STARTTLS" },
  { value: "none", label: "None" },
];

function Field(props: { readonly label: string; readonly children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      {props.children(id)}
    </div>
  );
}

function ServerFields(props: {
  readonly label: string;
  readonly server: MailServer;
  readonly onChange: (server: MailServer) => void;
}) {
  const { label, onChange, server } = props;
  return (
    <div className="flex items-end gap-2">
      <Field label={label}>
        {(id) => (
          <Input
            id={id}
            required
            value={server.host}
            onChange={(event) => onChange({ ...server, host: event.currentTarget.value.trim() })}
          />
        )}
      </Field>
      <div className="w-20">
        <Field label="Port">
          {(id) => (
            <Input
              id={id}
              required
              inputMode="numeric"
              pattern="[1-9]\d{0,4}"
              value={server.port === 0 ? "" : String(server.port)}
              onChange={(event) =>
                onChange({
                  ...server,
                  port: Number(event.currentTarget.value.replace(/\D/g, "").slice(0, 5)),
                })
              }
            />
          )}
        </Field>
      </div>
      <Choice
        size="default"
        label={`Encryption of ${label.toLowerCase()}`}
        value={server.security}
        options={SECURITY}
        onPick={(security) => onChange({ ...server, security })}
      />
    </div>
  );
}

export function AccountDialog(props: {
  readonly environmentId: EnvironmentId;
  /** Null adds one. */
  readonly account: MailAccount | null;
  /** The workspace that could use a new one instead of the default; null when there is no choice. */
  readonly folder: string | null;
  readonly onClose: () => void;
}) {
  const { account } = props;
  const [address, setAddress] = useState(account?.address ?? "");
  const [name, setName] = useState(account?.name ?? "");
  const [password, setPassword] = useState("");
  const [typedUser, setTypedUser] = useState(account?.username ?? null);
  const [typedServers, setTypedServers] = useState<Pick<MailAccount, "imap" | "smtp"> | null>(
    account,
  );
  const [picked, setPicked] = useState<string | null>(
    account === null
      ? null
      : (MAIL_PROVIDERS.find(({ imap }) => imap.host === account.imap.host)?.id ?? OTHER),
  );
  const [here, setHere] = useState(true);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const providerId = picked ?? providerOf(address)?.id ?? OTHER;
  const provider = MAIL_PROVIDERS.find(({ id }) => id === providerId) ?? null;
  const { imap, smtp } = provider ?? typedServers ?? usualServers(address);
  const isOther = provider === null;
  const username = (isOther ? typedUser : null) ?? address;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setProblem(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      mailSave,
      {
        environmentId: props.environmentId,
        input: {
          id: account?.id ?? null,
          name: name.trim(),
          address: address.trim(),
          username: username.trim(),
          imap,
          smtp,
          // App passwords are shown in groups, but typed without the spaces.
          password:
            password === ""
              ? null
              : Redacted.make(provider?.id === "gmail" ? password.replaceAll(/\s/g, "") : password),
        },
      },
      { reportFailure: false },
    );
    if (result._tag === "Failure") {
      setProblem(failureText(result.cause));
      setSaving(false);
      return;
    }
    if (account === null && props.folder !== null && here) {
      await actOnMail(props.environmentId, {
        kind: "assign",
        folder: props.folder,
        use: { kind: "account", id: result.value.id },
      });
    }
    props.onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-lg">
        <form className="contents" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>
              {account === null ? "Add an email account" : `Edit ${account.address}`}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <Field label="Email address">
                {(id) => (
                  <Input
                    id={id}
                    type="email"
                    required
                    autoFocus={account === null}
                    autoComplete="off"
                    value={address}
                    onChange={(event) => setAddress(event.currentTarget.value)}
                  />
                )}
              </Field>
              <div className="flex flex-col gap-1.5">
                <Label>Provider</Label>
                <Choice
                  size="default"
                  label="Provider"
                  value={providerId}
                  options={[
                    ...MAIL_PROVIDERS.map(({ id, name: label }) => ({ value: id, label })),
                    { value: OTHER, label: "Another provider" },
                  ]}
                  onPick={setPicked}
                />
              </div>
              {provider?.refused === undefined ? (
                <>
                  <Field label="Your name, as others see it">
                    {(id) => (
                      <Input
                        id={id}
                        maxLength={100}
                        autoComplete="off"
                        value={name}
                        onChange={(event) => setName(event.currentTarget.value)}
                      />
                    )}
                  </Field>
                  <div className="flex flex-col gap-1.5">
                    <Field label={provider?.note === undefined ? "Password" : "App password"}>
                      {(id) => (
                        <Input
                          id={id}
                          type="password"
                          autoComplete="off"
                          required={account === null}
                          placeholder={account === null ? undefined : "Saved"}
                          value={password}
                          onChange={(event) => setPassword(event.currentTarget.value)}
                        />
                      )}
                    </Field>
                    {provider?.note === undefined ? null : (
                      <p className="text-xs text-muted-foreground">
                        {provider.note}{" "}
                        {provider.help === undefined ? null : (
                          <a
                            href={provider.help}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-2"
                          >
                            How to get one
                          </a>
                        )}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Saved unencrypted on the machine running Codepit. Other programs you run
                      there, and agents with a terminal, could read it.
                    </p>
                  </div>
                  {isOther ? (
                    <>
                      <Field label="User name">
                        {(id) => (
                          <Input
                            id={id}
                            required
                            autoComplete="off"
                            value={username}
                            onChange={(event) => setTypedUser(event.currentTarget.value)}
                          />
                        )}
                      </Field>
                      <ServerFields
                        label="Incoming server (IMAP)"
                        server={imap}
                        onChange={(next) => setTypedServers({ imap: next, smtp })}
                      />
                      <ServerFields
                        label="Outgoing server (SMTP)"
                        server={smtp}
                        onChange={(next) => setTypedServers({ imap, smtp: next })}
                      />
                    </>
                  ) : null}
                  {account === null && props.folder !== null ? (
                    <Label>
                      <Checkbox checked={here} onCheckedChange={(checked) => setHere(checked)} />
                      Use it in this workspace
                    </Label>
                  ) : null}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{provider.refused}</p>
              )}
              {problem === null ? null : (
                <p role="alert" className="text-xs break-words text-destructive-foreground">
                  {problem}
                </p>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="ghost" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || provider?.refused !== undefined}>
              {saving ? "Signing in…" : account === null ? "Add account" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
