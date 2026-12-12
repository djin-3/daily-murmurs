import { App, Modal } from "obsidian";
import type { Memo } from "./types";

/** Asks before a memo is deleted. */
export class ConfirmDeleteModal extends Modal {
	private memo: Memo;
	private onConfirm: () => void;
	private archiveNote: string | null;

	/** archiveNote: the note the memo is also written to, or null when it is only removed. */
	constructor(app: App, memo: Memo, archiveNote: string | null, onConfirm: () => void) {
		super(app);
		this.memo = memo;
		this.archiveNote = archiveNote;
		this.onConfirm = onConfirm;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("h2", { text: "このメモを削除しますか？" });
		const message = this.archiveNote
			? `デイリーノートから取り除き、「${this.archiveNote}」に書き残します。`
			: "デイリーノートから取り除きます。別のノートには残りません。";
		contentEl.createEl("p", { text: message });
		const preview = this.memo.body.trim() || "(空)";
		contentEl.createEl("pre", { cls: "daily-murmurs-delete-preview", text: preview.slice(0, 400) });
		const actions = contentEl.createDiv({ cls: "daily-murmurs-card-actions" });
		actions.createEl("button", { cls: "daily-murmurs-btn", text: "キャンセル" }).addEventListener("click", () => this.close());
		actions
			.createEl("button", { cls: "daily-murmurs-btn daily-murmurs-btn-danger", text: "削除" })
			.addEventListener("click", () => {
				this.close();
				this.onConfirm();
			});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
