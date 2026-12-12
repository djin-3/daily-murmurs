import { ItemView, MarkdownRenderer, Platform, WorkspaceLeaf, setIcon } from "obsidian";
import { formatStamp } from "./dateFormat";
import type DailyMurmursPlugin from "./main";
import { visibleCount, type RenderKind } from "./memoIndex";
import { linkifyTags } from "./tagLinks";
import { TagSuggest } from "./tagSuggest";
import type { Memo } from "./types";
import { SCAN_HINT, emptyMessage, isComposing, isInteractiveTarget, movedBeyond, shouldEnterEdit } from "./viewLogic";

export const VIEW_TYPE = "daily-murmurs";

/** Sidebar timeline: search, composer and memo cards. */
export class DailyMurmursView extends ItemView {
	plugin: DailyMurmursPlugin;
	private query = "";
	private searchOpen = false;
	private shown = 0;
	private editingKey: string | null = null;
	private inputEl: HTMLTextAreaElement | null = null;
	private searchEl: HTMLInputElement | null = null;
	private searchWrapEl: HTMLDivElement | null = null;
	private searchBtnEl: HTMLButtonElement | null = null;
	private suggest: TagSuggest | null = null;
	private suggestHost: HTMLDivElement | null = null;
	private listEl: HTMLDivElement | null = null;
	private emptyEl: HTMLDivElement | null = null;
	private hintEl: HTMLDivElement | null = null;
	private taskBtnEl: HTMLButtonElement | null = null;
	private postBtnEl: HTMLButtonElement | null = null;
	/** True from the tap on 投稿 until the memo is written or the post fails. */
	private posting = false;
	private composerEl: HTMLDivElement | null = null;
	private composerToggleEl: HTMLButtonElement | null = null;
	private taskToggle = false;
	private composerOpen = true;
	private editEl: HTMLTextAreaElement | null = null;
	private resizeObserver: ResizeObserver | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: DailyMurmursPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return "日常の呟き";
	}

	getIcon(): string {
		return "message-circle";
	}

	async onOpen(): Promise<void> {
		this.composerOpen = this.plugin.settings.composerOpenByDefault;
		this.renderShell();
		this.renderList("reset");
	}

	async onClose(): Promise<void> {
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.inputEl = null;
		this.suggest?.destroy();
		this.suggest = null;
		this.suggestHost?.remove();
		this.suggestHost = null;
		this.containerEl.removeClass("daily-murmurs-leaf");
		this.searchEl = null;
		this.searchWrapEl = null;
		this.searchBtnEl = null;
		this.listEl = null;
		this.emptyEl = null;
		this.hintEl = null;
		this.taskBtnEl = null;
		this.composerEl = null;
		this.editEl = null;
		this.composerToggleEl = null;
	}

	/** Re-renders after index changes, keeping the scroll position. Skipped while the edited memo still exists. */
	refresh(): void {
		if (!this.listEl) return;
		if (this.editingKey) {
			if (this.filtered().some((memo) => this.memoKey(memo) === this.editingKey)) return;
			this.editingKey = null;
		}
		const scrollTop = this.listEl.scrollTop;
		this.renderList("refresh");
		this.listEl.scrollTop = scrollTop;
	}

	focusComposer(): void {
		if (!this.composerOpen) {
			this.composerOpen = true;
			this.syncComposer();
		}
		this.inputEl?.focus();
	}

	private pageSize(): number {
		return Math.max(1, this.plugin.settings.displayCount || 50);
	}

	/** The suggestion popup lives in the leaf container so the list's scrolling doesn't clip it. */
	private ensureSuggestHost(): HTMLDivElement {
		if (this.suggestHost) return this.suggestHost;
		this.containerEl.addClass("daily-murmurs-leaf");
		this.suggestHost = this.containerEl.createDiv({ cls: "daily-murmurs-suggest-host" });
		return this.suggestHost;
	}

	private renderShell(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass("daily-murmurs-root");
		this.suggest?.destroy();
		this.suggest = new TagSuggest(() => this.plugin.index.tagStats(), this.ensureSuggestHost());

		const header = root.createDiv({ cls: "daily-murmurs-header" });
		const searchWrap = header.createDiv({ cls: "daily-murmurs-search-wrap" });
		this.searchWrapEl = searchWrap;
		const searchBtn = searchWrap.createEl("button", {
			cls: "clickable-icon daily-murmurs-search-toggle",
			attr: { type: "button", "aria-label": "検索を開く" },
		});
		setIcon(searchBtn, "search");
		this.searchBtnEl = searchBtn;
		searchBtn.addEventListener("click", () => {
			if (this.searchOpen) this.searchEl?.focus();
			else this.openSearch();
		});

		const search = searchWrap.createEl("input", {
			cls: "daily-murmurs-search",
			attr: {
				type: "search",
				placeholder: "検索（#タグ 語句）",
				enterkeyhint: "search",
				tabindex: "-1",
				"aria-hidden": "true",
			},
		});
		this.searchEl = search;
		search.addEventListener("input", () => {
			this.query = search.value;
			this.renderList("reset");
		});
		search.addEventListener("keydown", (event) => {
			if (isComposing(event)) return;
			if (event.key === "Escape" && !this.suggest?.isOpen()) {
				event.preventDefault();
				this.closeSearch();
			}
		});
		search.addEventListener("blur", () => {
			window.setTimeout(() => {
				if (this.suggest?.isOpen()) return;
				const active = document.activeElement;
				if (active && searchWrap.contains(active)) return;
				if ((this.searchEl?.value ?? "").trim()) return;
				this.closeSearch();
			}, 0);
		});
		this.suggest.attach(search);

		const composerToggle = header.createEl("button", {
			cls: "clickable-icon daily-murmurs-composer-toggle",
			attr: { type: "button" },
		});
		this.composerToggleEl = composerToggle;
		composerToggle.addEventListener("click", () => {
			this.composerOpen = !this.composerOpen;
			this.syncComposer();
			if (this.composerOpen) this.inputEl?.focus();
		});

		const composer = root.createDiv({ cls: "daily-murmurs-compose" });
		this.composerEl = composer;
		const input = composer.createEl("textarea", {
			cls: "daily-murmurs-input",
			attr: { placeholder: "メモを書く", rows: "3" },
		});
		this.inputEl = input;
		input.addEventListener("keydown", (event) => {
			if (isComposing(event)) return;
			if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
				event.preventDefault();
				this.submit();
			}
		});
		this.bindImageInsert(input, () => this.plugin.todayPath());
		this.bindAutosize(input);
		this.suggest.attach(input);

		const actions = composer.createDiv({ cls: "daily-murmurs-compose-actions" });
		const taskBtn = actions.createEl("button", {
			cls: "clickable-icon daily-murmurs-task-toggle",
			attr: { type: "button", "aria-label": "タスクとして投稿" },
		});
		this.taskBtnEl = taskBtn;
		taskBtn.addEventListener("click", () => {
			this.taskToggle = !this.taskToggle;
			this.syncTaskButton();
		});
		this.syncTaskButton();
		const postBtn = actions.createEl("button", { cls: "mod-cta daily-murmurs-post", text: "投稿", attr: { type: "button" } });
		this.postBtnEl = postBtn;
		// Keep the focus in the textarea: on a phone, moving it closes the keyboard,
		// the layout jumps and the first tap can miss the button.
		postBtn.addEventListener("mousedown", (event) => event.preventDefault());
		taskBtn.addEventListener("mousedown", (event) => event.preventDefault());
		postBtn.addEventListener("click", () => void this.submit());

		this.syncComposer();
		this.watchSize();
		this.autosize(input);

		this.hintEl = root.createDiv({ cls: "daily-murmurs-scan-hint" });
		this.hintEl.hide();
		this.listEl = root.createDiv({ cls: "daily-murmurs-list" });
		this.listEl.addEventListener("scroll", () => this.onScroll());
		this.emptyEl = root.createDiv({ cls: "daily-murmurs-empty" });
		this.emptyEl.hide();
		this.syncScanHint();
	}

	private openSearch(focus = true): void {
		this.searchOpen = true;
		this.syncSearch();
		if (focus) window.requestAnimationFrame(() => this.searchEl?.focus());
	}

	private closeSearch(): void {
		this.searchOpen = false;
		this.suggest?.close();
		if (this.searchEl) this.searchEl.value = "";
		this.syncSearch();
		if (this.query) {
			this.query = "";
			this.renderList("reset");
		}
	}

	private syncSearch(): void {
		this.searchWrapEl?.classList.toggle("is-open", this.searchOpen);
		this.searchBtnEl?.classList.toggle("is-active", this.searchOpen);
		this.searchBtnEl?.setAttribute("aria-expanded", this.searchOpen ? "true" : "false");
		this.searchBtnEl?.setAttribute("aria-label", this.searchOpen ? "検索" : "検索を開く");
		if (this.searchEl) {
			this.searchEl.tabIndex = this.searchOpen ? 0 : -1;
			this.searchEl.setAttribute("aria-hidden", this.searchOpen ? "false" : "true");
		}
	}

	/** Called when a #tag in a card is clicked. */
	private addTagToSearch(tag: string): void {
		this.openSearch(false);
		const search = this.searchEl;
		if (!search) return;
		const words = search.value.split(/\s+/).filter((w) => w.length > 0);
		if (!words.includes(tag)) words.push(tag);
		search.value = `${words.join(" ")} `;
		this.query = search.value;
		search.focus();
		search.setSelectionRange(search.value.length, search.value.length);
		this.renderList("reset");
	}

	private syncComposer(): void {
		this.composerEl?.classList.toggle("is-collapsed", !this.composerOpen);
		this.composerToggleEl?.setAttribute("aria-expanded", this.composerOpen ? "true" : "false");
		this.composerToggleEl?.setAttribute("aria-label", this.composerOpen ? "入力欄を閉じる" : "入力欄を開く");
		if (this.composerToggleEl) setIcon(this.composerToggleEl, this.composerOpen ? "minus" : "plus");
	}

	private filtered(): Memo[] {
		return this.plugin.index.filter({ query: this.query });
	}

	private syncScanHint(): void {
		if (!this.hintEl) return;
		if (this.plugin.isScanComplete()) this.hintEl.hide();
		else {
			this.hintEl.setText(SCAN_HINT);
			this.hintEl.show();
		}
	}

	private renderList(kind: RenderKind): void {
		if (!this.listEl || !this.emptyEl) return;
		this.syncScanHint();
		const memos = this.filtered();
		const target = visibleCount({ total: memos.length, shown: this.shown, pageSize: this.pageSize(), kind });
		if (kind !== "more") {
			this.detachEditSuggest();
			this.listEl.empty();
			this.shown = 0;
		}
		const message = emptyMessage({
			query: this.query,
			hasMemos: memos.length > 0,
			scanning: !this.plugin.isScanComplete(),
		});
		if (message) {
			this.emptyEl.setText(message);
			this.emptyEl.show();
			this.shown = 0;
			return;
		}
		this.emptyEl.hide();
		const from = kind === "more" ? this.shown : 0;
		for (let i = from; i < target; i++) {
			const memo = memos[i];
			if (memo) this.listEl.appendChild(this.renderCard(memo));
		}
		this.shown = target;
	}

	/** Loads the next page when the list is scrolled near the bottom. */
	private onScroll(): void {
		const list = this.listEl;
		if (list && list.scrollTop + list.clientHeight >= list.scrollHeight - 80) {
			const before = this.shown;
			this.renderList("more");
			if (this.shown === before) return;
		}
	}

	private memoKey(memo: Memo): string {
		return `${memo.path}:${memo.startLine}:${memo.endLine}`;
	}

	private enterEdit(memo: Memo): void {
		this.editingKey = this.memoKey(memo);
		const scrollTop = this.listEl?.scrollTop ?? 0;
		this.renderList("refresh");
		if (this.listEl) this.listEl.scrollTop = scrollTop;
	}

	private exitEdit(): void {
		this.editingKey = null;
		const scrollTop = this.listEl?.scrollTop ?? 0;
		this.renderList("refresh");
		if (this.listEl) this.listEl.scrollTop = scrollTop;
	}

	private renderCard(memo: Memo): HTMLDivElement {
		const card = document.createElement("div");
		card.className = "daily-murmurs-card";
		card.dataset.key = this.memoKey(memo);
		if (this.editingKey === this.memoKey(memo)) {
			this.renderEditor(card, memo);
			return card;
		}

		const meta = card.createDiv({ cls: "daily-murmurs-card-meta" });
		if (memo.checkbox.kind !== "none") {
			const check = meta.createEl("button", {
				cls: "daily-murmurs-check",
				attr: { type: "button", "aria-label": memo.checkbox.kind === "done" ? "完了" : "未了" },
			});
			check.classList.toggle("is-done", memo.checkbox.kind === "done");
			setIcon(check, memo.checkbox.kind === "done" ? "check-square" : "square");
			check.addEventListener("click", (event) => {
				event.preventDefault();
				event.stopPropagation();
				this.plugin.toggleMemo(memo);
			});
		}
		meta
			.createEl("button", {
				cls: "daily-murmurs-stamp",
				text: formatStamp(memo.date, memo.time),
				attr: { type: "button", title: "デイリーノートのこの行を開く" },
			})
			.addEventListener("click", (event) => {
				event.stopPropagation();
				if (event.detail >= 2) return;
				this.plugin.revealMemo(memo);
			});

		const body = card.createDiv({ cls: "daily-murmurs-card-body markdown-rendered" });
		this.renderBody(body, memo);
		this.bindCardGestures(card, memo);
		return card;
	}

	/** Double click (desktop) or double tap (mobile) on plain text opens the editor. */
	private bindCardGestures(card: HTMLDivElement, memo: Memo): void {
		let down = { x: 0, y: 0 };
		let dragged = false;
		let hadSelection = false;
		let pressing = false;
		card.addEventListener("mousedown", (event) => {
			if (!pressing) {
				hadSelection = !!window.getSelection()?.toString().trim();
				dragged = false;
				pressing = true;
			}
			down = { x: event.clientX, y: event.clientY };
		});
		const track = (event: MouseEvent) => {
			if (movedBeyond(down, { x: event.clientX, y: event.clientY })) dragged = true;
		};
		card.addEventListener("mousemove", (event) => {
			if (event.buttons !== 0) track(event);
		});
		card.addEventListener("mouseup", (event) => {
			track(event);
			window.setTimeout(() => {
				pressing = false;
			}, 400);
		});
		card.addEventListener("dblclick", (event) => {
			if (isMobile()) return;
			const interactive = event.target instanceof Element && isInteractiveTarget(event.target);
			if (shouldEnterEdit({ interactive, dragged, hadSelectionOnMouseDown: hadSelection })) {
				event.preventDefault();
				window.getSelection()?.removeAllRanges();
				this.enterEdit(memo);
				pressing = false;
			}
		});

		let lastTap = 0;
		card.addEventListener("click", (event) => {
			if (!isMobile() || (event.target instanceof Element && isInteractiveTarget(event.target))) return;
			const now = Date.now();
			if (now - lastTap < 300) {
				lastTap = 0;
				event.preventDefault();
				this.enterEdit(memo);
			} else lastTap = now;
		});
	}

	private async renderBody(el: HTMLElement, memo: Memo): Promise<void> {
		el.empty();
		try {
			await MarkdownRenderer.render(this.app, memo.body, el, memo.path, this);
		} catch (error) {
			el.setText(memo.body);
			console.error("daily-murmurs: failed to render markdown", error);
		}
		linkifyTags(el, (tag) => this.addTagToSearch(tag));
	}

	private renderEditor(card: HTMLDivElement, memo: Memo): void {
		const editor = card.createEl("textarea", { cls: "daily-murmurs-edit", attr: { rows: "6" } });
		editor.value = memo.body;
		this.bindImageInsert(editor, () => memo.path);
		this.bindAutosize(editor);
		this.detachEditSuggest();
		this.editEl = editor;
		this.suggest?.attach(editor);
		window.setTimeout(() => this.autosize(editor), 0);

		const actions = card.createDiv({ cls: "daily-murmurs-card-actions" });
		const save = actions.createEl("button", {
			cls: "daily-murmurs-btn daily-murmurs-btn-primary",
			text: "保存",
			attr: { type: "button" },
		});
		const cancel = actions.createEl("button", {
			cls: "daily-murmurs-btn",
			text: "キャンセル",
			attr: { type: "button" },
		});
		const remove = actions.createEl("button", {
			cls: "daily-murmurs-btn daily-murmurs-btn-danger",
			text: "削除",
			attr: { type: "button" },
		});
		save.addEventListener("click", async () => {
			if (await this.plugin.editMemo(memo, editor.value)) this.exitEdit();
		});
		cancel.addEventListener("click", () => this.exitEdit());
		remove.addEventListener("click", () => void this.plugin.confirmDelete(memo));
		editor.addEventListener("keydown", (event) => {
			if (isComposing(event) || event.defaultPrevented) return;
			if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
				event.preventDefault();
				(async () => (await this.plugin.editMemo(memo, editor.value)) && this.exitEdit())();
			}
			if (event.key === "Escape") {
				event.preventDefault();
				this.exitEdit();
			}
		});
		window.setTimeout(() => editor.focus(), 0);
	}

	private detachEditSuggest(): void {
		if (!this.editEl) return;
		this.suggest?.detach(this.editEl);
		this.editEl = null;
	}

	private syncTaskButton(): void {
		const button = this.taskBtnEl;
		if (!button) return;
		button.classList.toggle("is-on", this.taskToggle);
		button.setAttribute("aria-pressed", this.taskToggle ? "true" : "false");
		button.setAttribute("aria-label", "タスクとして投稿");
		setIcon(button, this.taskToggle ? "check-square" : "square");
	}

	private async submit(): Promise<void> {
		const input = this.inputEl;
		if (!input || this.posting) return;
		if (!input.value.trim()) {
			this.plugin.postMemo(input.value, this.taskToggle);
			return;
		}
		this.setPosting(true);
		try {
			// Let the busy look paint before the note is written and the list is redrawn.
			await nextFrame();
			if (await this.plugin.postMemo(input.value, this.taskToggle)) {
				input.value = "";
				if (!this.plugin.settings.keepTaskToggle) {
					this.taskToggle = false;
					this.syncTaskButton();
				}
				this.autosize(input);
			}
		} finally {
			this.setPosting(false);
			input.focus();
		}
	}

	/** Shows at once that the post is under way, and blocks another post until it ends. */
	private setPosting(posting: boolean): void {
		this.posting = posting;
		const button = this.postBtnEl;
		if (button) {
			button.disabled = posting;
			button.classList.toggle("is-posting", posting);
			button.setText(posting ? "投稿中…" : "投稿");
			button.setAttribute("aria-busy", posting ? "true" : "false");
		}
		if (this.inputEl) this.inputEl.readOnly = posting;
	}

	private watchSize(): void {
		this.resizeObserver?.disconnect();
		this.resizeObserver = new ResizeObserver(() => {
			if (this.inputEl) this.autosize(this.inputEl);
		});
		this.resizeObserver.observe(this.contentEl);
	}

	private bindAutosize(el: HTMLTextAreaElement): void {
		el.addEventListener("input", () => this.autosize(el));
	}

	/** Grows the textarea with its text, up to 40% of the view's height. */
	private autosize(el: HTMLTextAreaElement): void {
		const max = Math.max(72, Math.floor(this.contentEl.clientHeight * 0.4));
		fitTextarea(el, 3, max);
	}

	/** Pasted or dropped images are saved as attachments and embedded at the cursor. */
	private bindImageInsert(el: HTMLTextAreaElement, sourcePath: () => string): void {
		el.addEventListener("paste", (event) => {
			const files = imageFiles(event.clipboardData);
			if (files.length === 0) return;
			event.preventDefault();
			this.insertImages(el, files, sourcePath());
		});
		el.addEventListener("drop", (event) => {
			const files = imageFiles(event.dataTransfer);
			if (files.length === 0) return;
			event.preventDefault();
			this.insertImages(el, files, sourcePath());
		});
		el.addEventListener("dragover", (event) => {
			if (event.dataTransfer && Array.from(event.dataTransfer.types).includes("Files")) event.preventDefault();
		});
	}

	private async insertImages(el: HTMLTextAreaElement, files: File[], sourcePath: string): Promise<void> {
		const embeds: string[] = [];
		for (const file of files) {
			const embed = await this.plugin.saveImage(file, sourcePath);
			if (embed) embeds.push(embed);
		}
		if (embeds.length === 0) return;
		insertAtCursor(el, embeds.join("\n"));
	}
}

