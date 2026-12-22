import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOVES, createMove } from '../../src/studio/camera-moves.js';
import {
	EASINGS,
	createKeyframe,
	duplicateKeyframes,
	evaluatePath,
	insertKeyframe,
	orbitOffset,
	removeKeyframes,
	shiftKeyframes,
	toOrbit,
} from '../../src/studio/camera-path.js';

const DEG = Math.PI / 180;
const FPS = 30;
const orbitPose = (azimuth, elevation = 10, radius = 5, extra = {}) => ({
	position: orbitOffset(azimuth * DEG, elevation * DEG, radius),
	target: [0, 0, 0],
	fov: 50,
	roll: 0,
	...extra,
});
const key = (time, pose, extra) => createKeyframe(time, pose, extra);
const near = (a, b, eps = 1e-6) =>
	[].concat(a).forEach((v, i) => assert.ok(Math.abs(v - [].concat(b)[i]) < eps, `${a} ≈ ${b}`));

test('passes exactly through every keyframe with every easing', () => {
	for (const { id: easing } of EASINGS) {
		const keys = [0, 2, 3, 7].map((t, i) =>
			key(t, orbitPose(i * 50, i * 12, 4 + i, { fov: 40 + i * 5, roll: i * 3 }), { easing }),
		);
		for (const k of keys) {
			const pose = evaluatePath(keys, k.time);
			near(pose.position, k.position);
			near(pose.target, k.target);
			near([pose.fov, pose.roll], [k.fov, k.roll]);
		}
	}
});

test('holds the first and last pose outside the keyframes', () => {
	const keys = [key(1, orbitPose(0)), key(2, orbitPose(40))];
	near(evaluatePath(keys, 0).position, keys[0].position);
	near(evaluatePath(keys, 9).position, keys[1].position);
	assert.equal(evaluatePath([], 1), null);
});

test('easings have the promised speed at each end', () => {
	const at = (easing, u) =>
		evaluatePath([key(0, orbitPose(0), { easing }), key(1, orbitPose(90))], u);
	const azimuth = (easing, u) => toOrbit(at(easing, u)).azimuth / DEG;
	near(azimuth('linear', 0.25), 22.5);
	assert.ok(azimuth('easeIn', 0.1) < 1 && azimuth('easeIn', 0.9) < 70);
	assert.ok(azimuth('easeOut', 0.1) > 20 && azimuth('easeOut', 0.9) > 89);
	assert.ok(azimuth('easeInOut', 0.1) < 1 && azimuth('easeInOut', 0.9) > 89);
	near(azimuth('easeInOut', 0.5), 45);
	assert.ok(azimuth('smooth', 0.05) < 1.5 && azimuth('smooth', 0.95) > 88.5);
});

test('goes the short way round, at a constant distance', () => {
	const keys = [key(0, orbitPose(170), { easing: 'linear' }), key(1, orbitPose(-170))];
	for (let u = 0; u <= 1; u += 0.05) {
		const { azimuth, radius } = toOrbit(evaluatePath(keys, u));
		assert.ok(Math.abs(azimuth / DEG) >= 169.9, 'never crosses the front');
		near(radius, 5);
	}
});

test('never jumps, flips or enters the model on random paths', () => {
	let seed = 7;
	const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	for (let run = 0; run < 60; run++) {
		const keys = Array.from({ length: 6 }, (_, i) =>
			key(i, orbitPose(random() * 720 - 360, random() * 160 - 80, 3 + random() * 4), {
				easing: EASINGS[Math.floor(random() * 5)].id,
			}),
		);
		const closest = Math.min(...keys.map((k) => toOrbit(k).radius));
		let last = null;
		for (let t = 0; t <= 5; t += 1 / 240) {
			const pose = evaluatePath(keys, t);
			assert.ok(pose.position.every(Number.isFinite));
			assert.ok(toOrbit(pose).radius >= closest - 1e-6);
			if (last) {
				const step = Math.hypot(...pose.position.map((v, i) => v - last[i]));
				assert.ok(step < 0.6, `step of ${step} at ${t}`);
			}
			last = pose.position;
		}
	}
});

test('handles a view from straight above', () => {
	const above = { position: [0, 5, 0], target: [0, 0, 0], fov: 50, roll: 0 };
	const keys = [key(0, above, { easing: 'linear' }), key(1, orbitPose(80, 0))];
	near(toOrbit(evaluatePath(keys, 0.5)).azimuth / DEG, 80);
});

test('a camera that stays put pans in place', () => {
	const a = { position: [0, 0, 5], target: [-2, 0, 0], fov: 50 };
	const b = { position: [0, 0, 5], target: [2, 0, 0], fov: 50 };
	const pose = evaluatePath([key(0, a), key(1, b)], 0.37);
	near(pose.position, [0, 0, 5]);
});

test('adds, replaces, moves, duplicates and deletes keyframes', () => {
	let keys = insertKeyframe([], key(1, orbitPose(0)), FPS);
	keys = insertKeyframe(keys, key(0, orbitPose(10)), FPS);
	keys = insertKeyframe(keys, key(2, orbitPose(20)), FPS);
	assert.deepEqual(
		keys.map((k) => k.time),
		[0, 1, 2],
	);
	keys = insertKeyframe(keys, key(1.001, orbitPose(33)), FPS);
	assert.equal(keys.length, 3, 'the same frame holds one keyframe');

	const moved = shiftKeyframes(keys, new Set([keys[0].id]), 1.512, FPS, 6);
	near(moved[1].time, 45 / 30);
	assert.equal(moved[1].id, keys[0].id);
	const clamped = shiftKeyframes(keys, new Set(keys.map((k) => k.id)), 100, FPS, 6);
	near(clamped.map((k) => k.time).sort(), [4, 5, 6], 0.04);

	const { keys: doubled, created } = duplicateKeyframes(keys, new Set([keys[2].id]), 0.5, FPS, 6);
	assert.equal(doubled.length, 4);
	near(doubled[3].position, keys[2].position);
	assert.notEqual(created[0], keys[2].id);
	assert.equal(removeKeyframes(doubled, new Set(created)).length, 3);
});

test('stays fast with thousands of keyframes', () => {
	const keys = Array.from({ length: 5000 }, (_, i) => key(i / 10, orbitPose(i * 7, 5)));
	const start = performance.now();
	for (let i = 0; i < 20000; i++) evaluatePath(keys, (i / 20000) * 500);
	assert.ok(performance.now() - start < 1000);
});

test('every camera move creates sorted, finite keyframes that start at the start', () => {
	const pose = orbitPose(30, 15, 5);
	for (const move of MOVES) {
		const keys = createMove(move.id, pose, {
			amount: move.amount.value,
			duration: 4,
			start: 1,
			size: 2,
		});
		assert.ok(keys.length >= 2, move.id);
		near(keys[0].time, 1);
		near(keys[keys.length - 1].time, 5);
		for (const k of keys) {
			assert.ok([...k.position, ...k.target, k.fov].every(Number.isFinite), move.id);
		}
	}
	const orbit = createMove('orbit', pose, { amount: 360, duration: 4, start: 0, size: 2 });
	near(evaluatePath(orbit, 4).position, pose.position);
	near(evaluatePath(orbit, 2).position[0], -pose.position[0], 1e-6);
});
