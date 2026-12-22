import { createLight, createPreset } from './lighting-presets.js';
import { MAX_STOPS } from './backdrop.js';
import { MAX_LIGHTS, SHADOW_MAP_SIZES } from './lighting-rig.js';
import { ASPECTS, RESOLUTIONS } from './resolution.js';
import { EASINGS, PATHS, createKeyframe } from './camera-path.js';

export const PROJECT_VERSION = 1;

const createOutput = (extra) => ({
	resolution: '1080p',
	aspect: '16:9',
	aspectW: 3,
	aspectH: 2,
	width: 1920,
	height: 1080,
	...extra,
});

/** Samples are passes per pixel, each of which is also 4x multisampled. */
export const RENDER_QUALITY = [
	{ id: 'draft', label: 'Draft', samples: 1, hint: '4 samples per pixel. For quick checks.' },
	{
		id: 'high',
		label: 'High',
		samples: 8,
		hint: '32 samples per pixel. Clean edges and shadows.',
	},
	{ id: 'ultra', label: 'Ultra', samples: 32, hint: '128 samples per pixel. For final images.' },
];

export const VIDEO_QUALITY = [
	{ id: 'draft', label: 'Draft', samples: 1, bits: 0.07 },
	{ id: 'high', label: 'High', samples: 4, bits: 0.14 },
	{ id: 'ultra', label: 'Ultra', samples: 12, bits: 0.25 },
];

export const FRAME_RATES = [24, 25, 30, 50, 60];

export function createStudioState() {
	return {
		background: {
			mode: 'original',
			color: '#d8dade',
			gradient: {
				type: 'linear',
				angle: 180,
				stops: [
					{ color: '#5b6470', position: 0 },
					{ color: '#191b1f', position: 1 },
				],
			},
		},
		render: createOutput({
			quality: 'high',
			ao: false,
			aoStrength: 0.8,
			shadows: true,
			helpers: false,
			jpegQuality: 0.95,
		}),
		video: createOutput({ quality: 'high', format: 'webm-vp9' }),
		animation: {
			duration: 6,
			fps: 30,
			loop: true,
			syncModel: true,
			keyframes: [],
			lookAt: { enabled: false, point: null },
			showPath: true,
		},
		views: [],
		showHelpers: true,
	};
}

/******************************************************************************
 * Loading. Project files can be edited or damaged, so every value is checked and
 * anything unusable falls back to its default.
 */

const number = (value, fallback, min = -Infinity, max = Infinity) =>
	Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const color = (value, fallback) =>
	typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const ids = (list) => list.map((entry) => entry.id);
const vector = (value, fallback) =>
	Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
		? [...value]
		: fallback;

/** Copies values from `saved` whose type matches the default. */
function merge(defaults, saved) {
	const result = { ...defaults };
	if (!saved || typeof saved !== 'object') return result;
	for (const key of Object.keys(defaults)) {
		const value = saved[key];
		if (value !== null && typeof value === typeof defaults[key]) {
			if (typeof value === 'number' && !Number.isFinite(value)) continue;
			if (typeof value !== 'object') result[key] = value;
		}
	}
	return result;
}

function loadPose(saved) {
	const position = vector(saved?.position, null);
	const target = vector(saved?.target, null);
	if (!position || !target) return null;
	return {
		position,
		target,
		fov: number(saved.fov, 50, 1, 150),
		roll: number(saved.roll, 0),
	};
}

