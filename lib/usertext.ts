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
