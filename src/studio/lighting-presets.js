/**
 * Lighting state and presets. Every preset is a complete lighting setup built
 * from the same fields the panel edits, so any of them can be customised.
 *
 * Azimuth: 0° = in front of the model (+Z), positive = toward its left (+X).
 * Elevation: 90° = directly overhead. Distances are in model radii.
 */

const PI = Math.PI;
let counter = 1;
export const createLightId = () => `l${Date.now().toString(36)}${(counter++).toString(36)}`;

export const LIGHT_ROLES = { key: 'Key', fill: 'Fill', rim: 'Rim', other: 'Light' };

export function createLight(props = {}) {
	const role = props.role || 'other';
	return {
		id: createLightId(),
		name: LIGHT_ROLES[role],
		role,
		type: 'directional', // 'directional' | 'spot'
		enabled: true,
		color: '#ffffff',
		useTemperature: false,
		temperature: 6500,
		intensity: PI,
		azimuth: 35,
		elevation: 40,
		attach: 'model', // 'model' | 'camera'
		distance: 3,
		angle: 35,
		penumbra: 0.6,
		castShadow: false,
		softness: 0.3,
		...props,
	};
}

const key = (p) => createLight({ role: 'key', castShadow: true, ...p });
const fill = (p) => createLight({ role: 'fill', ...p });
const rim = (p) => createLight({ role: 'rim', ...p });
const kelvin = (temperature) => ({ useTemperature: true, temperature });

const setup = ({ environment, envIntensity, envRotation = 0, exposure = 0, ambient, ...rest }) => ({
	enabled: true,
	environment,
	envIntensity,
	envRotation,
	exposure,
	ambient: { color: '#ffffff', intensity: 0, ...ambient },
	shadows: { enabled: true, strength: 0.85, quality: 'medium', floor: true, floorOffset: 0 },
	...rest,
});

