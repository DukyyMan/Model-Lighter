/** Builds small glTF models, so the tests need no files or downloads. */

const FACES = [
	[1, 0, 0],
	[-1, 0, 0],
	[0, 1, 0],
	[0, -1, 0],
	[0, 0, 1],
	[0, 0, -1],
];

export function boxGeometry() {
	const positions = [];
	const normals = [];
	const indices = [];
	for (const n of FACES) {
		const axis = n.findIndex(Boolean);
		const sign = n[axis];
		const base = positions.length / 3;
		for (const [a, b] of [
			[-1, -1],
			[1, -1],
			[1, 1],
			[-1, 1],
		]) {
			const p = [0, 0, 0];
			p[axis] = sign / 2;
			p[(axis + 1) % 3] = (a * sign) / 2;
			p[(axis + 2) % 3] = b / 2;
			positions.push(...p);
			normals.push(...n);
		}
		indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
	}
	return { positions, normals, indices };
}

/**
 * A white slab with a red and a blue box on it. `animated` makes the red box
 * slide to x = 1 over two seconds.
 */
export function createModel({ animated = false } = {}) {
	const { positions, normals, indices } = boxGeometry();
	const chunks = [
		Buffer.from(new Float32Array(positions).buffer),
		Buffer.from(new Float32Array(normals).buffer),
		Buffer.from(new Uint16Array(indices).buffer),
	];
	if (animated) {
		chunks.push(
			Buffer.from(new Float32Array([0, 2]).buffer),
			Buffer.from(new Float32Array([-0.6, 0.6, 0, 1, 0.6, 0]).buffer),
		);
	}
	const bin = Buffer.concat(chunks);
	let offset = 0;
	const bufferViews = chunks.map(({ length: byteLength }) => {
		const view = { buffer: 0, byteOffset: offset, byteLength };
		offset += byteLength;
		return view;
	});
	const material = (r, g, b) => ({
		pbrMetallicRoughness: {
			baseColorFactor: [r, g, b, 1],
			metallicFactor: 0,
			roughnessFactor: 0.8,
		},
	});
	const json = {
		asset: { version: '2.0', generator: 'Model Lighter tests' },
		scene: 0,
		scenes: [{ nodes: [0, 1, 2] }],
		nodes: [
			{ name: 'Slab', mesh: 0, scale: [3, 0.2, 2] },
			{ name: 'Red', mesh: 1, translation: [-0.6, 0.6, 0], scale: [0.6, 1, 0.6] },
			{ name: 'Blue', mesh: 2, translation: [0.8, 0.35, 0.3], scale: [0.5, 0.5, 0.5] },
		],
		meshes: [0, 1, 2].map((m) => ({
			primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: m }],
		})),
		materials: [material(0.8, 0.8, 0.8), material(0.8, 0.02, 0.02), material(0.02, 0.05, 0.8)],
		accessors: [
			{
				bufferView: 0,
				componentType: 5126,
				count: 24,
				type: 'VEC3',
				min: [-0.5, -0.5, -0.5],
				max: [0.5, 0.5, 0.5],
			},
			{ bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
			{ bufferView: 2, componentType: 5123, count: 36, type: 'SCALAR' },
		],
		bufferViews,
		buffers: [{ byteLength: bin.length }],
	};
	if (animated) {
		json.accessors.push(
			{ bufferView: 3, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [2] },
			{ bufferView: 4, componentType: 5126, count: 2, type: 'VEC3' },
		);
		json.animations = [
			{
				name: 'Slide',
				samplers: [{ input: 3, output: 4 }],
				channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }],
			},
		];
	}
	return { json, bin };
}

const pad = (buffer, fill) =>
	Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4, fill)]);

export const createGLB = (options) => packGLB(createModel(options));

export function packGLB({ json, bin }) {
	const parts = [
		[0x4e4f534a, pad(Buffer.from(JSON.stringify(json)), ' ')],
		[0x004e4942, pad(bin, 0)],
	];
	const body = Buffer.concat(
		parts.flatMap(([type, data]) => {
			const head = Buffer.alloc(8);
			head.writeUInt32LE(data.length, 0);
			head.writeUInt32LE(type, 4);
			return [head, data];
		}),
	);
	const header = Buffer.alloc(12);
	header.write('glTF', 0);
	header.writeUInt32LE(2, 4);
	header.writeUInt32LE(12 + body.length, 8);
	return Buffer.concat([header, body]);
}
