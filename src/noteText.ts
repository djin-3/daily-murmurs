/** Line helpers that keep the note's own newline style. */

export function detectNewline(text: string): string {
	return text.includes("\r\n") ? "\r\n" : "\n";
}

export interface SplitText {
	newline: string;
	lines: string[];
	/** Character offset where each line starts. */
	starts: number[];
	text: string;
}

export function splitText(text: string): SplitText {
	const newline = detectNewline(text);
	const lines = text.split(newline);
	const starts: number[] = [];
	let offset = 0;
	for (const line of lines) {
		starts.push(offset);
		offset += line.length + newline.length;
	}
	return { newline, lines, starts, text };
}

/** Text of lines [from, to), newlines included. */
export function sliceLines(split: SplitText, from: number, to: number): string {
	const start = split.starts[from] ?? split.text.length;
	const end = to < split.starts.length ? (split.starts[to] ?? split.text.length) : split.text.length;
	return split.text.slice(start, end);
}

export function isBlank(line: string): boolean {
	return line.trim() === "";
}

export function withTrailingNewline(text: string, newline: string): string {
	return text.length === 0 || text.endsWith(newline) ? text : text + newline;
}
