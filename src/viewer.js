import {
	AnimationMixer,
	AxesHelper,
	Box3,
	Cache,
	Color,
	GridHelper,
	HemisphereLight,
	LinearToneMapping,
	LoaderUtils,
	LoadingManager,
	MeshDepthMaterial,
	PCFShadowMap,
	PMREMGenerator,
	PerspectiveCamera,
	PointsMaterial,
	RGBADepthPacking,
	Raycaster,
	Scene,
	SkeletonHelper,
	Triangle,
	Vector2,
	Vector3,
	WebGLRenderer,
} from 'three';
import Stats from 'three/addons/libs/stats.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

import { environments } from './environments.js';
import { repairBlockbench } from './blockbench.js';
import { alignLoops, bindTracksByNode, clipsToStart } from './model-clips.js';
import { Backdrop } from './studio/backdrop.js';
import { LightingRig } from './studio/lighting-rig.js';
import { RenderPipeline } from './studio/pipeline.js';
import { installSoftShadows } from './studio/shadows.js';

export const DEFAULT_CAMERA = '[default]';

// Decoders are served with the app (see vite.config.js), so models load offline.
const asset = (path) => new URL(path, document.baseURI).href;

const MANAGER = new LoadingManager();
const DRACO_LOADER = new DRACOLoader(MANAGER).setDecoderPath(asset('decoders/draco/'));
const KTX2_LOADER = new KTX2Loader(MANAGER).setTranscoderPath(asset('decoders/basis/'));

export const Preset = { ASSET_GENERATOR: 'assetgenerator' };

Cache.enabled = true;

const DEG = Math.PI / 180;
const _v = new Vector3();

export class Viewer {
	constructor(el, options) {
		this.el = el;
		this.options = options;

		this.content = null;
		this.mixer = null;
		this.clips = [];

		/** Called with the frame time in seconds before each viewport render. */
		this.onFrame = null;
		/** Called after a new model is in place. */
		this.onContent = null;
		/** Called with a message when something optional could not be loaded. */
		this.onWarning = (message) => console.warn(message);

		this.state = {
			background: false,
			bgColor: '#191919',
			playbackSpeed: 1.0,
			actionStates: {},
			camera: DEFAULT_CAMERA,
			wireframe: false,
			skeleton: false,
			grid: false,
			autoRotate: false,
			pointSize: 1.0,
			toneMapping: LinearToneMapping,
		};
		this.background = { mode: 'original' };
		this.ao = { enabled: false, strength: 1 };

		this.prevTime = 0;
		this.paused = false; // True while an export owns the renderer.
		this.radius = 1;
		this.modelSize = new Vector3(1, 1, 1);
		this.roll = 0;
		this.frame = null; // { aspect } when the viewport shows a picture frame.
		this.frameRect = { x: 0, y: 0, width: 1, height: 1 };
		this.size = { width: 1, height: 1 };
		this.extraHelpers = [];

		this.stats = new Stats();
		this.stats.dom.height = '48px';
		[].forEach.call(this.stats.dom.children, (child) => (child.style.display = ''));

		this.backgroundColor = new Color(this.state.bgColor);
		this.scene = new Scene();

		const fov = options.preset === Preset.ASSET_GENERATOR ? (0.8 * 180) / Math.PI : 60;
		this.defaultCamera = new PerspectiveCamera(fov, 1, 0.01, 1000);
		this.activeCamera = this.defaultCamera;
		this.scene.add(this.defaultCamera);

		installSoftShadows();
		// Alpha lets the transparent background mode show through in the viewport.
		this.renderer = window.renderer = new WebGLRenderer({ antialias: true, alpha: true });
		this.renderer.setPixelRatio(window.devicePixelRatio);
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = PCFShadowMap;

		this.pmremGenerator = new PMREMGenerator(this.renderer);
		this.environmentCache = new Map();
		this.environmentPending = null;

		this.rig = new LightingRig(this.scene);
		this.rig.state.environment =
			options.preset === Preset.ASSET_GENERATOR
				? environments.find((e) => e.id === 'footprint-court').name
				: 'Neutral';
		if (options.preset === Preset.ASSET_GENERATOR) {
			this.hemiLight = new HemisphereLight();
			this.hemiLight.name = 'hemi_light';
			this.scene.add(this.hemiLight);
			this.rig.state.lights = [];
			this.rig.state.ambient.intensity = 0;
		}
		this.backdrop = new Backdrop(this.scene);
		this.pipeline = new RenderPipeline(this);

		this.controls = new OrbitControls(this.defaultCamera, this.renderer.domElement);
		this.controls.screenSpacePanning = true;

		this.el.appendChild(this.renderer.domElement);

		this.skeletonHelpers = [];
		this.gridHelper = null;
		this.axesHelper = null;

		this.addAxesHelper();

		this.updateLights();
		this.updateEnvironment();

		this.animate = this.animate.bind(this);
		requestAnimationFrame(this.animate);
		new ResizeObserver(() => this.resize()).observe(this.el);
		this.resize();
	}

