import {
	createKeyframe,
	duplicateKeyframes,
	insertKeyframe,
	removeKeyframes,
	shiftKeyframes,
	snapTime,
} from './camera-path.js';
import { createMove } from './camera-moves.js';
import { CameraControl } from './camera-control.js';
import { createPreset } from './lighting-presets.js';
import { Player } from './player.js';
import { checkSize, resolveSize } from './resolution.js';
import {
	RENDER_QUALITY,
	VIDEO_QUALITY,
	createStudioState,
	loadLighting,
	loadPose,
	loadStudioState,
} from './state.js';
import { canvasToBlob, renderStill } from './still.js';
import { renderVideo } from './video.js';

export const WORKSPACES = ['viewer', 'lighting', 'render', 'animation'];
const DISPLAY_KEYS = [
	'background',
	'bgColor',
	'playbackSpeed',
	'wireframe',
	'skeleton',
	'grid',
	'autoRotate',
	'pointSize',
	'toneMapping',
];

const quality = (list, id) => list.find((q) => q.id === id);

/**
 * The application model. Holds everything that is not part of the 3D file, and
 * every operation on it. The interface only calls methods here and listens for
 * events, so the whole studio can also be driven from a script.
 *
 * Events: 'change' (settings), 'workspace', 'model', 'player', 'keyframes',
 * 'frame' (every viewport frame).
 */
export class Studio {
	constructor(viewer) {
		this.viewer = viewer;
		this.listeners = new Map();
		this.state = createStudioState();
		this.player = new Player(this);
		this.camera = new CameraControl(viewer);
		this.workspace = 'viewer';
		this.selection = new Set(); // Selected keyframe ids.
		this.model = null; // { rootPath, rootName, files } or { url }
		this.projectId = null;
		this.projectName = '';
		this.lastRender = null;

		this.camera.onUserMove = () => this.player.pause();
		viewer.onFrame = (dt) => {
			this.camera.update(dt);
			this.player.advance(dt);
			this.emit('frame');
			// In the Animation Studio the timeline decides the model's pose.
			return this.workspace === 'animation' && this.state.animation.syncModel;
		};
		this.applyState();
	}

	on(event, listener) {
		if (!this.listeners.has(event)) this.listeners.set(event, new Set());
		this.listeners.get(event).add(listener);
		return () => this.listeners.get(event).delete(listener);
	}

	emit(event, detail) {
		this.listeners.get(event)?.forEach((listener) => listener(detail));
	}

	get lighting() {
		return this.viewer.rig.state;
	}

	get hasModel() {
		return Boolean(this.viewer.content);
	}

	/** Brings the viewer in line with the state, then tells the interface. */
	changed() {
		this.applyState();
		this.emit('change');
	}

	applyState() {
		const { viewer, state, workspace } = this;
		viewer.background = state.background;
		viewer.ao = { enabled: state.render.ao, strength: state.render.aoStrength };
		viewer.rig.helpersVisible = workspace === 'lighting' && state.showHelpers;
		viewer.rig.shadowsAllowed = workspace === 'render' ? state.render.shadows : true;
		viewer.updateBackground();
		viewer.updateLights();

		const output =
			workspace === 'render' ? state.render : workspace === 'animation' ? state.video : null;
		const size = output && resolveSize(output);
		viewer.setFrame(
			size && size.width > 0 && size.height > 0 ? { aspect: size.width / size.height } : null,
		);
	}

	setWorkspace(workspace) {
		if (workspace === this.workspace) return;
		if (this.workspace === 'animation') this.player.pause();
		this.workspace = workspace;
		if (workspace === 'animation' && this.state.animation.syncModel) {
			this.viewer.setModelTime(this.player.time);
		}
		this.changed();
		this.emit('workspace');
	}

	/****************************************************************************
	 * Lighting
	 */

	applyPreset(id) {
		this.viewer.rig.state = createPreset(id);
		this.viewer.updateEnvironment();
		this.changed();
	}

	setEnvironment(name) {
		this.lighting.environment = name;
		this.viewer.updateEnvironment();
		this.changed();
	}

	/****************************************************************************
	 * Keyframes
	 */

	get keyframes() {
		return this.state.animation.keyframes;
	}

