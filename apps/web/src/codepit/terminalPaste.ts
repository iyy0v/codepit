/**
 * Codepit: text waiting to be pasted into a terminal, such as a command sent from the chat. The
 * terminal's view takes it once its surface can accept input, so the paste is encoded the same way
 * as a paste from the clipboard.
 */

const POLL_MS = 100;
/** Longest wait for a new shell's prompt; shells without bracketed paste never announce one. */
const PROMPT_WAIT_MS = 3_000;
const GIVE_UP_MS = 15_000;

interface PendingPaste {
  readonly text: string;
  readonly waitForPrompt: boolean;
  readonly requestedAt: number;
}

const pending = new Map<string, PendingPaste>();
const listeners = new Set<() => void>();

export function terminalPasteKey(environmentId: string, threadId: string, terminalId: string) {
  return JSON.stringify([environmentId, threadId, terminalId]);
}

export function requestTerminalPaste(key: string, text: string, waitForPrompt: boolean) {
  pending.set(key, { text, waitForPrompt, requestedAt: Date.now() });
  for (const listener of listeners) listener();
}

export function deliverTerminalPastes(
  key: string,
  terminal: {
    readonly canPaste: () => boolean;
    readonly atPrompt: () => boolean;
    readonly paste: (text: string) => void;
  },
): () => void {
  let timer: number | undefined;
  const attempt = () => {
    window.clearTimeout(timer);
    const next = pending.get(key);
    if (!next) return;
    const waited = Date.now() - next.requestedAt;
    if (waited > GIVE_UP_MS) {
      pending.delete(key);
      return;
    }
    const ready =
      terminal.canPaste() &&
      (!next.waitForPrompt || terminal.atPrompt() || waited >= PROMPT_WAIT_MS);
    if (ready) {
      pending.delete(key);
      terminal.paste(next.text);
      return;
    }
    timer = window.setTimeout(attempt, POLL_MS);
  };
  const schedule = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(attempt, 0);
  };
  listeners.add(schedule);
  schedule();
  return () => {
    listeners.delete(schedule);
    window.clearTimeout(timer);
  };
}
