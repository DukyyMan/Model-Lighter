import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import {
	VERTICES,
	createBlockbenchCharacter,
	createLooseCharacter,
	createRiggedCharacter,
	expectedParts,
} from './character.js';
import { packGLB } from './fixtures.js';
import { load, start, workspace } from './harness.js';

const CHARACTERS = {
	'separate meshes, not animated': createLooseCharacter(),
	'separate meshes, with a clip for each': createLooseCharacter({ clipPerPart: true }),
	'jointed, with one clip': createRiggedCharacter(),
	'jointed, with numbered names': createRiggedCharacter({ numbered: true }),
	'skinned, with numbered names': createRiggedCharacter({ numbered: true, skinned: true }),
	'Blockbench armature': createBlockbenchCharacter(),
	'Blockbench armature, grouped': createBlockbenchCharacter({ grouped: true }),
	'Blockbench armature, just grouped': createBlockbenchCharacter({ grouped: true, stale: true }),
};
const FPS = 24;

let app;
let page;
before(async () => {
	app = await start();
	page = await app.open();
	await page.evaluate((vertices) => {
		const { studio, VIEWER, THREE } = window;
		const { viewer } = studio;
		/** Where vertices of each block are drawn, relative to the model, by glTF node. */
		window.drawnParts = () => {
			viewer.scene.updateMatrixWorld();
			const inverse = viewer.content.matrixWorld.clone().invert();
			const parts = {};
			VIEWER.json.parser.associations.forEach((indices, object) => {
				if (indices?.nodes === undefined || !object.isMesh) return;
				object.skeleton?.update();
				const { count } = object.geometry.attributes.position;
				parts[indices.nodes] = [];
				for (let block = 0; block < count; block += 24) {
					parts[indices.nodes].push(
						vertices.map((i) =>
							object
								.getVertexPosition(block + i, new THREE.Vector3())
								.applyMatrix4(object.matrixWorld)
								.applyMatrix4(inverse)
								.toArray(),
						),
					);
				}
			});
			return { time: viewer.mixer?.time || 0, parts };
		};
		/** Everything about the hierarchy that must survive: parents and transforms. */
		window.hierarchy = () => {
			viewer.scene.updateMatrixWorld();
			const nodes = [];
			viewer.content.traverse((node) => {
				nodes.push({
					node: node.uuid,
					parent: node.parent.uuid,
					local: node.matrix.toArray(),
					world: node.matrixWorld.toArray(),
				});
			});
			return nodes;
		};
	}, VERTICES);
});
after(() => app.stop());

const drawn = () => page.evaluate(() => window.drawnParts());
const hierarchy = () => page.evaluate(() => window.hierarchy());
const seek = (time) => page.evaluate((t) => window.studio.player.seek(t), time);

function assertAssembled(model, { time, parts }, when) {
	const { intended = model } = model;
	const drawn = Object.values(parts).flat();
	const expected = Object.entries(expectedParts(intended, time));
	assert.equal(drawn.length, expected.length);
	expected.forEach(([node, points], part) => {
		const gap = Math.max(
			...points.flatMap((p, i) => p.map((v, k) => Math.abs(v - drawn[part][i][k]))),
		);
		assert.ok(
			gap < 1e-3,
			`${when}: “${intended.json.nodes[node].name}” is off by ${gap.toFixed(3)}`,
		);
	});
}

const open = (model) =>
	load(page, { name: 'character.glb', mimeType: 'model/gltf-binary', buffer: packGLB(model) });

const useSmallVideo = () =>
	page.evaluate((fps) => {
		const { studio } = window;
		const small = { resolution: 'custom', width: 160, height: 90, quality: 'draft' };
		Object.assign(studio.state.video, small, { format: 'webm-vp9' });
		Object.assign(studio.state.render, small);
		studio.setFps(fps);
		studio.setDuration(3); // Longer than the clip, so that it starts over.
	}, FPS);

