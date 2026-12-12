import type { Memo, TagStat } from "./types";

const TAG_PATTERN = /(?:^|[\s(\[{（「『])#([^\s#]+)/g;

export interface TagMatch {
	start: number;
	end: number;
	tag: string;
}

/** Finds #tags in text. Trailing punctuation is dropped and number-only tags are skipped. */
export function findTags(text: string): TagMatch[] {
	const found: TagMatch[] = [];
	const re = new RegExp(TAG_PATTERN.source, "g");
	let match: RegExpExecArray | null;
	while ((match = re.exec(text))) {
		let name = match[1] ?? "";
		name = name.replace(/[.,;:!?、。！？)\]}」』]+$/u, "");
		if (!name || /^\d+$/.test(name)) continue;
		const tag = `#${name}`;
		const start = match[0].startsWith("#") ? match.index : match.index + 1;
		found.push({ start, end: start + tag.length, tag });
	}
	return found;
}

/** Tags of a text, in order of first appearance, without duplicates. */
export function extractTags(text: string): string[] {
	const tags: string[] = [];
	const seen = new Set<string>();
	for (const { tag } of findTags(text)) {
		if (seen.has(tag)) continue;
		seen.add(tag);
		tags.push(tag);
	}
	return tags;
}

/** "#a/b/c" becomes ["#a", "#a/b", "#a/b/c"]. */
export function tagWithParents(tag: string): string[] {
	const parts = (tag.startsWith("#") ? tag.slice(1) : tag).split("/").filter((p) => p.length > 0);
	const out: string[] = [];
	let current = "";
	for (const part of parts) {
		current = current ? `${current}/${part}` : part;
		out.push(`#${current}`);
	}
	return out;
}

/** True when one of the tags is the wanted tag or nested under it (case-insensitive). */
function hasTag(tags: string[], wanted: string): boolean {
	const target = (wanted.startsWith("#") ? wanted : `#${wanted}`).toLocaleLowerCase("ja");
	for (const tag of tags) {
		const lower = tag.toLocaleLowerCase("ja");
		if (lower === target || lower.startsWith(`${target}/`)) return true;
	}
	return false;
}

export interface SearchQuery {
	tags: string[];
	terms: string[];
}

/** Splits a search box value into #tags and lower-cased words. */
export function parseSearchQuery(query: string): SearchQuery {
	const tags: string[] = [];
	const terms: string[] = [];
	const seenTags = new Set<string>();
	const seenTerms = new Set<string>();
	for (const word of query
		.trim()
		.split(/\s+/)
		.filter((w) => w.length > 0)) {
		if (word.startsWith("#")) {
			const tag = word.replace(/[.,;:!?、。！？)\]}」』]+$/u, "");
			if (tag.length <= 1 || seenTags.has(tag)) continue;
			seenTags.add(tag);
			tags.push(tag);
			continue;
		}
		const term = word.toLocaleLowerCase("ja");
		if (seenTerms.has(term)) continue;
		seenTerms.add(term);
		terms.push(term);
	}
	return { tags, terms };
}

/** Every tag must match and every word must appear in the body, tags, date or time. */
export function memoMatches(memo: Memo, query: SearchQuery): boolean {
	for (const tag of query.tags) if (!hasTag(memo.tags, tag)) return false;
	if (query.terms.length === 0) return true;
	const haystack = `${memo.body}\n${memo.tags.join(" ")}\n${memo.date}\n${memo.time ?? ""}`.toLocaleLowerCase("ja");
	return query.terms.every((term) => haystack.includes(term));
}

export interface TagQuery {
	start: number;
	end: number;
	/** Text after the "#". */
	query: string;
}

/** The #word under the cursor, if the word at the cursor starts with "#". */
export function tagQueryAt(text: string, cursor: number): TagQuery | null {
	let start = Math.max(0, Math.min(cursor, text.length));
	while (start > 0 && !/\s/.test(text[start - 1] ?? "")) start -= 1;
	let end = start;
	while (end < text.length && !/\s/.test(text[end] ?? "")) end += 1;
	const word = text.slice(start, end);
	if (!word.startsWith("#")) return null;
	return { start, end, query: word.slice(1) };
}

/** Replaces the #word under the cursor with the chosen tag and a space. */
export function completeTag(text: string, cursor: number, tag: string): { text: string; cursor: number } | null {
	const q = tagQueryAt(text, cursor);
	if (!q) return null;
	const insert = `${tag.startsWith("#") ? tag : `#${tag}`} `;
	return { text: text.slice(0, q.start) + insert + text.slice(q.end), cursor: q.start + insert.length };
}

/** How many memos use each tag (parents included), most used first. */
export function countTags(memos: Memo[]): TagStat[] {
	const counts = new Map<string, number>();
	for (const memo of memos) {
		const seen = new Set<string>();
		for (const tag of memo.tags) {
			for (const t of tagWithParents(tag)) {
				if (seen.has(t)) continue;
				seen.add(t);
				counts.set(t, (counts.get(t) ?? 0) + 1);
			}
		}
	}
	return [...counts.entries()]
		.map(([tag, count]) => ({ tag, count }))
		.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "ja"));
}

/** Tags for the suggestion list: prefix matches first, then by count. */
export function suggestTags(stats: TagStat[], query: string, limit = 20): TagStat[] {
	const q = query.replace(/^#/, "").toLocaleLowerCase("ja");
	const matches = stats.filter((stat) => {
		if (!q) return true;
		const name = (stat.tag.startsWith("#") ? stat.tag.slice(1) : stat.tag).toLocaleLowerCase("ja");
		return name.startsWith(q) || name.includes(q);
	});
	matches.sort((a, b) => {
		if (q) {
			const an = a.tag.slice(a.tag.startsWith("#") ? 1 : 0).toLocaleLowerCase("ja");
			const bn = b.tag.slice(b.tag.startsWith("#") ? 1 : 0).toLocaleLowerCase("ja");
			const ar = an.startsWith(q) ? 0 : 1;
			const br = bn.startsWith(q) ? 0 : 1;
			if (ar !== br) return ar - br;
		}
		return b.count - a.count || a.tag.localeCompare(b.tag, "ja");
	});
	return matches.slice(0, limit);
}
