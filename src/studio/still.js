import { CancelledError, throwIfAborted } from './async.js';
import { RenderError } from './pipeline.js';
import { checkSize } from './resolution.js';

/** Wraps straight-alpha pixels in a canvas, for display and encoding. */
export function pixelsToCanvas(pixels, width, height) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d');
	if (!context) {
		throw new RenderError(
			'The browser could not create an image this large. Choose a smaller size.',
		);
	}
	context.putImageData(new ImageData(pixels, width, height), 0, 0);
	return canvas;
}

export async function canvasToBlob(canvas, type, quality) {
	const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
	// Browsers return null, or quietly fall back to PNG, when an encoder fails.
	if (!blob || !blob.size) throw new RenderError('The browser could not encode the image.');
	if (blob.type !== type) throw new RenderError(`This browser cannot write ${type} files.`);
	return blob;
}

/**
 * Renders one picture from the active camera.
 * @return {Promise<{canvas, width, height, hasAlpha, samples, seconds}>}
 */
export async function renderStill(
	viewer,
	{ width, height, samples, ao, shadows = true, helpers = false, signal, onProgress },
) {
	const problem = checkSize({ width, height });
	if (problem) throw new RenderError(problem);
	if (viewer.paused) throw new RenderError('Another render is still running.');

	await viewer.whenReady();
	throwIfAborted(signal);

	const { pipeline, rig } = viewer;
	const started = performance.now();
	const showHelpers = helpers ? () => {} : viewer.hideEditorObjects();
	const { shadowsAllowed } = rig;
	viewer.paused = true;
	try {
		if (shadows !== shadowsAllowed) {
			rig.shadowsAllowed = shadows;
			rig.apply();
		}
		const camera = pipeline.createCamera(viewer.activeCamera, width / height);
		const pixels = await pipeline.renderPixels({
			camera,
			width,
			height,
			samples,
			ao,
			signal,
			onProgress,
		});
		return {
			canvas: pixelsToCanvas(pixels, width, height),
			width,
			height,
			hasAlpha: viewer.backdrop.transparent,
			samples: pipeline.canAccumulate ? samples : 1,
			seconds: (performance.now() - started) / 1000,
		};
	} catch (error) {
		if (error instanceof RangeError) {
			throw new RenderError('There is not enough memory for an image this large.');
		}
		throw error;
	} finally {
		pipeline.disposeTargets();
		if (rig.shadowsAllowed !== shadowsAllowed) {
			rig.shadowsAllowed = shadowsAllowed;
			rig.apply();
		}
		showHelpers();
		viewer.paused = false;
	}
}

export { CancelledError };