export const LIGHTING_PRESETS = [
	{
		id: 'neutral',
		label: 'Neutral Preview',
		hint: 'The original viewer look: even light that follows the camera, no shadows.',
		create: () => ({
			...setup({
				environment: 'Neutral',
				envIntensity: 1,
				ambient: { intensity: 0.3 },
				lights: [
					key({
						name: 'Main',
						intensity: 0.8 * PI,
						azimuth: 12,
						elevation: 0,
						attach: 'camera',
						castShadow: false,
					}),
				],
			}),
			shadows: {
				enabled: false,
				strength: 0.85,
				quality: 'medium',
				floor: true,
				floorOffset: 0,
			},
		}),
	},
	{
		id: 'studio',
		label: 'Studio Lighting',
		hint: 'Classic three-point setup: key, fill and rim.',
		create: () =>
			setup({
				environment: 'Studio Softbox',
				envIntensity: 0.4,
				lights: [
					key({ intensity: 2.6, azimuth: -28, elevation: 44, softness: 0.4 }),
					fill({ intensity: 0.8, azimuth: 65, elevation: 18, ...kelvin(7200) }),
					rim({ intensity: 1.6, azimuth: 165, elevation: 32 }),
				],
			}),
	},
	{
		id: 'softbox',
		label: 'Softbox Lighting',
		hint: 'Large, close light sources with broad, gentle shadows.',
		create: () =>
			setup({
				environment: 'Studio Softbox',
				envIntensity: 0.5,
				lights: [
					key({
						type: 'spot',
						name: 'Softbox left',
						intensity: 2.4,
						azimuth: -45,
						elevation: 48,
						distance: 3,
						angle: 45,
						penumbra: 1,
						softness: 0.95,
					}),
					fill({
						type: 'spot',
						name: 'Softbox right',
						intensity: 1.5,
						azimuth: 55,
						elevation: 35,
						distance: 3,
						angle: 45,
						penumbra: 1,
						castShadow: true,
						softness: 1,
					}),
				],
			}),
	},
	{
		id: 'cinematic',
		label: 'Dramatic Cinematic',
		hint: 'One hard warm key, deep shadows, a cold edge light.',
		create: () =>
			setup({
				environment: 'Dark Studio',
				envIntensity: 0.25,
				exposure: 0.1,
				lights: [
					key({
						type: 'spot',
						intensity: 6.5,
						azimuth: 62,
						elevation: 38,
						distance: 3.5,
						angle: 28,
						penumbra: 0.8,
						softness: 0.25,
						...kelvin(4300),
					}),
					rim({ intensity: 3.2, azimuth: -145, elevation: 28, color: '#6f9dff' }),
				],
			}),
	},
	{
		id: 'sunset',
		label: 'Warm Sunset',
		hint: 'Low golden sun with long shadows and cool sky fill.',
		create: () =>
			setup({
				environment: 'Venice Sunset',
				envIntensity: 0.55,
				lights: [
					key({
						name: 'Sun',
						intensity: 4.2,
						azimuth: 65,
						elevation: 14,
						softness: 0.2,
						...kelvin(2900),
					}),
					fill({
						name: 'Sky',
						intensity: 0.5,
						azimuth: -110,
						elevation: 55,
						color: '#8fb1ff',
					}),
				],
			}),
	},
	{
		id: 'cool',
		label: 'Cool Blue',
		hint: 'Moonlit blue key with a teal edge.',
		create: () =>
			setup({
				environment: 'Dark Studio',
				envIntensity: 0.4,
				ambient: { color: '#3c5da8', intensity: 0.5 },
				lights: [
					key({
						intensity: 3,
						azimuth: -38,
						elevation: 48,
						softness: 0.45,
						color: '#8db4ff',
					}),
					rim({ intensity: 2.6, azimuth: 145, elevation: 25, color: '#5ce0e6' }),
				],
			}),
	},
	{
		id: 'front',
		label: 'Front Lighting',
		hint: 'Light from the camera side. Flat, clear, few visible shadows.',
		create: () =>
			setup({
				environment: 'Neutral',
				envIntensity: 0.45,
				lights: [key({ intensity: 3.2, azimuth: 0, elevation: 28, softness: 0.4 })],
			}),
	},
	{
		id: 'side',
		label: 'Side Lighting',
		hint: 'Light raking across the surface to bring out texture.',
		create: () =>
			setup({
				environment: 'Neutral',
				envIntensity: 0.2,
				lights: [
					key({ intensity: 4.2, azimuth: 90, elevation: 16, softness: 0.3 }),
					fill({ intensity: 0.35, azimuth: -80, elevation: 10 }),
				],
			}),
	},
	{
		id: 'rim',
		label: 'Rim Lighting',
		hint: 'Bright edges from behind, face in shade.',
		create: () =>
			setup({
				environment: 'Dark Studio',
				envIntensity: 0.18,
				lights: [
					rim({
						name: 'Rim left',
						intensity: 6,
						azimuth: -150,
						elevation: 30,
						castShadow: true,
						softness: 0.35,
					}),
					rim({ name: 'Rim right', intensity: 6, azimuth: 150, elevation: 30 }),
					fill({ intensity: 0.25, azimuth: 0, elevation: 10 }),
				],
			}),
	},
	{
		id: 'product',
		label: 'Product Photography',
		hint: 'Bright overhead softbox and clean reflections for catalogue shots.',
		create: () =>
			setup({
				environment: 'Studio Softbox',
				envIntensity: 0.75,
				lights: [
					key({
						name: 'Overhead softbox',
						intensity: 1.7,
						azimuth: 15,
						elevation: 72,
						softness: 0.85,
					}),
					fill({ intensity: 0.7, azimuth: -60, elevation: 20 }),
					fill({ name: 'Fill 2', intensity: 0.7, azimuth: 60, elevation: 20 }),
				],
			}),
	},
];

export function createPreset(id) {
	const preset = LIGHTING_PRESETS.find((p) => p.id === id);
	return { preset: id, ...preset.create() };
}

/** Approximate blackbody colour as an sRGB hex string (Tanner Helland's fit). */
export function temperatureToHex(kelvins) {
	const t = Math.max(1000, Math.min(40000, kelvins)) / 100;
	const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
	const g =
		t <= 66
			? 99.4708025861 * Math.log(t) - 161.1195681661
			: 288.1221695283 * Math.pow(t - 60, -0.0755148492);
	const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
	return `#${[r, g, b]
		.map((c) =>
			Math.round(Math.max(0, Math.min(255, c)))
				.toString(16)
				.padStart(2, '0'),
		)
		.join('')}`;
}

export const lightColor = (light) =>
	light.useTemperature ? temperatureToHex(light.temperature) : light.color;

const DEG = PI / 180;

/** Unit vector pointing from the model toward the light. */
export function lightDirection({ azimuth, elevation }) {
	const h = Math.cos(elevation * DEG);
	return [Math.sin(azimuth * DEG) * h, Math.sin(elevation * DEG), Math.cos(azimuth * DEG) * h];
}

export function directionToAngles([x, y, z]) {
	const h = Math.hypot(x, z);
	return {
		azimuth: h > 1e-9 ? Math.atan2(x, z) / DEG : 0,
		elevation: Math.atan2(y, h) / DEG,
	};
}
