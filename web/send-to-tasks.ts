// The page's call for Send to Desk, and the words the button shows for each reply.
import { postJson } from "./http.ts";

/** The server's reply: what Desk said about the item. */
export type SendReply = { result: "sent" } | { result: "already" } | { result: "down" } | { result: "refused"; error: string };

/** Send an item to Desk through the page server. Rejects when the page server itself cannot be reached. */
export async function sendToTasks(profileId: string, itemId: number): Promise<SendReply> {
  const res = await postJson("/api/send-to-tasks", { profileId, itemId });
  return (await res.json()) as SendReply;
}

/** The button's label, and a sentence for the card when something needs the owner's action. Null reply: not sent yet. */
export function sendLabel(reply: SendReply | null): { text: string; detail: string | null } {
  if (!reply) return { text: "Send to Desk", detail: null };
  switch (reply.result) {
    case "sent":
      return { text: "Sent to Desk", detail: null };
    case "already":
      return { text: "Already on Desk", detail: null };
    case "down":
      return { text: "Desk is down", detail: "Desk did not answer. Start Desk and try again." };
    case "refused":
      return { text: "Not sent", detail: `Desk refused it: ${reply.error}` };
  }
}
