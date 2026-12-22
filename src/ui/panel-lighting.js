import { Quaternion, Euler } from 'three';
import {
	ACESFilmicToneMapping,
	AgXToneMapping,
	CineonToneMapping,
	LinearToneMapping,
	NeutralToneMapping,
	NoToneMapping,
	ReinhardToneMapping,
} from 'three';
import { environments } from '../environments.js';
import {
	LIGHTING_PRESETS,
	createLight,
	createPreset,
	directionToAngles,
	lightColor,
	lightDirection,
} from '../studio/lighting-presets.js';
import { MAX_LIGHTS, MAX_SHADOW_LIGHTS } from '../studio/lighting-rig.js';
import { button, h } from './dom.js';
import { LightSphere, paintLitSphere } from './light-sphere.js';
import { toast } from './dialogs.js';
import { Panel } from './panel.js';

export const TONE_MAPPINGS = [
	{ id: LinearToneMapping, label: 'Linear (viewer default)' },
	{ id: ACESFilmicToneMapping, label: 'ACES Filmic' },
	{ id: AgXToneMapping, label: 'AgX' },
	{ id: NeutralToneMapping, label: 'Khronos Neutral' },
	{ id: ReinhardToneMapping, label: 'Reinhard' },
	{ id: CineonToneMapping, label: 'Cineon' },
	{ id: NoToneMapping, label: 'None' },
];

const withoutIds = (lighting) =>
	JSON.stringify({ ...lighting, lights: lighting.lights.map(({ id, ...light }) => light) });

export function presetIsModified(lighting) {
	if (!lighting.preset || !LIGHTING_PRESETS.some((p) => p.id === lighting.preset)) return false;
	return withoutIds(lighting) !== withoutIds(createPreset(lighting.preset));
}

