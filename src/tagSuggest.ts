import { completeTag, suggestTags, tagQueryAt } from "./tags";
import type { TagStat } from "./types";
import { isComposing } from "./viewLogic";

type TextField = HTMLInputElement | HTMLTextAreaElement;

interface Binding {
	el: TextField;
	onChange?: () => void;
	cleanups: (() => void)[];
}

/** Popup that offers known #tags while typing in the search box, composer or editor. */
export class TagSuggest {
	private bindings = new Map<TextField, Binding>();
	private popover: HTMLDivElement | null = null;
	private items: TagStat[] = [];
	private active = 0;
	private current: TextField | null = null;
	private windowCleanups: (() => void)[] = [];
	/** Set while a press on the popup is in progress, so the field's blur doesn't close it. */
	private pressOnSuggest = false;

	constructor(
		private getStats: () => TagStat[],
		private host: HTMLElement = document.body,
	) {}

	attach(el: TextField, onChange?: () => void): void {
		this.detach(el);
		const cleanups: (() => void)[] = [];
		const listen = <K extends keyof HTMLElementEventMap>(
			target: HTMLElement,
			type: K,
			handler: (event: HTMLElementEventMap[K]) => void,
			options?: boolean | AddEventListenerOptions,
		) => {
			const listener = handler as EventListener;
			target.addEventListener(type, listener, options);
			cleanups.push(() => target.removeEventListener(type, listener, options));
		};

		listen(el, "input", (event) => {
			if (event instanceof InputEvent && event.isComposing) return;
			this.refresh(el);
		});
		listen(el, "compositionend", () => this.refresh(el));
		listen(el, "click", () => this.refresh(el));
		listen(el, "keyup", (event) => {
			if (
				isComposing(event) ||
				event.key === "Escape" ||
				event.key === "Enter" ||
				event.key === "Tab" ||
				event.key === "ArrowUp" ||
				event.key === "ArrowDown"
			)
				return;
			this.refresh(el);
		});
		listen(el, "keydown", (event) => this.onKeyDown(el, event));
		listen(el, "blur", () => {
			window.setTimeout(() => {
				if (this.pressOnSuggest) return;
				if (this.current === el && this.popover && !this.popover.contains(document.activeElement)) this.close();
			}, 0);
		});
		this.bindings.set(el, { el, onChange, cleanups });
	}

	detach(el: TextField): void {
		const binding = this.bindings.get(el);
		if (!binding) return;
		for (const cleanup of binding.cleanups) cleanup();
		this.bindings.delete(el);
		if (this.current === el) this.close();
	}

	isOpen(): boolean {
		return this.popover !== null;
	}

	close(): void {
		this.popover?.remove();
		this.popover = null;
		this.items = [];
		this.active = 0;
		this.current = null;
		this.pressOnSuggest = false;
		for (const cleanup of this.windowCleanups) cleanup();
		this.windowCleanups = [];
	}

	destroy(): void {
		for (const el of [...this.bindings.keys()]) this.detach(el);
		this.close();
	}

