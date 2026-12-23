import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alignLoops, clipsToStart } from '../../src/model-clips.js';

const clip = (name, duration, ...tracks) => ({
	name,
	duration,
	tracks: tracks.map((track) => ({ name: track })),
});
const started = (clips) => clipsToStart(clips).map(({ name }) => name);

test('a clip for each part: all of them play', () => {
	const clips = [
		clip('Torso', 2, 'a.position', 'a.quaternion'),
		clip('Head', 2, 'b.position'),
		clip('Arm', 2, 'c.quaternion'),
	];
	assert.deepEqual(started(clips), ['Torso', 'Head', 'Arm']);
});

test('several clips for each part: one of them plays', () => {
	const clips = [
		clip('Torso walk', 2, 'a.position'),
		clip('Torso run', 1, 'a.position'),
		clip('Head walk', 2, 'b.position'),
		clip('Head run', 1, 'b.position'),
	];
	assert.deepEqual(started(clips), ['Torso walk', 'Head walk']);
});

test('alternative clips for a whole character: only the first plays', () => {
	const idle = clip('Idle', 2, 'spine.quaternion', 'arm.quaternion');
	const walk = clip('Walk', 1, 'spine.quaternion', 'arm.quaternion', 'leg.quaternion');
	const kick = clip('Kick', 1, 'leg.quaternion', 'foot.quaternion');
	const blink = clip('Blink', 1, 'eyelid.morphTargetInfluences');
	assert.deepEqual(started([idle, walk, kick, blink]), ['Idle']);
	assert.deepEqual(started([blink, idle, walk]), ['Blink']);
	assert.deepEqual(started([]), []);
});

test('parts that travel share the longest loop, parts that turn keep their own', () => {
	const clips = [
		clip('Torso', 2, 'a.position'),
		clip('Head', 1.5, 'b.position'),
		clip('Wheel', 0.5, 'c.quaternion'),
	];
	alignLoops(clips);
	assert.deepEqual(
		clips.map(({ duration }) => duration),
		[2, 2, 0.5],
	);
	alignLoops([]);
});
