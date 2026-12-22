import {
	AmbientLight,
	ConeGeometry,
	BufferGeometry,
	DirectionalLight,
	EdgesGeometry,
	Float32BufferAttribute,
	Group,
	LineBasicMaterial,
	LineDashedMaterial,
	LineSegments,
	Line,
	Mesh,
	MeshBasicMaterial,
	Quaternion,
	RingGeometry,
	SphereGeometry,
	SpotLight,
	Vector3,
} from 'three';
import { createShadowFloor, encodeShadowRadius } from './shadows.js';
import { createPreset, lightColor, lightDirection } from './lighting-presets.js';

export const SHADOW_MAP_SIZES = { low: 1024, medium: 2048, high: 4096 };
/** Shadow maps share 16 texture slots with the model's own textures. */
export const MAX_SHADOW_LIGHTS = 3;
export const MAX_LIGHTS = 8;

const DEG = Math.PI / 180;
/** Spot intensity is calibrated so that this distance matches a directional light. */
const REFERENCE_DISTANCE = 3;
const HELPER_DISTANCE = 1.4;
const HANDLE_SIZE = 0.03; // Marker radius, as a part of half the view height.

const _direction = new Vector3();
const _up = new Vector3(0, 1, 0);
const _quaternion = new Quaternion();
const _position = new Vector3();

/**
 * Owns every light the studio adds, the shadow floor, and the on-screen light
 * indicators. `state` is the serialisable description; `apply()` makes the
 * Three.js objects match it and `update()` places them each frame.
 */
export class LightingRig {
	constructor(scene) {
		this.state = createPreset('neutral');
		this.group = new Group();
		this.group.name = 'lighting_rig';
		scene.add(this.group);

		this.ambient = new AmbientLight();
		this.ambient.name = 'ambient_light';
		this.group.add(this.ambient);

		this.floor = createShadowFloor();
		this.group.add(this.floor);

		this.helpers = new Group();
		this.helpers.name = 'lighting_helpers';
		scene.add(this.helpers);

		this.entries = new Map(); // light id -> { light, helper }
		this.selectedId = this.state.lights[0].id;
		this.radius = 1;
		this.floorY = -1;
		this.height = 1;
		this.margin = 1.15;
		this.shadowsAllowed = true;
		this.helpersVisible = false;
		this.shadowsDirty = true;
		this.cameraQuaternion = new Quaternion();
	}

	setBounds({ radius, floorY, height, animated }) {
		this.radius = radius;
		this.floorY = floorY;
		this.height = height;
		this.margin = animated ? 1.6 : 1.15; // Animated models may move outside their rest pose.
		this.apply();
	}

	get selected() {
		return this.state.lights.find((l) => l.id === this.selectedId) || null;
	}

	select(id) {
		this.selectedId = id;
		this.apply();
	}

	/** World-space unit vector from the model toward a light. */
	worldDirection(state, target = new Vector3()) {
		target.fromArray(lightDirection(state));
		if (state.attach === 'camera') target.applyQuaternion(this.cameraQuaternion);
		return target;
	}

	/** Matches the Three.js objects to `state`. */
	apply() {
		const { state } = this;
		if (!state.lights.some((l) => l.id === this.selectedId)) {
			this.selectedId = state.lights.length ? state.lights[0].id : null;
		}

		for (const [id, entry] of this.entries) {
			const match = state.lights.find((l) => l.id === id);
			if (!match || match.type !== entry.type) this.removeEntry(id, entry);
		}
		for (const light of state.lights) {
			if (!this.entries.has(light.id)) this.createEntry(light);
		}

		this.ambient.visible = state.enabled;
		this.ambient.intensity = state.ambient.intensity;
		this.ambient.color.set(state.ambient.color);

		const shadows = state.enabled && state.shadows.enabled && this.shadowsAllowed;
		let casting = 0;
		for (const lightState of state.lights) {
			const { light } = this.entries.get(lightState.id);
			const { radius } = this;
			light.visible = state.enabled && lightState.enabled;
			light.color.set(lightColor(lightState));
			light.castShadow =
				shadows &&
				light.visible &&
				lightState.castShadow &&
				lightState.intensity > 0 &&
				casting++ < MAX_SHADOW_LIGHTS;

			if (light.isSpotLight) {
				light.intensity = lightState.intensity * (REFERENCE_DISTANCE * radius) ** 2;
				light.angle = lightState.angle * DEG;
				light.penumbra = lightState.penumbra;
			} else {
				light.intensity = lightState.intensity;
			}
			if (light.castShadow) this.configureShadow(light, lightState);
		}

		this.floor.visible = casting > 0 && shadows && state.shadows.floor;
		this.floor.position.y = this.floorY + state.shadows.floorOffset * this.height;
		this.floor.scale.setScalar(this.radius * 14);
		this.floor.material.uniforms.fadeRadius.value = 1;
		// Rough irradiance of the environment, which lifts floor shadows.
		this.floor.material.uniforms.environmentLight.value =
			state.environment === 'None' ? 0 : state.envIntensity * 1.2;

		this.invalidateShadows();
		this.updateHelpers();
	}