	animate(time) {
		requestAnimationFrame(this.animate);

		const dt = (time - this.prevTime) / 1000;
		this.prevTime = time;
		if (this.paused) return;

		// Embedded cameras are driven by the file, not by the mouse.
		if (this.activeCamera === this.defaultCamera) this.controls.update(dt);
		if (this.roll) this.defaultCamera.rotateZ(this.roll * DEG);
		this.stats.update();
		const wasPlaying = this.isModelAnimating;
		if (!(this.onFrame && this.onFrame(dt)) && this.mixer) this.mixer.update(dt);
		if (wasPlaying) this.rig.invalidateShadows();
		this.render();
	}

	/** True when the model may have changed shape since the last frame. */
	get isModelAnimating() {
		return Boolean(this.mixer && this.mixer.stats.actions.inUse > 0);
	}

	render() {
		this.pipeline.renderViewport(this.ao);
		if (this.state.grid) {
			this.axesCamera.position.copy(this.defaultCamera.position).sub(this.controls.target);
			this.axesCamera.lookAt(this.axesScene.position);
			this.axesRenderer.render(this.axesScene, this.axesCamera);
		}
	}

	resize() {
		const { clientHeight, clientWidth } = this.el;
		if (!clientWidth || !clientHeight) return;

		this.size = { width: clientWidth, height: clientHeight };
		this.renderer.setPixelRatio(window.devicePixelRatio);
		this.renderer.setSize(clientWidth, clientHeight);
		this.updateFraming();
		if (!this.paused) this.render();
	}

	/**
	 * Shows the picture frame for an output aspect ratio, or fills the viewport
	 * when `frame` is null. The camera's field of view always applies to the
	 * frame, so what is inside it is exactly what an export contains.
	 */
	setFrame(frame) {
		this.frame = frame;
		this.updateFraming();
	}