export function loadLighting(saved) {
	const base = createPreset('neutral');
	const lighting = merge(base, saved);
	lighting.preset = typeof saved?.preset === 'string' ? saved.preset : null;
	lighting.ambient = merge(base.ambient, saved?.ambient);
	lighting.ambient.color = color(lighting.ambient.color, '#ffffff');
	lighting.shadows = merge(base.shadows, saved?.shadows);
	lighting.shadows.quality = oneOf(
		lighting.shadows.quality,
		Object.keys(SHADOW_MAP_SIZES),
		'medium',
	);
	const lights = Array.isArray(saved?.lights) ? saved.lights.slice(0, MAX_LIGHTS) : base.lights;
	const seen = new Set();
	lighting.lights = lights.map((entry) => {
		const defaults = createLight();
		const light = merge(defaults, entry);
		if (seen.has(light.id)) light.id = defaults.id;
		seen.add(light.id);
		light.type = oneOf(light.type, ['directional', 'spot'], 'directional');
		light.role = oneOf(light.role, ['key', 'fill', 'rim', 'other'], 'other');
		light.attach = oneOf(light.attach, ['model', 'camera'], 'model');
		light.color = color(light.color, '#ffffff');
		light.angle = number(light.angle, 35, 3, 80);
		light.distance = number(light.distance, 3, 0.5, 20);
		return light;
	});
	return lighting;
}

function loadOutput(defaults, saved, qualities) {
	const output = merge(defaults, saved);
	output.resolution = oneOf(output.resolution, ids(RESOLUTIONS), defaults.resolution);
	output.aspect = oneOf(output.aspect, ids(ASPECTS), defaults.aspect);
	output.quality = oneOf(output.quality, ids(qualities), 'high');
	output.aspectW = number(output.aspectW, 3, 0.01, 1000);
	output.aspectH = number(output.aspectH, 2, 0.01, 1000);
	return output;
}

export function loadStudioState(saved) {
	const base = createStudioState();
	const state = merge(base, saved);

	const background = merge(base.background, saved?.background);
	background.mode = oneOf(
		background.mode,
		['original', 'solid', 'gradient', 'transparent'],
		'original',
	);
	background.color = color(background.color, base.background.color);
	const gradient = merge(base.background.gradient, saved?.background?.gradient);
	const stops = saved?.background?.gradient?.stops;
	gradient.stops = (Array.isArray(stops) ? stops : []).slice(0, MAX_STOPS).map((stop) => ({
		color: color(stop?.color, '#808080'),
		position: number(stop?.position, 0, 0, 1),
	}));
	if (gradient.stops.length < 2) gradient.stops = base.background.gradient.stops;
	background.gradient = gradient;
	state.background = background;

	state.render = loadOutput(base.render, saved?.render, RENDER_QUALITY);
	state.video = loadOutput(base.video, saved?.video, VIDEO_QUALITY);

	const animation = merge(base.animation, saved?.animation);
	animation.duration = number(animation.duration, 6, 0.1, 600);
	animation.fps = oneOf(animation.fps, FRAME_RATES, 30);
	const point = saved?.animation?.lookAt?.point;
	animation.lookAt = {
		enabled: Boolean(saved?.animation?.lookAt?.enabled),
		point: vector(point?.position, null)
			? {
					position: point.position,
					mesh: number(point.mesh, -1),
					vertices: vector(point.vertices, [0, 0, 0]),
					weights: vector(point.weights, [1, 0, 0]),
				}
			: null,
	};
	const keyframes = Array.isArray(saved?.animation?.keyframes) ? saved.animation.keyframes : [];
	animation.keyframes = keyframes
		.map((key) => {
			const pose = loadPose(key);
			if (!pose || !Number.isFinite(key.time)) return null;
			return createKeyframe(number(key.time, 0, 0, animation.duration), pose, {
				easing: oneOf(key.easing, ids(EASINGS), 'smooth'),
				path: oneOf(key.path, ids(PATHS), 'auto'),
			});
		})
		.filter(Boolean)
		.sort((a, b) => a.time - b.time);
	state.animation = animation;

	state.views = (Array.isArray(saved?.views) ? saved.views : [])
		.map((view) => {
			const pose = loadPose(view?.pose);
			const image = view?.image;
			return (
				pose && {
					id: String(view.id),
					name: String(view.name).slice(0, 80),
					pose,
					// Only inline images: a project must not be able to make requests.
					image: /^data:image\/(jpeg|png);base64,/.test(image) ? image : '',
				}
			);
		})
		.filter(Boolean);
	return state;
}

export { loadPose };
