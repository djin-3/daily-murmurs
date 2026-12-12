import { MarkdownView, Notice, Plugin, TAbstractFile, TFile, WorkspaceLeaf, normalizePath } from "obsidian";
import { dailyNotePath, ensureFolder, getOrCreateDailyNote, isDailyNotePath, resolveDailyConfig, shouldScanOnStartup } from "./dailyNote";
import { formatDate, parseDate } from "./dateFormat";
import { ConfirmDeleteModal } from "./deleteModal";
import { MemoIndex } from "./memoIndex";
import { parseMemos } from "./memoParse";
import { appendToDeleteNote, insertMemo, parseComposerInput, removeMemo, replaceMemo } from "./memoWrite";
import { PendingChanges } from "./pendingChanges";
import { FIRST_BATCH_MEMOS, FileEpochs, scanDailyNotes } from "./scan";
import { DEFAULT_SETTINGS, DailyMurmursSettingTab, loadSettings, type DailyMurmursSettings } from "./settings";
import type { Checkbox, DailyConfig, EditResult, Memo } from "./types";
import { DailyMurmursView, VIEW_TYPE } from "./view";

type ScanStatus = "idle" | "scanning" | "ready";

export default class DailyMurmursPlugin extends Plugin {
	settings: DailyMurmursSettings = { ...DEFAULT_SETTINGS };
	index = new MemoIndex();
	private startCancelled = false;
	private scanStatus: ScanStatus = "idle";
	/** Bumped to cancel a running scan. */
	private scanGen = 0;
	private listening = false;
	private indexReady: Promise<void> | null = null;
	private epochs = new FileEpochs();
	private pendingChanges = new PendingChanges();
	private flushTimer: number | null = null;
	/** Text last read into the index for each file, so a re-read of the same text is skipped. */
	private appliedText = new Map<string, string>();
	/** One post at a time, whichever view or key started it. */
	private posting = false;

	async onload(): Promise<void> {
		this.settings = loadSettings(await this.loadData());
		this.registerView(VIEW_TYPE, (leaf) => new DailyMurmursView(leaf, this));
		this.addRibbonIcon("message-circle", "日常の呟き", () => void this.activateView());
		this.addCommand({
			id: "open-view",
			name: "サイドバーを開く",
			callback: () => void this.activateView(),
		});
		this.addSettingTab(new DailyMurmursSettingTab(this.app, this));
		this.register(() => {
			this.startCancelled = true;
			this.scanGen += 1;
			this.clearFlushTimer();
		});
		this.app.workspace.onLayoutReady(() => {
			this.startAfterLayout();
		});
	}

	onunload(): void {
		this.startCancelled = true;
		this.clearFlushTimer();
		this.app.workspace.detachLeavesOfType(VIEW_TYPE);
	}

	/** Scans right away only when the timeline was left open; otherwise the first open starts it. */
	private async startAfterLayout(): Promise<void> {
		if (this.startCancelled) return;
		if (shouldScanOnStartup(this.app.workspace.getLeavesOfType(VIEW_TYPE).length)) this.ensureIndex();
	}

	isScanComplete(): boolean {
		return this.scanStatus === "ready";
	}

	private async ensureIndex(): Promise<void> {
		this.indexReady ??= this.runScan();
		await this.indexReady;
	}

