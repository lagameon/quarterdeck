// An answer belongs to the question it was given to. The page sends along what was on the screen (`Shown`); the server looks
// again at the moment it writes into the session's terminal, and writes nothing if that is no longer what is asked.
import { answerOf, menuSig } from "../public/home.js";
import { unwrap } from "./reports";
import type { Menu } from "../menu";

export type Shown = {
  menu?: string;            // the menu that was shown, as menuSig(); "" = none was. Absent = not compared
  pick?: Pick;              // what the key is meant to do there
  confirm?: { field: string | null; ticked: number[] };   // for Enter: the answer it hands in, as the user confirmed it (answerOf)
  act?: number;             // how far the session's record had come (its time)
  token?: string;           // the same for everything one card does about one question: several ticks, the keys of a typed answer
};
/** The option that was tapped, as it was shown (pickOf); for Enter: the row that had the cursor (n 0: "Submit"); for text: the text field. */
export type Pick = { n: number; text: string; kind: string };
/** Why this key must not be pressed in this menu, or "". Asked after askedElse, right before writing: the key does what the page said it
 *  does, or it is not pressed. Every key an answer can consist of is listed; any other is refused. */
export function keyRefused(data: string, { pick, confirm }: Shown, menu: Menu | null): "" | "typing" | "other" {
  if (!menu?.sure) return "other";
  const is = (n: number, text: string, kind: string) => !!pick && pick.n === n && pick.text === text && pick.kind === kind;
  if (/^\d{1,2}$/.test(data)) {                                                 // while the cursor is in the text field a digit is text
    if (menu.typing) return "typing";
    const o = menu.options.find((x) => String(x.n) === data); return o && o.kind !== "filled" && is(o.n, o.text, o.kind) ? "" : "other";
  }
  if (data === "\r") { if (JSON.stringify([confirm?.field, confirm?.ticked]) !== JSON.stringify(Object.values(answerOf(menu)))) return "other"; const o = menu.options.find((x) => x.selected); return (o ? is(o.n, o.text, o.kind) : menu.onSubmit && is(0, "", "submit")) ? "" : "other"; }
  if (data === "\x15" || /^\x1b\[200~[\s\S]*\x1b\[201~$/.test(data)) { const o = menu.options.find((x) => x.selected); return menu.typing && o && is(o.n, o.text, "field") ? "" : "other"; }
  return /^(?:(?:\x1b\[[AB])+|\x1b\[Z|\t|\x1b)$/.test(data) ? "" : "other";
}
/** What was last put into the session's terminal through this server, and when. */
export type Last = { at: number; token: string; menu?: string };   // `menu`: the menu that write was an answer to, as menuSig() ("" = it was not for a menu)

/** A report or notice that Quarterdeck typed into a coordinator's conversation: nobody has answered anything by it. */
const fromUs = (e: any) => { const c = e.message?.content, t = typeof c === "string" ? c : Array.isArray(c) ? String(c.find((b: any) => b?.type === "text")?.text || "") : ""; return e.type === "user" && /^\[(?:report from thread |from Quarterdeck\])/.test(unwrap(t)); };
/** Has a message been written to the record after `act`? By the messages' own time: the record also grows by other lines (a recap, the end of a turn). */
export function spokenSince(tail: string, act: number): boolean {
  for (const l of tail.split("\n")) {
    if (!l.startsWith("{") || !/"type":"(user|assistant)"/.test(l)) continue;
    try { const e = JSON.parse(l); if ((e.type === "user" || e.type === "assistant") && !e.isMeta && !e.isSidechain && Date.parse(e.timestamp) > act && !fromUs(e)) return true; } catch {}
  }
  return false;
}
/** So long after something went in, the record (or the screen) shows it; until then only `last` knows. */
export const JUST_MS = 4000;
/** Why the answer must not be given now, or "". `now`: the menu on the screen, how far the record is (0 = unknown), the end of the record (asked for only when needed), and the last thing written. */
export function askedElse(shown: Shown, now: { menu: Menu | null; act: number; tail: () => string; last?: Last; time?: number }): "" | "menu" | "moved" {
  if (typeof shown.menu === "string" && menuSig(now.menu) !== shown.menu) return "menu";
  if (typeof shown.act !== "number" || !shown.act) return "";
  // Another answer or message has just gone in, which the record does not show yet. Not so when this answer is for a menu and the one just
  // written was for a DIFFERENT menu: then the screen has moved on to this one and the page has seen it — the next question of a dialog with
  // several questions, answered right after the first. (Refusing that made every such dialog need several clicks, four seconds apart.)
  const next = !!shown.menu && now.last?.menu !== undefined && now.last.menu !== shown.menu;
  if (now.last && !next && now.last.at > shown.act && (now.time ?? Date.now()) - now.last.at < JUST_MS && now.last.token !== (shown.token || "-")) return "moved";
  if (!now.act || now.act === shown.act) return "";
  // With a menu, the menu is the question: it is still on the screen, word for word (checked above), and nothing else has just been typed
  // into the session (checked above). The record is no witness here — while a menu waits it still gets lines (the text the agent wrote just
  // before asking, a queued message, a report that came in), and what the page knew of the record may be seconds old. Taking growth for
  // "another question" refused the user's answers to a coordinator whenever a thread had reported meanwhile. What this leaves open: the same
  // menu, same title and same options, asked again in the seconds between showing and answering — the answer then goes to that one.
  if (shown.menu) return "";
  return spokenSince(now.tail(), shown.act) ? "moved" : "";
}
