import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createGLB, createModel } from './fixtures.js';
import { decode, download, load, start, workspace } from './harness.js';

const glb = (name = 'boxes.glb', options) => ({
	name,
	mimeType: 'model/gltf-binary',
	buffer: createGLB(options),
});

let app;
let page;
before(async () => {
	app = await start();
	page = await app.open();
});
after(() => app.stop());

const near = (a, b, eps) =>
	a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `${a} should be close to ${b}`));

/** Average brightness of the frame in the viewport, and of its left and right halves. */
const viewportLight = () =>
	page.evaluate(() => {
		const { viewer } = window.studio;
		viewer.render();
		const { width, height } = viewer.renderer.domElement;
		const context = new OffscreenCanvas(width, height).getContext('2d');
		context.drawImage(viewer.renderer.domElement, 0, 0);
		const { data } = context.getImageData(0, 0, width, height);
		const sum = [0, 0, 0];
		for (let i = 0; i < data.length; i += 4) sum.forEach((_, c) => (sum[c] += data[i + c]));
		return sum.map((v) => v / (data.length / 4));
	});

const setRender = (values) =>
	page.evaluate((values) => {
		Object.assign(window.studio.state.render, values);
		window.studio.changed();
	}, values);

describe('models', () => {
	test('imports a GLB', async () => {
		await load(page, glb());
		const model = await page.evaluate(() => ({
			meshes: window.studio.viewer.meshes.length,
			name: window.studio.modelName,
			shown: document.querySelector('.facts').textContent,
		}));
		assert.equal(model.meshes, 3);
		assert.equal(model.name, 'boxes');
		assert.match(model.shown, /Triangles36/);
	});

	test('imports a glTF with a separate buffer, whatever the case of the extension', async () => {
		const { json, bin } = createModel();
		json.buffers[0].uri = 'my%20data.bin';
		await load(page, [
			{ name: 'Scene.GLTF', mimeType: '', buffer: Buffer.from(JSON.stringify(json)) },
			{ name: 'my data.bin', mimeType: '', buffer: bin },
		]);
		assert.equal(await page.evaluate(() => window.studio.modelName), 'Scene');
	});

	test('explains files it cannot open, and keeps the current model', async () => {
		await page.setInputFiles('#file-input', {
			name: 'a.txt',
			mimeType: '',
			buffer: Buffer.from('x'),
		});
		await page.waitForSelector('.toast.error >> text=No .gltf or .glb');
		await page.setInputFiles('#file-input', {
			name: 'a.glb',
			mimeType: '',
			buffer: Buffer.from('x'),
		});
		await page.waitForFunction(() => document.querySelectorAll('.toast.error').length === 2);
		assert.equal(await page.isVisible('.loading'), false);
		assert.equal(await page.evaluate(() => window.studio.viewer.meshes.length), 3);
		app.errors.length = 0; // Both are logged on purpose.
	});

	test('the glTF validator still reports', async () => {
		await load(page, glb());
		await page.click('.report-toggle-text');
		await page.waitForSelector('.dialog-report >> text=Model Lighter tests');
		await page.click('.dialog-report button[aria-label="Close"]');
	});
});

