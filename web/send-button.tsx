// The Send to Desk button from DESIGN.md, shared by Today cards and Saved cards.
// useSendToTasks holds what Desk last said about one item; the button shows it.
import { useState } from "react";
import { reason } from "./http.ts";
import { sendLabel, sendToTasks, type SendReply } from "./send-to-tasks.ts";

export function useSendToTasks(profileId: string, itemId: number) {
  const [sent, setSent] = useState<SendReply | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  async function send() {
    setSending(true);
    setSendError(null);
    try {
      setSent(await sendToTasks(profileId, itemId));
    } catch (err) {
      setSent(null);
      setSendError(`The item was not sent: ${reason(err)}.`);
    } finally {
      setSending(false);
    }
  }
  const label = sendLabel(sent);
  return { send, sending, label, onDesk: sent?.result === "sent" || sent?.result === "already", error: label.detail ?? sendError };
}

export type SendState = ReturnType<typeof useSendToTasks>;

export function SendButton({ state }: { state: SendState }) {
  return (
    <button type="button" className="btn send" aria-pressed={state.onDesk} disabled={state.sending || state.onDesk} onClick={state.send}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2.5 8.5 6 12l7.5-8" />
      </svg>
      {state.sending ? "Sending…" : state.label.text}
    </button>
  );
}
