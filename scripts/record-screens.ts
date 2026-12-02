#!/usr/bin/env bun
// Record what a terminal shows while Claude Code works, as a test fixture for the live preview (test/livetext.test.ts).
//
//   bun scripts/record-screens.ts <target> <seconds> <out.json> [port]
//   e.g.  bun scripts/record-screens.ts tmux:demo 60 test/fixtures/my-case.json
//
// <target> is what the page uses: "tmux:<session>", "job:<id>", "here:<…>". Run it on the machine itself (it talks to
// the local Quarterdeck), start the recording, then make Claude Code do the thing you want to capture.
// A SCREEN CONTAINS WHATEVER IS ON IT: record a throw-away session in an empty folder, and read the file before you
// commit it — paths, host names and account details show up in the banner and the status line.
import { writeFileSync } from "node:fs";
const [target, secs, out, port = "7690"] = process.argv.slice(2);
if (!target || !secs || !out) { console.error("usage: bun scripts/record-screens.ts <target> <seconds> <out.json> [port]"); process.exit(2); }
const frames: string[][] = []; let cols = 0, last = "";
const t0 = Date.now();
while (Date.now() - t0 < Number(secs) * 1000) {
  const r: any = await fetch(`http://127.0.0.1:${port}/api/screen?target=${encodeURIComponent(target)}`).then((x) => x.json()).catch(() => null);
  if (r?.lines) {
    const lines = (r.lines as string[]).map((l) => l.replace(/\s+$/, "")); const key = lines.join("\n");
    if (key !== last) { frames.push(lines); last = key; cols = r.cols; }
  }
  await Bun.sleep(300);
}
writeFileSync(out, JSON.stringify({ note: "Screens recorded every 0.3 s; repeated screens dropped.", cols, frames }));
console.log(`${frames.length} screens → ${out} — read it before committing`);