export function createLightingPanel(studio) {
	const p = new Panel();
	const { viewer } = studio;
	const { rig } = viewer;
	const lighting = () => studio.lighting;
	const light = () => rig.selected;
	const changed = () => studio.changed();
	const on = (key) => ({
		get: () => light()?.[key] ?? 0,
		set: (value) => {
			light()[key] = value;
			changed();
		},
	});
	const nested = (group, key) => ({
		get: () => lighting()[group][key],
		set: (value) => {
			lighting()[group][key] = value;
			changed();
		},
	});

	p.note(
		'This model has its own lights, so the studio lights are off. Choosing a preset turns them on.',
		{
			visible: () => !lighting().enabled,
		},
	);

	p.section('Presets', () => {
		const view = new Quaternion().setFromEuler(new Euler(-0.2, 0.35, 0));
		const cards = LIGHTING_PRESETS.map((preset) => {
			const canvas = h('canvas', { width: 80, height: 80, 'aria-hidden': 'true' });
			paintLitSphere(canvas.getContext('2d'), 40, 40, 38, preset.create(), view);
			const card = h(
				'button',
				{
					type: 'button',
					class: 'preset',
					title: preset.hint,
					dataset: { preset: preset.id },
					onclick: () => studio.applyPreset(preset.id),
				},
				canvas,
				h('span', {}, preset.label),
			);
			return card;
		});
		p.custom(h('div', { class: 'presets' }, cards), () => {
			cards.forEach((card) => {
				card.setAttribute(
					'aria-pressed',
					String(card.dataset.preset === lighting().preset),
				);
			});
		});
		p.group({ class: 'inline-note', visible: () => presetIsModified(lighting()) }, () => {
			p.note('Customized.');
			p.button('Restore preset', {
				icon: 'reset',
				onclick: () => studio.applyPreset(lighting().preset),
			});
		});
	});

	p.section('Lights', () => {
		p.toggle({
			label: 'Studio lights',
			title: 'Turns every light below on or off. The environment and lights inside the model stay.',
			get: () => lighting().enabled,
			set: (value) => {
				lighting().enabled = value;
				changed();
			},
		});
		const list = h('div', { class: 'lights', role: 'listbox', 'aria-label': 'Lights' });
		let shown = '';
		p.custom(list, () => {
			const key = JSON.stringify([rig.selectedId, lighting().lights]);
			if (key === shown) return;
			shown = key;
			list.replaceChildren(
				...lighting().lights.map((entry) =>
					h(
						'div',
						{ class: `light ${entry.id === rig.selectedId ? 'is-selected' : ''}` },
						h(
							'button',
							{
								type: 'button',
								class: 'light-name',
								role: 'option',
								'aria-selected': String(entry.id === rig.selectedId),
								onclick: () => {
									rig.select(entry.id);
									studio.emit('change');
								},
							},
							h('span', {
								class: 'swatch',
								style: { background: lightColor(entry) },
							}),
							entry.name,
							h(
								'span',
								{ class: 'muted' },
								entry.type === 'spot' ? 'Spot' : 'Directional',
							),
						),
						button(entry.enabled ? 'Turn off' : 'Turn on', {
							icon: entry.enabled ? 'eye' : 'eyeOff',
							iconOnly: true,
							onclick: () => {
								entry.enabled = !entry.enabled;
								changed();
							},
						}),
						button('Remove light', {
							icon: 'trash',
							iconOnly: true,
							onclick: () => {
								lighting().lights = lighting().lights.filter((l) => l !== entry);
								changed();
							},
						}),
					),
				),
			);
		});
		const addLight = (props) => () => {
			if (lighting().lights.length >= MAX_LIGHTS) {
				toast(`A setup can have up to ${MAX_LIGHTS} lights.`);
				return;
			}
			const created = createLight(props);
			lighting().lights.push(created);
			lighting().enabled = true;
			rig.selectedId = created.id;
			changed();
		};
		p.buttons(
			[
				{
					label: 'Key',
					icon: 'plus',
					title: 'Add a main light',
					onclick: addLight({
						role: 'key',
						castShadow: true,
						azimuth: 40,
						elevation: 42,
					}),
				},
				{
					label: 'Fill',
					icon: 'plus',
					title: 'Add a soft light that opens up shadows',
					onclick: addLight({
						role: 'fill',
						intensity: 0.8,
						azimuth: -50,
						elevation: 15,
					}),
				},
				{
					label: 'Rim',
					icon: 'plus',
					title: 'Add an edge light from behind',
					onclick: addLight({ role: 'rim', intensity: 3, azimuth: 155, elevation: 35 }),
				},
				{
					label: 'Spot',
					icon: 'plus',
					title: 'Add a spotlight',
					onclick: addLight({
						name: 'Spot',
						type: 'spot',
						intensity: 4,
						azimuth: -30,
						elevation: 55,
						angle: 25,
					}),
				},
			],
			{ class: 'even' },
		);
	});

	const sphere = new LightSphere({
		getLighting: lighting,
		getLight: light,
		getView: () => rig.cameraQuaternion,
		onChange: (angles) => {
			Object.assign(light(), angles);
			changed();
		},
	});
	studio.on('frame', () => {
		if (studio.workspace === 'lighting' && sphere.canvas.offsetParent) sphere.update();
	});

	// The direction as typed. Shown until the light turns some other way, because
	// normalizing after each box would change the numbers that come next.
	let typed = null;
	const typedDirection = () => {
		const { id, azimuth, elevation } = light();
		return typed?.id === id && typed.azimuth === azimuth && typed.elevation === elevation
			? typed.vector
			: lightDirection(light());
	};

	p.section(
		'Direction',
		() => {
			p.custom(
				h(
					'div',
					{ class: 'sphere-wrap' },
					sphere.canvas,
					h(
						'p',
						{ class: 'note' },
						'Drag the handle, or drag the light in the viewport.',
					),
				),
				() => sphere.update(),
			);
			p.slider({
				label: 'Horizontal',
				min: -180,
				max: 180,
				step: 1,
				unit: '°',
				title: '0° is in front of the model.',
				...on('azimuth'),
			});
			p.slider({
				label: 'Vertical',
				min: -90,
				max: 90,
				step: 1,
				unit: '°',
				title: '90° is straight above.',
				...on('elevation'),
			});
			p.vector({
				label: 'Direction',
				title: 'Where the light comes from, as a direction. Any length works.',
				step: 0.001,
				visible: () => light()?.type === 'directional',
				get: () => (light() ? typedDirection() : [0, 0, 0]),
				set: (vector) => {
					// 0, 0, 0 points nowhere. The light waits for the next number.
					if (Math.hypot(...vector) > 1e-6)
						Object.assign(light(), directionToAngles(vector));
					const { id, azimuth, elevation } = light();
					typed = { id, azimuth, elevation, vector };
					changed();
				},
			});
			p.vector({
				label: 'Position',
				title: 'Position of the light in scene units. The model is centered on 0, 0, 0.',
				step: 0.001,
				visible: () => light()?.type === 'spot',
				get: () =>
					light()
						? lightDirection(light()).map((v) => v * light().distance * viewer.radius)
						: [0, 0, 0],
				set: (v) => {
					const length = Math.hypot(...v);
					if (length < 1e-6) return;
					Object.assign(light(), directionToAngles(v), {
						distance: Math.max(0.5, Math.min(20, length / viewer.radius)),
					});
					changed();
				},
			});
			p.segmented({
				label: 'Attached to',
				options: [
					{
						id: 'model',
						label: 'Model',
						hint: 'The light stays put while the camera moves.',
					},
					{
						id: 'camera',
						label: 'Camera',
						hint: 'The light moves with the camera, like a headlamp.',
					},
				],
				...on('attach'),
			});
			p.buttons([
				{
					label: 'Reset direction',
					icon: 'reset',
					onclick: () => {
						const { preset, lights } = lighting();
						const index = lights.indexOf(light());
						const original =
							LIGHTING_PRESETS.some((x) => x.id === preset) &&
							createPreset(preset).lights[index];
						const { azimuth, elevation } =
							original && original.name === light().name
								? original
								: { azimuth: 35, elevation: 40 };
						Object.assign(light(), { azimuth, elevation });
						changed();
					},
				},
			]);
		},
		{ visible: () => Boolean(light()) },
	);

	p.section(
		'Selected light',
		() => {
			p.segmented({
				label: 'Type',
				options: [
					{
						id: 'directional',
						label: 'Directional',
						hint: 'Parallel light, like the sun.',
					},
					{
						id: 'spot',
						label: 'Spot',
						hint: 'A cone of light with a position and falloff.',
					},
				],
				...on('type'),
			});
			p.slider({
				label: 'Intensity',
				min: 0,
				max: 12,
				step: 0.05,
				limits: [0, 100],
				...on('intensity'),
			});
			p.toggle({
				label: 'Use temperature',
				title: 'Set the color in kelvin.',
				...on('useTemperature'),
			});
			p.slider({
				label: 'Temperature',
				title: 'Candle 1900 K, tungsten 3200 K, daylight 5600 K, shade 8000 K.',
				min: 1500,
				max: 12000,
				step: 50,
				unit: 'K',
				visible: () => light()?.useTemperature,
				...on('temperature'),
			});
			p.color({
				label: 'Color',
				visible: () => !light()?.useTemperature,
				get: () => light()?.color || '#ffffff',
				set: on('color').set,
			});
			p.group({ visible: () => light()?.type === 'spot' }, () => {
				p.slider({
					label: 'Distance',
					title: 'In model radii. Closer is brighter.',
					min: 1.2,
					max: 10,
					step: 0.05,
					limits: [0.5, 20],
					unit: '×',
					...on('distance'),
				});
				p.slider({
					label: 'Cone angle',
					min: 5,
					max: 75,
					step: 1,
					unit: '°',
					...on('angle'),
				});
				p.slider({ label: 'Edge softness', min: 0, max: 1, step: 0.01, ...on('penumbra') });
			});
			p.note(
				'A directional light is infinitely far away, so it has no distance. Use a spot for that.',
				{
					visible: () => light()?.type === 'directional',
				},
			);
			p.toggle({
				label: 'Cast shadows',
				get: () => light()?.castShadow,
				set: (value) => {
					const others = lighting().lights.filter(
						(l) => l !== light() && l.enabled && l.castShadow,
					);
					if (value && others.length >= MAX_SHADOW_LIGHTS) {
						toast(`Up to ${MAX_SHADOW_LIGHTS} lights can cast shadows at once.`);
						p.refresh();
						return;
					}
					light().castShadow = value;
					changed();
				},
			});
			p.slider({
				label: 'Shadow softness',
				title: 'Apparent size of the light source: from a bare bulb to a large softbox.',
				min: 0,
				max: 1,
				step: 0.01,
				visible: () => light()?.castShadow,
				...on('softness'),
			});
		},
		{ visible: () => Boolean(light()) },
	);

	p.section('Shadows', () => {
		p.toggle({ label: 'Shadows', ...nested('shadows', 'enabled') });
		p.group({ visible: () => lighting().shadows.enabled }, () => {
			p.note('No light is set to cast shadows.', {
				visible: () => !lighting().lights.some((l) => l.enabled && l.castShadow),
			});
			p.slider({
				label: 'Strength',
				min: 0,
				max: 1,
				step: 0.01,
				...nested('shadows', 'strength'),
			});
			p.segmented({
				label: 'Quality',
				options: [
					{ id: 'low', label: 'Low', hint: '1024 px shadow maps' },
					{ id: 'medium', label: 'Medium', hint: '2048 px shadow maps' },
					{ id: 'high', label: 'High', hint: '4096 px shadow maps' },
				],
				...nested('shadows', 'quality'),
			});
			p.toggle({
				label: 'Shadow on floor',
				title: 'An invisible floor that only shows shadows.',
				...nested('shadows', 'floor'),
			});
			p.slider({
				label: 'Floor height',
				min: -0.5,
				max: 0.5,
				step: 0.005,
				visible: () => lighting().shadows.floor,
				title: 'Relative to the bottom of the model, in model heights.',
				...nested('shadows', 'floorOffset'),
			});
		});
	});

	p.section('Ambient and environment', () => {
		p.slider({
			label: 'Ambient',
			title: 'Even light from everywhere, without direction.',
			min: 0,
			max: 4,
			step: 0.01,
			...nested('ambient', 'intensity'),
		});
		p.color({ label: 'Ambient color', ...nested('ambient', 'color') });
		p.select({
			label: 'Environment',
			title: 'Surroundings that light the model and show up in reflections.',
			options: environments.map((e) => ({ id: e.name, label: e.name })),
			get: () => lighting().environment,
			set: (name) => studio.setEnvironment(name),
		});
		const env = (key) => ({
			get: () => lighting()[key],
			set: (value) => {
				lighting()[key] = value;
				changed();
			},
		});
		p.slider({ label: 'Env. intensity', min: 0, max: 3, step: 0.01, ...env('envIntensity') });
		p.slider({
			label: 'Env. rotation',
			min: -180,
			max: 180,
			step: 1,
			unit: '°',
			...env('envRotation'),
		});
	});

	p.section('Exposure', () => {
		p.slider({
			label: 'Exposure',
			min: -5,
			max: 5,
			step: 0.01,
			limits: [-10, 10],
			unit: 'EV',
			get: () => lighting().exposure,
			set: (value) => {
				lighting().exposure = value;
				changed();
			},
		});
		p.select({
			label: 'Tone mapping',
			title: 'How very bright light is fitted into what a screen can show.',
			options: TONE_MAPPINGS,
			get: () => viewer.state.toneMapping,
			set: (value) => {
				viewer.state.toneMapping = Number(value);
				changed();
			},
		});
	});

	p.section('Guides', () => {
		p.toggle({
			label: 'Show lights in viewport',
			title: 'Markers, light directions, and an arrow where each shadow falls. Never in exports.',
			get: () => studio.state.showHelpers,
			set: (value) => {
				studio.state.showHelpers = value;
				changed();
			},
		});
	});
	return p;
}
