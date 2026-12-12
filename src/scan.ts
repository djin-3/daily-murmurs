import { isDailyNotePath } from "./dailyNote";
import { parseDate } from "./dateFormat";
import { parseMemos } from "./memoParse";
import type { MemoIndex } from "./memoIndex";
import type { DailyConfig } from "./types";

/** Memos to load before the first render. */
export const FIRST_BATCH_MEMOS = 20;
/** Files read per idle chunk after the first batch. */
const CHUNK_FILES = 20;

/** Per-file counters so a slow read never overwrites a newer change. */
export class FileEpochs {
	private gen = new Map<string, number>();

	peek(path: string): number {
		return this.gen.get(path) ?? 0;
	}

	bump(path: string): number {
		const next = this.peek(path) + 1;
		this.gen.set(path, next);
		return next;
	}

	isCurrent(path: string, gen: number): boolean {
		return this.peek(path) === gen;
	}

	reset(): void {
		this.gen.clear();
	}
}

interface DailyFile {
	path: string;
	basename: string;
	date: string;
}

/** Daily notes, newest date first. */
function listDailyFiles(files: { path: string; basename: string }[], config: DailyConfig): DailyFile[] {
	const out: DailyFile[] = [];
	const format = config.format || "YYYY-MM-DD";
	for (const file of files) {
		if (!isDailyNotePath(file.path, config)) continue;
		const date = parseDate(file.basename, format);
		if (date) out.push({ path: file.path, basename: file.basename, date });
	}
	out.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.path < b.path ? 1 : -1));
	return out;
}

function waitForIdle(): Promise<void> {
	return new Promise((resolve) => {
		const idle = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
			.requestIdleCallback;
		if (typeof idle === "function") idle(() => resolve(), { timeout: 100 });
		else setTimeout(resolve, 0);
	});
}

export interface ScanOptions {
	files: { path: string; basename: string }[];
	config: DailyConfig;
	heading: string;
	timeFormat?: string;
	read: (path: string) => Promise<string>;
	index: MemoIndex;
	firstBatchMemos?: number;
	chunkFiles?: number;
	epoch?: FileEpochs;
	isCancelled?: () => boolean;
	yieldAfter?: () => Promise<void>;
	onFirstBatch?: () => void;
	onChunk?: () => void;
	onDone?: () => void;
}

/**
 * Reads daily notes newest first: enough files for the first batch of memos
 * right away, then the rest in chunks while the app is idle.
 */
export async function scanDailyNotes(options: ScanOptions): Promise<void> {
	const firstBatch = options.firstBatchMemos ?? FIRST_BATCH_MEMOS;
	const chunk = Math.max(1, options.chunkFiles ?? CHUNK_FILES);
	const epoch = options.epoch ?? new FileEpochs();
	const cancelled = options.isCancelled ?? (() => false);
	const yieldAfter = options.yieldAfter ?? waitForIdle;
	const files = listDailyFiles(options.files, options.config);

	const load = async (file: DailyFile): Promise<void> => {
		if (cancelled()) return;
		const gen = epoch.peek(file.path);
		const text = await options.read(file.path);
		if (cancelled() || !epoch.isCurrent(file.path, gen)) return;
		const memos = parseMemos(text, { heading: options.heading, timeFormat: options.timeFormat, path: file.path, date: file.date });
		options.index.replaceFile(file.path, memos);
	};

	let i = 0;
	for (; i < files.length && !cancelled() && options.index.size() < firstBatch; i++) {
		const file = files[i];
		if (file) await load(file);
	}
	if (!cancelled()) options.onFirstBatch?.();

	while (i < files.length && !cancelled()) {
		await yieldAfter();
		if (cancelled()) return;
		const stop = Math.min(i + chunk, files.length);
		for (; i < stop && !cancelled(); i++) {
			const file = files[i];
			if (file) await load(file);
		}
		if (!cancelled()) options.onChunk?.();
	}
	if (!cancelled()) options.onDone?.();
}
