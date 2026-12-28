// The name both checks (scripts/selfcheck.ts, scripts/pjcheck.ts) give their throw-away sessions: exactly this, or this and
// a space and more ("qd self-check 3f2a · alpha" is a thread of the project check). Such a session is nobody's news.
export const SELF_NAME = "qd self-check";
export const isSelfCheck = (name: unknown) => { const n = String(name ?? ""); return n === SELF_NAME || n.startsWith(SELF_NAME + " "); };
