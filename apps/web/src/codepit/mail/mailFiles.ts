import type { EnvironmentId } from "@codepit/contracts/baseSchemas";
import { MAIL_FILES_BYTES, type MailFile, type MailOutgoing } from "@codepit/contracts/codepitMail";

import type { ComposerFileAttachment } from "../../composerDraftStore";
import {
  awaitAttachmentUploads,
  readAttachmentUpload,
  refreshExpiredAttachmentUploads,
  releaseAttachmentUpload,
  retryAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { randomUUID } from "../../lib/utils";
import { showProblem } from "../database/databaseClient";

/** A file from this computer; it uploads while the email is written. */
export type MailUpload = ComposerFileAttachment;

export interface WrittenMail {
  /** Its `files` are only those that came with other emails. */
  readonly mail: MailOutgoing;
  readonly uploads: ReadonlyArray<MailUpload>;
}

export const releaseUploads = (uploads: ReadonlyArray<MailUpload>) => {
  for (const { id } of uploads) releaseAttachmentUpload(id);
};

/** Starts uploading what fits, and says what doesn't. */
export function uploadFiles(
  environmentId: EnvironmentId,
  { mail, uploads }: WrittenMail,
  files: Iterable<File>,
): ReadonlyArray<MailUpload> {
  let total = [
    ...mail.files.map(({ bytes }) => bytes),
    ...uploads.map((each) => each.sizeBytes),
  ].reduce((sum, bytes) => sum + bytes, 0);
  const added: Array<MailUpload> = [];
  for (const file of files) {
    if (file.size === 0) {
      showProblem(`Could not attach ${file.name}`, "It is empty.");
      continue;
    }
    if (total + file.size > MAIL_FILES_BYTES) {
      showProblem(
        `Could not attach ${file.name}`,
        `An email can carry ${MAIL_FILES_BYTES / 1024 / 1024} MB of files.`,
      );
      continue;
    }
    total += file.size;
    const upload: MailUpload = {
      type: "file",
      id: randomUUID(),
      name: file.name.trim() || "file",
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
      file,
    };
    added.push(upload);
    startAttachmentUpload({ environmentId, image: upload });
  }
  return added;
}

/** The email with its files, once they are all on the server. */
export async function withUploads(
  environmentId: EnvironmentId,
  { mail, uploads }: WrittenMail,
): Promise<MailOutgoing> {
  if (uploads.length === 0) return mail;
  await refreshExpiredAttachmentUploads({ environmentId, images: uploads });
  for (const image of uploads) {
    if (readAttachmentUpload(image.id)?.status === "failed") {
      retryAttachmentUpload({ environmentId, image });
    }
  }
  await awaitAttachmentUploads(uploads.map(({ id }) => id));
  const files = uploads.map(({ id, mimeType, name, sizeBytes }): MailFile => {
    const upload = readAttachmentUpload(id);
    if (upload?.status !== "ready") {
      throw new Error(
        `Could not upload ${name}. ${upload?.status === "failed" ? upload.reason : "This connection can't upload files."}`,
      );
    }
    return { kind: "upload", id: upload.attachmentId, name, type: mimeType, bytes: sizeBytes };
  });
  return { ...mail, files: [...mail.files, ...files] };
}
