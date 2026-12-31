# Email

Codepit has a small email client next to your work: read and answer email, hand one to an agent, and, if you allow it, let agents read and write for you. It works in the desktop and web apps.

Open a workspace, then **Email** in the tool rail on the right.

## Connect an account

Click **Add an email account** and type your address. For Gmail, iCloud, Yahoo, Fastmail and Proton Mail, Codepit knows the servers. For others, pick **Another provider** and enter the IMAP server, which reads, and the SMTP server, which sends.

- Gmail, iCloud, Yahoo and Fastmail need an app password, which you create in your account's security settings.
- Proton Mail needs Proton Mail Bridge on the machine running Codepit.
- Outlook and Microsoft 365 can't be connected. They only accept Microsoft's own sign-in page, which Codepit doesn't support yet.

The password is saved unencrypted on the machine running Codepit, readable only by your account there. Your email stays on its server: Codepit loads what you open and keeps no copy. A draft lasts until you close or reload the window.

Accounts connect directly, not through the [VPN of a project](./project-vpns.md).

## An account for each workspace

Under **Accounts**, pick the account of **This workspace**, or the **Default for everything else**. A workspace can also use no email at all. The choice covers the workspace's folder, what is inside it, and its Git worktrees.

## The dot on the Email icon

It is about the account this workspace uses. Hover over the icon to read it in words.

- **Blue**: new email since you last looked at the inbox.
- **Green**: connected, nothing new.
- **Amber**: an agent waits for your answer, or the account is connecting.
- **Red**: set up, but not connected. The panel says why. Codepit tries again by itself, unless the server refused your password.

## Read and write

Search takes words, and `from:`, `to:`, `subject:`, `is:unread`, `is:flagged`, `after:2026-01-31` and `before:`.

Pictures from the internet stay blocked until you ask for them, because they tell the sender that you opened the email. Emails you write are plain text.

**Attach files** adds files from your computer. You can also drop them on the email or paste them. Forwarding brings the original's files along; remove the ones you don't want to send. An email can carry 25 MB of files, and some mail servers take less. Attached files are stored on the machine running Codepit until the email is sent or discarded, and for about a day if you close the window first.

## Add an email to a chat

**Add to chat** puts a reference to the email in the message box of the workspace's agent. Select some text first to add only that, or add the whole conversation. Click the reference to see exactly what the agent gets. It is sent to the agent's AI provider with your message.

This works even when agents can't use your email by themselves.

## Agents

Agents can't use an account until you let them. Under **Accounts**, choose for each one:

| Agents                          | What it means                                                                             |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| Can't use it                    | The default.                                                                              |
| Can read                        | They search and read all of its email, old and new.                                       |
| Can read, and send with your OK | Each email waits in the panel, with the agent's reason, until you send, change or refuse. |
| Can read and send               | They send from your address without asking.                                               |

An agent only reaches the account of its own workspace. It can't delete, move or mark email. It sees the names of attachments but not what is in them, and it can't attach files itself. You can add some before you send an email it wrote.

Only allow this when nothing in the mailbox is confidential: what agents read is sent to their AI provider. Anyone can also write you an email that tries to trick an agent, so prefer "with your OK" over letting agents send by themselves.

This covers Codepit's own email tools. An agent with a terminal runs as you, and could look for the saved password on the machine.
