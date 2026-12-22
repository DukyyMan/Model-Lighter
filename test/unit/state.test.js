import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	LIGHTING_PRESETS,
	createPreset,
	directionToAngles,
	lightDirection,
	temperatureToHex,
} from '../../src/studio/lighting-presets.js';
import { createStudioState, loadLighting, loadStudioState } from '../../src/studio/state.js';

const withoutIds = (lighting) => ({
	...lighting,
	lights: lighting.lights.map(({ id, ...light }) => light),
});

test('direction and angles convert both ways', () => {
	const front = lightDirection({ azimuth: 0, elevation: 0 });
	assert.ok(Math.abs(front[2] - 1) < 1e-9, '0° is the front');
	assert.ok(Math.abs(lightDirection({ azimuth: 90, elevation: 0 })[0] - 1) < 1e-9);
	assert.ok(Math.abs(lightDirection({ azimuth: 50, elevation: 90 })[1] - 1) < 1e-9);
	for (let azimuth = -175; azimuth <= 175; azimuth += 35) {
		for (let elevation = -85; elevation <= 85; elevation += 17) {
			const back = directionToAngles(lightDirection({ azimuth, elevation }));
			assert.ok(Math.abs(back.azimuth - azimuth) < 1e-6);
			assert.ok(Math.abs(back.elevation - elevation) < 1e-6);
		}
	}
});

test('all requested presets exist, and each is a different rig', () => {
	const ids = LIGHTING_PRESETS.map((p) => p.id);
	assert.equal(ids.length, 10);
	const rigs = new Set(
		ids.map((id) => JSON.stringify(withoutIds({ ...createPreset(id), preset: '' }))),
	);
	assert.equal(rigs.size, 10);
	createPreset('studio').lights[0].intensity = 99;
	assert.notEqual(
		createPreset('studio').lights[0].intensity,
		99,
		'edits do not change the preset',
	);
});

test('low temperatures are warm and high ones are cool', () => {
	const rgb = (k) =>
		temperatureToHex(k)
			.match(/\w\w/g)
			.map((c) => parseInt(c, 16));
	const [r1, , b1] = rgb(2500);
	const [r2, , b2] = rgb(11000);
	assert.ok(r1 > b1 && b2 > r2);
	assert.ok(rgb(6500).every((c) => c > 235));
});

test('settings survive saving and loading', () => {
	const state = createStudioState();
	state.background.mode = 'gradient';
	state.background.gradient.stops.push({ color: '#ff0000', position: 0.5 });
	state.render.resolution = '4k';
	state.animation.fps = 24;
	state.animation.keyframes = [
		{
			time: 1,
			position: [1, 2, 3],
			target: [0, 0, 0],
			fov: 40,
			roll: 5,
			easing: 'easeIn',
			path: 'arc',
		},
	];
	const loaded = loadStudioState(JSON.parse(JSON.stringify(state)));
	assert.deepEqual(loaded.background, state.background);
	assert.deepEqual(loaded.render, state.render);
	const { id, ...key } = loaded.animation.keyframes[0];
	assert.ok(id);
	assert.deepEqual(key, state.animation.keyframes[0]);

	const lighting = createPreset('cinematic');
	lighting.lights[0].azimuth = -12.5;
	assert.deepEqual(loadLighting(JSON.parse(JSON.stringify(lighting))), lighting);
});

test('broken or hostile settings fall back to safe values', () => {
	for (const junk of [
		null,
		undefined,
		5,
		'x',
		[],
		{ animation: { keyframes: [{ time: 'x' }, null] } },
	]) {
		const state = loadStudioState(junk);
		assert.equal(state.animation.keyframes.length, 0);
		assert.ok(state.background.gradient.stops.length >= 2);
	}
	const state = loadStudioState({
		background: { mode: 'evil', color: 'url(http://example.com)' },
		views: [
			{ pose: { position: [0, 0, 1], target: [0, 0, 0] }, image: 'http://example.com/x.png' },
		],
		animation: { duration: 1e9, fps: 7 },
	});
	assert.equal(state.background.mode, 'original');
	assert.match(state.background.color, /^#/);
	assert.equal(state.views[0].image, '');
	assert.equal(state.animation.duration, 600);
	assert.equal(state.animation.fps, 30);
	assert.ok(loadLighting({ lights: 'x' }).lights.length > 0);
});
