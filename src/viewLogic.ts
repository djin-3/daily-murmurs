/** Small view decisions kept free of the DOM. */

/** A double click opens the editor only on plain text, without a drag or an existing selection. */
export function shouldEnterEdit(state: { interactive: boolean; dragged: boolean; hadSelectionOnMouseDown: boolean }): boolean {
	return !state.interactive && !state.dragged && !state.hadSelectionOnMouseDown;
}

export function movedBeyond(from: { x: number; y: number }, to: { x: number; y: number }, threshold = 5): boolean {
	return Math.abs(to.x - from.x) > threshold || Math.abs(to.y - from.y) > threshold;
}

const INTERACTIVE_SELECTOR = "a, img, .internal-embed, .daily-murmurs-check, .daily-murmurs-tag";

export function isInteractiveTarget(target: Element | null): boolean {
	return target ? target.closest(INTERACTIVE_SELECTOR) != null : false;
}

export const SCAN_HINT = "過去のメモを読み込み中";

/** Message for an empty list, or null when there are memos to show. */
export function emptyMessage(state: { query: string; hasMemos: boolean; scanning: boolean }): string | null {
	if (state.hasMemos) return null;
	const searching = state.query.trim().length > 0;
	if (state.scanning) return searching ? "該当するメモはありません（読み込み中）" : "読み込み中";
	return searching ? "該当するメモはありません" : "まだメモがありません";
}

/** True while an IME is composing, so Enter and arrows belong to the IME. */
export function isComposing(event: KeyboardEvent): boolean {
	return event.isComposing || event.key === "Process" || event.keyCode === 229;
}
