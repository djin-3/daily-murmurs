import type { TFile } from "obsidian";

/** Changed files waiting to be re-read, one entry per path. */
export class PendingChanges {
	private pending = new Map<string, TFile>();

	add(path: string, file: TFile): void {
		this.pending.set(path, file);
	}

	get size(): number {
		return this.pending.size;
	}

	drain(): TFile[] {
		const files = [...this.pending.values()];
		this.pending.clear();
		return files;
	}
}
