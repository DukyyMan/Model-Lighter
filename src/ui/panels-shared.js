import { BACKGROUND_MODES, MAX_STOPS } from '../studio/backdrop.js';
import { ANGLES, SHOTS } from '../studio/camera-control.js';
import { toOrbit } from '../studio/camera-path.js';
import { ASPECTS, RESOLUTIONS, checkSize, resolveSize } from '../studio/resolution.js';
import { button, h, icon } from './dom.js';

const DEG = Math.PI / 180;

export function backgroundControls(p, studio) {
	const bg = () => studio.state.background;
	const { viewer } = studio;
	const changed = () => studio.changed();
	p.segmented({
		label: 'Background',
		hideLabel: true,
		options: BACKGROUND_MODES,
		get: () => bg().mode,
		set: (mode) => {
			bg().mode = mode;
			changed();
		},
	});
	p.group({ visible: () => bg().mode === 'original' }, () => {
		p.toggle({
			label: 'Show environment',
			title: 'Shows the environment that lights the model as the background.',
			get: () => viewer.state.background,
			set: (value) => {
				viewer.state.background = value;
				changed();
			},
		});
		p.color({
			label: 'Backdrop color',
			enabled: () => !viewer.state.background,
			get: () => viewer.state.bgColor,
			set: (value) => {
				viewer.state.bgColor = value;
				changed();
			},
		});
	});
	p.group({ visible: () => bg().mode === 'solid' }, () => {
		p.color({
			label: 'Color',
			get: () => bg().color,
			set: (value) => {
				bg().color = value;
				changed();
			},
		});
	});
	p.group({ visible: () => bg().mode === 'gradient' }, () => {
		const gradient = () => bg().gradient;
		p.segmented({
			label: 'Shape',
			options: [
				{ id: 'linear', label: 'Linear' },
				{ id: 'radial', label: 'Radial' },
			],
			get: () => gradient().type,
			set: (type) => {
				gradient().type = type;
				changed();
			},
		});
		p.slider({
			label: 'Direction',
			title: '0° runs upward, 90° to the right, 180° downward.',
			min: 0,
			max: 360,
			step: 1,
			unit: '°',
			visible: () => gradient().type === 'linear',
			get: () => gradient().angle,
			set: (angle) => {
				gradient().angle = angle;
				changed();
			},
		});
		const list = h('div', { class: 'stops' });
		let shown = 0;
		const build = () => {
			shown = gradient().stops.length;
			list.replaceChildren(
				...gradient().stops.map((_, i) => {
					const color = h('input', { type: 'color', 'aria-label': `Color ${i + 1}` });
					const position = h('input', {
						type: 'range',
						min: 0,
						max: 100,
						step: 1,
						'aria-label': `Position of color ${i + 1}`,
					});
					color.addEventListener('input', () => {
						gradient().stops[i].color = color.value;
						changed();
					});
					position.addEventListener('input', () => {
						gradient().stops[i].position = position.valueAsNumber / 100;
						changed();
					});
					return h(
						'div',
						{ class: 'stop' },
						color,
						position,
						button('Remove color', {
							icon: 'close',
							iconOnly: true,
							onclick: () => {
								if (gradient().stops.length <= 2) return;
								gradient().stops.splice(i, 1);
								changed();
							},
						}),
					);
				}),
			);
		};
		p.custom(list, () => {
			if (shown !== gradient().stops.length) build();
			gradient().stops.forEach((stop, i) => {
				const [color, position, remove] = list.children[i].children;
				color.value = stop.color;
				position.value = stop.position * 100;
				position.style.setProperty('--fill', `${stop.position * 100}%`);
				remove.disabled = gradient().stops.length <= 2;
			});
		});
		p.buttons([
			{
				label: 'Add color',
				icon: 'plus',
				enabled: () => gradient().stops.length < MAX_STOPS,
				onclick: () => {
					const { stops } = gradient();
					if (stops.length >= MAX_STOPS) return;
					stops.push({ color: '#8a93a0', position: 0.5 });
					stops.sort((a, b) => a.position - b.position);
					changed();
				},
			},
			{
				label: 'Reverse',
				icon: 'loop',
				onclick: () => {
					gradient().stops = gradient()
						.stops.map((s) => ({ ...s, position: 1 - s.position }))
						.reverse();
					changed();
				},
			},
		]);
	});
	p.note(
		'The checkerboard is only shown here. Exports have a real alpha channel, including shadows.',
		{ visible: () => bg().mode === 'transparent' },
	);
}

