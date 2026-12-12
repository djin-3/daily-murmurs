import { App, PluginSettingTab, Setting } from "obsidian";
import type DailyMurmursPlugin from "./main";

export interface DailyMurmursSettings {
	/** Heading in the daily note that holds the memos. */
	heading: string;
	timeFormat: string;
	/** When true, a deleted memo is also written to the delete note. Off: it is only taken out of the daily note. */
	archiveDeleted: boolean;
	/** Note that receives deleted memos when archiveDeleted is on. */
	deleteNotePath: string;
	keepTaskToggle: boolean;
	displayCount: number;
	sidebarSide: "left" | "right";
	composerOpenByDefault: boolean;
	/** Fallbacks used when the core Daily Notes settings can't be read. */
	folder: string;
	format: string;
	template: string;
}

const DEFAULT_HEADING = "## 日常の呟き";

export const DEFAULT_SETTINGS: DailyMurmursSettings = {
	heading: DEFAULT_HEADING,
	timeFormat: "HH:mm",
	archiveDeleted: false,
	deleteNotePath: "delete.md",
	keepTaskToggle: false,
	displayCount: 50,
	sidebarSide: "right",
	composerOpenByDefault: true,
	folder: "0-daily/diary",
	format: "YYYY-MM-DD",
	template: "9-etceteras/templater/daily-templater.md",
};

/** Merges saved data over the defaults, ignoring values of the wrong type. */
export function loadSettings(data: unknown): DailyMurmursSettings {
	const settings: DailyMurmursSettings = { ...DEFAULT_SETTINGS };
	if (typeof data !== "object" || data === null) return settings;
	const raw = data as Record<string, unknown>;
	if (typeof raw.heading === "string" && raw.heading.trim()) settings.heading = raw.heading;
	if (typeof raw.timeFormat === "string" && raw.timeFormat.trim()) settings.timeFormat = raw.timeFormat;
	if (typeof raw.deleteNotePath === "string" && raw.deleteNotePath.trim()) settings.deleteNotePath = raw.deleteNotePath;
	if (typeof raw.folder === "string") settings.folder = raw.folder;
	if (typeof raw.format === "string" && raw.format.trim()) settings.format = raw.format;
	if (typeof raw.template === "string") settings.template = raw.template;
	if (typeof raw.archiveDeleted === "boolean") settings.archiveDeleted = raw.archiveDeleted;
	if (typeof raw.keepTaskToggle === "boolean") settings.keepTaskToggle = raw.keepTaskToggle;
	const count = parseDisplayCount(raw.displayCount);
	if (count !== undefined) settings.displayCount = count;
	if (raw.sidebarSide === "left" || raw.sidebarSide === "right") settings.sidebarSide = raw.sidebarSide;
	if (typeof raw.composerOpenByDefault === "boolean") settings.composerOpenByDefault = raw.composerOpenByDefault;
	return settings;
}

/** A number or numeric string, rounded and kept between 1 and 500. */
export function parseDisplayCount(value: unknown): number | undefined {
	let n: number | undefined;
	if (typeof value === "number" && Number.isFinite(value)) n = value;
	else if (typeof value === "string" && value.trim()) {
		const parsed = Number(value.trim());
		if (Number.isFinite(parsed)) n = parsed;
	}
	if (n === undefined) return undefined;
	return Math.min(500, Math.max(1, Math.round(n)));
}

export class DailyMurmursSettingTab extends PluginSettingTab {
	plugin: DailyMurmursPlugin;

