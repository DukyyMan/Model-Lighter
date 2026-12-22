import {
	BufferGeometry,
	Float32BufferAttribute,
	Group,
	Line,
	LineBasicMaterial,
	Points,
	PointsMaterial,
	Vector3,
} from 'three';
import { evaluatePath } from '../studio/camera-path.js';
import { directionToAngles } from '../studio/lighting-presets.js';
import { button, h } from './dom.js';
import { toast } from './dialogs.js';

/** Toolbar and direct manipulation in the 3D viewport. */
export class ViewportTools {
	constructor(studio, stage) {
		this.studio = studio;
		this.viewer = studio.viewer;
		this.canvas = this.viewer.renderer.domElement;
		this.picking = null;

		const { camera } = studio;
		const act = (label, icon, onclick) => button(label, { icon, iconOnly: true, onclick });
		this.orbitButton = act('Orbit: drag turns around the look-at point', 'orbit', () =>
			this.setMode('orbit'),
		);
		this.lookButton = act('Look around: drag turns the camera on the spot', 'look', () =>
			this.setMode('look'),
		);
		this.pickButton = act('Set look-at point: click a spot on the model', 'target', () => {
			if (this.picking) return this.endPick();
			this.pick((point) => {
				studio.player.pause();
				camera.lookAt(point.position);
			});
		});
		this.helperButton = act('Show lights', 'helpers', () => {
			studio.state.showHelpers = !studio.state.showHelpers;
			studio.changed();
		});
		this.el = h(
			'div',
			{ class: 'viewport-tools', role: 'toolbar', 'aria-label': 'Viewport' },
			this.orbitButton,
			this.lookButton,
			this.pickButton,
			act('Focus on model (F)', 'frame', () => {
				studio.player.pause();
				camera.frameModel();
			}),
			act('Reset camera', 'reset', () => {
				studio.player.pause();
				this.viewer.setCamera();
				this.viewer.setPose(this.viewer.homePose);
				studio.emit('change');
			}),
			this.helperButton,
		);
		this.hint = h('div', { class: 'viewport-hint', hidden: true });
		this.frame = h('div', { class: 'picture-frame', hidden: true }, h('span', {}));
		stage.append(this.frame, this.el, this.hint);

		this.viewer.onFraming = (rect) => {
			this.frame.hidden = !this.viewer.frame;
			Object.assign(this.frame.style, {
				left: `${rect.x}px`,
				top: `${rect.y}px`,
				width: `${rect.width}px`,
				height: `${rect.height}px`,
			});
			const size =
				studio.workspace === 'render'
					? studio.renderSize
					: studio.workspace === 'animation'
						? studio.videoSize
						: null;
			this.frame.firstChild.textContent = size ? `${size.width} × ${size.height}` : '';
		};

		// Before OrbitControls sees the event, so dragging a light does not orbit.
		this.canvas.addEventListener('pointerdown', (event) => this.onPointerDown(event), true);

		this.path = createPath();
		this.viewer.scene.add(this.path);
		this.viewer.extraHelpers.push(this.path);
		const update = () => this.update();
		studio.on('change', update);
		studio.on('workspace', () => {
			this.endPick();
			update();
		});
		studio.on('keyframes', update);
		studio.on('player', () => this.updatePathVisibility());
		update();
	}

	setMode(mode) {
		this.studio.camera.setMode(mode);
		this.update();
	}

	update() {
		const { studio } = this;
		const { mode } = studio.camera;
		this.orbitButton.setAttribute('aria-pressed', String(mode === 'orbit'));
		this.lookButton.setAttribute('aria-pressed', String(mode === 'look'));
		this.pickButton.setAttribute('aria-pressed', String(Boolean(this.picking)));
		this.helperButton.hidden = studio.workspace !== 'lighting';
		this.helperButton.setAttribute('aria-pressed', String(studio.state.showHelpers));
		this.updatePath();
	}

	/** Waits for a click on the model. */
	pick(onPick) {
		this.picking = onPick;
		this.hint.textContent = 'Click a point on the model. Press Esc to cancel.';
		this.hint.hidden = false;
		this.canvas.classList.add('is-picking');
		this.update();
	}

