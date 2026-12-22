import vhtml from 'vhtml';
import { REVISION } from 'three';

/** @jsx vhtml */

export function Footer() {
	return (
		<div>
			<p>
				<a target="_blank" rel="noopener" href="https://github.com/DukyyMan/Model-Lighter">
					Model Lighter
				</a>
				{' · '}
				<a
					target="_blank"
					rel="noopener"
					href="https://github.com/DukyyMan/Model-Lighter/issues"
				>
					Report a problem
				</a>
			</p>
			<p>
				Based on{' '}
				<a
					target="_blank"
					rel="noopener"
					href="https://github.com/donmccurdy/three-gltf-viewer"
				>
					three-gltf-viewer
				</a>{' '}
				by Don McCurdy. Built with{' '}
				<a target="_blank" rel="noopener" href="https://threejs.org/">
					three.js r{REVISION}
				</a>
				.
			</p>
		</div>
	);
}
