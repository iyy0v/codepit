import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import { formatBytes } from "@codepit/shared/formatBytes";
import { PaperclipIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useRef } from "react";

import { Button } from "../../components/ui/button";
import { useAttachmentUploadProgress } from "../../hooks/useAttachmentUploadProgress";
import { retryAttachmentUpload, useAttachmentUploadStore } from "../../lib/attachmentUploadQueue";
import { type MailUpload, releaseUploads, type WrittenMail } from "./mailFiles";

function FileRow(props: {
  readonly name: string;
  readonly about: string;
  readonly problem?: string | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly onRemove: () => void;
}) {
  const { name, onRetry, problem } = props;
  return (
    <li className="flex flex-col rounded-md border border-border px-2 py-1 text-xs">
      <span className="flex items-center gap-1.5">
        <PaperclipIcon className="size-3 shrink-0 text-muted-foreground" />
        <span dir="auto" className="min-w-0 flex-1 truncate" title={name}>
          {name}
        </span>
        <span className="shrink-0 text-muted-foreground tabular-nums">{props.about}</span>
        {onRetry === undefined ? null : (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={`Upload ${name} again`}
            onClick={onRetry}
          >
            <RotateCwIcon />
          </Button>
        )}
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={`Remove ${name}`}
          onClick={props.onRemove}
        >
          <XIcon />
        </Button>
      </span>
      {problem === undefined ? null : (
        <span role="alert" className="break-words text-destructive-foreground">
          {problem}
        </span>
      )}
    </li>
  );
}

function UploadRow(props: {
  readonly environmentId: EnvironmentId;
  readonly upload: MailUpload;
  readonly onRemove: () => void;
}) {
  const { environmentId, upload: image } = props;
  const upload = useAttachmentUploadStore((state) => state.uploadsByImageId[image.id]);
  const progress = useAttachmentUploadProgress(image.id, upload);
  const isFailed = upload?.status === "failed";
  return (
    <FileRow
      name={image.name}
      about={progress ?? formatBytes(image.sizeBytes)}
      problem={isFailed ? upload.reason : undefined}
      onRetry={isFailed ? () => retryAttachmentUpload({ environmentId, image }) : undefined}
      onRemove={props.onRemove}
    />
  );
}

export function MailFiles(props: {
  readonly environmentId: EnvironmentId;
  readonly written: WrittenMail;
  readonly onChange: (patch: Partial<WrittenMail>) => void;
  readonly onAdd: (files: Iterable<File>) => void;
}) {
  const { onChange, written } = props;
  const { mail, uploads } = written;
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col items-start gap-1.5">
      {mail.files.length + uploads.length === 0 ? null : (
        <ul aria-label="Attached files" className="flex w-full flex-col gap-1">
          {mail.files.map((file) => (
            <FileRow
              key={file.kind === "received" ? `${file.folder} ${file.uid} ${file.part}` : file.id}
              name={file.name}
              about={formatBytes(file.bytes)}
              onRemove={() =>
                onChange({ mail: { ...mail, files: mail.files.filter((each) => each !== file) } })
              }
            />
          ))}
          {uploads.map((upload) => (
            <UploadRow
              key={upload.id}
              environmentId={props.environmentId}
              upload={upload}
              onRemove={() => {
                releaseUploads([upload]);
                onChange({ uploads: uploads.filter((each) => each !== upload) });
              }}
            />
          ))}
        </ul>
      )}
      <Button size="xs" variant="ghost" onClick={() => input.current?.click()}>
        <PaperclipIcon />
        Attach files
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        aria-label="Files to attach"
        className="hidden"
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          event.currentTarget.value = "";
          props.onAdd(files);
        }}
      />
    </div>
  );
}