/** Exports through the same call as the button. Reports what every frame was drawn from. */
const exportVideo = () =>
	page.evaluate(async () => {
		const frames = [];
		const { blob } = await window.studio.exportVideo({
			onProgress: ({ pixels }) => {
				frames.push(window.drawnParts());
				if (frames.length === 37) window.framePixels = pixels.slice(); // At 1.5 s.
			},
		});
		return { size: blob.size, frames };
	});

describe('characters made of separate parts stay in one piece', () => {
	for (const [name, model] of Object.entries(CHARACTERS)) {
		test(name, async () => {
			await open(model);
			await workspace(page, 'viewer');
			await page.waitForTimeout(400);
			assertAssembled(model, await drawn(), 'in the viewer');

			await workspace(page, 'animation');
			await useSmallVideo();
			for (const [i, position] of [
				[2, 3, 7],
				[7, 2, 0],
				[-3, 4, -6],
			].entries()) {
				await seek(i * 1.2);
				await page.evaluate(
					(position) =>
						window.studio.viewer.setPose({ position, target: [0, 0, 0], fov: 50 }),
					position,
				);
				await page.keyboard.press('k');
				assertAssembled(model, await drawn(), `with keyframe ${i + 1}`);
			}
			assert.equal(await page.evaluate(() => window.studio.keyframes.length), 3);

			await seek(0.4);
			const before = await hierarchy();

			await page.evaluate(() => window.studio.player.play());
			for (const time of [0.6, 1, 2.2]) {
				await page.waitForFunction((t) => window.studio.player.time > t, time);
				assertAssembled(model, await drawn(), 'while playing');
			}
			await page.evaluate(() => window.studio.player.pause());

			for (let i = 0; i < 60; i++) {
				const time = i % 2 ? 2.9 - i / 25 : i / 25; // Back and forth, across the loop.
				await seek(time);
				assertAssembled(model, await drawn(), `scrubbed to ${time}`);
			}
			await seek(0.4);
			assert.deepEqual(await hierarchy(), before, 'scrubbing leaves nothing behind');

			const { size, frames } = await exportVideo();
			assert.ok(size > 0);
			assert.equal(frames.length, 3 * FPS);
			frames.forEach((frame, i) => {
				if (model.json.animations) {
					assert.ok(Math.abs(frame.time - i / FPS) < 1e-6, 'the model is on time');
				}
				assertAssembled(model, frame, `in video frame ${i + 1}`);
			});
			assert.deepEqual(await hierarchy(), before, 'exporting leaves nothing behind');

			await seek(1.5);
			const posed = await hierarchy();
			const difference = await page.evaluate(async () => {
				const { canvas } = await window.studio.renderImage();
				const { width, height } = canvas;
				const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
				let most = 0;
				data.forEach(
					(v, i) => (most = Math.max(most, Math.abs(v - window.framePixels[i]))),
				);
				return most;
			});
			assert.ok(difference <= 1, 'a still is the same picture as the video frame');
			assert.deepEqual(await hierarchy(), posed, 'rendering leaves nothing behind');
		});
	}
});

describe('exporting puts the model back', () => {
	before(async () => {
		await open(CHARACTERS['jointed, with one clip']);
		await useSmallVideo();
		await page.evaluate(() => window.studio.setDuration(0.25));
	});
	after(() => page.evaluate(() => (window.studio.state.animation.syncModel = true)));

	for (const linked of [true, false]) {
		test(`at another playback speed, ${linked ? 'linked' : 'not linked'}`, async () => {
			const [start, first, end] = await page.evaluate(async (linked) => {
				const { studio } = window;
				const { viewer } = studio;
				studio.state.animation.syncModel = linked;
				viewer.state.playbackSpeed = viewer.mixer.timeScale = 0.5;
				viewer.setModelTime(1.2);
				const before = window.hierarchy();
				let first;
				await studio.exportVideo({
					onProgress: ({ frame }) => frame === 1 && (first = window.hierarchy()),
				});
				return [before, first, window.hierarchy()];
			}, linked);
			assert.deepEqual(end, start);
			if (!linked) assert.deepEqual(first, start, 'the video starts from what is shown');
		});
	}
});

test('there were no errors', () => assert.deepEqual(app.errors, []));
