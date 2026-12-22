import { LIGHTING_PRESETS } from '../studio/lighting-presets.js';
import { checkSize } from '../studio/resolution.js';
import { RENDER_QUALITY } from '../studio/state.js';
import { formatDuration, h } from './dom.js';
import { backgroundControls, cameraControls, outputControls, savedViews } from './panels-shared.js';
import { Panel } from './panel.js';

/** @param {Object} actions see createActions() in actions.js */
export function createRenderPanel(studio, actions) {
	const p = new Panel();
	const render = () => studio.state.render;
	const set = (key) => ({
		get: () => render()[key],
		set: (value) => {
			render()[key] = value;
			studio.changed();
		},
	});
	const valid = () => !checkSize(studio.renderSize);

	p.section('Preview', () => {
		const image = h('div', { class: 'preview-image' });
		const status = h('p', { class: 'note' });
		let shown = null;
		p.custom(h('div', { class: 'preview' }, image, status), () => {
			const result = actions.latestImage();
			if (result !== shown) {
				shown = result;
				image.replaceChildren();
				if (result) {
					result.canvas.setAttribute('role', 'button');
					result.canvas.tabIndex = 0;
					result.canvas.title = 'Open at full size';
					result.canvas.onclick = () => actions.openImage(result);
					image.append(result.canvas);
				}
			}
			if (!result) {
				status.textContent =
					'Nothing rendered yet. The frame in the viewport shows what will be in the picture.';
			} else {
				const current = result.key === studio.stillKey();
				status.textContent = `${result.width} × ${result.height}, ${formatDuration(result.seconds)}. ${
					current ? 'Up to date.' : 'The scene has changed since.'
				}`;
			}
		});
		p.buttons([
			{
				label: 'Quick preview',
				icon: 'eye',
				title: 'A small, fast render with the same settings',
				enabled: valid,
				onclick: () => actions.preview(),
			},
			{
				label: 'View full size',
				icon: 'expand',
				onclick: () => actions.openImage(actions.latestImage()),
			},
		]);
	});

	p.section('Output size', () => outputControls(p, studio, render));
	p.section('Background', () => backgroundControls(p, studio));

	p.section('Quality', () => {
		p.segmented({ label: 'Render quality', options: RENDER_QUALITY, ...set('quality') });
		p.toggle({ label: 'Include shadows', ...set('shadows') });
		p.toggle({
			label: 'Ambient occlusion',
			title: 'Subtle darkening in creases and where parts meet.',
			...set('ao'),
		});
		p.slider({
			label: 'Occlusion strength',
			min: 0,
			max: 1,
			step: 0.01,
			visible: () => render().ao,
			...set('aoStrength'),
		});
		p.slider({
			label: 'JPG quality',
			min: 0.5,
			max: 1,
			step: 0.01,
			...set('jpegQuality'),
		});
		p.toggle({
			label: 'Include grid and guides',
			title: 'Off by default. Adds the grid, axes and skeleton to the picture if they are showing.',
			...set('helpers'),
		});
	});

	p.section(
		'Lighting',
		() => {
			p.select({
				label: 'Preset',
				options: () => [
					...LIGHTING_PRESETS.map(({ id, label }) => ({ id, label })),
					...(LIGHTING_PRESETS.some((x) => x.id === studio.lighting.preset)
						? []
						: [{ id: 'null', label: 'Custom' }]),
				],
				get: () => studio.lighting.preset,
				set: (id) => id !== 'null' && studio.applyPreset(id),
			});
			const lighting = (key) => ({
				get: () => studio.lighting[key],
				set: (value) => {
					studio.lighting[key] = value;
					studio.changed();
				},
			});
			p.slider({
				label: 'Exposure',
				min: -5,
				max: 5,
				step: 0.01,
				unit: 'EV',
				limits: [-10, 10],
				...lighting('exposure'),
			});
			p.slider({
				label: 'Env. intensity',
				min: 0,
				max: 3,
				step: 0.01,
				...lighting('envIntensity'),
			});
			p.buttons([
				{
					label: 'Open Lighting Studio',
					icon: 'light',
					onclick: () => studio.setWorkspace('lighting'),
				},
			]);
		},
		{ id: 'render-lighting', open: false },
	);

	p.section('Camera', () => cameraControls(p, studio, { nudge: false }), { open: false });
	p.section('Saved views', () => savedViews(p, studio, actions.run), { open: false });

	// Always in reach, whatever is scrolled into view above.
	const bar = new Panel(h('div', { class: 'panel-actions' }));
	bar.buttons(
		[
			{
				label: 'Render image',
				icon: 'camera',
				kind: 'primary wide',
				title: 'Render at full size and quality',
				enabled: valid,
				onclick: () => actions.render(),
			},
		],
		{ enabled: valid },
	);
	bar.buttons(
		[
			{
				label: 'PNG',
				icon: 'download',
				title: 'Download PNG',
				onclick: () => actions.download('image/png'),
			},
			{
				label: 'JPG',
				icon: 'download',
				title: 'Download JPG',
				onclick: () => actions.download('image/jpeg'),
			},
			{
				label: 'Transparent PNG',
				icon: 'download',
				title: 'Download a PNG without background, whatever the background setting',
				onclick: () => actions.download('image/png', { transparent: true }),
			},
		],
		{ class: 'grow', enabled: valid },
	);
	p.actions = bar;
	const refresh = p.refresh.bind(p);
	p.refresh = () => {
		refresh();
		bar.refresh();
	};
	return p;
}
