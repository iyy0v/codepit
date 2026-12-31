import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import type { MailAccount, MailAgentRequest, MailOutgoing } from "@codepit/contracts/codepitMail";
import { useId, useState, type FormEvent, type KeyboardEvent } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { showProblem } from "../database/databaseClient";
import {
  actOnMail,
  callMail,
  changeDraft,
  dropDraft,
  type MailDraft,
  problemText,
} from "./mailClient";
import { releaseUploads, uploadFiles, withUploads, type WrittenMail } from "./mailFiles";
import { MailFiles } from "./MailFiles";
import { subjectText } from "./mailText";

function MailFields(props: {
  readonly environmentId: EnvironmentId;
  readonly written: WrittenMail;
  readonly onChange: (patch: Partial<WrittenMail>) => void;
}) {
  const { environmentId, onChange, written } = props;
  const { mail } = written;
  const change = (patch: Partial<MailOutgoing>) => onChange({ mail: { ...mail, ...patch } });
  const attach = (files: Iterable<File>) =>
    onChange({ uploads: [...written.uploads, ...uploadFiles(environmentId, written, files)] });
  const id = useId();
  const [more, setMore] = useState(mail.cc !== "" || mail.bcc !== "");
  const [answering] = useState(mail.to !== "");
  const line = (field: "to" | "cc" | "bcc" | "subject", label: string) => (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0">
        <Label htmlFor={`${id}-${field}`}>{label}</Label>
      </span>
      <Input
        id={`${id}-${field}`}
        size="sm"
        dir="auto"
        autoComplete="off"
        autoFocus={field === "to" && !answering}
        placeholder={field === "to" ? "ann@example.com, bob@example.com" : undefined}
        value={mail[field]}
        onChange={(event) => change({ [field]: event.currentTarget.value })}
      />
      {field === "to" && !more ? (
        <Button size="xs" variant="ghost" onClick={() => setMore(true)}>
          Cc
        </Button>
      ) : null}
    </div>
  );
  return (
    <div
      className="flex flex-col gap-2"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        attach([...event.dataTransfer.files]);
      }}
    >
      {line("to", "To")}
      {more ? line("cc", "Cc") : null}
      {more ? line("bcc", "Bcc") : null}
      {line("subject", "Subject")}
      <Textarea
        aria-label="Message"
        size="sm"
        rows={10}
        dir="auto"
        // An answer is written above what it quotes.
        ref={(element) => {
          if (element === null || !answering || element.dataset.placed === "") return;
          element.dataset.placed = "";
          element.focus({ preventScroll: true });
          element.setSelectionRange(0, 0);
        }}
        value={mail.text}
        onChange={(event) => change({ text: event.currentTarget.value })}
        onPaste={(event) => {
          const { files, types } = event.clipboardData;
          // Office apps add a picture of the text they copy.
          if (files.length === 0 || types.includes("text/plain")) return;
          event.preventDefault();
          attach([...files]);
        }}
      />
      <MailFiles
        environmentId={environmentId}
        written={written}
        onChange={onChange}
        onAdd={attach}
      />
    </div>
  );
}

const sayRejected = (rejected: ReadonlyArray<string>) =>
  toastManager.add(
    rejected.length === 0
      ? { type: "success", title: "Email sent" }
      : {
          type: "warning",
          title: "Sent, but not to everyone",
          description: `The server didn't accept ${rejected.join(", ")}.`,
        },
  );

/** Ends by dropping the draft, sent or not. */
export function MailWrite(props: {
  readonly environmentId: EnvironmentId;
  readonly account: MailAccount;
  readonly draftKey: string;
  readonly draft: MailDraft;
}) {
  const { account, draft, draftKey, environmentId } = props;
  const send = async () => {
    changeDraft(draftKey, { sending: true });
    try {
      const { rejected } = await callMail(environmentId, account.id, {
        op: "send",
        mail: await withUploads(environmentId, draft),
      });
      dropDraft(draftKey);
      sayRejected(rejected);
    } catch (error) {
      changeDraft(draftKey, { sending: false });
      showProblem("The email wasn't sent", problemText(error));
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.sending) void send();
  };
  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3"
      onSubmit={submit}
      onKeyDown={(event: KeyboardEvent<HTMLFormElement>) => {
        if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
        event.preventDefault();
        event.currentTarget.requestSubmit();
      }}
    >
      <p className="truncate text-xs text-muted-foreground" title={account.address}>
        From {account.address}
      </p>
      <MailFields
        environmentId={environmentId}
        written={draft}
        onChange={(patch) => changeDraft(draftKey, patch)}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={draft.sending}>
          {draft.sending ? "Sending…" : "Send"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={draft.sending}
          onClick={() => dropDraft(draftKey)}
        >
          Discard
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Until it is sent, this draft is only kept in this window.
      </p>
    </form>
  );
}

/** An email an agent wrote, as it will be sent. Nothing leaves before the user says so. */
export function AgentEmail(props: {
  readonly environmentId: EnvironmentId;
  readonly account: MailAccount;
  readonly request: MailAgentRequest;
}) {
  const { account, environmentId, request } = props;
  const [written, setWritten] = useState<WrittenMail>({ mail: request.mail, uploads: [] });
  const { mail } = written;
  const [editing, setEditing] = useState(false);
  const [answered, setAnswered] = useState(false);
  const answer = async (isYes: boolean) => {
    setAnswered(true);
    try {
      const send = isYes ? await withUploads(environmentId, written) : null;
      const { id } = account;
      if (await actOnMail(environmentId, { kind: "answer", id, requestId: request.id, send })) {
        releaseUploads(written.uploads);
        return;
      }
    } catch (error) {
      showProblem("The email wasn't sent", problemText(error));
    }
    setAnswered(false);
  };
  return (
    <section
      aria-label="Email from an agent"
      className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/8 p-2 text-xs"
    >
      <p>
        An agent wants to send this from <strong>{account.address}</strong>:
      </p>
      {editing ? (
        <MailFields
          environmentId={environmentId}
          written={written}
          onChange={(patch) => setWritten((before) => ({ ...before, ...patch }))}
        />
      ) : (
        <>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 break-words select-text">
            {(["to", "cc", "bcc"] as const).map((field) =>
              mail[field] === "" ? null : (
                <div key={field} className="contents">
                  <dt className="text-muted-foreground capitalize">{field}</dt>
                  <dd dir="auto">{mail[field]}</dd>
                </div>
              ),
            )}
            <dt className="text-muted-foreground">Subject</dt>
            <dd dir="auto">{subjectText(mail.subject)}</dd>
          </dl>
          <div
            dir="auto"
            className="max-h-60 overflow-auto rounded-sm bg-background p-2 break-words whitespace-pre-wrap select-text"
          >
            {mail.text}
          </div>
        </>
      )}
      {request.reason === "" ? null : (
        <p dir="auto" className="break-words text-muted-foreground">
          Its reason: {request.reason}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="xs" disabled={answered} onClick={() => void answer(true)}>
          {answered ? "Sending…" : "Send"}
        </Button>
        {editing ? null : (
          <Button size="xs" variant="outline" disabled={answered} onClick={() => setEditing(true)}>
            Edit
          </Button>
        )}
        <Button size="xs" variant="ghost" disabled={answered} onClick={() => void answer(false)}>
          Refuse
        </Button>
      </div>
    </section>
  );
}
