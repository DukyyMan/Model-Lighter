/**
 * Repairs characters that Blockbench exports with its “Armature” option.
 *
 * Blockbench writes each top-level group as a mesh with joints. The pieces are fine,
 * but the joints that turn them are not, in two ways:
 *
 * 1. The place of a top-level group is on its mesh, and once more in the animation
 *    of its first joint. A limb with position keys is moved by its pivot twice.
 * 2. Groups that were just put into a new one (Ctrl+G) keep the place they had, as
 *    if the new group were not there. The limbs then turn about a point far away
 *    from them: a small turn detaches them a little, and a large one throws them away.
 */
import { Box3, Vector3 } from 'three';

/** GLTFLoader plugin. Needs `bindTracksByNode`, to know what each track animates. */
export function repairBlockbench(parser) {
	return {
		name: 'GLOWUP_repair_blockbench',
		afterRoot({ scenes, animations }) {
			if (!/^Blockbench /.test(parser.json.asset.generator)) return;
			const objects = scenes.flatMap((scene) => scene.children);
			const rigs = objects.map((object) => findRig(object, parser)).filter(Boolean);
			const tracks = animations.flatMap((clip) => clip.tracks);
			if (!placedTwice(rigs, tracks)) return;
			const animated = new Set(tracks.map(({ name }) => name.split('.')[0]));
			rigs.forEach((rig) => repair(rig, animated));
		},
	};
}

/** A top-level group: an object with the meshes, and in it a joint of the same name. */
function findRig(object, { json, associations }) {
	const meshes = [object, ...object.children].filter((o) => o.isSkinnedMesh);
	const [root, ...others] = object.children.filter((o) => o.isBone);
	const nameOf = (o) => json.nodes[associations.get(o)?.nodes]?.name;
	if (!meshes.length || !root || others.length) return null;
	if (root.position.lengthSq() > 0 || nameOf(root) !== nameOf(object)) return null;
	return { object, root, meshes, skeleton: meshes[0].skeleton };
}

/**
 * Whether the animations place the first joints in the scene, and not in their mesh.
 * A version of Blockbench without that fault must not be “repaired”. Animations have
 * a key at or near the pose the model rests in, which tells the two apart.
 */
function placedTwice(rigs, tracks) {
	const rest = new Vector3();
	const nearest = ({ values }, point) => {
		let distance = Infinity;
		for (let i = 0; i < values.length; i += 3) {
			distance = Math.min(distance, rest.fromArray(values, i).distanceTo(point));
		}
		return distance;
	};
	let inScene = 0;
	let inMesh = 0;
	for (const { object, root } of rigs) {
		for (const track of tracks.filter(({ name }) => name === `${root.uuid}.position`)) {
			inScene += nearest(track, object.position);
			inMesh += nearest(track, root.position);
		}
	}
	return inScene <= inMesh;
}

function repair({ object, root, meshes, skeleton }, animated) {
	// The place of the group goes from the mesh to the joint, where the animation has it.
	object.updateMatrix();
	const place = object.matrix.clone();
	root.position.copy(object.position);
	root.quaternion.copy(object.quaternion);
	object.position.set(0, 0, 0);
	object.quaternion.identity();

	// Moving a group to where its parent is makes up for limbs that ignore the group.
	// Blockbench corrects them before it animates the group, so it can stand still.
	const boxes = measurePieces(meshes, skeleton.bones, place);
	root.traverse((group) => {
		if (animated.has(group.uuid) || !ignoredByLimbs(group, boxes)) return;
		group.position.set(0, 0, 0);
		group.quaternion.identity();
	});

	// Attaches the pieces to the joints again, exactly where the pieces already are.
	object.updateMatrixWorld(true);
	skeleton.boneInverses.forEach((inverse, i) =>
		inverse.copy(skeleton.bones[i].matrixWorld).invert().multiply(place),
	);
}

/** The space that is taken by what each joint moves, joints further down included. */
function measurePieces(meshes, joints, place) {
	const boxes = new Map(joints.map((joint) => [joint, new Box3()]));
	const point = new Vector3();
	for (const { geometry } of meshes) {
		const { position, skinIndex, skinWeight } = geometry.attributes;
		for (let i = 0; i < position.count; i++) {
			// Blockbench attaches every vertex to a single joint.
			const slot = [0, 1, 2, 3].find((k) => skinWeight.getComponent(i, k) > 0.5);
			let joint = joints[skinIndex.getComponent(i, slot)];
			point.fromBufferAttribute(position, i).applyMatrix4(place);
			for (; boxes.has(joint); joint = joint.parent) boxes.get(joint).expandByPoint(point);
		}
	}
	return boxes;
}

/**
 * Whether the limbs in a group are placed as if it were not there. Their pivots are
 * then about as far from the limbs as the group is from its parent, and would be on
 * the limbs without it.
 */
function ignoredByLimbs(group, boxes) {
	const limbs = group.children.filter((limb) => boxes.has(limb) && !boxes.get(limb).isEmpty());
	if (!limbs.length) return false;
	group.updateWorldMatrix(true, false);
	const gapFrom = ({ matrixWorld }) =>
		limbs
			.map((limb) => limb.position.clone().applyMatrix4(matrixWorld))
			.reduce((sum, pivot, i) => sum + boxes.get(limbs[i]).distanceToPoint(pivot), 0) /
		limbs.length;
	const gap = gapFrom(group);
	return gap > group.position.length() / 3 && gapFrom(group.parent) < gap / 2;
}
