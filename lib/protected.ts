// macOS privacy-protected folders: touching them from a login service pops an "allow access?" dialog on that machine's screen, and the call blocks until
// someone answers it (seen: the whole server hung). Mounted volumes count, all of them, also where the home folder itself is on one.
import { join, resolve } from "node:path";
/** Is this a folder the server must never touch? `testDir`: the one folder a test has named for itself (QUARTERDECK_TEST_DIR), when $TMPDIR is on a mounted volume; nothing beside it is let through. */
export function protectedBy(home: string, platform: string, testDir = ""): (dir: string) => boolean {
  if (platform !== "darwin") return () => false; const below = (dir: string, t: string) => dir === t || dir.startsWith(t + "/");
  const own = ["Documents", "Desktop", "Downloads", "Library", "Pictures", "Movies", "Music"].map((x) => join(home, x)), test = /^\/Volumes\/[^/]+\/./.test(testDir) ? resolve(testDir) : "";
  return (dir) => own.some((t) => below(dir, t)) || (below(dir, "/Volumes") && !(test && below(resolve(dir), test)));
}
