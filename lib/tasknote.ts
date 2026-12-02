// "A background shell / async sub-agent has finished" as Claude Code records it in a transcript.
// There are two shapes, and missing the second one left tasks "running" forever:
//   · the session was idle  → a user line whose text starts with <task-notification>
//   · the session was busy  → an attachment line of type "queued_command" with that text in attachment.prompt
const NOTE = /<task-id>([^<]+)<\/task-id>[\s\S]*?<status>([^<]+)<\/status>/;
export function taskNotification(d: any): { taskId: string; status: string } | null {
  const text = d?.type === "user" && typeof d.message?.content === "string" ? d.message.content
    : d?.type === "attachment" && d.attachment?.type === "queued_command" && typeof d.attachment.prompt === "string" ? d.attachment.prompt
    : "";
  if (!text.startsWith("<task-notification>")) return null;
  const m = text.match(NOTE);
  return m ? { taskId: m[1].trim(), status: m[2].trim() } : null;
}