	setKeyframes(keyframes) {
		this.state.animation.keyframes = keyframes;
		const ids = new Set(keyframes.map((k) => k.id));
		this.selection = new Set([...this.selection].filter((id) => ids.has(id)));
		this.emit('keyframes');
	}

	select(ids) {
		this.selection = new Set(ids);
		this.emit('keyframes');
	}

	/** Stores the current view at the playhead. Replaces a keyframe already there. */
	addKeyframe() {
		const { fps, duration } = this.state.animation;
		this.player.pause();
		const time = Math.min(snapTime(this.player.time, fps), duration);
		const existing = this.keyframes.find((k) => Math.abs(k.time - time) < 0.5 / fps);
		const previous = this.keyframes.filter((k) => k.time < time).pop();
		const style = existing || previous;
		const key = createKeyframe(time, this.viewer.getPose(), {
			easing: style?.easing || 'smooth',
			path: existing?.path || 'auto',
		});
		this.setKeyframes(insertKeyframe(this.keyframes, key, fps));
		this.select([key.id]);
		return key;
	}

	updateKeyframe(id, values) {
		this.setKeyframes(this.keyframes.map((k) => (k.id === id ? { ...k, ...values } : k)));
		this.player.applyPose();
	}

	moveKeyframe(id, time) {
		const key = this.keyframes.find((k) => k.id === id);
		this.shiftSelection(time - key.time, new Set([id]));
	}

	shiftSelection(delta, ids = this.selection, from = this.keyframes) {
		const { fps, duration } = this.state.animation;
		this.setKeyframes(shiftKeyframes(from, ids, delta, fps, duration));
	}

	deleteSelection() {
		this.setKeyframes(removeKeyframes(this.keyframes, this.selection));
	}

	duplicateSelection() {
		if (!this.selection.size) return [];
		const { fps, duration } = this.state.animation;
		const chosen = this.keyframes.filter((k) => this.selection.has(k.id));
		const span = chosen[chosen.length - 1].time - chosen[0].time;
		// Straight after the originals, or half a second later for a single keyframe.
		const offset = span > 0 ? span + 1 / fps : 0.5;
		const { keys, created } = duplicateKeyframes(
			this.keyframes,
			this.selection,
			offset,
			fps,
			duration,
		);
		this.setKeyframes(keys);
		if (created.length) this.select(created);
		return created;
	}

	setDuration(duration) {
		const { animation } = this.state;
		const { fps } = animation;
		const last = this.keyframes.length ? this.keyframes[this.keyframes.length - 1].time : 0;
		animation.duration = Math.max(1 / fps, last, Math.min(600, snapTime(duration, fps)));
		this.player.time = Math.min(this.player.time, animation.duration);
		this.changed();
		this.emit('player');
		return animation.duration;
	}

	setFps(fps) {
		const { animation } = this.state;
		animation.fps = fps;
		animation.duration = Math.max(1 / fps, snapTime(animation.duration, fps));
		this.setKeyframes(
			this.keyframes.map((k) => ({
				...k,
				time: Math.min(animation.duration, snapTime(k.time, fps)),
			})),
		);
		this.player.pause();
		this.player.time = snapTime(this.player.time, fps);
		this.changed();
		this.emit('player');
	}

	/**
	 * Generates keyframes for a cinematic move starting from the current view.
	 * `append` puts it at the playhead, replacing only what it overlaps.
	 */
	addMove(id, { amount, duration, append }) {
		const { animation } = this.state;
		const { fps } = animation;
		this.player.pause();
		const start = append ? snapTime(this.player.time, fps) : 0;
		const length = Math.max(1 / fps, snapTime(duration, fps));
		const keys = createMove(id, this.viewer.getPose(), {
			amount,
			duration: length,
			start,
			size: this.viewer.radius * 2,
		}).map((k) => ({ ...k, time: snapTime(k.time, fps) }));
		const end = start + length;
		const eps = 0.5 / fps;
		const rest = append
			? this.keyframes.filter((k) => k.time < start - eps || k.time > end + eps)
			: [];
		animation.duration = append ? Math.max(animation.duration, end) : end;
		this.setKeyframes([...rest, ...keys].sort((a, b) => a.time - b.time));
		this.select([]);
		this.changed();
		this.player.seek(start);
	}

