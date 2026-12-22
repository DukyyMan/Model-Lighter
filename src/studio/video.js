import {
	BufferTarget,
	Mp4OutputFormat,
	Output,
	VideoSample,
	VideoSampleSource,
	WebMOutputFormat,
	canEncodeVideo,
} from 'mediabunny';
import { sleep, throwIfAborted, yieldToBrowser } from './async.js';
import { RenderError } from './pipeline.js';
import { checkSize } from './resolution.js';
import { canvasToBlob, pixelsToCanvas } from './still.js';
import { ZipWriter } from './zip.js';

export const VIDEO_FORMATS = [
	{ id: 'webm-vp9', label: 'WebM (VP9)', codec: 'vp9', extension: 'webm', alpha: true },
	{ id: 'mp4-h264', label: 'MP4 (H.264)', codec: 'avc', extension: 'mp4', alpha: false },
	{ id: 'webm-av1', label: 'WebM (AV1)', codec: 'av1', extension: 'webm', alpha: false },
	{ id: 'webm-vp8', label: 'WebM (VP8)', codec: 'vp8', extension: 'webm', alpha: true },
	{ id: 'png-sequence', label: 'PNG frames (ZIP)', extension: 'zip', alpha: true },
	{
		id: 'webm-recorder',
		label: 'WebM (browser recorder)',
		extension: 'webm',
		alpha: false,
		realtime: true,
	},
];

export function videoBitrate({ width, height, fps, bits }) {
	return Math.round(Math.max(1e6, width * height * fps * bits));
}

const recorderType = () =>
	typeof MediaRecorder !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype
		? ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((type) =>
				MediaRecorder.isTypeSupported(type),
			)
		: undefined;

/**
 * Which formats this browser can actually produce at this size.
 * @return {Promise<Array>} formats
 */
export async function supportedFormats({ width, height, bitrate, alpha }) {
	const supported = await Promise.all(
		VIDEO_FORMATS.map(async (format) => {
			if (alpha && !format.alpha) return false;
			if (format.id === 'png-sequence') return true;
			if (format.realtime) return false; // Decided below.
			if (typeof VideoEncoder === 'undefined') return false;
			try {
				return await canEncodeVideo(format.codec, { width, height, bitrate });
			} catch {
				return false;
			}
		}),
	);
	const formats = VIDEO_FORMATS.filter((_, i) => supported[i]);
	// Real-time recording is the last resort, for browsers without WebCodecs.
	if (!alpha && recorderType() && !formats.some((f) => f.codec)) {
		formats.unshift(VIDEO_FORMATS.find((f) => f.realtime));
	}
	return formats;
}

/******************************************************************************
 * Encoders. Each takes numbered frames, so timing comes from the frame number
 * and never from how long a frame took to render.
 */

class CodecEncoder {
	constructor(format, options) {
		const { width, height, fps, bitrate, alpha } = options;
		this.options = options;
		this.packets = 0;
		this.output = new Output({
			format: format.extension === 'mp4' ? new Mp4OutputFormat() : new WebMOutputFormat(),
			target: new BufferTarget(),
		});
		this.source = new VideoSampleSource({
			codec: format.codec,
			bitrate,
			keyFrameInterval: 2,
			latencyMode: 'quality', // Never drops frames to keep up.
			alpha: alpha ? 'keep' : 'discard',
			onEncodedPacket: () => this.packets++,
		});
		this.output.addVideoTrack(this.source, { frameRate: fps });
		this.type = format.extension === 'mp4' ? 'video/mp4' : 'video/webm';
		this.size = { width, height };
	}

	start() {
		return this.output.start();
	}

	async add(pixels, index) {
		const { fps } = this.options;
		const sample = new VideoSample(new Uint8Array(pixels.buffer), {
			format: 'RGBA',
			codedWidth: this.size.width,
			codedHeight: this.size.height,
			timestamp: index / fps,
			duration: 1 / fps,
		});
		await this.source.add(sample); // Waits while the encoder is busy.
		sample.close();
	}

	async finish(total) {
		await this.output.finalize();
		if (this.packets !== total) {
			throw new RenderError(`The encoder returned ${this.packets} of ${total} frames.`);
		}
		return new Blob([this.output.target.buffer], { type: this.type });
	}

	async cancel() {
		if (this.output.state !== 'finalized') await this.output.cancel();
	}
}

class SequenceEncoder {
	constructor(format, options) {
		this.options = options;
		this.zip = new ZipWriter();
	}

	async start() {}

	async add(pixels, index) {
		const { width, height } = this.options;
		const blob = await canvasToBlob(pixelsToCanvas(pixels, width, height), 'image/png');
		await this.zip.add(`frame_${String(index + 1).padStart(5, '0')}.png`, blob);
	}

	async finish() {
		return this.zip.finish();
	}