	private onKeyDown(el: TextField, event: KeyboardEvent): void {
		if (!isComposing(event) && !(event.ctrlKey || event.metaKey || event.altKey)) {
			if (!this.popover || this.current !== el) {
				if (event.key === "ArrowDown") {
					this.refresh(el);
					if (this.popover) event.preventDefault();
				}
				return;
			}
			if (event.key === "ArrowDown") {
				event.preventDefault();
				this.setActive((this.active + 1) % this.items.length);
				return;
			}
			if (event.key === "ArrowUp") {
				event.preventDefault();
				this.setActive((this.active - 1 + this.items.length) % this.items.length);
				return;
			}
			if (event.key === "Enter" || event.key === "Tab") {
				event.preventDefault();
				this.apply(el, this.items[this.active]);
				return;
			}
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				event.stopImmediatePropagation();
				this.close();
			}
		}
	}

	private refresh(el: TextField): void {
		const query = tagQueryAt(el.value, el.selectionStart ?? el.value.length);
		if (!query) {
			if (this.current === el) this.close();
			return;
		}
		const items = suggestTags(this.getStats(), query.query);
		if (items.length === 0) {
			if (this.current === el) this.close();
			return;
		}
		this.current = el;
		this.items = items;
		if (this.active >= items.length) this.active = 0;
		this.ensurePopover();
		this.renderItems();
		this.place(el);
	}

	private apply(el: TextField, item: TagStat | undefined): void {
		if (!item) return;
		const result = completeTag(el.value, el.selectionStart ?? el.value.length, item.tag);
		if (!result) return;
		el.value = result.text;
		el.setSelectionRange(result.cursor, result.cursor);
		el.dispatchEvent(new Event("input", { bubbles: true }));
		this.bindings.get(el)?.onChange?.();
		this.close();
		el.focus();
	}

	private ensurePopover(): void {
		if (this.popover) return;
		const popover = document.createElement("div");
		popover.className = "daily-murmurs-suggest";
		popover.setAttribute("role", "listbox");
		const onPress = (event: Event) => {
			this.pressOnSuggest = true;
			event.preventDefault();
			event.stopPropagation();
		};
		const stop = (event: Event) => event.stopPropagation();
		for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "touchstart", "touchend"])
			popover.addEventListener(type, type === "pointerdown" || type === "mousedown" ? onPress : stop);
		popover.addEventListener("pointerup", (event) => this.releaseSuggest(event));
		popover.addEventListener("click", (event) => this.releaseSuggest(event));
		if (getComputedStyle(this.host).position === "static") this.host.style.position = "relative";
		this.host.appendChild(popover);
		this.popover = popover;

		const reposition = () => {
			if (this.current) this.place(this.current);
		};
		window.addEventListener("resize", reposition);
		window.addEventListener("scroll", reposition, true);
		this.windowCleanups.push(() => window.removeEventListener("resize", reposition));
		this.windowCleanups.push(() => window.removeEventListener("scroll", reposition, true));
	}

	private releaseSuggest(event: Event): void {
		const pressed = this.pressOnSuggest;
		this.pressOnSuggest = false;
		if (event.type === "click" && !pressed && !this.popover) return;
		const target = event.target;
		if (!(target instanceof Element) || !this.popover?.contains(target) || !this.current) return;
		const itemEl = target.closest(".daily-murmurs-suggest-item");
		if (!itemEl || !this.popover.contains(itemEl)) return;
		const index = Array.from(this.popover.querySelectorAll(".daily-murmurs-suggest-item")).indexOf(itemEl);
		this.apply(this.current, this.items[index]);
	}

	private setActive(index: number): void {
		this.active = index;
		const popover = this.popover;
		if (!popover) return;
		for (const [i, el] of Array.from(popover.querySelectorAll(".daily-murmurs-suggest-item")).entries())
			el.classList.toggle("is-active", i === this.active);
		popover.children[this.active]?.scrollIntoView({ block: "nearest" });
	}

	private renderItems(): void {
		const popover = this.popover;
		if (!popover) return;
		popover.replaceChildren();
		this.items.forEach((item, i) => {
			const row = document.createElement("div");
			row.className = "daily-murmurs-suggest-item";
			row.setAttribute("role", "option");
			row.classList.toggle("is-active", i === this.active);
			const label = document.createElement("span");
			label.className = "daily-murmurs-suggest-tag";
			label.textContent = item.tag;
			row.appendChild(label);
			row.addEventListener("mouseenter", () => this.setActive(i));
			popover.appendChild(row);
		});
		popover.children[this.active]?.scrollIntoView({ block: "nearest" });
	}

	/** Below the field, or above it when there is little room below. */
	private place(el: TextField): void {
		const popover = this.popover;
		if (!popover) return;
		const field = el.getBoundingClientRect();
		const host = this.host.getBoundingClientRect();
		const maxHeight = 240;
		const below = window.innerHeight - field.bottom - 8;
		const above = field.top - 8;
		const openUp = below < 96 && above > below;
		const width = Math.max(160, Math.min(field.width, Math.max(8, host.width - 8), window.innerWidth - 8));
		const left = Math.min(Math.max(4, field.left - host.left), Math.max(4, host.width - width - 4));
		popover.style.position = "absolute";
		popover.style.zIndex = "10000";
		popover.style.left = `${left}px`;
		popover.style.width = `${width}px`;
		popover.style.maxHeight = `${Math.max(80, Math.min(maxHeight, openUp ? above : below))}px`;
		if (openUp) {
			popover.style.top = "auto";
			popover.style.bottom = `${host.bottom - field.top + 4}px`;
		} else {
			popover.style.top = `${field.bottom - host.top + 4}px`;
			popover.style.bottom = "auto";
		}
	}
}