	updateFraming() {
		const { width, height } = this.size;
		let rect = { x: 0, y: 0, width, height };
		if (this.frame) {
			// Room for the tools beside the frame and its size above it.
			const x = Math.min(54, width / 8);
			const y = Math.min(28, height / 8);
			const w = Math.max(1, Math.min(width - x * 2, (height - y * 2) * this.frame.aspect));
			const h = w / this.frame.aspect;
			rect = { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
		}
		this.frameRect = rect;

		const camera = this.activeCamera;
		if (camera.isPerspectiveCamera) {
			camera.aspect = rect.width / rect.height;
		} else {
			const h = (camera.top - camera.bottom) / 2;
			camera.left = (-h * rect.width) / rect.height;
			camera.right = -camera.left;
		}
		if (this.frame) {
			camera.setViewOffset(rect.width, rect.height, -rect.x, -rect.y, width, height);
		} else {
			camera.clearViewOffset();
		}
		camera.updateProjectionMatrix();
		this.onFraming?.(rect);
	}

	load(url, rootPath, assetMap) {
		const baseURL = LoaderUtils.extractUrlBase(url);

		// Load.
		return new Promise((resolve, reject) => {
			const blobURLs = [];

			// Intercept and override relative URLs.
			MANAGER.setURLModifier((url, path) => {
				// URIs in a glTF file may be escaped, or not. Assume that assetMap is
				// from an un-escaped source, and decode all URIs before lookups.
				// See: https://github.com/donmccurdy/three-gltf-viewer/issues/146
				const normalizedURL =
					rootPath +
					decodeURI(url)
						.replace(baseURL, '')
						.replace(/^(\.?\/)/, '');

				if (assetMap.has(normalizedURL)) {
					const blob = assetMap.get(normalizedURL);
					const blobURL = URL.createObjectURL(blob);
					blobURLs.push(blobURL);
					return blobURL;
				}

				return (path || '') + url;
			});

			const loader = new GLTFLoader(MANAGER)
				.setCrossOrigin('anonymous')
				.setDRACOLoader(DRACO_LOADER)
				.setKTX2Loader(KTX2_LOADER.detectSupport(this.renderer))
				.setMeshoptDecoder(MeshoptDecoder)
				.register(bindTracksByNode)
				.register(repairBlockbench);

			const cleanup = () => blobURLs.forEach((url) => URL.revokeObjectURL(url));

			loader.load(
				url,
				(gltf) => {
					cleanup();
					try {
						window.VIEWER.json = gltf;

						const scene = gltf.scene || gltf.scenes[0];
						const clips = gltf.animations || [];

						if (!scene) {
							// Valid, but not supported by this viewer.
							throw new Error(
								'This model contains no scene, and cannot be viewed here. However,' +
									' it may contain individual 3D resources.',
							);
						}

						this.setContent(scene, clips);

						// See: https://github.com/google/draco/issues/349
						// DRACOLoader.releaseDecoderModule();

						resolve(gltf);
					} catch (error) {
						reject(error);
					}
				},
				undefined,
				(error) => {
					cleanup();
					reject(error);
				},
			);
		});
	}

	/**
	 * @param {THREE.Object3D} object
	 * @param {Array<THREE.AnimationClip} clips
	 */
	setContent(object, clips) {
		this.clear();

		object.updateMatrixWorld(); // donmccurdy/three-gltf-viewer#330

		const box = new Box3().setFromObject(object);
		if (box.isEmpty()) box.set(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5));
		const size = box.getSize(this.modelSize).length() || 1;
		const center = box.getCenter(new Vector3());
		this.radius = size / 2;

		object.position.sub(center);

		this.controls.maxDistance = size * 50;

		this.defaultCamera.near = size / 100;
		this.defaultCamera.far = size * 200;

		this.roll = 0;
		this.controls.target.set(0, 0, 0);
		if (this.options.cameraPosition) {
			this.defaultCamera.position.fromArray(this.options.cameraPosition);
		} else {
			this.defaultCamera.position.set(size / 2, size / 5, size / 2);
		}
		this.defaultCamera.lookAt(this.controls.target);
		this.defaultCamera.updateProjectionMatrix();
		this.defaultFov ??= this.defaultCamera.fov;
		this.defaultCamera.fov = this.defaultFov;

		this.axesCamera.near = size / 100;
		this.axesCamera.far = size * 200;
		this.axesCamera.updateProjectionMatrix();
		this.axesCorner.scale.set(size, size, size);

		this.controls.saveState();
		this.homePose = this.getPose();

		this.scene.add(object);
		this.content = object;

		let hasLights = false;
		const anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
		this.content.traverse((node) => {
			if (node.isLight) hasLights = true;
			if (node.isMesh) prepareShadows(node);
		});
		traverseMaterials(this.content, (material) => {
			for (const key in material) {
				// Keeps textures sharp on surfaces seen at a shallow angle.
				if (material[key]?.isTexture) material[key].anisotropy = anisotropy;
			}
		});
		// Models that bring their own lights are shown with those.
		this.rig.state.enabled = !hasLights;

		this.setClips(clips);
		this.nameParts();
		this.setCamera(DEFAULT_CAMERA);
		this.updateBounds();
		this.updateLights();
		this.updateEnvironment();
		this.updateDisplay();

		window.VIEWER.scene = this.content;

		this.printGraph(this.content);
		this.onContent?.();
	}

	updateBounds() {
		this.rig.setBounds({
			radius: this.radius,
			height: this.modelSize.y,
			floorY: -this.modelSize.y / 2,
			animated: this.clips.length > 0,
		});
	}

	printGraph(node) {
		console.groupCollapsed(' <' + node.type + '> ' + node.name);
		node.children.forEach((child) => this.printGraph(child));
		console.groupEnd();
	}

	/**
	 * @param {Array<THREE.AnimationClip} clips
	 */
	setClips(clips) {
		if (this.mixer) {
			this.mixer.stopAllAction();
			this.mixer.uncacheRoot(this.mixer.getRoot());
			this.mixer = null;
		}

		this.clips = clips;
		this.state.actionStates = {};
		if (!clips.length) return;

		this.mixer = new AnimationMixer(this.content);
		this.mixer.timeScale = this.state.playbackSpeed;
		// Autoplay the first clip, with any others that move the rest of the same model.
		const start = clipsToStart(clips);
		alignLoops(start);
		clips.forEach((clip, i) => {
			clip.name = `${i + 1}. ${clip.name}`;
			this.setClipPlaying(clip, start.includes(clip));
		});
	}

