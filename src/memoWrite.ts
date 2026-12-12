import { findHeadingLines, findSectionEnd } from "./memoParse";
import { detectNewline, isBlank, sliceLines, splitText, withTrailingNewline } from "./noteText";
import type { Checkbox, EditResult, Memo } from "./types";

const TASK_PREFIX = "[ ] ";

/** Text typed as "[ ] ..." or posted with the task toggle on becomes an open task. */
export function parseComposerInput(text: string, asTask: boolean): { body: string; checkbox: Checkbox } {
	let body = text;
	let task = asTask;
	if (body.startsWith(TASK_PREFIX)) {
		task = true;
		body = body.slice(TASK_PREFIX.length);
	}
	return { body, checkbox: task ? { kind: "open", raw: " [ ]" } : { kind: "none" } };
}

interface MemoLines {
	checkbox?: Checkbox;
	time?: string | null;
	body: string;
	newline?: string;
}

/** Writes a memo as "- [ ] HH:mm first line" plus tab-indented continuation lines. */
export function formatMemo(memo: MemoLines): string {
	const newline = memo.newline ?? "\n";
	const checkbox = memo.checkbox ?? { kind: "none" };
	const lines = memo.body.split(/\r?\n/);
	while (lines.length > 1 && (lines[lines.length - 1] ?? "").trim() === "") lines.pop();
	const first = lines[0] ?? "";
	const rest = lines.slice(1);
	let head = "-";
	if (checkbox.kind !== "none") head += checkbox.raw;
	head += " ";
	if (memo.time) head += `${memo.time} `;
	head += first;
	// A blank line inside the memo is written empty; the indented lines after it keep it in the memo.
	return [head, ...rest.map((line) => (line.trim() === "" ? "" : `\t${line}`))].join(newline) + newline;
}

/**
 * Adds a memo after the last non-blank line of the last memo heading's section,
 * or adds the heading at the end of the note when it is missing.
 */
export function insertMemo(options: {
	text: string;
	heading: string;
	time: string | null;
	body: string;
	checkbox: Checkbox;
	newline?: string;
}): { kind: "ok"; text: string } {
	const newline = options.newline ?? detectNewline(options.text);
	const memo = formatMemo({ checkbox: options.checkbox, time: options.time, body: options.body, newline });
	const text = options.text;
	const split = splitText(text);
	const headings = findHeadingLines(split.lines, options.heading);
	if (headings.length === 0) {
		let out = text;
		if (out.length > 0) out = withTrailingNewline(out, newline) + newline;
		out += options.heading + newline + memo;
		return { kind: "ok", text: out };
	}
	const heading = headings[headings.length - 1] ?? 0;
	const end = findSectionEnd(split.lines, heading + 1);
	let last = heading;
	for (let i = heading + 1; i < end; i++) if (!isBlank(split.lines[i] ?? "")) last = i;
	const insertLine = last + 1;
	const offset = insertLine < split.starts.length ? (split.starts[insertLine] ?? text.length) : text.length;
	let before = text.slice(0, offset);
	const after = text.slice(offset);
	before = withTrailingNewline(before, newline);
	return { kind: "ok", text: before + memo + after };
}

function currentRaw(text: string, memo: Memo): string {
	return sliceLines(splitText(text), memo.startLine, memo.endLine);
}

/** Rewrites a memo in place. Gives a conflict when its lines changed since it was read. */
export function replaceMemo(options: {
	text: string;
	memo: Memo;
	checkbox: Checkbox;
	time: string | null;
	body: string;
}): EditResult {
	if (currentRaw(options.text, options.memo) !== options.memo.raw) return { kind: "conflict" };
	const split = splitText(options.text);
	const start = split.starts[options.memo.startLine] ?? 0;
	const end =
		options.memo.endLine < split.starts.length
			? (split.starts[options.memo.endLine] ?? options.text.length)
			: options.text.length;
	const memo = formatMemo({ checkbox: options.checkbox, time: options.time, body: options.body, newline: split.newline });
	return { kind: "ok", text: options.text.slice(0, start) + memo + options.text.slice(end) };
}

export type RemoveResult = { kind: "ok"; text: string; extracted: string } | { kind: "conflict" };

/** Takes a memo out of the note, with one blank line after it if there is one. */
export function removeMemo(options: { text: string; memo: Memo }): RemoveResult {
	if (currentRaw(options.text, options.memo) !== options.memo.raw) return { kind: "conflict" };
	const split = splitText(options.text);
	let endLine = options.memo.endLine;
	if (endLine < split.lines.length && isBlank(split.lines[endLine] ?? "")) endLine += 1;
	const start = split.starts[options.memo.startLine] ?? 0;
	const end = endLine < split.starts.length ? (split.starts[endLine] ?? options.text.length) : options.text.length;
	return { kind: "ok", text: options.text.slice(0, start) + options.text.slice(end), extracted: options.memo.raw };
}

/**
 * Appends a removed memo to the delete note under "## <date>". The heading is
 * reused when it is already the last # or ## heading of the note.
 */
export function appendToDeleteNote(options: {
	text: string;
	sourceDate: string;
	extracted: string;
	newline?: string;
}): string {
	const newline = options.newline ?? detectNewline(options.text || "\n");
	const heading = `## ${options.sourceDate}`;
	let text = options.text;
	if (text.length > 0) text = withTrailingNewline(text, newline);
	let memo = options.extracted;
	if (!memo.endsWith(newline)) memo += newline;
	const split = splitText(text);
	let lastHeading = "";
	for (const line of split.lines) if (/^#{1,2}(?:\s|$)/.test(line)) lastHeading = line.trim();
	if (lastHeading === heading) return text + memo + (memo.endsWith(newline) ? "" : newline);
	const gap = text.length === 0 ? "" : newline;
	return text + gap + heading + newline + newline + memo;
}