	configureShadow(light, state) {
		const { shadow } = light;
		const { radius } = this;
		const size = SHADOW_MAP_SIZES[this.state.shadows.quality];
		if (shadow.mapSize.x !== size) {
			shadow.mapSize.set(size, size);
			if (shadow.map) shadow.map.dispose();
			shadow.map = null;
		}
		shadow.intensity = this.state.shadows.strength;

		// Apparent half-angle of the light, from a pinprick to a very large softbox.
		const spread = 0.003 + 0.3 * state.softness ** 2;
		const camera = shadow.camera;
		if (light.isSpotLight) {
			const d = state.distance * radius;
			camera.near = Math.max(d - 2 * radius, d * 0.05);
			camera.far = d + 12 * radius;
			const depthPerUnit = (camera.far * camera.near) / ((camera.far - camera.near) * d * d);
			const width = 2 * d * Math.tan(light.angle);
			shadow.camera.fov = 2 * state.angle;
			light.userData.shadowSize = spread / depthPerUnit / width;
			shadow.bias = -0.0004;
			shadow.normalBias = radius * (0.003 + 2 * (width / size / radius));
		} else {
			const half = radius * this.margin;
			camera.left = camera.bottom = -half;
			camera.right = camera.top = half;
			camera.near = 0.2 * radius;
			camera.far = 16 * radius;
			light.userData.shadowSize = (spread * (camera.far - camera.near)) / (2 * half);
			shadow.bias = -0.00015;
			shadow.normalBias = radius * 0.002 + (2 * half * 1.5) / size;
		}
		camera.updateProjectionMatrix();
		shadow.radius = encodeShadowRadius(light.userData.shadowSize, 0);
	}

	/** Rotates the shadow sampling pattern for one pass of a multi-sample render. */
	setSample(index) {
		for (const { light } of this.entries.values()) {
			if (light.castShadow) {
				light.shadow.radius = encodeShadowRadius(light.userData.shadowSize, index);
			}
		}
	}

	invalidateShadows() {
		this.shadowsDirty = true;
	}

	/**
	 * Positions the lights. Must run before each render, because lights can be
	 * attached to the camera that is about to render.
	 */
	update(camera) {
		camera.getWorldQuaternion(_quaternion);
		if (!this.cameraQuaternion.equals(_quaternion)) {
			this.cameraQuaternion.copy(_quaternion);
			if (this.state.lights.some((l) => l.attach === 'camera')) {
				this.shadowsDirty = true;
				if (this.helpers.visible) this.updateHelpers();
			}
		}
		for (const state of this.state.lights) {
			const { light } = this.entries.get(state.id);
			const distance = light.isSpotLight ? state.distance : 6;
			this.worldDirection(state, light.position).multiplyScalar(distance * this.radius);
			light.updateMatrixWorld();
		}
		if (this.helpers.visible) this.sizeHandles(camera);
	}

	/** Keeps light markers the same size on screen, however near the camera is. */
	sizeHandles(camera) {
		const cameraPosition = _position.setFromMatrixPosition(camera.matrixWorld);
		const view = camera.isPerspectiveCamera ? Math.tan((camera.fov * DEG) / 2) : 0;
		if (!view) return;
		for (const { helper } of this.entries.values()) {
			const { body, handle, ring, tips } = helper.userData;
			const distance = body.position.distanceTo(cameraPosition);
			const scale = (HANDLE_SIZE * distance * view) / (0.07 * this.radius);
			handle.scale.setScalar(scale);
			ring.scale.setScalar(scale);
			tips.forEach((tip) => tip.scale.setScalar(Math.min(1, scale)));
		}
	}

	createEntry(state) {
		const light = state.type === 'spot' ? new SpotLight() : new DirectionalLight();
		light.name = `${state.role}_light`;
		if (light.isSpotLight) light.decay = 2;
		this.group.add(light);
		const helper = createHelper(state.type);
		this.helpers.add(helper);
		this.entries.set(state.id, { type: state.type, light, helper });
	}

	removeEntry(id, { light, helper }) {
		this.group.remove(light);
		light.dispose();
		if (light.shadow.map) light.shadow.map.dispose();
		this.helpers.remove(helper);
		helper.traverse((node) => {
			if (node.geometry) node.geometry.dispose();
			if (node.material) node.material.dispose();
		});
		this.entries.delete(id);
	}

