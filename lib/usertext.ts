// A user message as it should be shown, from what Claude Code wrote into the transcript.
//   · text that arrived as a paste (everything sent from the page does) is wrapped in <pasted_content id="…"> …
//     </pasted_content id="…"> when it has several lines — the wrapper is not part of what the person wrote;
//   · a message with a picture: the image path that was sent becomes "[Image #1]" in the text, an image block, and a
//     separate note "[Image: source: <path>]" — shown as the file's name;
//   · the "Attached file:" line Quarterdeck adds stays only as long as a path follows it.
// Returns "" when nothing is left to show.
export function userText(raw: unknown): string {
  let t = String(raw ?? "");
  const src = t.trim().match(/^\[Image: source: (.+)\]$/);
  if (src) return `\u{1F5BC} ${src[1].split("/").pop()}`;
  t = t.replace(/<\/?pasted_content(?: id="[^"]*")?>\n?/g, "");
  t = t.replace(/\[Image #\d+\]/g, "");
  t = t.replace(/\n*Attached files?:\s*$/, "");
  return t.trim();
}

// A message the person sent WHILE Claude was working. Claude Code does not write it as a user line: it is queued and
// recorded as an attachment line of type "queued_command" — the same shape as a "background task finished"
// notification — and never appears as a user line afterwards. Missing it meant the message was absent from the
// conversation and its "sending…" bubble never resolved. Only what a human typed counts (humanTurn / origin "human");
// messages from other sessions, hooks and automatic continuations use the same shape and are left out.
// Returns the texts to show (a picture becomes a marker line).
export function queuedUserTexts(d: any): string[] {
  const a = d?.type === "attachment" ? d.attachment : null;
  if (!a || a.type !== "queued_command" || a.isMeta) return [];
  const origin = typeof a.origin === "string" ? a.origin : a.origin?.kind;
  if (a.humanTurn !== true && origin !== "human") return [];
  const out: string[] = [];
  if (typeof a.prompt === "string") { if (!a.prompt.trimStart().startsWith("<")) out.push(userText(a.prompt)); }
  else if (Array.isArray(a.prompt)) for (const b of a.prompt) {
    if (b?.type === "text" && !String(b.text).trimStart().startsWith("<")) out.push(userText(b.text));
    else if (b?.type === "image") out.push("\u{1F5BC} image");
  }
  return out.filter(Boolean);
}
