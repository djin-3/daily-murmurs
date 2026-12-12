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

interface TemplaterPlugin {
	templater?: {
		create_new_note_from_template?: (
			template: TFile,
			folder: string,
			filename: string,
			openNewNote: boolean,
		) => Promise<unknown>;
	};
}

function templaterPlugin(app: App): TemplaterPlugin | null {
	const plugins = (app as unknown as { plugins?: { plugins?: unknown } }).plugins;
	if (!plugins || !isRecord(plugins.plugins)) return null;
	const templater = plugins.plugins["templater-obsidian"];
	return isRecord(templater) ? (templater as TemplaterPlugin) : null;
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
	// Kept as in 0.5.0: the method is called detached from its object.
	const createFromTemplate = templaterPlugin(app)?.templater?.create_new_note_from_template;

	if (template && typeof createFromTemplate === "function") {
		try {
			if (folder && !(app.vault.getAbstractFileByPath(folder) instanceof TFolder)) await ensureFolder(app, folder);
			await createFromTemplate(template, folder, title, false);
			const created = app.vault.getAbstractFileByPath(path);
			if (created instanceof TFile) return created;
		} catch (error) {
			console.error("daily-murmurs: Templater could not create today's note", error);
		}
	}

	if (folder) await ensureFolder(app, folder);
	let content = "";
	if (template) content = fillTemplate(await app.vault.read(template), date, title);
	return app.vault.create(path, content);
}
