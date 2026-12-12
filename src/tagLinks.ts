import { findTags } from "./tags";

const SKIP_SELECTOR = "a, code, pre, kbd, button, script, style, textarea, .internal-embed";

function isInsideSkipped(node: Text): boolean {
	return !!node.parentElement?.closest(SKIP_SELECTOR);
}

function textNodes(root: HTMLElement): Text[] {
	const nodes: Text[] = [];
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	let node = walker.nextNode();
	while (node) {
		if (node instanceof Text && node.nodeValue && !isInsideSkipped(node)) nodes.push(node);
		node = walker.nextNode();
	}
	return nodes;
}

/** Turns #tags in rendered memo text into buttons that add the tag to the search. */
export function linkifyTags(root: HTMLElement, onTag?: (tag: string) => void): void {
	for (const node of textNodes(root)) {
		const text = node.nodeValue ?? "";
		const tags = findTags(text);
		if (tags.length === 0) continue;
		const parent = node.parentNode;
		if (!parent) continue;
		const fragment = document.createDocumentFragment();
		let offset = 0;
		for (const match of tags) {
			if (match.start > offset) fragment.append(text.slice(offset, match.start));
			const button = document.createElement("button");
			button.type = "button";
			button.className = "daily-murmurs-tag";
			button.textContent = match.tag;
			if (onTag)
				button.addEventListener("click", (event) => {
					event.preventDefault();
					event.stopPropagation();
					onTag(match.tag);
				});
			fragment.append(button);
			offset = match.end;
		}
		if (offset < text.length) fragment.append(text.slice(offset));
		parent.replaceChild(fragment, node);
	}
}