	/****************************************************************************
	 * Saved views
	 */

	async addView() {
		const pose = this.viewer.getPose();
		const aspect = this.viewer.frameRect.width / this.viewer.frameRect.height;
		const width = 160;
		const image = await this.thumbnail(
			width,
			Math.round(width / Math.max(0.6, Math.min(2.4, aspect))),
		);
		const view = {
			id: `v${Date.now().toString(36)}`,
			name: `View ${this.state.views.length + 1}`,
			pose,
			image,
		};
		this.state.views.push(view);
		this.emit('change');
		return view;
	}

	async thumbnail(width, height) {
		const { canvas } = await renderStill(this.viewer, {
			width,
			height,
			samples: 4,
			ao: this.viewer.ao,
			shadows: this.viewer.rig.shadowsAllowed,
		});
		const flat = document.createElement('canvas');
		flat.width = width;
		flat.height = height;
		const context = flat.getContext('2d');
		context.fillStyle = '#3a3c40';
		context.fillRect(0, 0, width, height);
		context.drawImage(canvas, 0, 0);
		return flat.toDataURL('image/jpeg', 0.8);
	}

	/****************************************************************************
	 * Output
	 */

	get renderSize() {
		return resolveSize(this.state.render);
	}

	get videoSize() {
		return resolveSize(this.state.video);
	}

	/** Identifies everything that affects a still, to tell when a render is out of date. */
	stillKey() {
		const { viewer, state } = this;
		const { jpegQuality, ...render } = state.render;
		return JSON.stringify([
			render,
			state.background,
			this.lighting,
			viewer.state,
			viewer.getPose(),
			viewer.mixer?.time,
			viewer.morphMeshes?.map((mesh) => [...mesh.morphTargetInfluences]),
			this.modelRevision,
		]);
	}

	/**
	 * @param {Object} options
	 * @param {boolean} [options.preview] small and quick, for the preview panel
	 * @param {boolean} [options.transparent] ignore the background setting
	 */
	async renderImage({ preview = false, transparent = false, signal, onProgress } = {}) {
		const { state, viewer } = this;
		const { render } = state;
		const full = this.renderSize;
		const problem = checkSize(full);
		if (problem) throw new Error(problem);
		const scale = preview ? Math.min(1, 640 / Math.max(full.width, full.height)) : 1;
		const background = viewer.background;
		if (transparent) {
			viewer.background = { ...background, mode: 'transparent' };
			viewer.updateBackground();
		}
		const key = this.stillKey();
		try {
			const result = await renderStill(viewer, {
				width: Math.max(16, Math.round(full.width * scale)),
				height: Math.max(16, Math.round(full.height * scale)),
				samples: preview ? 4 : quality(RENDER_QUALITY, render.quality).samples,
				ao: { enabled: render.ao, strength: render.aoStrength },
				shadows: render.shadows,
				helpers: render.helpers,
				signal,
				onProgress,
			});
			result.key = key;
			result.transparent = transparent;
			if (!preview) this.lastRender = result;
			return result;
		} finally {
			if (transparent) {
				viewer.background = background;
				viewer.updateBackground();
			}
		}
	}

	/** True if `lastRender` still shows the scene as it is now. */
	isRenderCurrent(transparent = false) {
		const { lastRender } = this;
		if (!lastRender || lastRender.key !== this.stillKey()) return false;
		return (
			lastRender.hasAlpha === (transparent || this.state.background.mode === 'transparent')
		);
	}

	async encodeImage(render, type) {
		if (type === 'image/jpeg' && render.hasAlpha) {
			throw new Error(
				'JPG has no transparency. Download a PNG or choose another background.',
			);
		}
		return canvasToBlob(render.canvas, type, this.state.render.jpegQuality);
	}