describe('lighting', () => {
	before(() => workspace(page, 'lighting'));

	test('presets change the rig, the picture, and stay editable', async () => {
		const looks = new Set();
		const cards = await page.$$('.preset');
		assert.equal(cards.length, 10);
		for (const card of cards) {
			await card.click();
			await page.evaluate(() => window.studio.viewer.whenReady());
			looks.add((await viewportLight()).map((v) => v.toFixed(2)).join());
		}
		assert.equal(looks.size, 10, 'every preset looks different');

		await page.click('.preset[data-preset="studio"]');
		await page.evaluate(() => window.studio.viewer.whenReady());
		const before = await viewportLight();
		await page.fill('input[type=number][aria-label="Intensity"]', '0');
		await page.keyboard.press('Enter');
		const light = await page.evaluate(() => ({ ...window.studio.lighting.lights[0] }));
		assert.equal(light.intensity, 0);
		assert.ok((await viewportLight())[0] < before[0] - 1, 'the picture gets darker');
		await page.click('text=Restore preset');
		assert.equal(await page.evaluate(() => window.studio.lighting.lights[0].intensity), 2.6);
	});

	test('direction works by number, by dragging the sphere, and resets', async () => {
		const direction = () =>
			page.evaluate(() => {
				const { rig } = window.studio.viewer;
				window.studio.viewer.render();
				const { light } = rig.entries.get(rig.selectedId);
				const { azimuth, elevation } = rig.selected;
				return { azimuth, elevation, position: light.position.toArray() };
			});
		const type = async (label, value) => {
			await page.fill(`input[type=number][aria-label="${label}"]`, String(value));
			await page.keyboard.press('Enter');
		};
		const start = await direction();
		await type('Horizontal', 90);
		await type('Vertical', 0);
		const side = await direction();
		assert.ok(
			side.position[0] > 1 && Math.abs(side.position[2]) < 1e-6,
			'light is on the +X side',
		);

		await type('Direction X', 0);
		await type('Direction Y', 1);
		assert.ok(Math.abs((await direction()).elevation - 90) < 1);

		const box = await (await page.$('.light-sphere')).boundingBox();
		const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
		await page.mouse.move(cx - 30, cy);
		await page.mouse.down();
		const from = await direction();
		await page.mouse.move(cx + 20, cy + 10, { steps: 4 });
		await page.mouse.up();
		const to = await direction();
		assert.ok(
			to.azimuth > from.azimuth + 10 && to.elevation < from.elevation,
			'follows the drag',
		);

		await page.click('text=Reset direction');
		near((await direction()).position, start.position, 1e-6);
	});

	test('dragging a light in the viewport moves it, not the camera', async () => {
		const at = await page.evaluate(() => {
			const { viewer } = window.studio;
			window.studio.camera.frameModel(0.3);
			window.studio.changed();
			viewer.scene.updateMatrixWorld();
			const p = viewer.rig.handles[0].getWorldPosition(viewer.defaultCamera.position.clone());
			viewer.defaultCamera.updateMatrixWorld();
			p.project(viewer.defaultCamera);
			const r = viewer.renderer.domElement.getBoundingClientRect();
			return {
				x: r.left + ((p.x + 1) / 2) * r.width,
				y: r.top + ((1 - p.y) / 2) * r.height,
				azimuth: viewer.rig.selected.azimuth,
				pose: viewer.getPose(),
			};
		});
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		await page.mouse.move(at.x + 40, at.y + 15, { steps: 5 });
		await page.mouse.up();
		const now = await page.evaluate(() => ({
			azimuth: window.studio.viewer.rig.selected.azimuth,
			pose: window.studio.viewer.getPose(),
		}));
		assert.ok(Math.abs(now.azimuth - at.azimuth) > 2);
		near(now.pose.position, at.pose.position, 1e-6);
		await page.evaluate(() => {
			window.studio.applyPreset('studio');
			window.studio.camera.frameModel();
		});
	});

	test('several lights can be added, and removed', async () => {
		await page.click('.lights + .buttons >> text=Spot');
		await page.waitForFunction(() => window.studio.lighting.lights.length === 4);
		assert.equal(await page.$$eval('.light', (l) => l.length), 4);
		await page.click('.light.is-selected button[aria-label="Remove light"]');
		assert.equal(await page.evaluate(() => window.studio.lighting.lights.length), 3);
	});
});