	private listenForVaultChanges(): void {
		if (this.listening) return;
		this.listening = true;
		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (file instanceof TFile) this.queueFileChange(file);
			}),
		);
		this.registerEvent(
			this.app.vault.on("create", (file) => {
				if (file instanceof TFile) this.queueFileChange(file);
			}),
		);
		this.registerEvent(
			this.app.vault.on("delete", (file) => {
				if (file instanceof TFile) this.onFileDelete(file);
			}),
		);
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				if (file instanceof TFile) this.onFileRename(file, oldPath);
			}),
		);
	}

	/** Changes are batched and re-read 200 ms after the last one. */
	private queueFileChange(file: TFile): void {
		this.pendingChanges.add(file.path, file);
		if (this.scanStatus === "idle") return;
		this.clearFlushTimer();
		this.flushTimer = window.setTimeout(() => {
			this.flushTimer = null;
			this.flushFileChanges();
		}, 200);
	}

	private clearFlushTimer(): void {
		if (this.flushTimer === null) return;
		window.clearTimeout(this.flushTimer);
		this.flushTimer = null;
	}

	private async flushFileChanges(): Promise<void> {
		const files = this.pendingChanges.drain();
		if (files.length === 0) return;
		const config = this.dailyConfig();
		let changed = false;
		for (const file of files) {
			if (!isDailyNotePath(file.path, config)) continue;
			const text = await this.app.vault.cachedRead(file);
			// The plugin's own writes are already in the index; skip redrawing the list for them.
			if (this.appliedText.get(file.path) === text) continue;
			this.applyFileMemos(file, await this.readMemos(file, config, text), text);
			changed = true;
		}
		if (changed) this.refreshViews();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	dailyConfig(): DailyConfig {
		return resolveDailyConfig(this.app, this.settings);
	}

	todayPath(): string {
		return dailyNotePath(this.dailyConfig());
	}

	async activateView(): Promise<void> {
		const { workspace } = this.app;
		const existing = workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (existing) {
			workspace.revealLeaf(existing);
			const view = existing.view;
			if (view instanceof DailyMurmursView) view.focusComposer();
			this.ensureIndex();
			return;
		}
		const leaf = this.preferredSideLeaf();
		if (!leaf) return;
		await leaf.setViewState({ type: VIEW_TYPE, active: true });
		workspace.revealLeaf(leaf);
		this.ensureIndex();
	}

	private preferredSideLeaf(): WorkspaceLeaf | null {
		return this.settings.sidebarSide === "left"
			? this.app.workspace.getLeftLeaf(false)
			: this.app.workspace.getRightLeaf(false);
	}

	private leafIsOnPreferredSide(leaf: WorkspaceLeaf): boolean {
		const root = leaf.getRoot();
		const { workspace } = this.app;
		return this.settings.sidebarSide === "left" ? root === workspace.leftSplit : root === workspace.rightSplit;
	}

	async moveViewToPreferredSide(): Promise<void> {
		const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (!leaf) return;
		if (this.leafIsOnPreferredSide(leaf)) {
			this.app.workspace.revealLeaf(leaf);
			return;
		}
		const target = this.preferredSideLeaf();
		if (!target || target === leaf) {
			this.app.workspace.revealLeaf(leaf);
			return;
		}
		const state = leaf.getViewState();
		await target.setViewState({ ...state, type: VIEW_TYPE, active: true });
		leaf.detach();
		this.app.workspace.revealLeaf(target);
	}

	async rebuildIndex(): Promise<void> {
		this.scanGen += 1;
		this.index.clear();
		this.appliedText.clear();
		this.epochs.reset();
		this.scanStatus = "idle";
		this.indexReady = this.runScan();
		this.refreshViews();
		await this.indexReady;
	}

	private async runScan(): Promise<void> {
		const gen = this.scanGen;
		this.scanStatus = "scanning";
		this.listenForVaultChanges();
		this.refreshViews();
		const config = this.dailyConfig();
		await scanDailyNotes({
			files: this.app.vault.getMarkdownFiles(),
			config,
			heading: this.settings.heading,
			timeFormat: this.settings.timeFormat,
			read: async (path) => {
				const file = this.app.vault.getAbstractFileByPath(path);
				return file instanceof TFile ? this.app.vault.cachedRead(file) : "";
			},
			index: this.index,
			firstBatchMemos: FIRST_BATCH_MEMOS,
			isCancelled: () => this.startCancelled || this.scanGen !== gen,
			epoch: this.epochs,
			onFirstBatch: () => {
				if (this.scanGen === gen) this.refreshViews();
			},
			onChunk: () => {
				if (this.scanGen === gen) this.refreshViews();
			},
		});
		if (this.startCancelled || this.scanGen !== gen) return;
		await this.flushFileChanges();
		if (this.scanGen === gen) {
			this.scanStatus = "ready";
			this.refreshViews();
		}
	}

	private async readMemos(file: TFile, config: DailyConfig, text?: string): Promise<Memo[]> {
		const date = parseDate(file.basename, config.format || "YYYY-MM-DD");
		if (!date) return [];
		const content = text ?? (await this.app.vault.cachedRead(file));
		return parseMemos(content, { heading: this.settings.heading, timeFormat: this.settings.timeFormat, path: file.path, date });
	}

	private applyFileMemos(file: TFile, memos: Memo[], text?: string): void {
		this.epochs.bump(file.path);
		this.index.replaceFile(file.path, memos);
		if (text === undefined) this.appliedText.delete(file.path);
		else this.appliedText.set(file.path, text);
	}

	/** Re-reads one file into the index, using the text just written when given. */
	private async syncFile(file: TFile, text?: string): Promise<void> {
		const config = this.dailyConfig();
		if (!isDailyNotePath(file.path, config)) return;
		this.applyFileMemos(file, await this.readMemos(file, config, text), text);
		this.refreshViews();
	}

	private onFileDelete(file: TFile): void {
		this.appliedText.delete(file.path);
		this.epochs.bump(file.path);
		this.index.removeFile(file.path);
		this.refreshViews();
	}

	private async onFileRename(file: TFile, oldPath: string): Promise<void> {
		const config = this.dailyConfig();
		this.appliedText.delete(oldPath);
		this.epochs.bump(oldPath);
		this.index.removeFile(oldPath);
		if (isDailyNotePath(file.path, config)) {
			this.epochs.bump(file.path);
			this.index.replaceFile(file.path, await this.readMemos(file, config));
		}
		this.refreshViews();
	}

	refreshViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof DailyMurmursView) view.refresh();
		}
	}

	/** Adds a memo to today's daily note, creating the note if needed. */
	async postMemo(text: string, asTask = false): Promise<boolean> {
		const input = parseComposerInput(text, asTask);
		if (!hasText(input.body)) {
			new Notice("本文が空です");
			return false;
		}
		if (this.posting) return false;
		this.posting = true;
		try {
			return await this.writeMemo(input);
		} finally {
			this.posting = false;
		}
	}

	private async writeMemo(input: { body: string; checkbox: Checkbox }): Promise<boolean> {
		const config = this.dailyConfig();
		const now = new Date();
		const time = formatDate(now, this.settings.timeFormat || "HH:mm");
		let file: TFile;
		try {
			file = await getOrCreateDailyNote(this.app, config, now);
		} catch (error) {
			console.error("daily-murmurs: could not create today's daily note", error);
			new Notice("今日のデイリーノートを作れませんでした");
			return false;
		}
		let written = "";
		await this.app.vault.process(file, (content) => {
			written = insertMemo({
				text: content,
				heading: this.settings.heading,
				time,
				body: input.body,
				checkbox: input.checkbox,
			}).text;
			return written;
		});
		await this.syncFile(file, written);
		new Notice("投稿しました");
		return true;
	}

	async editMemo(memo: Memo, body: string): Promise<boolean> {
		const file = this.app.vault.getAbstractFileByPath(memo.path);
		if (!(file instanceof TFile)) {
			new Notice("ノートが見つかりません");
			return false;
		}
		const saved = await this.processMemo(file, (text) =>
			replaceMemo({ text, memo, checkbox: memo.checkbox, time: memo.time, body }),
		);
		if (!saved) return false;
		new Notice("保存しました");
		return true;
	}

	async toggleMemo(memo: Memo): Promise<boolean> {
		if (memo.checkbox.kind === "none") return false;
		const file = this.app.vault.getAbstractFileByPath(memo.path);
		if (!(file instanceof TFile)) return false;
		const checkbox: Checkbox = memo.checkbox.kind === "open" ? { kind: "done", raw: " [x]" } : { kind: "open", raw: " [ ]" };
		return this.processMemo(file, (text) => replaceMemo({ text, memo, checkbox, time: memo.time, body: memo.body }));
	}

	confirmDelete(memo: Memo): void {
		const archiveNote = this.settings.archiveDeleted ? normalizePath(this.settings.deleteNotePath) : null;
		new ConfirmDeleteModal(this.app, memo, archiveNote, () => void this.deleteMemo(memo)).open();
	}

	/**
	 * Removes the memo from its daily note. When archiving is on, the memo is
	 * written to the delete note first, so a failed write never loses it.
	 */
	private async deleteMemo(memo: Memo): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(memo.path);
		if (!(file instanceof TFile)) {
			new Notice("ノートが見つかりません");
			return;
		}
		if (this.settings.archiveDeleted) {
			// Check the memo is still as it was read before copying it anywhere.
			if (removeMemo({ text: await this.app.vault.read(file), memo }).kind === "conflict") {
				new Notice("ノートが他で変更されているため、削除できませんでした。タイムラインを更新します。");
				await this.syncFile(file);
				return;
			}
			try {
				await this.appendDeleted(memo.date, memo.raw);
			} catch (error) {
				console.error("daily-murmurs: failed to write the deleted memo to the delete note", error);
				new Notice("削除ノートに書き残せなかったため、メモは消していません");
				return;
			}
		}
		const removed = await this.processMemo(file, (text) => removeMemo({ text, memo }));
		if (!removed) {
			if (this.settings.archiveDeleted) new Notice("削除ノートには書き残しましたが、デイリーノートからは消せませんでした");
			return;
		}
		new Notice("メモを削除しました");
	}

	private async appendDeleted(sourceDate: string, extracted: string): Promise<void> {
		const path = normalizePath(this.settings.deleteNotePath);
		const slash = path.lastIndexOf("/");
		if (slash >= 0) await ensureFolder(this.app, path.slice(0, slash));
		let file: TAbstractFile | null = this.app.vault.getAbstractFileByPath(path);
		if (!file) file = await this.app.vault.create(path, "");
		if (!(file instanceof TFile)) throw new Error(`delete note is not a file: ${path}`);
		await this.app.vault.process(file, (text) => appendToDeleteNote({ text, sourceDate, extracted }));
	}

	/**
	 * Applies an edit inside Vault.process. On a conflict the note is left as it
	 * is, the user is told, and the file is re-read.
	 */
	private async processMemo(file: TFile, edit: (text: string) => EditResult): Promise<boolean> {
		let written: string | null = null;
		await this.app.vault.process(file, (text) => {
			const result = edit(text);
			if (result.kind === "conflict") return text;
			written = result.text;
			return result.text;
		});
		if (written === null) {
			new Notice("ノートが他で変更されているため、保存できませんでした。タイムラインを更新します。");
			await this.syncFile(file);
			return false;
		}
		await this.syncFile(file, written);
		return true;
	}

	/** Opens the daily note at the memo's line. */
	async revealMemo(memo: Memo): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(memo.path);
		if (!(file instanceof TFile)) {
			new Notice("ノートが見つかりません");
			return;
		}
		const leaf = this.app.workspace.getLeaf(false);
		await leaf.openFile(file, { eState: { line: memo.startLine } });
		const view = leaf.view;
		if (view instanceof MarkdownView) {
			view.editor.setCursor({ line: memo.startLine, ch: 0 });
			view.editor.scrollIntoView({ from: { line: memo.startLine, ch: 0 }, to: { line: memo.startLine, ch: 0 } }, true);
		}
	}

	/** Saves an image as an attachment next to the note and returns its embed. */
	async saveImage(file: File, sourcePath: string): Promise<string | null> {
		try {
			const ext = imageExtension(file);
			const stamp = `${formatDate(new Date(), "YYYYMMDDHHmm")}${String(new Date().getSeconds()).padStart(2, "0")}`;
			const name = file.name && /\.\w+$/.test(file.name) ? file.name : `Pasted image ${stamp}.${ext}`;
			const path = await Promise.resolve(this.app.fileManager.getAvailablePathForAttachment(name, sourcePath));
			await this.app.vault.createBinary(path, await file.arrayBuffer());
			return `![[${path.split("/").pop() ?? path}]]`;
		} catch (error) {
			console.error("daily-murmurs: could not save the image", error);
			new Notice("画像を保存できませんでした");
			return null;
		}
	}
}

function hasText(text: string): boolean {
	return text.trim().length > 0;
}

function imageExtension(file: File): string {
	const fromName = file.name.split(".").pop();
	if (fromName && fromName !== file.name) return fromName;
	const subtype = file.type.split("/")[1];
	return subtype === "jpeg" ? "jpg" : subtype || "png";
}
