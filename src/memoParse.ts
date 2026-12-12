import { extractTags } from "./tags";
import { isBlank, sliceLines, splitText, type SplitText } from "./noteText";
import { matchTime } from "./timeFormat";
import type { Checkbox, Memo } from "./types";

/** "- [ ] 12:34 body": optional checkbox, then the rest (an optional time and the body). */
const MEMO_LINE = /^-(?: (\[[ xX]\]))? (.*)$/;
/** A # or ## heading ends the memo section. */
const SECTION_END = /^#{1,2}(?:\s|$)/;
const ANY_HEADING = /^#{1,6}(?:\s|$)/;
const LIST_ITEM = /^[-*] /;

function isHeadingLine(line: string, heading: string): boolean {
	return line.trim() === heading.trim();
}

/** Indexes of every line that is the memo heading. */
export function findHeadingLines(lines: string[], heading: string): number[] {
	const found: number[] = [];
	for (let i = 0; i < lines.length; i++) if (isHeadingLine(lines[i] ?? "", heading)) found.push(i);
	return found;
}

/** First line at or after `from` that starts a new # or ## section. */
export function findSectionEnd(lines: string[], from: number): number {
	for (let i = from; i < lines.length; i++) if (SECTION_END.test(lines[i] ?? "")) return i;
	return lines.length;
}

function isIndented(line: string): boolean {
	return line.startsWith("\t") || line.startsWith("  ");
}

function parseCheckbox(raw: string | undefined): Checkbox {
	if (raw === "[ ]") return { kind: "open", raw: " [ ]" };
	if (raw === "[x]") return { kind: "done", raw: " [x]" };
	if (raw === "[X]") return { kind: "done", raw: " [X]" };
	return { kind: "none" };
}

function dedent(line: string): string {
	if (line.startsWith("\t")) return line.slice(1);
	if (line.startsWith("  ")) return line.slice(2);
	return line;
}

/** A new list item, a heading or an unindented line ends a memo's continuation lines. */
function endsContinuation(line: string): boolean {
	return LIST_ITEM.test(line) || ANY_HEADING.test(line) || !isIndented(line);
}

/**
 * Line after the memo that starts at `start`. Indented lines continue the memo,
 * and blank lines between them belong to it too. Blank lines with no indented
 * line after them are left out, so they stay between memos.
 */
export function findMemoEnd(lines: string[], start: number, to: number): number {
	let end = start + 1;
	for (let i = start + 1; i < to; i++) {
		const line = lines[i] ?? "";
		if (isBlank(line)) continue;
		if (endsContinuation(line)) break;
		end = i + 1;
	}
	return end;
}

export interface ParseTarget {
	heading: string;
	path: string;
	date: string;
	/** Time format from the settings. HH:mm is always read too. */
	timeFormat?: string;
}

/** Every memo under each copy of the heading in a daily note. */
export function parseMemos(text: string, target: ParseTarget): Memo[] {
	const split = splitText(text);
	const headings = findHeadingLines(split.lines, target.heading);
	const memos: Memo[] = [];
	for (const line of headings) {
		const end = findSectionEnd(split.lines, line + 1);
		parseSection(split, line + 1, end, target, memos);
	}
	return memos;
}

function parseSection(split: SplitText, from: number, to: number, target: ParseTarget, out: Memo[]): void {
	let i = from;
	while (i < to) {
		const line = split.lines[i] ?? "";
		if (isBlank(line)) {
			i += 1;
			continue;
		}
		const match = MEMO_LINE.exec(line);
		if (!match) {
			i += 1;
			continue;
		}
		const end = findMemoEnd(split.lines, i, to);
		const checkbox = parseCheckbox(match[1]);
		const timed = matchTime(match[2] ?? "", target.timeFormat);
		const time = timed ? timed.time : null;
		const first = timed ? timed.rest : (match[2] ?? "");
		const rest = split.lines.slice(i + 1, end).map(dedent);
		const body = [first, ...rest].join("\n");
		out.push({
			path: target.path,
			date: target.date,
			startLine: i,
			endLine: end,
			time,
			timeKey: timed ? timed.key : null,
			checkbox,
			raw: sliceLines(split, i, end),
			body,
			tags: extractTags(body),
		});
		i = end;
	}
}