describe('images', () => {
	before(async () => {
		await workspace(page, 'render');
		await page.evaluate(() => {
			window.studio.applyPreset('front');
			Object.assign(window.studio.state.background, { mode: 'solid', color: '#3366cc' });
			window.studio.viewer.setPose({ position: [2, 2, 4], target: [0, 0, 0], fov: 45 });
			window.studio.changed();
		});
	});

	test('a PNG has the chosen resolution, content and background', async () => {
		await page.click('.segmented >> text=1440p');
		await setRender({ quality: 'draft' });
		const pose = await page.evaluate(() => window.studio.viewer.getPose());
		const { name, data } = await download(page, () =>
			page.click('.panel-actions >> text=/^PNG$/'),
		);
		assert.equal(name, 'boxes-2560x1440.png');
		assert.equal(data.readUInt32BE(16), 2560);
		assert.equal(data.readUInt32BE(20), 1440);
		const image = await decode(page, data, [
			[0.01, 0.02],
			[0.99, 0.98],
		]);
		near(image.colors[0], [0x33, 0x66, 0xcc, 255], 2);
		near(image.colors[1], [0x33, 0x66, 0xcc, 255], 2);
		assert.equal(image.solid, 1);
		assert.ok(image.red > 0.01, 'the model is visible');
		const after = await page.evaluate(() => window.studio.viewer.getPose());
		assert.deepEqual(after, pose, 'the camera has not moved');
	});

	test('the export shows what the viewport shows', async () => {
		const difference = await page.evaluate(async () => {
			const { studio } = window;
			const { viewer } = studio;
			const { width, height } = viewer.frameRect;
			const w = Math.round(width);
			const h = Math.round(height);
			Object.assign(studio.state.render, { resolution: 'custom', width: w, height: h });
			studio.changed();
			const pixels = (source, ...rect) => {
				const context = new OffscreenCanvas(w, h).getContext('2d');
				context.drawImage(source, ...rect);
				return context.getImageData(0, 0, w, h).data;
			};
			viewer.render();
			const { x, y } = viewer.frameRect;
			const seen = pixels(
				viewer.renderer.domElement,
				Math.round(x),
				Math.round(y),
				w,
				h,
				0,
				0,
				w,
				h,
			);
			const { canvas } = await studio.renderImage();
			const made = pixels(canvas, 0, 0);
			return seen.reduce((sum, v, i) => sum + Math.abs(v - made[i]), 0) / seen.length;
		});
		assert.ok(difference < 2, `average difference of ${difference} of 255`);
	});

	test('a large image rendered in tiles has no seams', async () => {
		const worst = await page.evaluate(async () => {
			const { studio } = window;
			const { viewer } = studio;
			const options = {
				camera: viewer.pipeline.createCamera(viewer.activeCamera, 1.5),
				width: 600,
				height: 400,
				samples: 2,
				ao: { enabled: true, strength: 1 },
			};
			viewer.paused = true;
			const whole = await viewer.pipeline.renderPixels({ ...options });
			const tiled = await viewer.pipeline.renderPixels({ ...options, tileSize: 256 });
			viewer.paused = false;
			// Shadow grain differs from tile to tile, so compare averages of 8 px blocks.
			let worst = 0;
			for (let y = 0; y < 400; y += 8) {
				for (let x = 0; x < 600; x += 8) {
					let sum = 0;
					for (let j = 0; j < 8; j++) {
						for (let i = 0; i < 8; i++) {
							const at = ((y + j) * 600 + x + i) * 4;
							sum += whole[at] - tiled[at];
						}
					}
					worst = Math.max(worst, Math.abs(sum / 64));
				}
			}
			return worst;
		});
		assert.ok(worst < 8, `block difference of ${worst}`);
	});

	test('a JPG is a JPG', async () => {
		await setRender({ resolution: '720p' });
		const { name, data } = await download(page, () =>
			page.click('.panel-actions >> text=/^JPG$/'),
		);
		assert.equal(name, 'boxes-1280x720.jpg');
		assert.deepEqual([...data.subarray(0, 3)], [0xff, 0xd8, 0xff]);
		const image = await decode(page, data, [[0.01, 0.02]]);
		assert.deepEqual([image.width, image.height], [1280, 720]);
		near(image.colors[0], [0x33, 0x66, 0xcc, 255], 6);
	});

	test('a transparent PNG has real alpha, with model and shadow', async () => {
		const save = () =>
			download(page, () => page.click('.panel-actions >> text=Transparent PNG'));
		const { name, data } = await save();
		assert.equal(name, 'boxes-1280x720-transparent.png');
		assert.equal(data[25], 6, 'colour type with alpha');
		const image = await decode(page, data, [[0.01, 0.02]]);
		assert.deepEqual(image.colors[0], [0, 0, 0, 0]);
		assert.ok(image.clear > 0.3 && image.solid > 0.05, 'background gone, model solid');
		assert.ok(image.red > 0.01);
		assert.ok(image.shadow > 0.005, 'the floor shadow is part of the alpha');

		await setRender({ shadows: false });
		const plain = await decode(page, (await save()).data);
		assert.ok(plain.shadow < 0.001, 'and can be left out');
		assert.ok(plain.solid > 0.05);
		await setRender({ shadows: true });
		assert.equal(await page.evaluate(() => window.studio.state.background.mode), 'solid');
	});

	test('a gradient follows its direction and colours', async () => {
		const colors = await page.evaluate(async () => {
			const { studio } = window;
			studio.state.background = {
				mode: 'gradient',
				color: '#000000',
				gradient: {
					type: 'linear',
					angle: 90,
					stops: [
						{ color: '#ff0000', position: 0 },
						{ color: '#00ff00', position: 0.5 },
						{ color: '#0000ff', position: 1 },
					],
				},
			};
			studio.changed();
			const { canvas } = await studio.renderImage();
			const context = canvas.getContext('2d');
			return [2, 640, 1277].map((x) => [...context.getImageData(x, 3, 1, 1).data]);
		});
		near(colors[0], [255, 0, 0, 255], 5);
		near(colors[1], [0, 255, 0, 255], 5);
		near(colors[2], [0, 0, 255, 255], 5);
	});

	test('light markers and grid stay out of images', async () => {
		const same = await page.evaluate(async () => {
			const { studio } = window;
			const { viewer } = studio;
			const data = async () => {
				const { canvas } = await studio.renderImage();
				return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
			};
			const clean = await data();
			viewer.state.grid = true;
			viewer.updateDisplay();
			viewer.rig.setHelpersVisible(true);
			const cluttered = await data();
			studio.state.render.helpers = true;
			const wanted = await data();
			studio.state.render.helpers = false;
			viewer.state.grid = false;
			viewer.updateDisplay();
			studio.changed();
			const equal = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 2);
			return [equal(clean, cluttered), equal(clean, wanted)];
		});
		assert.deepEqual(same, [true, false]);
	});

	test('a render can be cancelled, and leaves the app usable', async () => {
		await page.evaluate(
			() => (
				window.studio.viewer.setPose({ position: [2, 2, 5], target: [0, 0, 0], fov: 45 }),
				window.studio.changed()
			),
		);
		await setRender({ resolution: '4k', quality: 'ultra' });
		await page.click('.panel-actions >> text=Render image');
		await page.click('.dialog-progress button');
		await page.waitForSelector('.toast >> text=Cancelled');
		assert.equal(await page.evaluate(() => window.studio.viewer.paused), false);
		await setRender({ resolution: '720p', quality: 'draft' });
		await page.click('.panel-actions >> text=Render image');
		await page.waitForSelector('.dialog-image canvas', { timeout: 60000 });
		await page.keyboard.press('Escape');
	});
});