	async exportVideo({ signal, onProgress, format } = {}) {
		const { viewer, state, player } = this;
		const { video, render, animation } = state;
		const { width, height } = this.videoSize;
		const { samples, bits } = quality(VIDEO_QUALITY, video.quality);
		player.pause();
		const { time } = player;
		const pose = viewer.getPose();
		const modelTime = viewer.mixer?.time;
		try {
			return await renderVideo(viewer, {
				width,
				height,
				samples,
				bits,
				fps: animation.fps,
				duration: animation.duration,
				format: format || video.format,
				ao: { enabled: render.ao, strength: render.aoStrength },
				signal,
				onProgress,
				setTime: (t) => {
					// Unlinked models still have to move by exactly one frame at a time.
					if (!animation.syncModel && modelTime !== undefined) {
						viewer.setModelTime(modelTime + t);
					}
					player.applyPose(t);
				},
			});
		} finally {
			if (modelTime !== undefined) viewer.setModelTime(modelTime);
			viewer.setPose(pose);
			player.time = time;
			this.emit('player');
		}
	}

	get modelName() {
		const name = this.model?.rootName || this.model?.url?.split(/[/?#]/).filter(Boolean).pop();
		return (name || 'model').replace(/\.(gltf|glb)$/i, '');
	}

	/****************************************************************************
	 * Projects
	 */

	async createProject(name) {
		const { viewer } = this;
		const { width, height } = viewer.frameRect;
		return {
			name,
			savedAt: Date.now(),
			thumbnail: await this.thumbnail(320, Math.round((320 * height) / width) || 180),
			model: this.model,
			state: {
				studio: this.state,
				lighting: this.lighting,
				display: Object.fromEntries(DISPLAY_KEYS.map((key) => [key, viewer.state[key]])),
				pose: viewer.getPose(),
				activeCamera: viewer.state.camera,
				clips: viewer.clips.map((clip) => Boolean(viewer.state.actionStates[clip.name])),
				modelTime: viewer.mixer?.time || 0,
				morphs: viewer.morphMeshes.map((mesh) => [...mesh.morphTargetInfluences]),
				workspace: this.workspace,
				time: this.player.time,
			},
		};
	}

	/** Restores a project's settings. Its model must already be loaded. */
	restoreProject(project) {
		const { viewer } = this;
		const saved = project.state || {};
		this.player.pause();
		this.state = loadStudioState(saved.studio);
		viewer.rig.state = loadLighting(saved.lighting);
		for (const key of DISPLAY_KEYS) {
			if (typeof saved.display?.[key] === typeof viewer.state[key]) {
				viewer.state[key] = saved.display[key];
			}
		}
		if (!/^#[0-9a-f]{6}$/i.test(viewer.state.bgColor)) viewer.state.bgColor = '#191919';
		viewer.clips.forEach((clip, i) => viewer.setClipPlaying(clip, Boolean(saved.clips?.[i])));
		if (viewer.mixer) viewer.mixer.timeScale = viewer.state.playbackSpeed;
		viewer.setModelTime(Number(saved.modelTime) || 0);
		viewer.morphMeshes.forEach((mesh, i) => {
			saved.morphs?.[i]?.forEach((value, j) => {
				if (j < mesh.morphTargetInfluences.length && Number.isFinite(value)) {
					mesh.morphTargetInfluences[j] = value;
				}
			});
		});
		viewer.updateDisplay();
		viewer.updateEnvironment();
		viewer.setCamera(saved.activeCamera);
		const pose = loadPose(saved.pose);
		if (pose) viewer.setPose(pose);
		this.selection = new Set();
		this.player.time = Math.max(
			0,
			Math.min(this.state.animation.duration, Number(saved.time) || 0),
		);
		this.projectName = String(project.name || '');
		this.lastRender = null;
		this.workspace = WORKSPACES.includes(saved.workspace) ? saved.workspace : 'viewer';
		this.changed();
		this.emit('workspace');
		this.emit('keyframes');
		this.emit('player');
	}

	/** Called when a model has been loaded. Settings carry over, but things tied to the old model do not. */
	modelLoaded(model) {
		this.model = model;
		this.modelRevision = (this.modelRevision || 0) + 1;
		this.projectId = null;
		this.projectName = '';
		this.lastRender = null;
		this.player.playing = false;
		this.player.time = 0;
		this.state.views = [];
		this.state.animation.lookAt = { enabled: false, point: null };
		this.setKeyframes([]);
		if (!this.viewer.options.cameraPosition) {
			this.camera.frameModel();
			this.viewer.controls.saveState();
			this.viewer.homePose = this.viewer.getPose();
		}
		this.changed();
		this.emit('model');
		this.emit('player');
	}
}
