import { App, Modal } from "obsidian";
import type { Memo } from "./types";

/** Asks before a memo is moved to the delete note. */
export class ConfirmDeleteModal extends Modal {
	private memo: Memo;
	private onConfirm: () => void;

	constructor(app: App, memo: Memo, onConfirm: () => void) {
		super(app);
		this.memo = memo;
		this.onConfirm = onConfirm;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("h2", { text: "このメモを削除しますか？" });
		contentEl.createEl("p", { text: "デイリーノートから取り除き、削除ノートへ移します。あとから戻せます。" });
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
