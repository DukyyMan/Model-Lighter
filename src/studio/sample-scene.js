/** A small procedural still life, exported to GLB so it loads like any other model. */
import {
	BoxGeometry,
	CylinderGeometry,
	Group,
	LatheGeometry,
	Mesh,
	MeshPhysicalMaterial,
	MeshStandardMaterial,
	SphereGeometry,
	SplineCurve,
	TorusKnotGeometry,
	Vector2,
} from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

export async function createSampleFile() {
	const group = new Group();
	group.name = 'Still life';
	const add = (name, geometry, material, position, rotation = 0) => {
		const mesh = new Mesh(geometry, material);
		mesh.name = name;
		mesh.position.set(...position);
		mesh.rotation.y = rotation;
		group.add(mesh);
	};

	const plaster = new MeshStandardMaterial({ color: 0xd9d4cb, roughness: 0.85 });
	const brass = new MeshStandardMaterial({ color: 0xd9a253, roughness: 0.22, metalness: 1 });
	const chrome = new MeshStandardMaterial({ color: 0xe8ebee, roughness: 0.06, metalness: 1 });
	const clay = new MeshStandardMaterial({ color: 0xb5482f, roughness: 0.6 });
	const lacquer = new MeshPhysicalMaterial({
		color: 0x17414a,
		roughness: 0.35,
		clearcoat: 1,
		clearcoatRoughness: 0.05,
	});

	const profile = [
		[0.26, 0],
		[0.34, 0.12],
		[0.4, 0.34],
		[0.34, 0.6],
		[0.18, 0.8],
		[0.13, 0.95],
		[0.17, 1.08],
	].map(([x, y]) => new Vector2(x, y));
	const outside = new SplineCurve(profile).getPoints(48);
	const inside = outside
		.slice(-14)
		.map(({ x, y }) => new Vector2(x - 0.02, y))
		.reverse();
	const vase = [new Vector2(0, 0), ...outside, ...inside, new Vector2(0, inside[13].y)];

	add('Plinth', new CylinderGeometry(0.62, 0.62, 0.5, 96), plaster, [0, 0.25, 0]);
	add('Knot', new TorusKnotGeometry(0.3, 0.1, 220, 32), brass, [0, 0.98, 0], 0.4);
	add('Block', new BoxGeometry(0.55, 0.9, 0.55), lacquer, [-0.95, 0.45, -0.3], 0.5);
	add('Vase', new LatheGeometry(vase, 96), clay, [0.98, 0, 0.12]);
	add('Ball', new SphereGeometry(0.24, 64, 48), chrome, [0.32, 0.24, 0.86]);
	add('Pebble', new SphereGeometry(0.13, 48, 32), plaster, [-0.42, 0.13, 0.82]);

	group.traverse(({ geometry }) => {
		geometry?.normalizeNormals();
		geometry?.deleteAttribute('uv'); // Nothing here has a texture.
	});
	const data = await new GLTFExporter().parseAsync(group, { binary: true });
	return new File([data], 'still-life.glb', { type: 'model/gltf-binary' });
}
