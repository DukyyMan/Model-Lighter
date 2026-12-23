/**
 * Blocky characters made of separate meshes, in the shapes that modelling tools
 * export them, and a small glTF evaluator that says where every piece belongs.
 * The evaluator shares no code with the app or with Three.js.
 */
import { boxGeometry } from './fixtures.js';

const DEG = Math.PI / 180;
const TIMES = [0, 0.5, 1, 1.5, 2];

/** Centre and size of each block, the height of its joint, how far it swings and leans. */
const PARTS = {
	Torso: { at: [0, 3, 0], size: [2, 2, 1], joint: 2, color: [0.05, 0.3, 0.8] },
	Head: { at: [0, 4.6, 0], size: [1.2, 1.2, 1.2], joint: 4, color: [0.9, 0.7, 0.1], swing: 10 },
	LeftArm: {
		at: [-1.5, 3, 0],
		size: [1, 2, 1],
		joint: 4,
		color: [0.9, 0.7, 0.1],
		swing: 45,
		lean: -9,
	},
	RightArm: {
		at: [1.5, 3, 0],
		size: [1, 2, 1],
		joint: 4,
		color: [0.9, 0.7, 0.1],
		swing: -45,
		lean: 9,
	},
	LeftLeg: { at: [-0.5, 1, 0], size: [1, 2, 1], joint: 2, color: [0.2, 0.6, 0.1], swing: -45 },
	RightLeg: { at: [0.5, 1, 0], size: [1, 2, 1], joint: 2, color: [0.2, 0.6, 0.1], swing: 45 },
};
const LIMBS = Object.keys(PARTS).filter((name) => name !== 'Torso');

/** Three.js numbers repeated names, which used to produce names that were already taken. */
const NUMBERED = { LeftArm: 'Arm', RightArm: 'Arm_1', LeftLeg: 'Leg', RightLeg: 'Leg_1' };

const walk = ([x, y, z]) => TIMES.map((t) => [x, y + 0.25 * Math.sin(t * Math.PI), z + 1.5 * t]);
const swing = (degrees) =>
	TIMES.map((t) => {
		const half = (degrees * DEG * Math.sin(t * Math.PI)) / 2;
		return [Math.sin(half), 0, 0, Math.cos(half)];
	});

/** A turn to the side. */
const lean = (degrees = 0) => {
	const half = (degrees * DEG) / 2;
	return [0, 0, Math.sin(half), Math.cos(half)];
};
const pivot = (name) => [PARTS[name].at[0], PARTS[name].joint, 0];
const minus = (a, c) => a.map((v, i) => v - c[i]);

class Builder {
	constructor() {
		this.chunks = [];
		this.json = {
			asset: { version: '2.0', generator: 'Model Lighter tests' },
			scene: 0,
			scenes: [{ nodes: [] }],
			nodes: [],
			meshes: [],
			materials: [],
			accessors: [],
			bufferViews: [],
		};
		const { positions, normals, indices } = boxGeometry();
		this.vertices = positions.length / 3;
		this.box = {
			attributes: {
				POSITION: this.accessor(new Float32Array(positions), 'VEC3', {
					min: [-0.5, -0.5, -0.5],
					max: [0.5, 0.5, 0.5],
				}),
				NORMAL: this.accessor(new Float32Array(normals), 'VEC3'),
			},
			indices: this.accessor(new Uint16Array(indices), 'SCALAR'),
		};
	}

	accessor(array, type, extra) {
		const { json, chunks } = this;
		const byteOffset = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
		const data = Buffer.from(array.buffer);
		chunks.push(data, Buffer.alloc((4 - (data.length % 4)) % 4));
		json.bufferViews.push({ buffer: 0, byteOffset, byteLength: data.length });
		json.accessors.push({
			bufferView: json.bufferViews.length - 1,
			componentType: array instanceof Float32Array ? 5126 : 5123,
			count: array.length / SIZES[type],
			type,
			...extra,
		});
		return json.accessors.length - 1;
	}

	mesh(name, color, attributes, indices = this.box.indices) {
		const { json, box } = this;
		json.materials.push({
			pbrMetallicRoughness: {
				baseColorFactor: [...color, 1],
				metallicFactor: 0,
				roughnessFactor: 0.8,
			},
		});
		const primitive = { indices, material: json.materials.length - 1 };
		primitive.attributes = { ...box.attributes, ...attributes };
		json.meshes.push({ name, primitives: [primitive] });
		return json.meshes.length - 1;
	}