	setClipPlaying(clip, playing) {
		const action = this.mixer.clipAction(clip);
		action.setEffectiveTimeScale(1);
		if (playing) action.play();
		else action.stop();
		this.state.actionStates[clip.name] = playing;
		this.rig.invalidateShadows();
	}

	playAllClips() {
		this.clips.forEach((clip) => {
			this.mixer.clipAction(clip).reset().play();
			this.state.actionStates[clip.name] = true;
		});
	}

	/** Poses the model's own animation at an exact time. */
	setModelTime(time) {
		if (!this.mixer) return;
		this.mixer.setTime(time);
		this.rig.invalidateShadows();
	}

	/**
	 * Remembers where every clip is. Returns a function that puts the model back
	 * there, or as many seconds later as it is given.
	 */
	holdModelTime() {
		const { mixer } = this;
		if (!mixer) return () => {};
		const { time } = mixer;
		const actions = this.clips.map((clip) => mixer.clipAction(clip));
		const times = actions.map((action) => action.time);
		return (seconds = 0) => {
			mixer.time = time;
			actions.forEach((action, i) => (action.time = times[i]));
			mixer.update(seconds);
			this.rig.invalidateShadows();
		};
	}

	/** Lists the cameras and morph targets that the file provides. */
	nameParts() {
		this.cameras = [];
		this.morphMeshes = [];
		this.meshes = [];
		this.content.traverse((node) => {
			if (node.isMesh) this.meshes.push(node);
			if (node.geometry && node.morphTargetInfluences?.length) this.morphMeshes.push(node);
			if (node.isCamera) {
				node.name = node.name || `VIEWER__camera_${this.cameras.length + 1}`;
				this.cameras.push(node);
			}
		});
	}

	/**
	 * @param {string} name
	 */
	setCamera(name) {
		const camera = this.cameras.find((node) => node.name === name);
		this.state.camera = camera ? name : DEFAULT_CAMERA;
		this.activeCamera = camera || this.defaultCamera;
		this.controls.enabled = !camera;
		this.updateFraming();
	}

	/** Applies the state of the lighting rig. */
	updateLights() {
		const { state } = this.rig;
		if (this.hemiLight) this.hemiLight.visible = state.enabled;
		this.renderer.toneMapping = Number(this.state.toneMapping);
		this.renderer.toneMappingExposure = Math.pow(2, state.exposure);
		this.scene.environmentIntensity = state.envIntensity;
		this.scene.environmentRotation.y = this.scene.backgroundRotation.y =
			state.envRotation * DEG;
		this.scene.backgroundIntensity = state.envIntensity;
		this.rig.apply();
	}

	/** Loads the selected environment. Resolves once it is in place. */
	updateEnvironment() {
		const { state } = this.rig;
		const environment =
			environments.find((entry) => entry.name === state.environment) || environments[1];

		const pending = this.getEnvironmentMap(environment)
			.catch((error) => {
				console.error(error);
				if (state.environment === environment.name) {
					state.environment = 'Neutral';
					this.onWarning(
						`The “${environment.name}” environment could not be loaded, so Neutral is used instead.`,
					);
				}
				return this.getEnvironmentMap(environments[1]);
			})
			.then((envMap) => {
				if (this.environmentPending !== pending) return; // Superseded by a later choice.
				this.scene.environment = envMap;
				this.environmentPending = null;
				this.updateLights();
				this.updateBackground();
			});
		this.environmentPending = pending;
		return pending;
	}

	/** @return {Promise<Texture|null>} */
	getEnvironmentMap(environment) {
		const { id, path, format, create } = environment;
		if (!id) return Promise.resolve(null);
		if (this.environmentCache.has(id)) return this.environmentCache.get(id);

		let promise;
		if (create) {
			const scene = create();
			promise = Promise.resolve(this.pmremGenerator.fromScene(scene).texture);
			scene.dispose?.();
		} else {
			const loader = format === '.exr' ? new EXRLoader() : new RGBELoader();
			promise = loader
				.loadAsync(path.includes('://') ? path : asset(path))
				.then((texture) => {
					const envMap = this.pmremGenerator.fromEquirectangular(texture).texture;
					texture.dispose();
					return envMap;
				});
			promise.catch(() => this.environmentCache.delete(id)); // Allow a retry.
		}
		this.environmentCache.set(id, promise);
		return promise;
	}

