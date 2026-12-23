/** How the animations in a glTF file reach the parts of the model. */

/**
 * GLTFLoader plugin that addresses every animation track by the UUID of its node.
 *
 * Three.js addresses them by name, and numbers names that occur more than once.
 * It does not notice when such a number is taken: "Arm", "Arm", "Arm_1" becomes
 * "Arm", "Arm_1", "Arm_1". The animation of one arm then moves a piece of the
 * other, and the model comes apart. UUIDs cannot clash.
 */
export function bindTracksByNode(parser) {
	return {
		name: 'GLOWUP_bind_tracks_by_node',
		async loadAnimation(index) {
			const clip = await parser.loadAnimation(index);
			// The loader makes one track per channel, in order, except that morph
			// weights get one for each mesh the node consists of.
			const targets = [];
			for (const { target } of parser.json.animations[index].channels) {
				if (target.node === undefined) continue;
				const node = await parser.getDependency('node', target.node);
				if (target.path !== 'weights') targets.push(node);
				else node.traverse((o) => o.morphTargetInfluences && targets.push(o));
			}
			if (targets.length !== clip.tracks.length) {
				console.warn(`[Model Lighter] Unexpected tracks in animation “${clip.name}”.`);
				return clip;
			}
			clip.tracks.forEach((track, i) => {
				track.name = targets[i].uuid + track.name.slice(track.name.lastIndexOf('.'));
			});
			return clip;
		},
	};
}

const nodeOf = ({ name }) => name.slice(0, name.lastIndexOf('.'));
const animatesOneNode = ({ tracks }) => new Set(tracks.map(nodeOf)).size === 1;
const movesNode = ({ tracks }) => tracks.some(({ name }) => name.endsWith('.position'));

/**
 * The clips to play when a model opens: the first one, and what belongs to it.
 *
 * Some exporters write a clip per object, so a character made of separate parts
 * has one for the head, one for each arm, and so on. Playing only the first
 * would move that part and leave the others behind. Clips that animate something
 * already taken are alternatives, such as walking and running, and stay off.
 */
export function clipsToStart(clips) {
	const [first] = clips;
	if (!first || !animatesOneNode(first)) return clips.slice(0, 1);
	const taken = new Set();
	return clips.filter((clip) => {
		if (!animatesOneNode(clip) || clip.tracks.some(({ name }) => taken.has(name))) return false;
		clip.tracks.forEach(({ name }) => taken.add(name));
		return true;
	});
}

/**
 * Gives clips that carry parts through space the same length. Otherwise a part
 * with an earlier last key starts over before the rest, and leaves the model.
 */
export function alignLoops(clips) {
	const moving = clips.filter(movesNode);
	const duration = Math.max(0, ...moving.map((clip) => clip.duration));
	moving.forEach((clip) => (clip.duration = duration));
}
