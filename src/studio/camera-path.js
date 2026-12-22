/**
 * Camera keyframe interpolation. Pure math, no Three.js, so it runs (and is
 * tested) outside the browser.
 *
 * A pose is { position: [x,y,z], target: [x,y,z], fov, roll } with angles in
 * degrees. A keyframe is a pose plus { id, time, easing, path }, where `easing`
 * and `path` describe the segment that LEAVES the keyframe.
 *
 * Orientation is never interpolated as a matrix or a raw quaternion. Each pose
 * is decomposed into an anchor point plus the azimuth, elevation and distance
 * of the camera around it. Those channels are interpolated along the shortest
 * way round and the pose rebuilt, always with +Y up. That makes unwanted spins,
 * flips and trips through the middle of the model impossible.
 */

export const EASINGS = [
	{ id: 'smooth', label: 'Smooth (flow through)' },
	{ id: 'linear', label: 'Linear' },
	{ id: 'easeIn', label: 'Ease in' },
	{ id: 'easeOut', label: 'Ease out' },
	{ id: 'easeInOut', label: 'Ease in and out' },
];

export const PATHS = [
	{ id: 'auto', label: 'Automatic' },
	{ id: 'arc', label: 'Arc around target' },
	{ id: 'line', label: 'Straight line' },
];

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function ease(id, u) {
	u = clamp(u, 0, 1);
	switch (id) {
		case 'easeIn':
			return u * u * u;
		case 'easeOut':
			return 1 - Math.pow(1 - u, 3);
		case 'easeInOut':
			return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
		default:
			return u;
	}
}

/** Returns `angle` shifted by whole turns to be as close as possible to `reference`. */
export function unwrapAngle(angle, reference) {
	const delta = angle - reference;
	return angle - Math.round(delta / TAU) * TAU;
}

function distance(a, b) {
	return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Azimuth (0 = +Z, positive toward +X), elevation and distance of position around target. */
export function toOrbit(pose) {
	const x = pose.position[0] - pose.target[0];
	const y = pose.position[1] - pose.target[1];
	const z = pose.position[2] - pose.target[2];
	const h = Math.hypot(x, z);
	const radius = Math.hypot(h, y);
	return {
		azimuth: h > radius * 1e-9 ? Math.atan2(x, z) : null, // null: exactly overhead
		elevation: radius ? Math.atan2(y, h) : 0,
		radius,
	};
}

export function orbitOffset(azimuth, elevation, radius) {
	const h = Math.cos(elevation) * radius;
	return [Math.sin(azimuth) * h, Math.sin(elevation) * radius, Math.cos(azimuth) * h];
}

/**
 * Which point holds still? If the target moves least the camera travels around
 * it (orbit, push-in). If the camera moves least it swings in place (pan, tilt).
 */
function anchorFor(k1, k2) {
	if (k1.path === 'arc') return 'target';
	if (k1.path === 'line') return 'position';
	return distance(k1.target, k2.target) <= distance(k1.position, k2.position)
		? 'target'
		: 'position';
}

/** Channels: anchor xyz, azimuth, elevation, log(distance), roll, fov. */
function channels(key, anchor, reference) {
	const { azimuth, elevation, radius } = toOrbit(key);
	const refAz = reference ? reference[3] : 0;
	const refRoll = reference ? reference[6] : 0;
	const a = key[anchor];
	return [
		a[0],
		a[1],
		a[2],
		azimuth === null ? refAz : reference ? unwrapAngle(azimuth, refAz) : azimuth,
		elevation,
		Math.log(Math.max(radius, 1e-9)),
		reference ? unwrapAngle((key.roll || 0) * DEG, refRoll) : (key.roll || 0) * DEG,
		key.fov,
	];
}

function fromChannels(c, anchor) {
	const offset = orbitOffset(c[3], c[4], Math.exp(c[5]));
	const a = [c[0], c[1], c[2]];
	const sign = anchor === 'target' ? 1 : -1;
	const other = [a[0] + sign * offset[0], a[1] + sign * offset[1], a[2] + sign * offset[2]];
	return {
		position: anchor === 'target' ? other : a,
		target: anchor === 'target' ? a : other,
		roll: c[6] / DEG,
		fov: c[7],
	};
}

/** Monotone (PCHIP) tangent: continuous speed through a key, never overshooting it. */
function tangent(h0, h1, s0, s1) {
	if (s0 * s1 <= 0) return 0;
	const w1 = 2 * h1 + h0;
	const w2 = h1 + 2 * h0;
	return (w1 + w2) / (w1 / s0 + w2 / s1);
}

function hermite(p1, p2, m1, m2, h, u) {
	const u2 = u * u;
	const u3 = u2 * u;
	return (
		(2 * u3 - 3 * u2 + 1) * p1 +
		(u3 - 2 * u2 + u) * h * m1 +
		(-2 * u3 + 3 * u2) * p2 +
		(u3 - u2) * h * m2
	);
}

const poseOf = (key) => ({
	position: [...key.position],
	target: [...key.target],
	roll: key.roll || 0,
	fov: key.fov,
});

/** Index of the last keyframe at or before `time`. Keyframes must be sorted. */
export function segmentIndex(keys, time) {
	let lo = 0;
	let hi = keys.length - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (keys[mid].time <= time) lo = mid;
		else hi = mid - 1;
	}
	return lo;
}

