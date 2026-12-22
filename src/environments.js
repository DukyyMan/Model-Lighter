import { BackSide, BoxGeometry, Color, Mesh, MeshBasicMaterial, Scene } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const environments = [
	{
		id: '',
		name: 'None',
	},
	{
		id: 'neutral',
		name: 'Neutral',
		create: () => new RoomEnvironment(),
	},
	{
		id: 'studio-softbox',
		name: 'Studio Softbox',
		create: () =>
			createStudio(0x35373a, [
				{ position: [0, 7.8, 0], size: [9, 0.1, 6], intensity: 3.6 },
				{ position: [-9.8, 2.5, 2], size: [0.1, 7, 6], intensity: 5 },
				{ position: [9.8, 2.5, 2], size: [0.1, 7, 4], intensity: 3 },
				{ position: [0, 2, 9.8], size: [7, 4, 0.1], intensity: 1.2 },
			]),
	},
	{
		id: 'dark-studio',
		name: 'Dark Studio',
		create: () =>
			createStudio(0x0b0c0e, [
				{ position: [-7, 3, -7], size: [0.5, 9, 0.5], intensity: 28 },
				{ position: [7, 3, -7], size: [0.5, 9, 0.5], intensity: 28 },
				{ position: [0, 7.8, 1], size: [6, 0.1, 1], intensity: 9 },
			]),
	},
	{
		id: 'venice-sunset',
		name: 'Venice Sunset',
		path: 'environments/venice_sunset_1k.hdr', // Poly Haven, CC0.
		format: '.hdr',
	},
	{
		// Not redistributable (HDR Labs, CC BY-NC-SA), so it stays a remote file.
		id: 'footprint-court',
		name: 'Footprint Court (HDR Labs)',
		path: 'https://storage.googleapis.com/donmccurdy-static/footprint_court_2k.exr',
		format: '.exr',
	},
];

/** A plain room with glowing panels, which show up as clean reflections. */
function createStudio(wall, panels) {
	const scene = new Scene();
	const box = new BoxGeometry();
	const room = new Mesh(box, new MeshBasicMaterial({ color: wall, side: BackSide }));
	room.scale.set(20, 16, 20);
	scene.add(room);
	for (const { position, size, intensity } of panels) {
		const material = new MeshBasicMaterial({ color: new Color().setScalar(intensity) });
		const panel = new Mesh(box, material);
		panel.position.fromArray(position);
		panel.scale.fromArray(size);
		scene.add(panel);
	}
	scene.dispose = () => {
		box.dispose();
		scene.children.forEach((mesh) => mesh.material.dispose());
	};
	return scene;
}