	endPick() {
		if (!this.picking) return;
		this.picking = null;
		this.hint.hidden = true;
		this.canvas.classList.remove('is-picking');
		this.update();
	}

	onPointerDown(event) {
		if (event.button !== 0) return;
		if (this.picking) {
			event.stopImmediatePropagation();
			const point = this.viewer.pick(event.clientX, event.clientY);
			if (!point) {
				toast('That is not on the model. Click the model itself.');
				return;
			}
			const done = this.picking;
			this.endPick();
			done(point);
			return;
		}
		this.dragLight(event);
	}

	/** Moves a light over a sphere around the model by its marker. */
	dragLight(event) {
		const { rig } = this.viewer;
		if (!rig.handles.length) return;
		const [hit] = this.viewer
			.raycaster(event.clientX, event.clientY)
			.intersectObjects(rig.handles, false);
		if (!hit) return;
		event.stopImmediatePropagation();
		this.canvas.setPointerCapture(event.pointerId);
		rig.select(hit.object.userData.lightId);
		this.studio.emit('change');

		const light = rig.selected;
		const distance = hit.object.getWorldPosition(new Vector3()).length();
		const camera = this.viewer.activeCamera.getWorldPosition(new Vector3());
		// Whether the marker is on the far side of the sphere. Flips at the edge.
		let far = hit.object.getWorldPosition(new Vector3()).dot(camera) < 0;
		let outside = false;

		const move = (e) => {
			const { ray } = this.viewer.raycaster(e.clientX, e.clientY);
			const along = -ray.origin.dot(ray.direction);
			const closest = ray.at(Math.max(0, along), new Vector3());
			const gap = distance ** 2 - closest.lengthSq();
			const point = closest.clone();
			if (gap > 0) {
				if (outside) far = !far;
				outside = false;
				const inside = ray.origin.length() < distance;
				const offset = Math.sqrt(gap) * (far || inside ? 1 : -1);
				point.addScaledVector(ray.direction, offset);
			} else {
				outside = true;
				point.setLength(distance);
			}
			if (light.attach === 'camera') {
				point.applyQuaternion(rig.cameraQuaternion.clone().invert());
			}
			Object.assign(light, directionToAngles(point.toArray()));
			this.studio.changed();
		};
		const end = () => {
			this.canvas.removeEventListener('pointermove', move);
			this.canvas.removeEventListener('pointerup', end);
			this.canvas.removeEventListener('pointercancel', end);
		};
		this.canvas.addEventListener('pointermove', move);
		this.canvas.addEventListener('pointerup', end);
		this.canvas.addEventListener('pointercancel', end);
	}

	updatePathVisibility() {
		const { studio } = this;
		this.path.visible =
			studio.workspace === 'animation' &&
			studio.state.animation.showPath &&
			!studio.player.playing &&
			studio.keyframes.length > 1;
	}

	updatePath() {
		this.updatePathVisibility();
		if (!this.path.visible) return;
		const keys = this.studio.keyframes;
		if (this.path.userData.keys === keys) return;
		this.path.userData.keys = keys;
		const [line, points] = this.path.children;
		const start = keys[0].time;
		const span = keys[keys.length - 1].time - start;
		const steps = Math.min(1200, Math.max(60, keys.length * 24));
		const positions = [];
		for (let i = 0; i <= steps; i++) {
			positions.push(...evaluatePath(keys, start + (i / steps) * span).position);
		}
		setPositions(line, positions);
		setPositions(
			points,
			keys.flatMap((k) => k.position),
		);
	}
}

function setPositions(object, positions) {
	object.geometry.dispose();
	object.geometry = new BufferGeometry().setAttribute(
		'position',
		new Float32BufferAttribute(positions, 3),
	);
}

function createPath() {
	const group = new Group();
	group.name = 'camera_path';
	const options = { color: '#f0a63c', toneMapped: false, transparent: true, opacity: 0.8 };
	group.add(
		new Line(new BufferGeometry(), new LineBasicMaterial(options)),
		new Points(
			new BufferGeometry(),
			new PointsMaterial({ ...options, size: 8, sizeAttenuation: false }),
		),
	);
	group.children.forEach((child) => (child.frustumCulled = false));
	group.visible = false;
	return group;
}