	node(node) {
		return this.json.nodes.push(node) - 1;
	}

	clip(name, channels) {
		const samplers = channels.map(({ values, times = TIMES }) => ({
			input: this.accessor(new Float32Array(times), 'SCALAR', {
				min: [times[0]],
				max: [times.at(-1)],
			}),
			output: this.accessor(
				new Float32Array(values.flat()),
				values[0].length === 4 ? 'VEC4' : 'VEC3',
			),
		}));
		(this.json.animations ||= []).push({
			name,
			samplers,
			channels: channels.map(({ node, path }, sampler) => ({
				sampler,
				target: { node, path },
			})),
		});
	}

	build() {
		const bin = Buffer.concat(this.chunks);
		this.json.buffers = [{ byteLength: bin.length }];
		return { json: this.json, bin };
	}
}

const SIZES = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 };

/** Six meshes side by side in the scene, with no parent to hold them together. */
export function createLooseCharacter({ clipPerPart = false } = {}) {
	const b = new Builder();
	for (const [name, { at, size, color }] of Object.entries(PARTS)) {
		const node = b.node({ name, mesh: b.mesh(name, color), translation: at, scale: size });
		b.json.scenes[0].nodes.push(node);
		if (!clipPerPart) continue;
		// The head has no last key, so its clip is shorter than the others.
		const n = name === 'Head' ? 4 : 5;
		b.clip(`${name}Action`, [
			{
				node,
				path: 'translation',
				times: TIMES.slice(0, n),
				values: walk(at).slice(0, n),
			},
		]);
	}
	return b.build();
}

/**
 * A torso with joints for the head and limbs, walking. The pieces hang from the
 * joints, or with `skinned` are separate skinned meshes that share a skeleton.
 * `numbered` names them Arm, Arm, Arm_1, Arm_1 and so on, joint and mesh alike.
 */
export function createRiggedCharacter({ numbered = false, skinned = false } = {}) {
	const b = new Builder();
	const { json } = b;
	const joints = {};
	const meshName = (name) => (numbered && NUMBERED[name]) || name;
	const pieces = [];
	const joint = (name, parent, children = []) => {
		const { at, size, color } = PARTS[name];
		if (!skinned) {
			const mesh = b.mesh(meshName(name), color);
			const translation = minus(at, pivot(name));
			children = [
				b.node({ name: meshName(name), mesh, translation, scale: size }),
				...children,
			];
		}
		joints[name] = b.node({
			name: numbered ? meshName(name) : `${name}Joint`,
			translation: minus(pivot(name), parent),
			children,
		});
		return joints[name];
	};
	const limbs = LIMBS.map((name) => joint(name, pivot('Torso')));
	const torso = joint('Torso', [0, 0, 0], limbs);
	if (skinned) {
		const names = Object.keys(PARTS);
		names.forEach((name, i) => {
			const each = (values) => Array.from({ length: b.vertices }, () => values).flat();
			const mesh = b.mesh(meshName(name), PARTS[name].color, {
				JOINTS_0: b.accessor(new Uint16Array(each([i, 0, 0, 0])), 'VEC4'),
				WEIGHTS_0: b.accessor(new Float32Array(each([1, 0, 0, 0])), 'VEC4'),
			});
			pieces.push(b.node({ name: meshName(name), mesh, skin: 0 }));
		});
		// These also shape the unit box into the block, relative to its joint.
		const inverse = names.flatMap((name) =>
			compose(minus(PARTS[name].at, pivot(name)), [0, 0, 0, 1], PARTS[name].size),
		);
		json.skins = [
			{
				joints: names.map((name) => joints[name]),
				inverseBindMatrices: b.accessor(new Float32Array(inverse), 'MAT4'),
			},
		];
	}
	json.scenes[0].nodes.push(
		b.node({
			name: 'Character',
			translation: [7, 2, -3],
			rotation: [0, Math.sin(0.3), 0, Math.cos(0.3)],
			scale: [0.5, 0.5, 0.5],
			children: [...pieces, torso], // Meshes before joints, so that the joints get the numbers.
		}),
	);
	const start = (name) => json.nodes[joints[name]].translation;
	b.clip('Walk', [
		{ node: torso, path: 'translation', values: walk(start('Torso')) },
		...LIMBS.flatMap((name) => [
			{ node: joints[name], path: 'rotation', values: swing(PARTS[name].swing) },
			// Exporters also write the channels that stay the same.
			{ node: joints[name], path: 'translation', values: TIMES.map(() => start(name)) },
		]),
	]);
	return b.build();
}

