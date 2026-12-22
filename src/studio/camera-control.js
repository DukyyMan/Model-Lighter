import { Vector3 } from 'three';
import { orbitOffset, toOrbit } from './camera-path.js';

const DEG = Math.PI / 180;
const LIMIT = 89.5 * DEG;
const clampElevation = (el) => Math.max(-LIMIT, Math.min(LIMIT, el));

const _right = new Vector3();
const _up = new Vector3();
const _forward = new Vector3();
const _move = new Vector3();

export const SHOTS = [
	{ id: 'wide', label: 'Wide', fill: 0.45 },
	{ id: 'full', label: 'Full', fill: 0.85 },
	{ id: 'medium', label: 'Medium', fill: 1.5 },
	{ id: 'close', label: 'Close-up', fill: 3 },
];

export const ANGLES = [
	{ id: 'front', label: 'Front', azimuth: 0, elevation: 5 },
	{ id: 'three-quarter', label: '3/4', azimuth: 40, elevation: 15 },
	{ id: 'side', label: 'Side', azimuth: 90, elevation: 5 },
	{ id: 'back', label: 'Back', azimuth: 180, elevation: 5 },
	{ id: 'low', label: 'Low', azimuth: 30, elevation: -10 },
	{ id: 'top', label: 'Top', azimuth: 0, elevation: 85 },
];

const KEYS = {
	KeyW: [0, 0, 1],
	KeyS: [0, 0, -1],
	KeyA: [-1, 0, 0],
	KeyD: [1, 0, 0],
	KeyE: [0, 1, 0],
	KeyQ: [0, -1, 0],
};

/** Camera moves beyond what OrbitControls offers. Works on the viewer's free camera. */
export class CameraControl {
	constructor(viewer) {
		this.viewer = viewer;
		this.mode = 'orbit';
		this.pressed = new Set();
		/** Called when the user moves the camera by hand. */
		this.onUserMove = () => {};

		const canvas = viewer.renderer.domElement;
		canvas.tabIndex = 0;
		canvas.setAttribute('aria-label', '3D viewport');
		viewer.controls.addEventListener('start', () => this.onUserMove());

		canvas.addEventListener('pointerdown', (event) => this.startLook(event));
		canvas.addEventListener('keydown', (event) => {
			if (event.ctrlKey || event.metaKey || event.altKey || !KEYS[event.code]) return;
			this.pressed.add(event.code);
			this.fast = event.shiftKey;
			this.onUserMove();
			event.preventDefault();
		});
		window.addEventListener('keyup', (event) => this.pressed.delete(event.code));
		window.addEventListener('blur', () => this.pressed.clear());
		canvas.addEventListener('blur', () => this.pressed.clear());
	}

	get isMoving() {
		return this.pressed.size > 0;
	}

	/** 'orbit' turns around the look-at point; 'look' turns the camera on the spot. */
	setMode(mode) {
		this.mode = mode;
		this.viewer.controls.enableRotate = mode === 'orbit';
	}

	startLook(event) {
		const { viewer } = this;
		const canvas = viewer.renderer.domElement;
		canvas.focus({ preventScroll: true });
		if (this.mode !== 'look' || event.button !== 0 || !viewer.controls.enabled) return;
		if (event.ctrlKey || event.metaKey || event.shiftKey) return; // Pan, as in orbit mode.
		canvas.setPointerCapture(event.pointerId);
		let { clientX: x, clientY: y } = event;
		const move = (e) => {
			const scale = viewer.defaultCamera.fov / viewer.frameRect.height; // Follows the cursor.
			this.turn((e.clientX - x) * scale, (e.clientY - y) * scale);
			x = e.clientX;
			y = e.clientY;
		};
		const end = () => {
			canvas.removeEventListener('pointermove', move);
			canvas.removeEventListener('pointerup', end);
			canvas.removeEventListener('pointercancel', end);
		};
		canvas.addEventListener('pointermove', move);
		canvas.addEventListener('pointerup', end);
		canvas.addEventListener('pointercancel', end);
	}

	/** Applies held movement keys. */
	update(dt) {
		if (!this.pressed.size) return;
		const v = [0, 0, 0];
		for (const code of this.pressed) KEYS[code].forEach((d, i) => (v[i] += d));
		const speed = this.viewer.radius * (this.fast ? 2.4 : 0.8) * Math.min(dt, 0.1);
		this.move(...v.map((d) => d * speed));
	}

	/** Moves camera and look-at point together, along the camera's own axes. */
	move(right, up, forward) {
		const { defaultCamera: camera, controls } = this.viewer;
		camera.updateMatrixWorld();
		camera.matrixWorld.extractBasis(_right, _up, _forward);
		_move
			.set(0, 0, 0)
			.addScaledVector(_right, right)
			.addScaledVector(_up, up)
			.addScaledVector(_forward, -forward);
		camera.position.add(_move);
		controls.target.add(_move);
	}

	/** Turns the camera on the spot, in degrees. Positive yaw looks left. */
	turn(yaw, pitch) {
		const pose = this.viewer.getPose();
		const { azimuth, elevation, radius } = toOrbit(pose);
		const offset = orbitOffset(
			(azimuth || 0) + yaw * DEG,
			clampElevation(elevation - pitch * DEG),
			radius,
		);
		this.viewer.setPose({ ...pose, target: pose.position.map((p, i) => p - offset[i]) });
	}

	/** Sets the camera's place relative to the look-at point, in degrees and scene units. */
	orbitTo({ azimuth, elevation, radius }) {
		const pose = this.viewer.getPose();
		const now = toOrbit(pose);
		const offset = orbitOffset(
			azimuth === undefined ? now.azimuth || 0 : azimuth * DEG,
			clampElevation(elevation === undefined ? now.elevation : elevation * DEG),
			Math.max(radius === undefined ? now.radius : radius, this.viewer.radius * 1e-3),
		);
		this.viewer.setPose({ ...pose, position: pose.target.map((t, i) => t + offset[i]) });
	}

	orbitBy(azimuth, elevation) {
		const now = toOrbit(this.viewer.getPose());
		this.orbitTo({
			azimuth: (now.azimuth || 0) / DEG + azimuth,
			elevation: now.elevation / DEG + elevation,
		});
	}

	/** Distance at which a sphere of the model's size fills `fill` of the frame. */
	distanceFor(fill) {
		const { defaultCamera, frameRect, radius } = this.viewer;
		const vertical = (defaultCamera.fov * DEG) / 2;
		const horizontal = Math.atan(Math.tan(vertical) * (frameRect.width / frameRect.height));
		return radius / Math.sin(Math.min(vertical, horizontal)) / fill;
	}

	/** Frames the whole model from the current direction, or from a given one. */
	frameModel(fill = 1, angles = {}) {
		const pose = this.viewer.getPose();
		this.viewer.setPose({
			...pose,
			position: pose.position.map((p, i) => p - pose.target[i]),
			target: [0, 0, 0],
		});
		this.orbitTo({ ...angles, radius: this.distanceFor(fill) });
	}

	/** Moves closer or further while keeping the current look-at point. */
	shot(fill) {
		this.orbitTo({ radius: this.distanceFor(fill) });
	}

	/** Points the camera at a world position without moving it. */
	lookAt(position) {
		this.viewer.setPose({ ...this.viewer.getPose(), target: [...position] });
	}
}