	constructor(app: App, plugin: DailyMurmursPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.createEl("h2", { text: "Daily Murmurs" });

		new Setting(containerEl)
			.setName("見出し")
			.setDesc("デイリーノートの中でメモを置く見出し。次の # または ## までが対象。")
			.addText((text) =>
				text.setValue(this.plugin.settings.heading).onChange(async (value) => {
					this.plugin.settings.heading = value.trim() || DEFAULT_SETTINGS.heading;
					await this.plugin.saveSettings();
					this.plugin.rebuildIndex();
				}),
			);

		new Setting(containerEl)
			.setName("時刻の形式")
			.setDesc("投稿時に付ける時刻。既定は HH:mm。HH が時、mm が分で、ほかの文字はそのまま入る。形式を変えても、HH:mm で書いたメモは時刻として読める。")
			.addText((text) =>
				text.setValue(this.plugin.settings.timeFormat).onChange(async (value) => {
					this.plugin.settings.timeFormat = value.trim() || DEFAULT_SETTINGS.timeFormat;
					await this.plugin.saveSettings();
					this.plugin.rebuildIndex();
				}),
			);

		new Setting(containerEl)
			.setName("削除したメモを別のノートに残す")
			.setDesc("オフなら、削除したメモはデイリーノートから消すだけ。オンなら、下のノートへ元の日付つきで書き残してから消す。")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.archiveDeleted).onChange(async (value) => {
					this.plugin.settings.archiveDeleted = value;
					await this.plugin.saveSettings();
					this.display();
				}),
			);

		if (this.plugin.settings.archiveDeleted) {
			new Setting(containerEl)
				.setName("削除メモの保存先")
				.setDesc("削除したメモを書き残すノート。")
				.addText((text) =>
					text.setValue(this.plugin.settings.deleteNotePath).onChange(async (value) => {
						this.plugin.settings.deleteNotePath = value.trim() || DEFAULT_SETTINGS.deleteNotePath;
						await this.plugin.saveSettings();
					}),
				);
		}

		new Setting(containerEl)
			.setName("表示件数")
			.setDesc("一度に表示する件数。下までスクロールすると、同じ件数を追加する。検索とタグは全件が対象。")
			.addText((text) =>
				text.setValue(String(this.plugin.settings.displayCount)).onChange(async (value) => {
					this.plugin.settings.displayCount = parseDisplayCount(value) ?? DEFAULT_SETTINGS.displayCount;
					await this.plugin.saveSettings();
					this.plugin.refreshViews();
				}),
			);

		new Setting(containerEl)
			.setName("サイドバーの位置")
			.setDesc("タイムラインを開く場所。変更すると、開いているビューを移動する。")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("right", "右")
					.addOption("left", "左")
					.setValue(this.plugin.settings.sidebarSide)
					.onChange(async (value) => {
						this.plugin.settings.sidebarSide = value === "left" ? "left" : "right";
						await this.plugin.saveSettings();
						this.plugin.moveViewToPreferredSide();
					}),
			);

		new Setting(containerEl)
			.setName("入力欄を最初から開く")
			.setDesc("オフなら、ビューを開いたとき入力欄は閉じて、＋を押すまで出ない。")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.composerOpenByDefault).onChange(async (value) => {
					this.plugin.settings.composerOpenByDefault = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("タスク切り替えを維持")
			.setDesc("オンなら、タスクとして投稿したあとも入力欄のタスク切り替えをオフに戻さない。")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.keepTaskToggle).onChange(async (value) => {
					this.plugin.settings.keepTaskToggle = value;
					await this.plugin.saveSettings();
				}),
			);

		containerEl.createEl("h3", { text: "デイリーノート（予備）" });
		containerEl.createEl("p", {
			text: "コアの Daily Notes が有効なら、そちらのフォルダ・形式・テンプレートを使う。取れないときだけ、下の値を使う。",
			cls: "setting-item-description",
		});

		new Setting(containerEl).setName("フォルダ").addText((text) =>
			text.setValue(this.plugin.settings.folder).onChange(async (value) => {
				this.plugin.settings.folder = value;
				await this.plugin.saveSettings();
				this.plugin.rebuildIndex();
			}),
		);

		new Setting(containerEl).setName("日付の形式").addText((text) =>
			text.setValue(this.plugin.settings.format).onChange(async (value) => {
				this.plugin.settings.format = value.trim() || DEFAULT_SETTINGS.format;
				await this.plugin.saveSettings();
				this.plugin.rebuildIndex();
			}),
		);

		new Setting(containerEl).setName("テンプレート").addText((text) =>
			text.setValue(this.plugin.settings.template).onChange(async (value) => {
				this.plugin.settings.template = value;
				await this.plugin.saveSettings();
			}),
		);
	}
}