export function outputControls(p, studio, get, { video = false } = {}) {
	const set = (key, value) => {
		get()[key] = value;
		studio.changed();
	};
	const custom = () => get().resolution === 'custom';
	p.segmented({
		label: 'Resolution',
		options: RESOLUTIONS,
		get: () => get().resolution,
		set: (id) => {
			// Start a custom size from the size that was selected.
			if (id === 'custom') Object.assign(get(), resolveSize(get()));
			set('resolution', id);
		},
	});
	p.segmented({
		label: 'Aspect ratio',
		visible: () => !custom(),
		options: ASPECTS,
		get: () => get().aspect,
		set: (id) => set('aspect', id),
	});
	p.group({ class: 'pair', visible: () => !custom() && get().aspect === 'custom' }, () => {
		p.number({
			label: 'Width ratio',
			min: 0.01,
			step: 0.01,
			get: () => get().aspectW,
			set: (v) => set('aspectW', v),
		});
		p.number({
			label: 'Height ratio',
			min: 0.01,
			step: 0.01,
			get: () => get().aspectH,
			set: (v) => set('aspectH', v),
		});
	});
	p.group({ class: 'pair', visible: custom }, () => {
		p.number({
			label: 'Width',
			min: 16,
			step: 1,
			unit: 'px',
			get: () => get().width,
			set: (v) => set('width', video ? Math.round(v / 2) * 2 : Math.round(v)),
		});
		p.number({
			label: 'Height',
			min: 16,
			step: 1,
			unit: 'px',
			get: () => get().height,
			set: (v) => set('height', video ? Math.round(v / 2) * 2 : Math.round(v)),
		});
	});
	p.note(
		() => {
			const { width, height } = resolveSize(get());
			return `Output: ${width} × ${height} px (${((width * height) / 1e6).toFixed(1)} MP)`;
		},
		{ visible: () => !checkSize(resolveSize(get()), { video }) },
	);
	p.note(() => checkSize(resolveSize(get()), { video }) || '', {
		kind: 'error',
		visible: () => Boolean(checkSize(resolveSize(get()), { video })),
	});
}

