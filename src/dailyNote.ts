import { App, TFile, TFolder, normalizePath } from "obsidian";
import { formatDate, parseDate } from "./dateFormat";
import type { DailyConfig } from "./types";

function cleanPath(path: string): string {
	return path.replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/\/$/, "");
}

/** Path of the daily note for the given day. */
export function dailyNotePath(config: DailyConfig, date: Date = new Date()): string {
	const name = formatDate(date, config.format || "YYYY-MM-DD");
	const folder = config.folder.replace(/\/$/, "");
	return cleanPath(folder ? `${folder}/${name}.md` : `${name}.md`);
}

/** True when the path is a daily note: inside the folder and named with the date format. */
export function isDailyNotePath(path: string, config: DailyConfig): boolean {
	if (!path.endsWith(".md")) return false;
	const folder = cleanPath(config.folder.replace(/\/$/, ""));
	const parts = path.split("/");
	const name = (parts[parts.length - 1] ?? "").slice(0, -3);
	if (!parseDate(name, config.format || "YYYY-MM-DD")) return false;
	if (!folder) return true;
	const parent = cleanPath(parts.slice(0, -1).join("/"));
	return parent === folder || parent.startsWith(`${folder}/`);
}

/** The scan starts on layout ready only when a timeline view is already open. */
export function shouldScanOnStartup(openViewCount: number): boolean {
	return openViewCount > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

/** Options of the core Daily Notes plugin (not part of the public API). */
function coreDailyNotesOptions(app: App): Record<string, unknown> {
	const internal = (app as unknown as Record<string, unknown>).internalPlugins;
	if (!isRecord(internal)) return {};
	let plugin: unknown;
	const getPluginById = internal.getPluginById;
	if (typeof getPluginById === "function") plugin = getPluginById.call(internal, "daily-notes");
	if (!plugin && isRecord(internal.plugins)) plugin = internal.plugins["daily-notes"];
	if (!isRecord(plugin)) return {};
	const holder = isRecord(plugin.instance) ? plugin.instance : plugin;
	const options = holder.options;
	return isRecord(options) ? options : {};
}

/** Core Daily Notes settings when available, the plugin's own settings otherwise. */
export function resolveDailyConfig(app: App, fallback: DailyConfig): DailyConfig {
	const options = coreDailyNotesOptions(app);
	const folder = asString(options.folder);
	const format = asString(options.format);
	const template = asString(options.template);
	return {
		folder: folder !== undefined ? folder : fallback.folder,
		format: format && format.length > 0 ? format : fallback.format || "YYYY-MM-DD",
		template: template !== undefined ? template : fallback.template,
	};
}

/** Creates every missing folder along the path. */
export async function ensureFolder(app: App, path: string): Promise<void> {
	const normalized = normalizePath(path);
	if (!normalized) return;
	const parts = normalized.split("/").filter((p) => p.length > 0);
	let current = "";
	for (const part of parts) {
		current = current ? `${current}/${part}` : part;
		if (!app.vault.getAbstractFileByPath(current)) await app.vault.createFolder(current);
	}
}

function findTemplate(app: App, template: string): TFile | null {
	if (!template) return null;
	const withExt = template.endsWith(".md") ? template : `${template}.md`;
	for (const candidate of [template, withExt]) {
		const file = app.vault.getAbstractFileByPath(normalizePath(candidate));
		if (file instanceof TFile) return file;
	}
	return null;
}

/** Fills the core template variables {{title}}, {{time}}, {{date}} and {{date:FORMAT}}. */
function fillTemplate(content: string, date: Date, title: string): string {
	let out = content.replace(/\{\{title\}\}/g, title);
	out = out.replace(/\{\{time\}\}/g, formatDate(date, "HH:mm"));
	out = out.replace(/\{\{date:([^}]+)\}\}/g, (_match, pattern: string) => formatDate(date, pattern));
	out = out.replace(/\{\{date\}\}/g, formatDate(date, "YYYY-MM-DD"));
	return out;
}

interface Templater {
	create_new_note_from_template?: (
		template: TFile | string,
		folder?: TFolder | string,
		filename?: string,
		openNewNote?: boolean,
	) => Promise<TFile | undefined>;
}

/** Templater's object that owns create_new_note_from_template, when Templater is installed and on. */
function templaterApi(app: App): Templater | null {
	const plugins = (app as unknown as { plugins?: { plugins?: unknown } }).plugins;
	if (!plugins || !isRecord(plugins.plugins)) return null;
	const plugin = plugins.plugins["templater-obsidian"];
	if (!isRecord(plugin) || !isRecord(plugin.templater)) return null;
	return plugin.templater as Templater;
}

/**
 * Creates the note with Templater. The method is called on its own object,
 * because it reads this.plugin; 0.5.0 called it detached, so it threw and the
 * note was made with the plain template instead. Returns null when Templater
 * is missing or did not make the note at the expected path.
 */
async function createWithTemplater(
	app: App,
	template: TFile,
	folder: string,
	title: string,
	path: string,
): Promise<TFile | null> {
	const templater = templaterApi(app);
	if (!templater || typeof templater.create_new_note_from_template !== "function") return null;
	try {
		if (folder) await ensureFolder(app, folder);
		// Templater puts the note in the default new-note folder when the folder is empty, so pass the root itself.
		const target = folder ? app.vault.getAbstractFileByPath(folder) : app.vault.getRoot();
		const created = await templater.create_new_note_from_template(
			template,
			target instanceof TFolder ? target : folder,
			title,
			false,
		);
		// Templater returns nothing when it could not fill the template (it shows its own notice).
		if (!(created instanceof TFile)) return null;
		if (created.path === path) return created;
		const atPath = app.vault.getAbstractFileByPath(path);
		if (atPath instanceof TFile) return atPath;
		console.error(`daily-murmurs: Templater made ${created.path} instead of ${path}`);
	} catch (error) {
		console.error("daily-murmurs: Templater could not create today's note", error);
	}
	return null;
}

/**
 * Returns today's daily note, creating it if needed. Uses Templater when it is
 * installed and the template exists, and falls back to the core template variables.
 */
export async function getOrCreateDailyNote(app: App, config: DailyConfig, date: Date = new Date()): Promise<TFile> {
	const path = dailyNotePath(config, date);
	const existing = app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) return existing;

	const title = (path.split("/").pop() ?? "today.md").replace(/\.md$/, "");
	const slash = path.lastIndexOf("/");
	const folder = slash >= 0 ? path.slice(0, slash) : "";
	const template = findTemplate(app, config.template);

	if (template) {
		const created = await createWithTemplater(app, template, folder, title, path);
		if (created) return created;
	}

	if (folder) await ensureFolder(app, folder);
	const content = template ? fillTemplate(await app.vault.read(template), date, title) : "";
	// Templater may have left an empty note behind when it failed partway.
	const leftover = app.vault.getAbstractFileByPath(path);
	if (leftover instanceof TFile) {
		if (content) await app.vault.process(leftover, (current) => (current.trim() === "" ? content : current));
		return leftover;
	}
	return app.vault.create(path, content);
}
