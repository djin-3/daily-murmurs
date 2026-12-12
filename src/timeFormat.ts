import { DATE_TOKENS, type DateToken } from "./dateFormat";

/** The time format the plugin has always written, and still reads in every vault. */
export const DEFAULT_TIME_FORMAT = "HH:mm";

const TOKEN_SOURCE: Record<DateToken, string> = {
	YYYY: "\\d{4}",
	YY: "\\d{2}",
	MM: "\\d{2}",
	DD: "\\d{2}",
	HH: "\\d{2}",
	mm: "\\d{2}",
	M: "\\d{1,2}",
	D: "\\d{1,2}",
};

interface TimeMatcher {
	/** Matches the time at the start of a memo's first line, with the spaces after it. */
	regex: RegExp;
	/** Token of each capture group, in order. */
	tokens: DateToken[];
}

export interface TimeMatch {
	/** The time exactly as written, used when the memo is written back. */
	time: string;
	/** "HH:mm" for sorting, or null when the format has no hour or minute. */
	key: string | null;
	/** The rest of the line after the time and the spaces after it. */
	rest: string;
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const cache = new Map<string, TimeMatcher | null>();

/** Builds a matcher for a time written with formatDate(pattern). Null when the pattern has no token. */
function matcherFor(pattern: string): TimeMatcher | null {
	const cached = cache.get(pattern);
	if (cached !== undefined) return cached;
	let source = "";
	const tokens: DateToken[] = [];
	let i = 0;
	while (i < pattern.length) {
		const token = DATE_TOKENS.find((t) => pattern.startsWith(t, i));
		if (token) {
			source += `(${TOKEN_SOURCE[token]})`;
			tokens.push(token);
			i += token.length;
		} else {
			source += escapeRegExp(pattern[i] ?? "");
			i += 1;
		}
	}
	const matcher = tokens.length > 0 ? { regex: new RegExp(`^(${source})[ \\t]*`), tokens } : null;
	cache.set(pattern, matcher);
	return matcher;
}

function matchWith(matcher: TimeMatcher, text: string): TimeMatch | null {
	const found = matcher.regex.exec(text);
	if (!found) return null;
	let hour: string | undefined;
	let minute: string | undefined;
	matcher.tokens.forEach((token, index) => {
		const value = found[index + 2];
		if (token === "HH") hour = value;
		if (token === "mm") minute = value;
	});
	const key = hour !== undefined || minute !== undefined ? `${hour ?? "00"}:${minute ?? "00"}` : null;
	return { time: found[1] ?? "", key, rest: text.slice(found[0].length) };
}

/**
 * Reads the time at the start of a memo's first line. The configured format and
 * HH:mm are both tried, so memos written before the format was changed keep their
 * time. When both match, the longer time wins.
 */
export function matchTime(text: string, timeFormat: string | undefined): TimeMatch | null {
	const patterns = [timeFormat?.trim() || DEFAULT_TIME_FORMAT];
	if (patterns[0] !== DEFAULT_TIME_FORMAT) patterns.push(DEFAULT_TIME_FORMAT);
	let best: TimeMatch | null = null;
	for (const pattern of patterns) {
		const matcher = matcherFor(pattern);
		if (!matcher) continue;
		const match = matchWith(matcher, text);
		if (match && (!best || match.time.length > best.time.length)) best = match;
	}
	return best;
}
