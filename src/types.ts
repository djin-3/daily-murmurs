export type Checkbox =
	| { kind: "none" }
	| { kind: "open"; raw: " [ ]" }
	| { kind: "done"; raw: " [x]" | " [X]" };

/** One memo: a list item under the memo heading of a daily note. */
export interface Memo {
	path: string;
	/** ISO date (YYYY-MM-DD) taken from the note's file name. */
	date: string;
	/** First line of the memo (0-based). */
	startLine: number;
	/** Line after the memo's last line (exclusive). */
	endLine: number;
	/** The time exactly as written in the note. */
	time: string | null;
	/** The time as "HH:mm" for sorting, when the format has an hour or minute. */
	timeKey: string | null;
	checkbox: Checkbox;
	/** The memo's lines exactly as they are in the note, newlines included. */
	raw: string;
	body: string;
	tags: string[];
}

export interface DailyConfig {
	folder: string;
	format: string;
	template: string;
}

export interface TagStat {
	tag: string;
	count: number;
}

/** Result of a pure text edit on a note. */
export type EditResult = { kind: "ok"; text: string } | { kind: "conflict" };
