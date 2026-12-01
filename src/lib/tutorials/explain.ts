// "Explain with AI": the learner's current code, explained line by line.
//
// The model is asked for one note per line or small group of lines, as
// "L4: ..." or "L4-6: ...", which this file parses into notes the page shows
// next to line numbers (clicking one moves the editor there). Pure, so the
// parsing is unit-tested; the request itself goes through lib/ai.ts.

export interface LineNote {
  from: number;
  to: number;
  text: string;
}

export const EXPLAIN_SYSTEM =
  "You are a patient Solidity tutor inside DevStation, a console for the QIE blockchain " +
  "(an EVM chain; its tokens are QIE-20, the same standard as ERC-20). The learner is new " +
  "to smart contracts. Explain the code you are given line by line, in plain English. " +
  "Reply ONLY with lines of the form `L<line>: <explanation>` or `L<first>-<last>: <explanation>`, " +
  "in order, one per meaningful line or small group of related lines. One or two short " +
  "sentences each. No markdown, no code fences, no introduction or summary. Skip blank " +
  "lines, lone braces and comments that already explain themselves. Mention gas, security " +
  "or QIE only where it genuinely matters for that line.";

/** The code with line numbers, as the model sees it. */
export function numbered(code: string): string {
  return code
    .split("\n")
    .map((l, i) => `${i + 1}| ${l}`)
    .join("\n");
}

const NOTE = /^\s*[-*]?\s*L(\d+)(?:\s*[-–]\s*L?(\d+))?\s*[:.)]\s*(.+?)\s*$/i;

/** Notes from the model's reply. Partial replies (while streaming) are fine:
 *  the last, unfinished line is left out until it ends. */
export function parseLineNotes(reply: string, lineCount: number, complete = true): LineNote[] {
  const lines = reply.split("\n");
  if (!complete) lines.pop();
  const notes: LineNote[] = [];
  for (const line of lines) {
    const m = NOTE.exec(line);
    if (!m) continue;
    let from = Number(m[1]);
    let to = m[2] ? Number(m[2]) : from;
    if (to < from) [from, to] = [to, from];
    if (from < 1 || from > lineCount) continue;
    to = Math.min(to, lineCount);
    const text = m[3].replace(/`/g, "");
    if (text) notes.push({ from, to, text });
  }
  return notes.sort((a, b) => a.from - b.from);
}