	/** Resolves when everything that affects the picture has finished loading. */
	async whenReady() {
		while (this.environmentPending) await this.environmentPending;
		const images = new Set();
		if (this.content) {
			traverseMaterials(this.content, (material) => {
				for (const key in material) {
					const image = material[key]?.isTexture && material[key].image;
					if (image && image.decode) images.add(image);
				}
			});
		}
		await Promise.all([...images].map((image) => image.decode().catch(() => {})));
	}

	updateDisplay() {
		this.skeletonHelpers.forEach((helper) => {
			this.scene.remove(helper);
			helper.dispose();
		});
		this.skeletonHelpers.length = 0;

		if (this.content) {
			traverseMaterials(this.content, (material) => {
				material.wireframe = this.state.wireframe;

				if (material instanceof PointsMaterial) {
					material.size = this.state.pointSize;
				}
			});

			this.content.traverse((node) => {
				if (node.geometry && node.skeleton && this.state.skeleton) {
					const helper = new SkeletonHelper(node.skeleton.bones[0].parent);
					helper.material.linewidth = 3;
					this.scene.add(helper);
					this.skeletonHelpers.push(helper);
				}
			});
		}

		if (this.state.grid !== Boolean(this.gridHelper)) {
			if (this.state.grid) {
				this.gridHelper = new GridHelper();
				this.axesHelper = new AxesHelper();
				this.axesHelper.renderOrder = 999;
				this.axesHelper.onBeforeRender = (renderer) => renderer.clearDepth();
				this.scene.add(this.gridHelper);
				this.scene.add(this.axesHelper);
			} else {
				this.scene.remove(this.gridHelper);
				this.scene.remove(this.axesHelper);
				this.gridHelper = null;
				this.axesHelper = null;
				this.axesRenderer.clear();
			}
		}
		this.axesDiv.style.display = this.state.grid ? '' : 'none';

		this.controls.autoRotate = this.state.autoRotate;
	}

	updateBackground() {
		this.backgroundColor.set(this.state.bgColor);
		const original =
			this.state.background && this.scene.environment
				? this.scene.environment
				: this.backgroundColor;
		this.backdrop.apply(this.background, original);
		this.el.classList.toggle('is-transparent', this.backdrop.transparent);
	}

	/** Everything in the scene that is for editing only. */
	get editorObjects() {
		return [
			this.rig.helpers,
			this.gridHelper,
			this.axesHelper,
			...this.skeletonHelpers,
			...this.extraHelpers,
		].filter(Boolean);
	}

	/** Hides editing aids. Returns a function that brings them back. */
	hideEditorObjects() {
		const hidden = this.editorObjects.filter((object) => object.visible);
		hidden.forEach((object) => (object.visible = false));
		return () => hidden.forEach((object) => (object.visible = true));
	}

	/**
	 * Three.js sizes points relative to the canvas. Rescales them for a render of
	 * another height. Returns a function that undoes it.
	 */
	scalePoints(height) {
		const factor = height / (this.frameRect.height * this.renderer.getPixelRatio());
		const materials = new Set();
		if (this.content) {
			traverseMaterials(this.content, (material) => {
				if (material.isPointsMaterial) materials.add(material);
			});
		}
		materials.forEach((material) => (material.size *= factor));
		return () => materials.forEach((material) => (material.size /= factor));
	}

	/****************************************************************************
	 * Camera
	 */

	/** The free camera as plain data: { position, target, fov, roll }. */
	getPose() {
		return {
			position: this.defaultCamera.position.toArray(),
			target: this.controls.target.toArray(),
			fov: this.defaultCamera.fov,
			roll: this.roll,
		};
	}

	setPose({ position, target, fov, roll = 0 }) {
		const camera = this.defaultCamera;
		camera.position.fromArray(position);
		this.controls.target.fromArray(target);
		this.roll = roll;
		camera.lookAt(this.controls.target);
		if (roll) camera.rotateZ(roll * DEG);
		if (fov !== camera.fov) {
			camera.fov = fov;
			camera.updateProjectionMatrix();
		}
	}