/**
 * @param {Array} keys sorted keyframes
 * @param {number} time seconds
 * @return {Object|null} pose
 */
export function evaluatePath(keys, time) {
	const n = keys.length;
	if (!n) return null;
	if (time <= keys[0].time) return poseOf(keys[0]);
	if (time >= keys[n - 1].time) return poseOf(keys[n - 1]);

	const i = segmentIndex(keys, time);
	const k1 = keys[i];
	const k2 = keys[i + 1];
	const h = k2.time - k1.time;
	if (h <= 0) return poseOf(k2);

	const u = (time - k1.time) / h;
	const anchor = anchorFor(k1, k2);
	const c1 = channels(k1, anchor, null);
	const c2 = channels(k2, anchor, c1);
	// A key looking straight down has no azimuth of its own: borrow the neighbour's.
	if (toOrbit(k1).azimuth === null) c1[3] = c2[3] = toOrbit(k2).azimuth || 0;

	if (k1.easing !== 'smooth') {
		const e = ease(k1.easing, u);
		return fromChannels(
			c1.map((v, j) => v + (c2[j] - v) * e),
			anchor,
		);
	}

	// Smooth: speed carries through neighbouring smooth segments, and settles
	// to rest where the shot starts, ends, or meets a different easing.
	const k0 = i > 0 && keys[i - 1].easing === 'smooth' ? keys[i - 1] : null;
	const k3 = i + 2 < n && k2.easing === 'smooth' ? keys[i + 2] : null;
	const c0 = k0 && channels(k0, anchor, c1);
	const c3 = k3 && channels(k3, anchor, c2);
	const h0 = k0 ? k1.time - k0.time : 0;
	const h2 = k3 ? k3.time - k2.time : 0;

	return fromChannels(
		c1.map((v, j) => {
			const s = (c2[j] - v) / h;
			const m1 = c0 && h0 > 0 ? tangent(h0, h, (v - c0[j]) / h0, s) : 0;
			const m2 = c3 && h2 > 0 ? tangent(h, h2, s, (c3[j] - c2[j]) / h2) : 0;
			return hermite(v, c2[j], m1, m2, h, u);
		}),
		anchor,
	);
}

/******************************************************************************
 * Keyframe list editing. All functions return a new sorted array.
 */

let nextId = 1;
export function createKeyframe(time, pose, extra = {}) {
	return {
		id: `k${Date.now().toString(36)}${(nextId++).toString(36)}`,
		time,
		easing: 'smooth',
		path: 'auto',
		...poseOf(pose),
		...extra,
	};
}

export const snapTime = (time, fps) => Math.round(time * fps) / fps;

const sorted = (keys) => [...keys].sort((a, b) => a.time - b.time);

/** Adds a keyframe; one already within half a frame of the same time is replaced. */
export function insertKeyframe(keys, key, fps) {
	const eps = 0.5 / fps;
	return sorted([...keys.filter((k) => Math.abs(k.time - key.time) >= eps), key]);
}

export function removeKeyframes(keys, ids) {
	return keys.filter((k) => !ids.has(k.id));
}

/**
 * Shifts the given keyframes by `delta` seconds, snapped to whole frames and
 * kept inside the timeline. A stationary keyframe under a moved one is replaced.
 */
export function shiftKeyframes(keys, ids, delta, fps, duration) {
	const moving = keys.filter((k) => ids.has(k.id));
	if (!moving.length) return keys;
	const min = Math.min(...moving.map((k) => k.time));
	const max = Math.max(...moving.map((k) => k.time));
	delta = clamp(delta, -min, Math.max(-min, duration - max));
	const moved = moving.map((k) => ({ ...k, time: snapTime(k.time + delta, fps) }));
	const eps = 0.5 / fps;
	const rest = keys.filter(
		(k) => !ids.has(k.id) && !moved.some((m) => Math.abs(m.time - k.time) < eps),
	);
	return sorted([...rest, ...moved]);
}

export function duplicateKeyframes(keys, ids, offset, fps, duration) {
	let result = keys;
	const created = [];
	for (const key of keys.filter((k) => ids.has(k.id))) {
		const time = clamp(snapTime(key.time + offset, fps), 0, duration);
		if (Math.abs(time - key.time) < 0.5 / fps) continue; // No room at the end.
		const copy = createKeyframe(time, key, { easing: key.easing, path: key.path });
		result = insertKeyframe(result, copy, fps);
		created.push(copy.id);
	}
	return { keys: result, created };
}