	async cancel() {
		this.zip = null;
	}
}

/**
 * MediaRecorder stamps frames with the wall clock. It is paused while each frame
 * renders, then runs for one frame's duration, which keeps timing close.
 */
class RecorderEncoder {
	constructor(format, options) {
		const { width, height, bitrate } = options;
		this.options = options;
		this.canvas = document.createElement('canvas');
		this.canvas.width = width;
		this.canvas.height = height;
		this.context = this.canvas.getContext('2d');
		this.stream = this.canvas.captureStream(0);
		this.recorder = new MediaRecorder(this.stream, {
			mimeType: recorderType(),
			videoBitsPerSecond: bitrate,
		});
		this.chunks = [];
		this.recorder.ondataavailable = ({ data }) => data.size && this.chunks.push(data);
	}

	async start() {
		this.recorder.start();
		this.recorder.pause();
	}

	async add(pixels) {
		const { width, height, fps } = this.options;
		this.context.putImageData(new ImageData(pixels, width, height), 0, 0);
		this.recorder.resume();
		this.stream.getVideoTracks()[0].requestFrame();
		await sleep(1000 / fps);
		this.recorder.pause();
	}

	async finish() {
		const stopped = new Promise((resolve) => (this.recorder.onstop = resolve));
		this.recorder.stop();
		await stopped;
		this.stream.getTracks().forEach((track) => track.stop());
		if (!this.chunks.length) throw new RenderError('The browser recorder produced no video.');
		return new Blob(this.chunks, { type: 'video/webm' });
	}

	async cancel() {
		if (this.recorder.state !== 'inactive') this.recorder.stop();
		this.stream.getTracks().forEach((track) => track.stop());
	}
}

/**
 * Renders and encodes the timeline, one frame at a time.
 *
 * @param {Viewer} viewer
 * @param {Object} options
 * @param {string} options.format id from VIDEO_FORMATS
 * @param {function(number)} options.setTime poses the camera and model at a time in seconds
 * @param {function(Object)} options.onProgress { frame, total, remaining, pixels }
 * @return {Promise<{blob, frames, seconds, extension}>}
 */
export async function renderVideo(viewer, options) {
	const { width, height, fps, duration, samples, bits, ao, signal, setTime, onProgress } =
		options;
	const problem = checkSize({ width, height }, { video: true });
	if (problem) throw new RenderError(problem);
	if (viewer.paused) throw new RenderError('Another render is still running.');

	const format = VIDEO_FORMATS.find((f) => f.id === options.format);
	const alpha = viewer.backdrop.transparent;
	const bitrate = videoBitrate({ width, height, fps, bits });
	const available = await supportedFormats({ width, height, bitrate, alpha });
	if (!available.includes(format)) {
		throw new RenderError(
			alpha && !format.alpha
				? `${format.label} cannot store transparency. Choose WebM (VP9), PNG frames, or another background.`
				: `This browser cannot encode ${format.label} at ${width} × ${height}.`,
		);
	}

	await viewer.whenReady();
	throwIfAborted(signal);

	const total = Math.max(1, Math.round(duration * fps));
	const Encoder = format.codec
		? CodecEncoder
		: format.realtime
			? RecorderEncoder
			: SequenceEncoder;
	const encoder = new Encoder(format, { width, height, fps, bitrate, alpha });
	const { pipeline } = viewer;
	const camera = pipeline.createCamera(viewer.activeCamera, width / height);
	const showHelpers = viewer.hideEditorObjects();
	const started = performance.now();
	viewer.paused = true;

	try {
		await encoder.start();
		for (let frame = 0; frame < total; frame++) {
			throwIfAborted(signal);
			setTime(frame / fps);
			pipeline.copyView(camera, viewer.activeCamera);
			// A fresh buffer per frame, because encoders may still be reading the last one.
			const pixels = await pipeline.renderPixels({
				camera,
				width,
				height,
				samples,
				ao,
				signal,
			});
			await encoder.add(pixels, frame);
			const elapsed = (performance.now() - started) / 1000;
			onProgress?.({
				frame: frame + 1,
				total,
				elapsed,
				remaining: (elapsed / (frame + 1)) * (total - frame - 1),
				pixels,
			});
			await yieldToBrowser();
		}
		const blob = await encoder.finish(total);
		if (!blob.size) throw new RenderError('The encoder produced an empty file.');
		return {
			blob,
			frames: total,
			width,
			height,
			extension: format.extension,
			format,
			seconds: (performance.now() - started) / 1000,
		};
	} catch (error) {
		await encoder.cancel().catch(() => {});
		if (error instanceof RangeError) {
			throw new RenderError('The browser ran out of memory. Try a shorter or smaller video.');
		}
		throw error;
	} finally {
		pipeline.disposeTargets();
		showHelpers();
		viewer.paused = false;
	}
}