/**
 * A Blockbench model with a group for each part, walking, as Blockbench 5 exports it.
 *
 * With `armature`, that export has faults that pull the character apart. Groups have
 * their place twice: on the mesh, and again in the animation of the joint. `grouped`
 * puts all of them in one more group. `stale` is how that is exported right after
 * grouping (Ctrl+G): the joints are placed as if the new group were not there.
 *
 * `intended` is the same model without the armature, which has none of this.
 */
export function createBlockbenchCharacter({ armature = true, grouped, stale } = {}) {
	const b = new Builder();
	const { json } = b;
	json.asset.generator = 'Blockbench 5.2.4 glTF exporter';
	const box = boxGeometry();
	const names = Object.keys(PARTS);
	const middle = pivot('Head'); // The new group goes to the first one selected.
	const parent = grouped && !stale ? middle : [0, 0, 0];
	const places = names.map((name) => ({
		translation: minus(pivot(name), parent),
		rotation: lean(PARTS[name].lean),
	}));

	const corners = (name) => {
		const { at, size, lean: degrees } = PARTS[name];
		const block = compose(minus(at, pivot(name)), lean(0), size);
		const place = compose(minus(pivot(name), middle), lean(degrees), [1, 1, 1]);
		return Array.from({ length: b.vertices }, (_, i) => {
			const corner = transform(block, box.positions.slice(i * 3, i * 3 + 3));
			return grouped ? transform(place, corner) : corner; // From the outermost group.
		}).flat();
	};
	const addMesh = (name, place, blocks, joints, inverses) => {
		const attributes = {
			POSITION: b.accessor(new Float32Array(blocks.flatMap(corners)), 'VEC3'),
			NORMAL: b.accessor(new Float32Array(blocks.flatMap(() => box.normals)), 'VEC3'),
		};
		const node = { name, ...place };
		if (joints) {
			// The blocks belong to the last joints. Blockbench uses the second slot.
			const first = joints.length - blocks.length;
			const vertices = blocks.flatMap((_, i) => Array(b.vertices).fill(first + i));
			const slots = vertices.flatMap((joint) => [0, joint, 0, 0]);
			const weights = vertices.flatMap(() => [0, 1, 0, 0]);
			attributes.JOINTS_0 = b.accessor(new Uint16Array(slots), 'VEC4');
			attributes.WEIGHTS_0 = b.accessor(new Float32Array(weights), 'VEC4');
			const inverseBindMatrices = b.accessor(new Float32Array(inverses.flat()), 'MAT4');
			(json.skins ||= []).push({ joints, inverseBindMatrices });
			node.skin = json.skins.length - 1;
			node.children = [joints[0]];
		}
		const indices = blocks.flatMap((_, k) => box.indices.map((i) => i + k * b.vertices));
		const triangles = b.accessor(new Uint16Array(indices), 'SCALAR');
		node.mesh = b.mesh(name, PARTS[blocks[0]].color, attributes, triangles);
		json.scenes[0].nodes.push(b.node(node));
		return json.nodes.length - 1;
	};

	let animated;
	if (grouped) {
		animated = names.map((name, i) => b.node({ name, ...places[i] }));
		const joints = [b.node({ name: 'group', children: animated }), ...animated];
		const inverses = [{ rotation: lean(0) }, ...places].map(inverse);
		addMesh('group', { translation: middle }, names, joints, inverses);
	} else {
		animated = names.map((name, i) => {
			if (!armature) return addMesh(name, places[i], [name]);
			const { rotation } = places[i];
			const joint = b.node({ name, rotation });
			addMesh(name, places[i], [name], [joint], [inverse({ rotation })]);
			return joint;
		});
	}
	const channels = names.flatMap((name, i) => {
		const { swing = 0, lean: rest = 0 } = PARTS[name];
		const turns = TIMES.map((t) => lean(rest + swing * Math.sin(t * Math.PI)));
		return [
			{ node: animated[i], path: 'translation', values: walk(places[i].translation) },
			{ node: animated[i], path: 'rotation', values: turns },
		];
	});
	b.clip('walk', channels);
	const intended = armature && createBlockbenchCharacter({ armature: false });
	return { ...b.build(), intended };
}

