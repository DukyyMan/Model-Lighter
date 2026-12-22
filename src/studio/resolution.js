/** Output size selection and validation, shared by stills and video. */

export const RESOLUTIONS = [
	{ id: '720p', label: '720p', short: 720 },
	{ id: '1080p', label: '1080p', short: 1080 },
	{ id: '1440p', label: '1440p', short: 1440 },
	{ id: '4k', label: '4K', short: 2160 },
	{ id: 'custom', label: 'Custom', short: 0 },
];

export const ASPECTS = [
	{ id: '16:9', label: '16:9', ratio: 16 / 9 },
	{ id: '9:16', label: '9:16', ratio: 9 / 16 },
	{ id: '1:1', label: '1:1', ratio: 1 },
	{ id: '4:3', label: '4:3', ratio: 4 / 3 },
	{ id: '21:9', label: '21:9', ratio: 21 / 9 },
	{ id: 'custom', label: 'Custom', ratio: 0 },
];

export const MAX_SIDE = 16384;
export const MAX_PIXELS = 80e6;
const MIN_SIDE = 16;

const even = (n) => Math.round(n / 2) * 2;

/** Named resolutions set the short side: 1080p is 1920×1080, 1080×1920 or 1080×1080. */
export function resolveSize(settings) {
	if (settings.resolution === 'custom') {
		return { width: Math.round(settings.width), height: Math.round(settings.height) };
	}
	const { short } = RESOLUTIONS.find((r) => r.id === settings.resolution);
	const aspect = ASPECTS.find((a) => a.id === settings.aspect);
	const ratio = aspect.ratio || settings.aspectW / settings.aspectH;
	return ratio >= 1
		? { width: even(short * ratio), height: short }
		: { width: short, height: even(short / ratio) };
}

/** Returns a message explaining why a size cannot be rendered, or null if it can. */
export function checkSize({ width, height }, { video = false } = {}) {
	if (!Number.isFinite(width) || !Number.isFinite(height)) return 'Enter a width and a height.';
	if (width < MIN_SIDE || height < MIN_SIDE) return `Each side must be at least ${MIN_SIDE} px.`;
	if (video) {
		if (width % 2 || height % 2) return 'Video needs an even width and height.';
		if (Math.max(width, height) > 8192) return 'Video sides are limited to 8192 px.';
	}
	if (Math.max(width, height) > MAX_SIDE) return `Each side is limited to ${MAX_SIDE} px.`;
	if (width * height > MAX_PIXELS) {
		const mp = Math.round((width * height) / 1e6);
		return `${mp} megapixels is more than a browser tab can hold reliably. The limit is ${MAX_PIXELS / 1e6} MP.`;
	}
	return null;
}

/** Splits an image into tiles no larger than `max` on a side. */
export function planTiles(width, height, max) {
	const tiles = [];
	for (let y = 0; y < height; y += max) {
		for (let x = 0; x < width; x += max) {
			tiles.push({
				x,
				y,
				width: Math.min(max, width - x),
				height: Math.min(max, height - y),
			});
		}
	}
	return tiles;
}

/** Zero-mean sub-pixel offsets in [-0.5, 0.5], from the R2 low-discrepancy sequence. */
export function sampleOffsets(count) {
	if (count <= 1) return [[0, 0]];
	const g = 1.32471795724474602596;
	const points = Array.from({ length: count }, (_, i) => [
		((0.5 + (i + 1) / g) % 1) - 0.5,
		((0.5 + (i + 1) / (g * g)) % 1) - 0.5,
	]);
	const mean = [0, 1].map((axis) => points.reduce((sum, p) => sum + p[axis], 0) / count);
	return points.map((p) => [p[0] - mean[0], p[1] - mean[1]]);
}