describe('animation', () => {
	const times = () => page.evaluate(() => window.studio.keyframes.map((k) => k.time));
	const pose = () => page.evaluate(() => window.studio.viewer.getPose());
	const seek = (time) => page.evaluate((t) => window.studio.player.seek(t), time);
	const timelineX = (time) =>
		page.evaluate((time) => {
			const { timeline } = window.VIEWER.app.shell;
			const rect = timeline.canvas.getBoundingClientRect();
			return { x: rect.left + timeline.xAt(time), y: rect.top + 46 };
		}, time);

	before(() => workspace(page, 'animation'));

	test('keyframes are added from the button and the keyboard', async () => {
		await page.evaluate(() =>
			window.studio.viewer.setPose({ position: [0, 1, 5], target: [0, 0, 0], fov: 50 }),
		);
		await page.click('text=Add keyframe');
		await seek(2);
		await page.evaluate(() =>
			window.studio.viewer.setPose({ position: [5, 1, 0], target: [0, 0, 0], fov: 30 }),
		);
		await page.keyboard.press('k');
		assert.deepEqual(await times(), [0, 2]);
	});

	test('scrubbing shows the interpolated view', async () => {
		const { x, y } = await timelineX(1);
		await page.mouse.click(x, y - 36);
		const now = await pose();
		near([Math.hypot(now.position[0], now.position[2])], [5], 0.01);
		near([now.position[0]], [5 * Math.SQRT1_2], 0.15);
		near([now.fov], [40], 1);
	});

	test('a keyframe can be dragged, undamaged by the ones it passes', async () => {
		const from = await timelineX(2);
		const to = await timelineX(4);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 6 });
		await page.mouse.up();
		near(await times(), [0, 4], 0.05);
		assert.equal(await page.evaluate(() => window.studio.selection.size), 1);
	});

	test('a selected keyframe can be edited and duplicated, then deleted', async () => {
		await page.fill('input[aria-label="Time"]', '3');
		await page.keyboard.press('Enter');
		assert.deepEqual(await times(), [0, 3]);
		await page.selectOption('.section >> select >> nth=0', 'easeInOut');
		assert.equal(await page.evaluate(() => window.studio.keyframes[1].easing), 'easeInOut');
		await page.locator('.timeline-canvas').focus();
		await page.keyboard.press('Control+d');
		assert.deepEqual(await times(), [0, 3, 3.5]);
		await page.keyboard.press('Delete');
		assert.deepEqual(await times(), [0, 3]);
	});

	test('playback follows the clock, pauses, stops, and leaves the camera free', async () => {
		await seek(0);
		await page.locator('.timeline-canvas').focus();
		await page.keyboard.press('Space');
		await page.waitForFunction(() => window.studio.player.time > 0.5);
		const moving = await pose();
		assert.ok(moving.position[0] > 0.01);
		await page.keyboard.press('Space');
		assert.equal(await page.evaluate(() => window.studio.player.playing), false);
		const time = await page.evaluate(() => window.studio.player.time);
		await page.keyboard.press('ArrowRight');
		near([await page.evaluate(() => window.studio.player.time)], [time + 1 / 30], 1e-6);
		await page.click('[aria-label="Stop and return to start"]');
		near((await pose()).position, [0, 1, 5], 1e-6);
	});

	test('camera moves build keyframes', async () => {
		await page.selectOption('select:has(option[value="dollyzoom"])', 'orbit');
		await page.click('text=Replace timeline');
		assert.equal((await times()).length, 5);
		await seek(3);
		near((await pose()).position, [0, 1, -5], 1e-3);
	});

	test('controls the camera, not the model', async () => {
		const model = () => page.evaluate(() => window.studio.viewer.content.matrixWorld.toArray());
		const before = await model();
		const from = await pose();
		await page.mouse.move(400, 250);
		await page.mouse.down();
		await page.mouse.move(460, 270, { steps: 4 });
		await page.mouse.up();
		assert.notDeepEqual((await pose()).position, from.position);
		assert.deepEqual(await model(), before);
	});

	test('the camera follows a point on a moving model', async () => {
		await load(page, glb('slide.glb', { animated: true }));
		const [start, end] = await page.evaluate(() => {
			const { studio } = window;
			const { viewer } = studio;
			studio.viewer.setPose({ position: [0, 1, 6], target: [0, 0, 0], fov: 50 });
			studio.addKeyframe();
			const mesh = viewer.meshes.findIndex((m) => m.name === 'Red');
			studio.state.animation.lookAt = {
				enabled: true,
				point: { position: [0, 0, 0], mesh, vertices: [0, 1, 2], weights: [1, 0, 0] },
			};
			return [0, 1.5].map((t) => (studio.player.seek(t), viewer.getPose().target[0]));
		});
		near([end - start], [1.6 * 0.75], 0.02);
	});
});

