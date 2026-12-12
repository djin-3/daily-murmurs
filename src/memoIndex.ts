import { countTags, memoMatches, parseSearchQuery, tagWithParents } from "./tags";
import type { Memo, TagStat } from "./types";

/** All memos found so far, kept per file. */
export class MemoIndex {
	private byPath = new Map<string, Memo[]>();

	replaceFile(path: string, memos: Memo[]): void {
		if (memos.length === 0) this.byPath.delete(path);
		else this.byPath.set(path, memos);
	}

	removeFile(path: string): void {
		this.byPath.delete(path);
	}

	clear(): void {
		this.byPath.clear();
	}

	renameFile(oldPath: string, newPath: string, memos: Memo[]): void {
		this.byPath.delete(oldPath);
		this.replaceFile(newPath, memos);
	}

	/** Every memo, newest first. */
	all(): Memo[] {
		const out: Memo[] = [];
		for (const memos of this.byPath.values()) out.push(...memos);
		out.sort(newestFirst);
		return out;
	}

	filter(options: { query?: string }): Memo[] {
		const query = parseSearchQuery(options.query ?? "");
		if (query.tags.length === 0 && query.terms.length === 0) return this.all();
		return this.all().filter((memo) => memoMatches(memo, query));
	}

	tagStats(): TagStat[] {
		return countTags(this.all());
	}

	allTags(): string[] {
		const tags = new Set<string>();
		for (const memos of this.byPath.values())
			for (const memo of memos) for (const tag of memo.tags) for (const t of tagWithParents(tag)) tags.add(t);
		return [...tags].sort((a, b) => a.localeCompare(b, "ja"));
	}

	size(): number {
		let count = 0;
		for (const memos of this.byPath.values()) count += memos.length;
		return count;
	}
}

/** Newer date first; then newer time; memos with a time before those without; then lower in the note first. */
function newestFirst(a: Memo, b: Memo): number {
	if (a.date !== b.date) return a.date < b.date ? 1 : -1;
	const at = a.timeKey ?? a.time;
	const bt = b.timeKey ?? b.time;
	if (at && bt && at !== bt) return at < bt ? 1 : -1;
	if (a.time && !b.time) return -1;
	if (!a.time && b.time) return 1;
	return b.startLine - a.startLine;
}

export type RenderKind = "reset" | "refresh" | "more";

/** How many cards the list should show after a reset, a refresh or a scroll to the bottom. */
export function visibleCount(options: { total: number; shown: number; pageSize: number; kind: RenderKind }): number {
	const page = Math.max(1, options.pageSize);
	if (options.kind === "more") return Math.min(options.total, options.shown + page);
	if (options.kind === "refresh") return Math.min(options.total, Math.max(options.shown, page));
	return Math.min(options.total, page);
}