/******************************************************************************
 * Evaluator. Matrices are column-major arrays, as in glTF.
 */

function compose([tx, ty, tz], [x, y, z, w], [sx, sy, sz]) {
	return [
		(1 - 2 * (y * y + z * z)) * sx,
		2 * (x * y + z * w) * sx,
		2 * (x * z - y * w) * sx,
		0,
		2 * (x * y - z * w) * sy,
		(1 - 2 * (x * x + z * z)) * sy,
		2 * (y * z + x * w) * sy,
		0,
		2 * (x * z + y * w) * sz,
		2 * (y * z - x * w) * sz,
		(1 - 2 * (x * x + y * y)) * sz,
		0,
		tx,
		ty,
		tz,
		1,
	];
}

/** The matrix that undoes a move and a turn. */
function inverse({ translation = [0, 0, 0], rotation: [x, y, z, w] }) {
	const back = [-x, -y, -z, w];
	const turn = compose([0, 0, 0], back, [1, 1, 1]);
	return compose(transform(turn, minus([0, 0, 0], translation)), back, [1, 1, 1]);
}

const multiply = (a, b) =>
	Array.from({ length: 16 }, (_, i) =>
		[0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)] * b[(i & ~3) + k], 0),
	);

const transform = (m, [x, y, z]) =>
	[0, 1, 2].map((i) => m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]);

function slerp(a, b, u) {
	const angle = Math.acos(Math.min(1, Math.abs(a.reduce((sum, v, i) => sum + v * b[i], 0))));
	if (angle < 1e-6) return a;
	return a.map(
		(v, i) => (Math.sin((1 - u) * angle) * v + Math.sin(u * angle) * b[i]) / Math.sin(angle),
	);
}

/**
 * Where three vertices of each mesh node are at a time in seconds, by node index.
 * All clips play together, and start over together after the longest one.
 */
export function expectedParts({ json, bin }, time) {
	const read = (index) => {
		const { bufferView, count, type } = json.accessors[index];
		const { byteOffset } = json.bufferViews[bufferView];
		const size = SIZES[type];
		return Array.from({ length: count }, (_, i) =>
			Array.from({ length: size }, (_, k) =>
				bin.readFloatLE(byteOffset + (i * size + k) * 4),
			),
		);
	};
	const locals = json.nodes.map((n) => ({
		translation: n.translation || [0, 0, 0],
		rotation: n.rotation || [0, 0, 0, 1],
		scale: n.scale || [1, 1, 1],
	}));
	for (const { channels, samplers } of json.animations || []) {
		for (const { sampler, target } of channels) {
			const times = read(samplers[sampler].input).flat();
			const values = read(samplers[sampler].output);
			const t = time % TIMES.at(-1);
			const next = times.findIndex((v) => v > t);
			let value = values.at(-1);
			if (next > 0) {
				const u = (t - times[next - 1]) / (times[next] - times[next - 1]);
				const [a, b] = [values[next - 1], values[next]];
				value =
					target.path === 'rotation'
						? slerp(a, b, u)
						: a.map((v, i) => v + (b[i] - v) * u);
			}
			locals[target.node][target.path] = value;
		}
	}

	const worlds = [];
	const visit = (index, parent) => {
		const { translation, rotation, scale } = locals[index];
		worlds[index] = multiply(parent, compose(translation, rotation, scale));
		json.nodes[index].children?.forEach((child) => visit(child, worlds[index]));
	};
	const identity = compose([0, 0, 0], [0, 0, 0, 1], [1, 1, 1]);
	json.scenes[0].nodes.forEach((index) => visit(index, identity));

	const parts = {};
	json.nodes.forEach(({ mesh, skin }, index) => {
		if (mesh === undefined) return;
		const { attributes } = json.meshes[mesh].primitives[0];
		let matrix = worlds[index];
		if (skin !== undefined) {
			const { joints, inverseBindMatrices } = json.skins[skin];
			const { byteOffset } = json.bufferViews[json.accessors[attributes.JOINTS_0].bufferView];
			const joint = bin.readUInt16LE(byteOffset);
			matrix = multiply(worlds[joints[joint]], read(inverseBindMatrices)[joint]);
		}
		const positions = read(attributes.POSITION);
		parts[index] = VERTICES.map((i) => transform(matrix, positions[i]));
	});
	return parts;
}

/** Corners on three sides of a block, enough to give away any move, turn or stretch. */
export const VERTICES = [0, 6, 17];