	/** Finds the point on the model under a screen position. */
	pick(clientX, clientY) {
		if (!this.content) return null;
		this.scene.updateMatrixWorld();
		this.content.traverse((node) => {
			// Three.js caches these, but animation moves them.
			if (node.isSkinnedMesh) {
				node.computeBoundingSphere();
				node.computeBoundingBox();
			}
		});
		const hit = this.raycaster(clientX, clientY)
			.intersectObject(this.content, true)
			.find(({ object }) => object.isMesh && object.visible);
		if (!hit) return null;

		const point = { position: hit.point.toArray(), mesh: -1 };
		if (hit.face && !hit.object.isInstancedMesh && !hit.object.isBatchedMesh) {
			// Remember where on the surface this is, so it can be followed as it moves.
			const { a, b, c } = hit.face;
			const corners = [a, b, c].map((i) =>
				hit.object.localToWorld(hit.object.getVertexPosition(i, new Vector3())),
			);
			const weights = Triangle.getBarycoord(hit.point, ...corners, new Vector3());
			if (weights) {
				point.mesh = this.meshes.indexOf(hit.object);
				point.vertices = [a, b, c];
				point.weights = weights.toArray();
			}
		}
		return point;
	}

	/** Current world position of a picked point, following animation. */
	resolvePoint(point, target = new Vector3()) {
		const mesh = this.meshes?.[point.mesh];
		const count = mesh?.geometry.attributes.position.count;
		if (!mesh || point.vertices.some((i) => i >= count))
			return target.fromArray(point.position);
		mesh.updateWorldMatrix(true, false);
		if (mesh.skeleton) {
			mesh.skeleton.bones.forEach((bone) => bone.updateWorldMatrix(true, false));
		}
		target.set(0, 0, 0);
		point.vertices.forEach((index, i) => {
			target.addScaledVector(mesh.getVertexPosition(index, _v), point.weights[i]);
		});
		return mesh.localToWorld(target);
	}

	raycaster(clientX, clientY) {
		const rect = this.renderer.domElement.getBoundingClientRect();
		const pointer = new Vector2(
			((clientX - rect.left) / rect.width) * 2 - 1,
			-((clientY - rect.top) / rect.height) * 2 + 1,
		);
		const raycaster = new Raycaster();
		this.activeCamera.updateMatrixWorld();
		raycaster.setFromCamera(pointer, this.activeCamera);
		return raycaster;
	}

	/**
	 * Adds AxesHelper.
	 *
	 * See: https://stackoverflow.com/q/16226693/1314762
	 */
	addAxesHelper() {
		this.axesDiv = document.createElement('div');
		this.el.appendChild(this.axesDiv);
		this.axesDiv.classList.add('axes');

		const { clientWidth, clientHeight } = this.axesDiv;

		this.axesScene = new Scene();
		this.axesCamera = new PerspectiveCamera(50, clientWidth / clientHeight || 1, 0.1, 10);
		this.axesScene.add(this.axesCamera);

		this.axesRenderer = new WebGLRenderer({ alpha: true });
		this.axesRenderer.setPixelRatio(window.devicePixelRatio);
		this.axesRenderer.setSize(clientWidth, clientHeight);

		this.axesCamera.up = this.defaultCamera.up;

		this.axesCorner = new AxesHelper(5);
		this.axesScene.add(this.axesCorner);
		this.axesDiv.appendChild(this.axesRenderer.domElement);
		this.axesDiv.style.display = 'none';
	}

	clear() {
		if (!this.content) return;

		this.scene.remove(this.content);

		// dispose geometry
		this.content.traverse((node) => {
			if (node.skeleton) node.skeleton.dispose();
			if (node.customDepthMaterial) node.customDepthMaterial.dispose();
			if (!node.geometry) return;

			node.geometry.dispose();
		});

		// dispose textures
		traverseMaterials(this.content, (material) => {
			for (const key in material) {
				if (key !== 'envMap' && material[key] && material[key].isTexture) {
					material[key].dispose();
				}
			}
			material.dispose();
		});
		this.content = null;
	}
}

/** Solid parts cast shadows. Glass does not, and cut-outs cast the shape of their texture. */
function prepareShadows(mesh) {
	const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
	const [material] = materials;
	mesh.receiveShadow = true;
	mesh.castShadow = !(
		material.transmission > 0 ||
		(material.transparent && material.opacity < 0.5)
	);
	if (mesh.castShadow && material.transparent && material.map) {
		mesh.customDepthMaterial = new MeshDepthMaterial({
			depthPacking: RGBADepthPacking,
			map: material.map,
			alphaTest: 0.5,
			side: material.side,
		});
	}
}

export function traverseMaterials(object, callback) {
	object.traverse((node) => {
		if (!node.geometry) return;
		const materials = Array.isArray(node.material) ? node.material : [node.material];
		materials.forEach(callback);
	});
}
