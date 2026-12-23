import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const root = new URL('../..', import.meta.url).pathname;

/**
 * Starts the app and a browser. Uses the installed Chrome, or the browser in
 * CHROME_PATH. Renders in software, so it needs no graphics card.
 */
export async function start() {
	const server = await createServer({
		root,
		logLevel: 'error',
		server: { port: 0, host: '127.0.0.1' },
	});
	await server.listen();
	const url = `http://127.0.0.1:${server.httpServer.address().port}${server.config.base}`;
	const { CHROME_PATH } = process.env;
	if (CHROME_PATH && !existsSync(CHROME_PATH)) throw new Error(`No browser at ${CHROME_PATH}`);
	const browser = await chromium.launch({
		...(CHROME_PATH ? { executablePath: CHROME_PATH } : { channel: 'chrome' }),
		args: [
			'--no-sandbox',
			'--use-angle=swiftshader',
			'--enable-unsafe-swiftshader',
			'--ignore-gpu-blocklist',
		],
	});
	const context = await browser.newContext({ viewport: { width: 1000, height: 640 } });

	const errors = [];
	const requests = [];
	/** Opens a fresh page. Storage is shared with earlier pages, as in a real browser. */
	const open = async (hash = '') => {
		const page = await context.newPage();
		page.setDefaultTimeout(60000);
		page.on('pageerror', (error) => errors.push(error.stack));
		page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
		page.on('request', (r) => requests.push(r.url()));
		await page.goto(url + hash);
		await page.waitForFunction(() => window.VIEWER?.app?.studio);
		await page.evaluate(() => (window.studio = window.VIEWER.app.studio));
		return page;
	};
	const stop = async () => {
		await browser.close();
		await server.close();
	};
	return { open, stop, url, errors, requests };
}

export async function load(page, files) {
	const before = await page.evaluate(() => window.studio.modelRevision || 0);
	await page.setInputFiles('#file-input', files);
	await page.waitForFunction((n) => (window.studio.modelRevision || 0) > n, before);
	await page.evaluate(() => window.studio.viewer.whenReady());
}

export const workspace = (page, name) => page.click(`#tab-${name}`);

/** Clicks something that saves a file. Returns its name and content. */
export async function download(page, click) {
	const [file] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), click()]);
	return { name: file.suggestedFilename(), data: await readFile(await file.path()) };
}

/** Decodes an image file in the page: size, and colours at relative positions. */
export function decode(page, data, points = []) {
	return page.evaluate(
		async ({ base64, points }) => {
			const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			const image = await createImageBitmap(new Blob([bytes]));
			const { width, height } = image;
			const context = new OffscreenCanvas(width, height).getContext('2d');
			context.drawImage(image, 0, 0);
			const { data } = context.getImageData(0, 0, width, height);
			let clear = 0;
			let solid = 0;
			let partial = 0;
			let red = 0;
			let shadow = 0;
			for (let i = 0; i < data.length; i += 4) {
				const [r, g, b, a] = data.subarray(i, i + 4);
				if (a === 0) clear++;
				else if (a === 255) solid++;
				else {
					partial++;
					if (Math.max(r, g, b) < 8) shadow++; // Black with partial alpha.
				}
				if (a > 200 && r > 60 && r > g * 2 && r > b * 2) red++;
			}
			const n = data.length / 4;
			return {
				width,
				height,
				clear: clear / n,
				solid: solid / n,
				partial: partial / n,
				shadow: shadow / n,
				red: red / n,
				colors: points.map(([x, y]) => {
					const i = (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
					return [...data.subarray(i, i + 4)];
				}),
			};
		},
		{ base64: data.toString('base64'), points },
	);
}
