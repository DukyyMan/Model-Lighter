import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkSize, planTiles, resolveSize, sampleOffsets } from '../../src/studio/resolution.js';
import { ZipWriter, crc32, readZip } from '../../src/studio/zip.js';
import { packProject, unpackProject } from '../../src/studio/project.js';

test('named resolutions give standard sizes in every aspect ratio', () => {
	const size = (resolution, aspect, extra) => {
		const { width, height } = resolveSize({ resolution, aspect, ...extra });
		return `${width}x${height}`;
	};
	assert.equal(size('720p', '16:9'), '1280x720');
	assert.equal(size('1080p', '16:9'), '1920x1080');
	assert.equal(size('1440p', '16:9'), '2560x1440');
	assert.equal(size('4k', '16:9'), '3840x2160');
	assert.equal(size('1080p', '9:16'), '1080x1920');
	assert.equal(size('1080p', '1:1'), '1080x1080');
	assert.equal(size('1080p', '4:3'), '1440x1080');
	assert.equal(size('1080p', '21:9'), '2520x1080');
	assert.equal(size('1080p', 'custom', { aspectW: 3, aspectH: 2 }), '1620x1080');
	assert.equal(size('custom', '16:9', { width: 333, height: 777 }), '333x777');
});

test('impossible sizes are refused with a reason', () => {
	assert.equal(checkSize({ width: 3840, height: 2160 }), null);
	assert.ok(checkSize({ width: 20000, height: 100 }));
	assert.ok(checkSize({ width: 16000, height: 16000 }));
	assert.ok(checkSize({ width: 0, height: 100 }));
	assert.ok(checkSize({ width: NaN, height: 100 }));
	assert.ok(checkSize({ width: 9000, height: 1000 }, { video: true }));
	assert.ok(checkSize({ width: 1001, height: 1000 }, { video: true }));
});

test('tiles cover every pixel exactly once', () => {
	const hits = new Uint8Array(1000 * 700);
	for (const { x, y, width, height } of planTiles(1000, 700, 256)) {
		for (let j = y; j < y + height; j++) {
			for (let i = x; i < x + width; i++) hits[j * 1000 + i]++;
		}
	}
	assert.ok(hits.every((n) => n === 1));
});

test('sample offsets stay inside the pixel and average to its middle', () => {
	for (const n of [1, 4, 8, 32]) {
		const offsets = sampleOffsets(n);
		assert.equal(offsets.length, n);
		for (const axis of [0, 1]) {
			assert.ok(offsets.every((o) => Math.abs(o[axis]) <= 0.5));
			assert.ok(Math.abs(offsets.reduce((s, o) => s + o[axis], 0) / n) < 0.1);
		}
	}
});

test('ZIP files survive a round trip and open in other software', async () => {
	assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
	const zip = new ZipWriter();
	await zip.add('a.txt', new TextEncoder().encode('hello'));
	await zip.add('dir/ünï.bin', new Blob([new Uint8Array([1, 2, 3])]));
	const blob = zip.finish();
	const entries = await readZip(blob);
	assert.equal(await entries.get('a.txt').text(), 'hello');
	assert.deepEqual(
		[...new Uint8Array(await entries.get('dir/ünï.bin').arrayBuffer())],
		[1, 2, 3],
	);

	const path = join(mkdtempSync(join(tmpdir(), 'mlight-')), 'a.zip');
	writeFileSync(path, new Uint8Array(await blob.arrayBuffer()));
	let listing;
	try {
		listing = execFileSync('python3', ['-m', 'zipfile', '-t', path]).toString();
	} catch (error) {
		if (error.code !== 'ENOENT') throw error;
		return; // No Python here; the round trip above still counts.
	}
	assert.match(listing, /Done testing/);
});

test('damaged and foreign files are refused', async () => {
	await assert.rejects(readZip(new Blob(['not a zip'])));
	const zip = new ZipWriter();
	await zip.add('something.txt', new TextEncoder().encode('x'));
	await assert.rejects(unpackProject(zip.finish()), /not a Model Lighter project/);
});

test('project files keep the model byte for byte', async () => {
	const bytes = crypto.getRandomValues(new Uint8Array(5000));
	const project = {
		name: 'Test',
		savedAt: 1,
		thumbnail: '',
		state: { time: 2.5 },
		model: {
			rootPath: '/chair/',
			rootName: 'chair.gltf',
			files: [
				{ path: '/chair/chair.gltf', blob: new Blob(['{}']) },
				{ path: '/chair/tex/wood grain.bin', blob: new Blob([bytes]) },
			],
		},
	};
	const loaded = await unpackProject(await packProject(project));
	assert.deepEqual(loaded.state, project.state);
	assert.equal(loaded.model.rootPath, '/chair/');
	assert.equal(loaded.model.files[1].path, '/chair/tex/wood grain.bin');
	const copy = new Uint8Array(await loaded.model.files[1].blob.arrayBuffer());
	assert.deepEqual(copy, bytes);
});
