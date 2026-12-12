/** Tokens understood by formatDate / parseDate, longest first. */
export const DATE_TOKENS = ["YYYY", "YY", "MM", "DD", "HH", "mm", "M", "D"] as const;
export type DateToken = (typeof DATE_TOKENS)[number];

function tokenValues(date: Date): Record<DateToken, string> {
	return {
		YYYY: String(date.getFullYear()),
		YY: String(date.getFullYear()).slice(-2),
		MM: String(date.getMonth() + 1).padStart(2, "0"),
		DD: String(date.getDate()).padStart(2, "0"),
		HH: String(date.getHours()).padStart(2, "0"),
		mm: String(date.getMinutes()).padStart(2, "0"),
		M: String(date.getMonth() + 1),
		D: String(date.getDate()),
	};
}

/** Formats a date with a small moment-like pattern (only the tokens above). */
export function formatDate(date: Date, pattern: string): string {
	const values = tokenValues(date);
	let out = "";
	let i = 0;
	while (i < pattern.length) {
		const token = DATE_TOKENS.find((t) => pattern.startsWith(t, i));
		if (token) {
			out += values[token];
			i += token.length;
		} else {
			out += pattern[i] ?? "";
			i += 1;
		}
	}
	return out;
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function patternToRegExp(pattern: string): RegExp {
	const parts: Record<DateToken, string> = {
		YYYY: "\\d{4}",
		YY: "\\d{2}",
		MM: "\\d{2}",
		DD: "\\d{2}",
		HH: "\\d{2}",
		mm: "\\d{2}",
		M: "\\d{1,2}",
		D: "\\d{1,2}",
	};
	let source = "";
	let i = 0;
	while (i < pattern.length) {
		const token = DATE_TOKENS.find((t) => pattern.startsWith(t, i));
		if (token) {
			source += parts[token];
			i += token.length;
		} else {
			source += escapeRegExp(pattern[i] ?? "");
			i += 1;
		}
	}
	return new RegExp(`^${source}$`);
}

/**
 * Reads a file name back into an ISO date (YYYY-MM-DD) using the given pattern.
 * Returns null when the name does not match.
 */
export function parseDate(text: string, pattern: string): string | null {
	if (!patternToRegExp(pattern).test(text)) return null;
	const parts = extractTokens(text, pattern);
	if (!parts) return null;
	const year = parts.YYYY ?? (parts.YY ? `20${parts.YY}` : null);
	if (!year) return null;
	const month = parts.MM ?? parts.M;
	const day = parts.DD ?? parts.D;
	if (!month || !day) return null;
	const mm = month.padStart(2, "0");
	const dd = day.padStart(2, "0");
	if (mm === "00" || dd === "00") return null;
	return `${year}-${mm}-${dd}`;
}

function extractTokens(text: string, pattern: string): Partial<Record<DateToken, string>> | null {
	const parts: Partial<Record<DateToken, string>> = {};
	let p = 0;
	let t = 0;
	while (p < pattern.length) {
		const token = DATE_TOKENS.find((tok) => pattern.startsWith(tok, p));
		if (token) {
			const width = token === "M" || token === "D" ? 0 : token.length;
			if (width === 0) {
				// Variable width: read up to the next literal in the pattern.
				const stop = pattern[p + token.length];
				let end = t;
				if (stop === undefined) end = text.length;
				else while (end < text.length && text[end] !== stop) end += 1;
				const value = text.slice(t, end);
				if (!/^\d{1,2}$/.test(value)) return null;
				parts[token] = value;
				t = end;
			} else {
				const value = text.slice(t, t + width);
				if (value.length !== width || !/^\d+$/.test(value)) return null;
				parts[token] = value;
				t += width;
			}
			p += token.length;
		} else {
			if (text[t] !== pattern[p]) return null;
			p += 1;
			t += 1;
		}
	}
	if (t !== text.length) return null;
	return parts;
}

/** Label shown on a memo card: 今日 / MM/DD / YYYY/MM/DD, plus the time if any. */
export function formatStamp(date: string, time: string | null, now: Date = new Date()): string {
	const today = formatDate(now, "YYYY-MM-DD");
	const t = time ?? "";
	if (date === today) return t ? `今日 ${t}` : "今日";
	const year = date.slice(0, 4);
	const monthDay = `${date.slice(5, 7)}/${date.slice(8, 10)}`;
	if (year === String(now.getFullYear())) return t ? `${monthDay} ${t}` : monthDay;
	const full = `${year}/${monthDay}`;
	return t ? `${full} ${t}` : full;
}
