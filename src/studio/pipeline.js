import {
	CustomBlending,
	HalfFloatType,
	NearestFilter,
	NoBlending,
	OneFactor,
	OrthographicCamera,
	PerspectiveCamera,
	ShaderMaterial,
	SRGBColorSpace,
	WebGLRenderTarget,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { AO_GLSL, AmbientOcclusion } from './ambient-occlusion.js';
import { sleep, throwIfAborted, yieldToBrowser } from './async.js';
import { planTiles, sampleOffsets } from './resolution.js';

const QUAD_VERTEX = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;
const PREFERRED_TILE = 4096;

export class RenderError extends Error {}

/**
 * Draws the scene to the viewport, and to memory at any size.
 *
 * Both go through the same materials, lights, shadow maps and tone mapping, so
 * an export matches the viewport. Off-screen renders accumulate several
 * sub-pixel-shifted passes, each at the full output resolution; nothing is ever
 * enlarged, and nothing depends on the size of the window.
 */
export class RenderPipeline {
	constructor(viewer) {
		this.viewer = viewer;
		this.renderer = viewer.renderer;
		this.viewportAO = new AmbientOcclusion(viewer);
		this.exportAO = new AmbientOcclusion(viewer);
		this.targets = null;
		this.contextLost = false;
		this.renderer.domElement.addEventListener('webglcontextlost', () => {
			this.contextLost = true;
		});
		this.renderer.domElement.addEventListener('webglcontextrestored', () => {
			this.contextLost = false;
		});

		this.accumulateQuad = new FullScreenQuad(
			new ShaderMaterial({
				uniforms: {
					tScene: { value: null },
					tAO: { value: null },
					strength: { value: 0 },
					weight: { value: 1 },
				},
				vertexShader: QUAD_VERTEX,
				fragmentShader: `
					varying vec2 vUv;
					uniform sampler2D tScene; uniform sampler2D tAO;
					uniform float strength; uniform float weight;
					${AO_GLSL}
					void main() {
						vec4 color = texture2D( tScene, vUv );
						if ( strength > 0.0 ) color.rgb *= encodeOcclusion( texture2D( tAO, vUv ).r, strength );
						gl_FragColor = color * weight;
					}
				`,
				depthTest: false,
				depthWrite: false,
				blending: CustomBlending,
				blendSrc: OneFactor,
				blendDst: OneFactor,
				blendSrcAlpha: OneFactor,
				blendDstAlpha: OneFactor,
			}),
		);

		// Flips to top-down rows and converts premultiplied colour to the straight
		// alpha that PNG and video encoders expect.
		this.resolveQuad = new FullScreenQuad(
			new ShaderMaterial({
				uniforms: { tSum: { value: null }, opaque: { value: false } },
				vertexShader: QUAD_VERTEX,
				fragmentShader: `
					varying vec2 vUv; uniform sampler2D tSum; uniform bool opaque;
					void main() {
						vec4 color = texture2D( tSum, vec2( vUv.x, 1.0 - vUv.y ) );
						gl_FragColor = opaque
							? vec4( color.rgb, 1.0 )
							: color.a > 0.0 ? vec4( min( color.rgb / color.a, 1.0 ), color.a ) : vec4( 0.0 );
					}
				`,
				depthTest: false,
				depthWrite: false,
				blending: NoBlending,
			}),
		);
	}

	get maxTile() {
		const gl = this.renderer.getContext();
		return Math.min(
			PREFERRED_TILE,
			this.renderer.capabilities.maxTextureSize,
			gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
			...gl.getParameter(gl.MAX_VIEWPORT_DIMS),
		);
	}

	/** Several samples per pixel need a floating point buffer to add them up in. */
	get canAccumulate() {
		const { extensions } = this.renderer;
		return (
			extensions.has('EXT_color_buffer_float') ||
			extensions.has('EXT_color_buffer_half_float')
		);
	}

	/** Refreshes shadow maps only when something that affects them has changed. */
	prepare(camera) {
		const { rig, backdrop, scene } = this.viewer;
		scene.updateMatrixWorld();
		if (camera.parent === null) camera.updateMatrixWorld();
		rig.update(camera);
		this.renderer.shadowMap.autoUpdate = false;
		if (rig.shadowsDirty) {
			this.renderer.shadowMap.needsUpdate = true;
			rig.shadowsDirty = false;
		}
		this.renderer.setClearColor(0x000000, backdrop.transparent ? 0 : 1);
	}

	renderViewport(ao) {
		const { viewer, renderer } = this;
		const { rig, backdrop, scene, activeCamera: camera } = viewer;
		this.prepare(camera);
		rig.setSample(0);

		const ratio = renderer.getPixelRatio();
		const { x, y, width, height } = viewer.frameRect;
		const canvasHeight = viewer.size.height;
		backdrop.setRegion(
			x * ratio,
			(canvasHeight - y - height) * ratio,
			width * ratio,
			height * ratio,
		);

		renderer.setRenderTarget(null);
		renderer.render(scene, camera);
		if (ao.enabled && viewer.content) {
			const { width: w, height: h } = renderer.domElement;
			const map = this.viewportAO.compute(camera, w, h, viewer.radius);
			renderer.setRenderTarget(null);
			this.viewportAO.draw(map, ao.strength);
		} else {
			this.viewportAO.dispose();
		}
	}

	/** A stand-alone copy of `source`, framed for `aspect`. */
	createCamera(source, aspect) {
		source.updateWorldMatrix(true, false);
		let camera;
		if (source.isOrthographicCamera) {
			const h = (source.top - source.bottom) / 2;
			camera = new OrthographicCamera(
				-h * aspect,
				h * aspect,
				h,
				-h,
				source.near,
				source.far,
			);
		} else {
			camera = new PerspectiveCamera(source.fov, aspect, source.near, source.far);
		}
		camera.zoom = source.zoom;
		camera.matrixAutoUpdate = false;
		this.copyView(camera, source);
		return camera;
	}

	copyView(camera, source) {
		source.updateWorldMatrix(true, false);
		camera.matrix.copy(source.matrixWorld);
		camera.matrix.decompose(camera.position, camera.quaternion, camera.scale);
		camera.scale.set(1, 1, 1);
		camera.matrix.compose(camera.position, camera.quaternion, camera.scale);
		if (camera.isPerspectiveCamera) camera.fov = source.fov;
		camera.updateMatrixWorld(true);
	}

	setTargets(width, height, hasAlpha) {
		const t = this.targets;
		if (t && t.width === width && t.height === height && t.hasAlpha === hasAlpha) return t;
		this.disposeTargets();

		const scene = new WebGLRenderTarget(width, height, {
			samples: Math.min(4, this.renderer.capabilities.maxSamples),
			colorSpace: SRGBColorSpace,
			internalFormat: 'RGBA8',
			minFilter: NearestFilter,
			magFilter: NearestFilter,
			resolveDepthBuffer: false,
		});
		// Three.js applies tone mapping and sRGB encoding inside materials only when
		// drawing to the canvas or to a target marked this way. Marking it makes
		// exports run the very same shader programs as the viewport.
		scene.isXRRenderTarget = true;

		const sum = new WebGLRenderTarget(width, height, {
			type: this.canAccumulate ? HalfFloatType : undefined,
			minFilter: NearestFilter,
			magFilter: NearestFilter,
			depthBuffer: false,
		});
		const output = new WebGLRenderTarget(width, height, { depthBuffer: false });
		this.targets = { width, height, hasAlpha, scene, sum, output };
		return this.targets;
	}

	disposeTargets() {
		if (this.targets) {
			this.targets.scene.dispose();
			this.targets.sum.dispose();
			this.targets.output.dispose();
			this.targets = null;
		}
		this.exportAO.dispose();
	}

	/** Waits for the GPU to finish without blocking the page. */
	async finishGPU() {
		const gl = this.renderer.getContext();
		const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
		gl.flush();
		if (!sync) return yieldToBrowser();
		for (let i = 0; ; i++) {
			await (i < 4 ? yieldToBrowser() : sleep(2));
			const status = gl.clientWaitSync(sync, 0, 0);
			if (status !== gl.TIMEOUT_EXPIRED) break;
		}
		gl.deleteSync(sync);
	}

	checkErrors() {
		const gl = this.renderer.getContext();
		if (this.contextLost || gl.isContextLost()) {
			throw new RenderError(
				'The browser lost its connection to the graphics card, usually because it ran out of video memory. Save your project, reload the page and try a smaller size.',
			);
		}
		let error;
		let outOfMemory = false;
		while ((error = gl.getError()) !== gl.NO_ERROR) {
			if (error === gl.CONTEXT_LOST_WEBGL) break;
			if (error === gl.OUT_OF_MEMORY) outOfMemory = true;
		}
		return outOfMemory;
	}

	/**
	 * Renders the scene to memory.
	 *
	 * @param {Object} options
	 * @param {Camera} options.camera from createCamera()
	 * @param {number} options.width
	 * @param {number} options.height
	 * @param {number} options.samples passes per pixel, on top of 4x MSAA
	 * @param {{enabled: boolean, strength: number}} options.ao
	 * @param {AbortSignal} [options.signal]
	 * @param {function(number)} [options.onProgress] fraction done, 0 to 1
	 * @param {Uint8ClampedArray} [options.buffer] reused between video frames
	 * @return {Promise<Uint8ClampedArray>} straight-alpha RGBA, top row first
	 */
	async renderPixels(options) {
		let tileSize = this.maxTile;
		for (;;) {
			try {
				return await this.renderTiles(options, tileSize);
			} catch (error) {
				// Out of video memory: the same picture in smaller pieces, never a smaller picture.
				if (error !== OUT_OF_MEMORY || tileSize <= 512) {
					throw error === OUT_OF_MEMORY
						? new RenderError(
								'The graphics card ran out of memory. Choose a smaller size or a lower quality.',
							)
						: error;
				}
				tileSize /= 2;
			}
		}
	}

	async renderTiles(options, tileSize) {
		const { viewer, renderer } = this;
		const { rig, backdrop, scene } = viewer;
		const { camera, width, height, ao, signal, onProgress } = options;
		const samples = this.canAccumulate ? options.samples : 1;
		const pixels = options.buffer || new Uint8ClampedArray(width * height * 4);
		const transparent = backdrop.transparent;
		const tiles = planTiles(width, height, tileSize);
		const offsets = sampleOffsets(samples);
		const useAO = ao.enabled && Boolean(viewer.content);

		// Tiles overlap so effects that look at neighbouring pixels have no seams.
		const pad = tiles.length > 1 ? 64 : 0;
		const largest = {
			width: Math.min(tileSize, width) + pad * 2,
			height: Math.min(tileSize, height) + pad * 2,
		};

		let done = 0;
		const total = tiles.length * samples;
		const restorePoints = viewer.scalePoints(height);
		this.checkErrors(); // Discard errors left over from elsewhere.

		try {
			for (const tile of tiles) {
				const tw = tiles.length > 1 ? largest.width : tile.width;
				const th = tiles.length > 1 ? largest.height : tile.height;
				const { scene: sceneTarget, sum, output } = this.setTargets(tw, th, transparent);
				const originX = tile.x - pad;
				const originY = tile.y - pad;

				renderer.setRenderTarget(sum);
				renderer.setClearColor(0x000000, 0);
				renderer.clear();

				for (let s = 0; s < samples; s++) {
					throwIfAborted(signal);
					camera.setViewOffset(
						width,
						height,
						originX + offsets[s][0],
						originY + offsets[s][1],
						tw,
						th,
					);
					this.prepare(camera);
					rig.setSample(s);
					backdrop.setRegion(-originX, -(height - originY - th), width, height);

					renderer.setRenderTarget(sceneTarget);
					renderer.clear();
					renderer.render(scene, camera);

					const { uniforms } = this.accumulateQuad.material;
					uniforms.strength.value = useAO ? ao.strength : 0;
					uniforms.tAO.value = useAO
						? this.exportAO.compute(camera, tw, th, viewer.radius)
						: null;
					uniforms.tScene.value = sceneTarget.texture;
					uniforms.weight.value = 1 / samples;
					renderer.setRenderTarget(sum);
					const { autoClear } = renderer;
					renderer.autoClear = false;
					this.accumulateQuad.render(renderer);
					renderer.autoClear = autoClear;
					renderer.setRenderTarget(null);

					if (s === 0 && this.checkErrors()) {
						this.disposeTargets();
						throw OUT_OF_MEMORY;
					}
					await this.finishGPU();
					onProgress?.(++done / (total + tiles.length));
				}

				this.resolveQuad.material.uniforms.tSum.value = sum.texture;
				this.resolveQuad.material.uniforms.opaque.value = !transparent;
				renderer.setRenderTarget(output);
				this.resolveQuad.render(renderer);
				renderer.setRenderTarget(null);
				await this.finishGPU();
				if (this.checkErrors()) {
					this.disposeTargets();
					throw OUT_OF_MEMORY;
				}

				if (tiles.length === 1) {
					renderer.readRenderTargetPixels(output, 0, 0, tw, th, asBytes(pixels));
				} else {
					const part = new Uint8Array(tile.width * tile.height * 4);
					renderer.readRenderTargetPixels(
						output,
						pad,
						pad,
						tile.width,
						tile.height,
						part,
					);
					for (let row = 0; row < tile.height; row++) {
						const start = row * tile.width * 4;
						pixels.set(
							part.subarray(start, start + tile.width * 4),
							((tile.y + row) * width + tile.x) * 4,
						);
					}
				}
				this.checkErrors();
				onProgress?.((done + 1) / (total + tiles.length));
			}
		} finally {
			camera.clearViewOffset();
			renderer.setRenderTarget(null);
			rig.setSample(0);
			restorePoints();
		}
		return pixels;
	}
}

const OUT_OF_MEMORY = Symbol('out of memory');
const asBytes = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