describe('video', () => {
	let reader;
	after(() => reader?.close());
	// In a page of its own, so that the app's copy of the library is left alone.
	const inspect = async (base64) => {
		if (!reader) {
			reader = await page.context().newPage();
			await reader.goto(`${app.url}favicon.ico`);
		}
		return reader.evaluate(async (base64) => {
			const { ALL_FORMATS, BlobSource, Input, VideoSampleSink } = await import(
				new URL('@id/mediabunny', document.baseURI).href
			);
			const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			const input = new Input({
				source: new BlobSource(new Blob([bytes])),
				formats: ALL_FORMATS,
			});
			const track = await input.getPrimaryVideoTrack();
			const frames = [];
			for await (const sample of new VideoSampleSink(track).samples()) {
				const canvas = new OffscreenCanvas(sample.displayWidth, sample.displayHeight);
				const context = canvas.getContext('2d');
				sample.draw(context, 0, 0);
				const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
				// Middle of everything red, which shows where the red box is.
				let sum = 0;
				let count = 0;
				for (let i = 0; i < data.length; i += 4) {
					if (data[i] > 60 && data[i] > data[i + 1] * 2 && data[i] > data[i + 2] * 2) {
						sum += (i / 4) % canvas.width;
						count++;
					}
				}
				frames.push({
					time: sample.timestamp,
					x: sum / count / canvas.width,
					alpha: data[3],
				});
				sample.close();
			}
			return {
				width: track.displayWidth,
				height: track.displayHeight,
				codec: track.codec,
				frames,
			};
		}, base64);
	};

	const exportVideo = async () => {
		await page.click('.panel-actions >> text=Export video');
		const file = await download(page, () =>
			page.click('.dialog-image >> text=/^Download/', { timeout: 120000 }),
		);
		await page.click('.dialog-image button[aria-label="Close"]');
		return file;
	};

	before(() =>
		page.evaluate(() => {
			const { studio } = window;
			studio.applyPreset('front');
			studio.state.animation.lookAt = { enabled: false, point: null };
			Object.assign(studio.state.background, { mode: 'solid', color: '#dddddd' });
			Object.assign(studio.state.video, {
				resolution: 'custom',
				width: 320,
				height: 180,
				quality: 'draft',
			});
			studio.setKeyframes([]);
			studio.player.seek(0);
			studio.viewer.setPose({ position: [0, 1, 6], target: [0, 0, 0], fov: 50 });
			studio.addKeyframe();
			studio.setFps(24);
			studio.setDuration(1);
		}),
	);

	for (const format of ['webm-vp9', 'mp4-h264']) {
		test(`${format}: every frame is there, on time, with the model animated`, async () => {
			await page.evaluate((format) => {
				window.studio.state.video.format = format;
				window.studio.changed();
			}, format);
			const { name, data } = await exportVideo();
			assert.equal(name, `slide-320x180-24fps.${format.split('-')[0]}`);
			const video = await inspect(data.toString('base64'));
			assert.deepEqual([video.width, video.height], [320, 180]);
			assert.equal(video.frames.length, 24);
			video.frames.forEach(({ time }, i) => assert.ok(Math.abs(time - i / 24) < 0.0011));
			const xs = video.frames.map((f) => f.x);
			xs.slice(1).forEach((x, i) =>
				assert.ok(x > xs[i] - 0.002, 'moves steadily to the right'),
			);
			near([xs[23] - xs[0]], [0.077], 0.015); // 0.77 units of the 10 that are in view.
		});
	}

	test('a transparent WebM keeps its alpha', async () => {
		await page.evaluate(() => {
			window.studio.state.background.mode = 'transparent';
			window.studio.state.video.format = 'webm-vp9';
			window.studio.setDuration(0.25);
		});
		const video = await inspect((await exportVideo()).data.toString('base64'));
		assert.equal(video.frames.length, 6);
		assert.ok(video.frames.every((f) => f.alpha < 5));
	});

	test('PNG frames arrive as a ZIP', async () => {
		await page.evaluate(() => {
			window.studio.state.video.format = 'png-sequence';
			window.studio.changed();
		});
		const { name, data } = await exportVideo();
		assert.match(name, /\.zip$/);
		const { readZip } = await import('../../src/studio/zip.js');
		const entries = await readZip(new Blob([data]));
		assert.deepEqual([...entries.keys()].slice(0, 2), ['frame_00001.png', 'frame_00002.png']);
		assert.equal(entries.size, 6);
		const image = await decode(
			page,
			Buffer.from(await entries.get('frame_00006.png').arrayBuffer()),
		);
		assert.deepEqual([image.width, image.height], [320, 180]);
		assert.ok(image.clear > 0.2);
	});

	test('an export can be cancelled', async () => {
		await page.evaluate(() => {
			window.studio.state.video.format = 'webm-vp9';
			window.studio.setDuration(60);
		});
		await page.click('.panel-actions >> text=Export video');
		await page.waitForSelector('.dialog-progress >> text=/Frame [2-9] of 1440/');
		await page.click('.dialog-progress button');
		await page.waitForSelector('.dialog-progress', { state: 'detached' });
		assert.equal(await page.evaluate(() => window.studio.viewer.paused), false);
	});
});

