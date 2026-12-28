// Quarterdeck's way to hand a report to a coordinator as a message from another session — Claude Code's documented one:
//   claude -p "/qd-post <session id> <file>" --plugin-dir <this folder>
// A mod may send a message to another session (code.claude.com/docs/en/plugins/mods/api, "Send and receive messages between
// sessions"). The command is answered here, no model is called. See peerSend in server.ts.
export function register(on) {
  on("session.start", async ($, e, next) => { await $.command.register({ name: "qd-post", description: "Hand a message from a file to another session" }); return next(e); });
  on("command.run", { command: "qd-post" }, async ($, e) => {
    const args = String(e.args || ""), at = args.indexOf(" ");
    return { text: JSON.stringify(await $.session.send({ to: { sessionId: args.slice(0, at) }, text: String(await $.fs.read(args.slice(at + 1))) })) };
  });
}
