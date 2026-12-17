/** Shared helpers for rendering GitHub data. */

const HEX_COLOR = /^[0-9a-f]{6}$/i;

/**
 * Applies a GitHub label colour to an element through CSS variables
 * (see .arcadia-hub-label in styles.css). Label colours come from the
 * GitHub API, so anything that is not a 6-digit hex value is ignored.
 */
export function applyLabelColor(el: HTMLElement, color: string): void {
	if (!HEX_COLOR.test(color)) return;
	const r = parseInt(color.substring(0, 2), 16);
	const g = parseInt(color.substring(2, 4), 16);
	const b = parseInt(color.substring(4, 6), 16);
	const brightness = (r * 299 + g * 587 + b * 114) / 1000;
	el.setCssProps({
		"--arcadia-hub-label-bg": `#${color}`,
		"--arcadia-hub-label-fg": brightness > 128 ? "#000" : "#fff",
	});
}

/** Short relative date such as "today", "3d ago" or "2mo ago". */
export function formatRelativeDate(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	const diffDays = Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));

	if (diffDays <= 0) return "today";
	if (diffDays === 1) return "yesterday";
	if (diffDays < 30) return `${diffDays}d ago`;
	if (diffDays < 365) return `${Math.floor(diffDays / 30)}mo ago`;
	return `${Math.floor(diffDays / 365)}y ago`;
}
