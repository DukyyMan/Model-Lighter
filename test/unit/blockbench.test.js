import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { repairBlockbench } from '../../src/blockbench.js';

/** An arm that Blockbench placed at its pivot, with the first joint animated as given. */
function createArm(keys, { generator = 'Blockbench 5.2.4 glTF exporter' } = {}) {
	const geometry = new THREE.BoxGeometry(1, 3, 1).translate(0, -1, 0);
	const { count } = geometry.attributes.position;
	const slots = Array.from({ length: count }, () => [0, 0, 0, 0]).flat();
	const weights = Array.from({ length: count }, () => [0, 1, 0, 0]).flat();
	geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(slots, 4));
	geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
	const mesh = new THREE.SkinnedMesh(geometry);
	const joint = new THREE.Bone();
	mesh.add(joint);
	mesh.bind(new THREE.Skeleton([joint]));
	mesh.position.set(2, 6, 0);
	const scene = new THREE.Group().add(mesh);
	const track = new THREE.VectorKeyframeTrack(`${joint.uuid}.position`, [0, 1], keys.flat());
	const clip = new THREE.AnimationClip('wave', 1, [track]);
	repairBlockbench({
		json: { asset: { generator }, nodes: [{ name: 'Arm' }, { name: 'Arm' }] },
		associations: new Map([
			[joint, { nodes: 0 }],
			[mesh, { nodes: 1 }],
		]),
	}).afterRoot({ scenes: [scene], animations: [clip] });

	const mixer = new THREE.AnimationMixer(scene);
	const middle = () => {
		scene.updateMatrixWorld(true);
		const box = new THREE.Box3().setFromObject(mesh, true);
		return box.getCenter(new THREE.Vector3()).toArray();
	};
	const rest = middle();
	mixer.clipAction(clip).play();
	mixer.setTime(0.5);
	return { rest, moved: middle() };
}

const IN_SCENE = [
	[2, 6, 0],
	[2, 7, 0],
];
const IN_MESH = [
	[0, 0, 0],
	[0, 1, 0],
];

test('an arm that has its place twice gets it once', () => {
	assert.deepEqual(createArm(IN_SCENE), { rest: [2, 5, 0], moved: [2, 5.5, 0] });
});

test('an arm that was placed correctly stays as it is', () => {
	assert.deepEqual(createArm(IN_MESH), { rest: [2, 5, 0], moved: [2, 5.5, 0] });
});

test('files from other programs stay as they are', () => {
	const generator = 'Khronos glTF Blender I/O v4.5.47';
	assert.deepEqual(createArm(IN_SCENE, { generator }), { rest: [2, 5, 0], moved: [4, 11.5, 0] });
});