export function cameraControls(p, studio, { nudge = true } = {}) {
	const { viewer, camera } = studio;
	const orbit = () => toOrbit(viewer.getPose());
	const embedded = () => viewer.activeCamera !== viewer.defaultCamera;
	const act = (run) => () => {
		studio.player.pause();
		run();
	};
	p.note('A camera from the file is active. Switch to the free camera to move it.', {
		visible: embedded,
	});
	p.group({ enabled: () => !embedded() }, () => {
		p.slider({
			label: 'Field of view',
			title: 'Lower values look like a telephoto lens, higher values like a wide angle.',
			min: 10,
			max: 110,
			step: 0.5,
			limits: [1, 150],
			unit: '°',
			get: () => viewer.defaultCamera.fov,
			set: (fov) => viewer.setPose({ ...viewer.getPose(), fov }),
		});
		p.slider({
			label: 'Distance',
			title: 'Distance from the look-at point.',
			min: 0,
			max: 100,
			step: 0.1,
			limits: [0, 200],
			unit: '%',
			// Perceptually even: 50% is one model size away, 0% almost touching.
			get: () => 50 + 25 * Math.log2(orbit().radius / (viewer.radius * 2)),
			set: (v) => camera.orbitTo({ radius: viewer.radius * 2 * 2 ** ((v - 50) / 25) }),
		});
		p.slider({
			label: 'Orbit',
			title: 'Horizontal angle around the look-at point. 0° is the front.',
			min: -180,
			max: 180,
			step: 0.5,
			unit: '°',
			get: () => (orbit().azimuth || 0) / DEG,
			set: (azimuth) => camera.orbitTo({ azimuth }),
		});
		p.slider({
			label: 'Elevation',
			title: 'Vertical angle around the look-at point.',
			min: -89,
			max: 89,
			step: 0.5,
			unit: '°',
			get: () => orbit().elevation / DEG,
			set: (elevation) => camera.orbitTo({ elevation }),
		});
		p.slider({
			label: 'Roll',
			title: 'Tips the horizon.',
			min: -180,
			max: 180,
			step: 0.5,
			unit: '°',
			get: () => viewer.roll,
			set: (roll) => viewer.setPose({ ...viewer.getPose(), roll }),
		});
		p.vector({
			label: 'Position',
			step: 0.001,
			get: () => viewer.getPose().position,
			set: (position) => viewer.setPose({ ...viewer.getPose(), position }),
		});
		p.vector({
			label: 'Look at',
			title: 'The point the camera faces and orbits around. The model is centered on 0, 0, 0.',
			step: 0.001,
			get: () => viewer.getPose().target,
			set: (target) => viewer.setPose({ ...viewer.getPose(), target }),
		});
		if (nudge) {
			const step = () => viewer.radius * 0.1;
			const pad = (label, name, run) =>
				button(label, { icon: name, iconOnly: true, onclick: act(run) });
			p.custom(
				h(
					'div',
					{ class: 'nudges' },
					h(
						'div',
						{ class: 'nudge' },
						h('span', { class: 'nudge-title' }, 'Move'),
						pad('Move left (A)', 'left', () => camera.move(-step(), 0, 0)),
						pad('Move right (D)', 'right', () => camera.move(step(), 0, 0)),
						pad('Move up (E)', 'up', () => camera.move(0, step(), 0)),
						pad('Move down (Q)', 'down', () => camera.move(0, -step(), 0)),
						pad('Move forward (W)', 'plus', () => camera.move(0, 0, step())),
						pad('Move backward (S)', 'minus', () => camera.move(0, 0, -step())),
					),
					h(
						'div',
						{ class: 'nudge' },
						h('span', { class: 'nudge-title' }, 'Turn'),
						pad('Turn left', 'left', () => camera.turn(5, 0)),
						pad('Turn right', 'right', () => camera.turn(-5, 0)),
						pad('Turn up', 'up', () => camera.turn(0, 5)),
						pad('Turn down', 'down', () => camera.turn(0, -5)),
					),
				),
			);
		}
		p.buttons(
			SHOTS.map((s) => ({
				label: s.label,
				title: `${s.label} shot of the current look-at point`,
				onclick: act(() => camera.shot(s.fill)),
			})),
			{ class: 'even' },
		);
		p.buttons(
			ANGLES.map((a) => ({
				label: a.label,
				title: `Frame the whole model: ${a.label.toLowerCase()} view`,
				onclick: act(() => camera.frameModel(1, a)),
			})),
			{ class: 'even' },
		);
	});
	p.buttons([
		{
			label: 'Focus on model',
			icon: 'frame',
			title: 'Center the model and fit it in the frame (F)',
			onclick: act(() => camera.frameModel()),
		},
		{
			label: 'Reset camera',
			icon: 'reset',
			title: 'Back to the starting view',
			onclick: act(() => {
				viewer.setCamera();
				viewer.setPose(viewer.homePose);
				studio.emit('change');
			}),
		},
	]);
}

export function savedViews(p, studio, run) {
	const list = h('div', { class: 'views' });
	let shown = '';
	p.buttons([
		{
			label: 'Save current view',
			icon: 'plus',
			title: 'Remember this camera position',
			onclick: () => run(() => studio.addView()),
		},
	]);
	p.custom(list, () => {
		const { views } = studio.state;
		const key = JSON.stringify(views.map((v) => [v.id, v.name]));
		if (key === shown) return;
		shown = key;
		list.replaceChildren(
			...views.map((view) => {
				const name = h('input', {
					type: 'text',
					value: view.name,
					maxlength: 80,
					'aria-label': 'View name',
				});
				name.addEventListener('change', () => {
					view.name = name.value.trim() || view.name;
					studio.emit('change');
				});
				return h(
					'div',
					{ class: 'view' },
					h(
						'button',
						{
							type: 'button',
							class: 'view-image',
							title: `Go to ${view.name}`,
							'aria-label': `Go to ${view.name}`,
							onclick: () => {
								studio.player.pause();
								studio.viewer.setCamera();
								studio.viewer.setPose(view.pose);
								studio.emit('change');
							},
						},
						view.image ? h('img', { src: view.image, alt: '' }) : icon('camera'),
					),
					name,
					button('Delete view', {
						icon: 'trash',
						iconOnly: true,
						onclick: () => {
							studio.state.views = studio.state.views.filter((v) => v !== view);
							studio.emit('change');
						},
					}),
				);
			}),
		);
	});
}
