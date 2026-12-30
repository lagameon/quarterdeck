// The text a Codex session is started with, on its way through tmux: tmux refuses a command of more than about 16 KB ("command too long"),
// so the text is left in a private file, and a fixed command (codex-start.sh) hands it to Codex as an argument, byte for byte.
import { existsSync, lstatSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boxReady } from "./qdbox";

/** Bytes. Linux takes 131,071 in one argument, macOS about a million in all arguments and the environment together; one limit for every
 *  machine, so that a text does not start on one and fail on the other. */
export const TEXT_MAX = 120_000;
const LAUNCH = join(import.meta.dir, "codex-start.sh"), STALE_MS = 60_000;

/** Why this text cannot be handed to Codex, as a sentence (`tr` puts it into the server's language); "" = it can. */
export function textRefused(text: string, tr: (key: string, vars?: Record<string, unknown>) => string): string {
  const n = Buffer.byteLength(text), num = (x: number) => x.toLocaleString("en-US");
  if (n > TEXT_MAX) return tr("The text is too long to start Codex with: it has {n} bytes, at most {max} are possible (a Chinese character counts as three). Nothing was started.", { n: num(n), max: num(TEXT_MAX) });
  return text.includes("\0") ? tr("The text contains a NUL character, which cannot be handed to Codex. Nothing was started.") : "";
}
/** Leave the text in a file only we can read. null = the folder is not ours alone. */
export function putText(dir: string, name: string, text: string): string | null {
  if (!boxReady(dir)) return null;
  const file = join(dir, `${name}-${crypto.randomUUID()}.txt`); writeFileSync(file, text, { mode: 0o600, flag: "wx" }); return file;
}
/** The command that runs `cmd` with the text of the file as its last argument. */
export const withText = (file: string, cmd: string[]) => ["/bin/sh", LAUNCH, file, ...cmd];
/** Has the file been read (codex-start.sh removes it then)? If not in time it is removed here, and what comes late starts nothing. */
export async function textTaken(file: string, ms = 10_000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(25)) if (!existsSync(file)) return true;
  if (!existsSync(file)) return true; rmSync(file, { force: true }); return false;
}
/** Texts nobody has come for: this server was stopped in the middle of a start. */
export function sweepTexts(dir: string, now = Date.now()) {
  let names: string[] = []; try { names = readdirSync(dir); } catch { return; }
  for (const n of names) if (/^cx-[0-9a-f]{4}-[0-9a-f-]{36}\.txt$/.test(n)) try { if (now - lstatSync(join(dir, n)).mtimeMs > STALE_MS) rmSync(join(dir, n)); } catch {}
}
