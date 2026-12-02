// User messages as Claude Code 2.1.332 recorded them (taken from real transcripts, paths shortened).
import { expect, test } from "bun:test";
import { userText } from "../lib/usertext";

test("a one-line message is left alone", () => expect(userText("Keep 3 retries with backoff")).toBe("Keep 3 retries with backoff"));
test("a pasted multi-line message loses its wrapper", () => {
  const raw = '\n\n<pasted_content id="d822">\nWhat is the secret word in the attached file? Reply with the word only.\n\nAttached file:\n/home/alex/shop/.quarterdeck/uploads/1202175656z6-notes.txt\n</pasted_content id="d822">\n';
  expect(userText(raw)).toBe("What is the secret word in the attached file? Reply with the word only.\n\nAttached file:\n/home/alex/shop/.quarterdeck/uploads/1202175656z6-notes.txt");
});
test("a message with a picture: the words, then the picture by name", () => {
  expect(userText("[Image #1]Which app is shown in the attached screenshot? Answer in one short sentence.\n\nAttached file:")).toBe("Which app is shown in the attached screenshot? Answer in one short sentence.");
  expect(userText("[Image: source: /home/alex/shop/.quarterdeck/uploads/1202175513r4-shot.png]")).toBe("\u{1F5BC} 1202175513r4-shot.png");
});
test("a picture sent without words leaves no empty bubble", () => expect(userText("[Image #3]Attached file:")).toBe(""));
test("words that only look like the markers are kept", () => {
  expect(userText("see [Image: source: x] in the docs")).toBe("see [Image: source: x] in the docs");
  expect(userText("Attached files: are handled by the server")).toBe("Attached files: are handled by the server");
});