describe('projects', () => {
	const summary = (p) =>
		p.evaluate(() => {
			const { studio } = window;
			const { state, lighting } = studio;
			return JSON.parse(
				JSON.stringify({
					name: studio.projectName,
					model: studio.modelName,
					meshes: studio.viewer.meshes.length,
					pose: studio.viewer.getPose(),
					background: state.background,
					render: state.render,
					video: state.video,
					animation: {
						...state.animation,
						keyframes: state.animation.keyframes.map(({ id, ...k }) => k),
					},
					lights: lighting,
					workspace: studio.workspace,
				}),
			);
		});
	let saved;

	before(async () => {
		await page.evaluate(() => {
			const { studio } = window;
			studio.applyPreset('sunset');
			studio.lighting.lights[0].azimuth = -33;
			studio.setDuration(5);
			studio.player.seek(2);
			studio.viewer.setPose({ position: [3, 2, 4], target: [0.1, 0, 0], fov: 35 });
			studio.addKeyframe();
			Object.assign(studio.state.render, { resolution: '4k', aspect: '9:16' });
			Object.assign(studio.state.background, { mode: 'solid', color: '#123456' });
			studio.changed();
		});
		await page.click('text=Projects');
		await page.fill('input[aria-label="Project name"]', 'My <b>chair</b>');
		await page.click('text=Save in browser');
		await page.waitForSelector('.toast >> text=in this browser');
		saved = await summary(page);
	});

	test('a project saved in the browser opens in a new tab', async () => {
		const other = await app.open();
		await other.click('#open-projects');
		await other.click('.project-open');
		await other.waitForSelector('.toast >> text=Opened');
		assert.deepEqual(await summary(other), saved);
		await other.close();
	});

	test('a project file opens like any other file', async () => {
		await page.click('text=Projects');
		const { name, data } = await download(page, () => page.click('text=Download file'));
		assert.match(name, /\.mlight$/);
		const other = await app.open();
		await other.setInputFiles('#file-input', { name, mimeType: '', buffer: data });
		await other.waitForSelector('.toast >> text=Opened');
		assert.deepEqual(await summary(other), saved);
		await other.close();
	});
});

test('there were no errors, and nothing was requested from another server', () => {
	assert.deepEqual(app.errors, []);
	const foreign = app.requests.filter((u) => /^https?:/.test(u) && !u.startsWith(app.url));
	assert.deepEqual(foreign, []);
});
