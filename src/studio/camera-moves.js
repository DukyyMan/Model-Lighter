/**
 * Generators for common cinematic moves. Each turns the current camera pose
 * into ordinary keyframes, which the user can then edit like any others.
 */
import { createKeyframe, orbitOffset, toOrbit } from './camera-path.js';

const DEG = Math.PI / 180;

export const MOVES = [
	{
		id: 'orbit',
		label: 'Orbit',
		hint: 'Circle around the look-at point. Negative values go the other way.',
		amount: { label: 'Angle', unit: '°', min: -720, max: 720, step: 5, value: 360 },
	},
	{
		id: 'push',
		label: 'Push in',
		hint: 'Move slowly toward the look-at point.',
		amount: { label: 'Closer by', unit: '%', min: 5, max: 90, step: 1, value: 40 },
	},
	{
		id: 'pull',
		label: 'Pull back',
		hint: 'Move away to reveal the whole model.',
		amount: { label: 'Further by', unit: '%', min: 5, max: 400, step: 5, value: 100 },
	},
	{
		id: 'pan',
		label: 'Pan',
		hint: 'Turn left or right from a fixed position. The current view is the middle of the pan.',
		amount: { label: 'Angle', unit: '°', min: -170, max: 170, step: 1, value: 40 },
	},
	{
		id: 'tilt',
		label: 'Tilt',
		hint: 'Turn up or down from a fixed position. The current view is the middle of the tilt.',
		amount: { label: 'Angle', unit: '°', min: -80, max: 80, step: 1, value: 20 },
	},
	{
		id: 'truck',
		label: 'Truck',
		hint: 'Slide sideways past the model.',
		amount: { label: 'Distance', unit: '%', min: -300, max: 300, step: 5, value: 80 },
	},
	{
		id: 'crane',
		label: 'Crane',
		hint: 'Rise or sink while keeping the look-at point framed.',
		amount: { label: 'Angle', unit: '°', min: -80, max: 80, step: 1, value: 35 },
	},
	{
		id: 'roll',
		label: 'Roll',
		hint: 'Tip the horizon.',
		amount: { label: 'Angle', unit: '°', min: -180, max: 180, step: 1, value: 15 },
	},
	{
		id: 'dollyzoom',
		label: 'Dolly zoom',
		hint: 'Move in while widening the lens, so the model stays the same size and the background stretches.',
		amount: { label: 'End field of view', unit: '°', min: 10, max: 110, step: 1, value: 90 },
	},
];

const add = (a, b, s = 1) => a.map((v, i) => v + b[i] * s);

function orbitPose(pose, azimuth, elevation, radius) {
	return { ...pose, position: add(pose.target, orbitOffset(azimuth, elevation, radius)) };
}

/** Swing the look-at point around a camera that stays put. */
function turnPose(pose, yaw, pitch) {
	const { azimuth, elevation, radius } = toOrbit(pose);
	const limit = 89 * DEG;
	const el = Math.max(-limit, Math.min(limit, elevation - pitch));
	return {
		...pose,
		target: add(pose.position, orbitOffset((azimuth || 0) + yaw, el, radius), -1),
	};
}

/**
 * @param {string} id
 * @param {Object} pose starting camera pose
 * @param {{duration: number, amount: number, start?: number, size: number}} options
 * @return {Array} keyframes
 */
export function createMove(id, pose, { duration, amount, start = 0, size }) {
	const orbit = toOrbit(pose);
	const azimuth = orbit.azimuth || 0;
	const { elevation, radius } = orbit;
	const clampEl = (el) => Math.max(-89 * DEG, Math.min(89 * DEG, el));
	const at = (u, p, extra) => createKeyframe(start + u * duration, p, extra);
	const span = (steps, make, extra) =>
		Array.from({ length: steps + 1 }, (_, i) => at(i / steps, make(i / steps), extra));

	switch (id) {
		case 'orbit': {
			// Never more than 90° between keys, so "shortest way round" is always the way asked for.
			const steps = Math.max(1, Math.ceil(Math.abs(amount) / 90));
			const full = Math.abs(amount) % 360 === 0;
			return span(
				steps,
				(u) => orbitPose(pose, azimuth + u * amount * DEG, elevation, radius),
				{ easing: full ? 'linear' : 'smooth', path: 'arc' }, // Constant speed loops cleanly.
			);
		}
		case 'push':
		case 'pull': {
			const scale = id === 'push' ? 1 - amount / 100 : 1 + amount / 100;
			return span(
				1,
				(u) => orbitPose(pose, azimuth, elevation, u ? radius * scale : radius),
				{
					easing: 'easeInOut',
					path: 'arc',
				},
			);
		}
		case 'pan': {
			const steps = Math.max(1, Math.ceil(Math.abs(amount) / 60));
			return span(steps, (u) => turnPose(pose, (0.5 - u) * amount * DEG, 0), {
				easing: 'smooth',
				path: 'line',
			});
		}
		case 'tilt':
			return span(1, (u) => turnPose(pose, 0, (u - 0.5) * amount * DEG), {
				easing: 'easeInOut',
				path: 'line',
			});
		case 'truck': {
			const right = [Math.cos(azimuth), 0, -Math.sin(azimuth)];
			const length = (amount / 100) * size;
			return span(
				1,
				(u) => ({
					...pose,
					position: add(pose.position, right, (u - 0.5) * length),
					target: add(pose.target, right, (u - 0.5) * length),
				}),
				{ easing: 'easeInOut', path: 'line' },
			);
		}
		case 'crane':
			return span(
				1,
				(u) => orbitPose(pose, azimuth, clampEl(elevation + u * amount * DEG), radius),
				{ easing: 'easeInOut', path: 'arc' },
			);
		case 'roll':
			return span(1, (u) => ({ ...pose, roll: (pose.roll || 0) + u * amount }), {
				easing: 'easeInOut',
			});
		case 'dollyzoom': {
			const k = radius * Math.tan((pose.fov * DEG) / 2);
			return span(
				6,
				(u) => {
					const fov = pose.fov + (amount - pose.fov) * u;
					const p = orbitPose(pose, azimuth, elevation, k / Math.tan((fov * DEG) / 2));
					return { ...p, fov };
				},
				{ easing: 'smooth', path: 'arc' },
			);
		}
		default:
			throw new Error(`Unknown camera move: ${id}`);
	}
}