	/****************************************************************************
	 * Indicators
	 */

	setHelpersVisible(visible) {
		this.helpersVisible = visible;
		this.updateHelpers();
	}

	updateHelpers() {
		const { state, radius } = this;
		this.helpers.visible = this.helpersVisible && state.enabled;
		if (!this.helpers.visible) return;

		for (const lightState of state.lights) {
			const { helper, light } = this.entries.get(lightState.id);
			const selected = lightState.id === this.selectedId;
			helper.visible = lightState.enabled;
			const direction = this.worldDirection(lightState, _direction);
			const distance = light.isSpotLight ? lightState.distance : HELPER_DISTANCE;

			const { body, handle, ring, cone, floor } = helper.userData;
			body.position.copy(direction).multiplyScalar(distance * radius);
			body.quaternion.setFromUnitVectors(_up, direction);
			body.scale.setScalar(radius);
			handle.userData.lightId = lightState.id;
			ring.visible = selected;
			helper.traverse((node) => {
				if (!node.material) return;
				node.material.color.set(lightColor(lightState));
				node.material.opacity = selected ? 1 : 0.45;
			});
			if (cone) {
				const length = Math.max(distance - 0.2, 0.2);
				const width = Math.tan(lightState.angle * DEG) * length;
				cone.scale.set(width, length, width);
				cone.material.opacity = selected ? 0.5 : 0.18;
			}

			// Arrow on the floor pointing the way the shadow falls, as long as the shadow.
			const flat = Math.hypot(direction.x, direction.z);
			const casts = lightState.castShadow && state.shadows.enabled && direction.y > 0.02;
			floor.visible = casts && flat > 0.05;
			if (floor.visible) {
				const length = Math.min((this.height * flat) / direction.y, radius * 5);
				floor.position.set(0, this.floor.position.y + radius * 0.004, 0);
				floor.rotation.y = Math.atan2(-direction.x, -direction.z);
				const [shaft, head] = floor.children;
				shaft.scale.set(1, 1, length);
				head.position.z = length;
				head.scale.setScalar(radius * 0.09);
				shaft.computeLineDistances();
				shaft.material.dashSize = 0.06;
				shaft.material.gapSize = 0.04;
				shaft.material.scale = length / radius;
			}
		}
	}

	/** Draggable light markers, for picking. */
	get handles() {
		return this.helpers.visible
			? [...this.entries.values()]
					.filter((e) => e.helper.visible)
					.map((e) => e.helper.userData.handle)
			: [];
	}
}

const lineGeometry = (points) =>
	new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3));

function createHelper(type) {
	const options = { transparent: true, toneMapped: false, depthTest: false };
	const helper = new Group();
	const body = new Group(); // Local +Y points away from the model.
	helper.add(body);

	const handle = new Mesh(new SphereGeometry(0.07, 24, 16), new MeshBasicMaterial(options));
	const ring = new Mesh(
		new RingGeometry(0.105, 0.125, 40).rotateX(Math.PI / 2),
		new MeshBasicMaterial({ ...options, side: 2 }),
	);
	body.add(handle, ring);

	const rays =
		type === 'spot'
			? [[0, 0]]
			: [
					[0, 0],
					[0.16, 0],
					[-0.16, 0],
				];
	const start = -0.12;
	const end = -0.72;
	body.add(
		new LineSegments(
			lineGeometry(rays.flatMap(([x, z]) => [x, start, z, x, end, z])),
			new LineBasicMaterial(options),
		),
	);
	const tips = [];
	for (const [x, z] of rays) {
		const tip = new Mesh(new ConeGeometry(0.03, 0.09, 16), new MeshBasicMaterial(options));
		tip.rotation.x = Math.PI;
		tip.position.set(x, end, z);
		body.add(tip);
		tips.push(tip);
	}

	let cone = null;
	if (type === 'spot') {
		cone = new LineSegments(
			new EdgesGeometry(new ConeGeometry(1, 1, 16, 1, true).translate(0, -0.5, 0), 5),
			new LineBasicMaterial(options),
		);
		body.add(cone);
	}

	const floor = new Group();
	const shaft = new Line(
		lineGeometry([0, 0, 0, 0, 0, 1]),
		new LineDashedMaterial({ ...options, depthTest: true }),
	);
	const head = new Mesh(
		new ConeGeometry(0.6, 1.6, 3).rotateX(Math.PI / 2).scale(1, 0.02, 1),
		new MeshBasicMaterial({ ...options, depthTest: true }),
	);
	floor.add(shaft, head);
	helper.add(floor);

	helper.traverse((node) => (node.renderOrder = 900));
	helper.userData = { body, handle, ring, tips, cone, floor };
	return helper;
}
