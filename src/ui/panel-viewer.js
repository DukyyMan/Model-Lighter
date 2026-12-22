import { environments } from '../environments.js';
import { DEFAULT_CAMERA } from '../viewer.js';
import { Footer } from '../components/footer';
import { backgroundControls } from './panels-shared.js';
import { formatBytes, h } from './dom.js';
import { Panel } from './panel.js';

export function createViewerPanel(studio) {
	const p = new Panel();
	const { viewer } = studio;
	const { state } = viewer;
	const display = (key) => ({
		get: () => state[key],
		set: (value) => {
			state[key] = value;
			viewer.updateDisplay();
			studio.emit('change');
		},
	});

	p.section('Model', () => {
		const facts = h('dl', { class: 'facts' });
		let shown = null;
		p.custom(facts, () => {
			if (shown === viewer.content) return;
			shown = viewer.content;
			facts.replaceChildren(
				...describe(studio).flatMap(([key, value]) => [
					h('dt', {}, key),
					h('dd', {}, value),
				]),
			);
		});
	});

	p.section('Display', () => {
		p.toggle({ label: 'Auto-rotate', ...display('autoRotate') });
		p.toggle({ label: 'Wireframe', ...display('wireframe') });
		p.toggle({
			label: 'Skeleton',
			title: 'Shows the bones of rigged models.',
			...display('skeleton'),
		});
		p.toggle({ label: 'Grid and axes', ...display('grid') });
		p.toggle({
			label: 'Pan parallel to screen',
			title: 'When off, right-dragging slides along the floor.',
			get: () => viewer.controls.screenSpacePanning,
			set: (value) => (viewer.controls.screenSpacePanning = value),
		});
		p.slider({
			label: 'Point size',
			title: 'For point cloud models.',
			min: 1,
			max: 16,
			step: 0.1,
			...display('pointSize'),
		});
	});

	p.section('Background', () => backgroundControls(p, studio));

	p.section('Lighting', () => {
		p.select({
			label: 'Environment',
			options: environments.map((e) => ({ id: e.name, label: e.name })),
			get: () => studio.lighting.environment,
			set: (name) => studio.setEnvironment(name),
		});
		p.slider({
			label: 'Exposure',
			min: -5,
			max: 5,
			step: 0.01,
			limits: [-10, 10],
			unit: 'EV',
			get: () => studio.lighting.exposure,
			set: (value) => {
				studio.lighting.exposure = value;
				studio.changed();
			},
		});
		p.buttons([
			{
				label: 'Open Lighting Studio',
				icon: 'light',
				onclick: () => studio.setWorkspace('lighting'),
			},
		]);
	});

	p.section(
		'Model animation',
		() => {
			p.slider({
				label: 'Speed',
				min: 0,
				max: 2,
				step: 0.01,
				get: () => state.playbackSpeed,
				set: (value) => {
					state.playbackSpeed = value;
					if (viewer.mixer) viewer.mixer.timeScale = value;
				},
			});
			p.buttons([
				{
					label: 'Play all',
					icon: 'play',
					onclick: () => {
						viewer.playAllClips();
						p.refresh();
					},
				},
			]);
			dynamicList(
				p,
				() => viewer.clips,
				(list, clip) => {
					list.toggle({
						label: clip.name,
						get: () => state.actionStates[clip.name],
						set: (value) => viewer.setClipPlaying(clip, value),
					});
				},
			);
		},
		{ visible: () => viewer.clips.length > 0 },
	);

	p.section(
		'Morph targets',
		() => {
			dynamicList(
				p,
				() => viewer.morphMeshes || [],
				(list, mesh) => {
					list.note(mesh.name || 'Untitled');
					const names = Object.entries(mesh.morphTargetDictionary || {});
					mesh.morphTargetInfluences.forEach((_, i) => {
						list.slider({
							label: names.find(([, index]) => index === i)?.[0] || `Target ${i + 1}`,
							min: 0,
							max: 1,
							step: 0.01,
							get: () => mesh.morphTargetInfluences[i],
							set: (value) => {
								mesh.morphTargetInfluences[i] = value;
								viewer.rig.invalidateShadows();
							},
						});
					});
				},
			);
		},
		{ visible: () => (viewer.morphMeshes || []).length > 0 },
	);

	p.section(
		'Cameras in this file',
		() => {
			p.select({
				label: 'Camera',
				options: () => [
					{ id: DEFAULT_CAMERA, label: 'Free camera' },
					...(viewer.cameras || []).map(({ name }) => ({ id: name, label: name })),
				],
				get: () => state.camera,
				set: (name) => {
					viewer.setCamera(name);
					studio.changed();
				},
			});
		},
		{ visible: () => (viewer.cameras || []).length > 0 },
	);

	p.section(
		'Performance',
		() => {
			viewer.stats.dom.style.position = 'static';
			p.custom(h('div', { class: 'stats' }, viewer.stats.dom));
		},
		{ open: false },
	);

	const about = h('div', { class: 'about' });
	about.innerHTML = Footer(); // Static markup from our own template.
	p.custom(about);
	return p;
}

/** Controls that depend on the loaded model, rebuilt when it changes. */
function dynamicList(p, getItems, build) {
	const el = h('div', { class: 'group' });
	let shown = null;
	let inner = null;
	p.custom(el, () => {
		const items = getItems();
		if (shown !== items) {
			shown = items;
			el.replaceChildren();
			inner = new Panel(el);
			items.forEach((item) => build(inner, item));
		}
		inner.refresh();
	});
}

function describe(studio) {
	const { viewer } = studio;
	if (!viewer.content) return [];
	let triangles = 0;
	const materials = new Set();
	viewer.content.traverse((node) => {
		if (!node.geometry) return;
		[].concat(node.material).forEach((m) => materials.add(m));
		if (!node.isMesh) return;
		const { index, attributes } = node.geometry;
		triangles += ((index || attributes.position).count / 3) * (node.count || 1);
	});
	const size = viewer.modelSize.toArray().map((v) => Number(v.toPrecision(3)));
	const bytes = (studio.model?.files || []).reduce((sum, { blob }) => sum + blob.size, 0);
	return [
		['Name', studio.modelName],
		['Triangles', Math.round(triangles).toLocaleString()],
		['Meshes', String(viewer.meshes.length)],
		['Materials', String(materials.size)],
		['Size', `${size.join(' × ')} units`],
		bytes && ['Files', formatBytes(bytes)],
	].filter(Boolean);
}