function isMobile(): boolean {
	return Platform.isPhone || Platform.isMobile;
}

function imageFiles(data: DataTransfer | null): File[] {
	return data ? Array.from(data.files).filter((file) => file.type.startsWith("image/")) : [];
}

/** Inserts text at the cursor, on a new line when the cursor isn't at a line start. */
function insertAtCursor(el: HTMLTextAreaElement, text: string): void {
	const start = el.selectionStart ?? el.value.length;
	const end = el.selectionEnd ?? el.value.length;
	const before = el.value.slice(0, start);
	const after = el.value.slice(end);
	const lead = before.length > 0 && !before.endsWith("\n") ? "\n" : "";
	const value = before + lead + text + after;
	el.value = value;
	const cursor = (before + lead + text).length;
	el.setSelectionRange(cursor, cursor);
	el.dispatchEvent(new Event("input"));
}

function fitTextarea(el: HTMLTextAreaElement, minRows: number, maxHeight: number): void {
	const style = window.getComputedStyle(el);
	const lineHeight = Number.parseFloat(style.lineHeight) || 20;
	const padding = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
	const minHeight = lineHeight * minRows + padding;
	el.style.height = "0px";
	const height = Math.min(maxHeight, Math.max(minHeight, el.scrollHeight));
	el.style.height = `${height}px`;
	el.style.overflowY = el.scrollHeight > maxHeight + 1 ? "auto" : "hidden";
}

/** Resolves after the browser has had a chance to paint. */
function nextFrame(): Promise<void> {
	return new Promise((resolve) => window.requestAnimationFrame(() => window.setTimeout(resolve, 0)));
}
