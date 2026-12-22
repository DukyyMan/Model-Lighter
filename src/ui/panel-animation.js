import { MOVES } from '../studio/camera-moves.js';
import { EASINGS, PATHS } from '../studio/camera-path.js';
import { checkSize } from '../studio/resolution.js';
import { VIDEO_QUALITY } from '../studio/state.js';
import { VIDEO_FORMATS, supportedFormats, videoBitrate } from '../studio/video.js';
import { formatBytes, h } from './dom.js';
import { backgroundControls, cameraControls, outputControls, savedViews } from './panels-shared.js';
import { Panel } from './panel.js';

export function createAnimationPanel(studio, actions) {
	const p = new Panel();
	const { viewer } = studio;
	const animation = () => studio.state.animation;
	const video = () => studio.state.video;
	const selected = () =>
		studio.selection.size === 1
			? studio.keyframes.find((k) => studio.selection.has(k.id))
			: null;

	p.section('Keyframe', () => {
		p.note(
			() =>
				studio.selection.size > 1
					? `${studio.selection.size} keyframes selected. Drag to move them together.`
					: studio.keyframes.length
						? 'Select a keyframe in the timeline to edit it.'
						: 'No keyframes yet. Frame a view and press K, or start from a camera move below.',
			{ visible: () => !selected() },
		);
		p.group({ visible: () => Boolean(selected()) }, () => {
			const field = (key) => ({
				get: () => selected()?.[key] ?? 0,
				set: (value) => studio.updateKeyframe(selected().id, { [key]: value }),
			});
			p.number({
				label: 'Time',
				unit: 's',
				step: 0.01,
				min: 0,
				get: () => selected()?.time ?? 0,
				set: (time) => {
					studio.moveKeyframe(selected().id, time);
					studio.player.seek(selected().time);
				},
			});
			p.select({
				label: 'Easing to next',
				options: EASINGS,
				...field('easing'),
			});
			p.select({
				label: 'Path to next',
				title: 'Automatic orbits when the look-at point holds still, and pans when the camera does.',
				options: PATHS,
				...field('path'),
			});
			p.vector({ label: 'Position', step: 0.001, ...field('position') });
			p.vector({ label: 'Look at', step: 0.001, ...field('target') });
			p.slider({
				label: 'Field of view',
				min: 10,
				max: 110,
				step: 0.5,
				limits: [1, 150],
				unit: '°',
				...field('fov'),
			});
			p.slider({
				label: 'Roll',
				min: -180,
				max: 180,
				step: 0.5,
				unit: '°',
				...field('roll'),
			});
			p.buttons([
				{
					label: 'Set to current view',
					icon: 'camera',
					title: 'Replace this keyframe’s camera with what the viewport shows',
					onclick: () => studio.updateKeyframe(selected().id, viewer.getPose()),
				},
				{ label: 'Delete', icon: 'trash', onclick: () => studio.deleteSelection() },
			]);
		});
		p.buttons(
			[
				{
					label: 'Apply this easing to all',
					onclick: () => {
						const { easing } = selected();
						studio.setKeyframes(studio.keyframes.map((k) => ({ ...k, easing })));
					},
				},
			],
			{ visible: () => Boolean(selected()) && studio.keyframes.length > 1 },
		);
	});

	const form = { move: 'orbit', amount: MOVES[0].amount.value, duration: 6, append: false };
	const move = () => MOVES.find((m) => m.id === form.move);
	p.section('Camera moves', () => {
		p.select({
			label: 'Move',
			options: MOVES,
			get: () => form.move,
			set: (id) => {
				form.move = id;
				form.amount = move().amount.value;
				p.refresh();
			},
		});
		p.note(() => move().hint);
		MOVES.forEach((m) =>
			p.slider({
				...m.amount,
				visible: () => form.move === m.id,
				get: () => (form.move === m.id ? form.amount : m.amount.value),
				set: (value) => (form.amount = value),
			}),
		);
		p.slider({
			label: 'Lasts',
			min: 0.5,
			max: 30,
			step: 0.5,
			limits: [0.1, 600],
			unit: 's',
			get: () => form.duration,
			set: (value) => (form.duration = value),
		});
		p.buttons([
			{
				label: 'Replace timeline',
				icon: 'film',
				kind: 'accent',
				title: 'Start over with this move from the current view',
				onclick: () => studio.addMove(form.move, { ...form, append: false }),
			},
			{
				label: 'Add at playhead',
				icon: 'plus',
				title: 'Insert this move at the current time, starting from the current view',
				onclick: () => studio.addMove(form.move, { ...form, append: true }),
			},
		]);
	});

	p.section('Camera', () => cameraControls(p, studio), { id: 'animation-camera', open: false });
	p.section('Saved views', () => savedViews(p, studio, actions.run), { open: false });

	p.section(
		'Look-at target',
		() => {
			p.note(() =>
				animation().lookAt.point
					? 'The camera keeps facing the chosen point, even if the model moves.'
					: 'Choose a point on the model for the camera to follow during the whole shot.',
			);
			p.toggle({
				label: 'Follow the point',
				enabled: () => Boolean(animation().lookAt.point),
				get: () => animation().lookAt.enabled,
				set: (value) => {
					animation().lookAt.enabled = value;
					studio.player.applyPose();
					studio.changed();
				},
			});
			p.buttons([
				{
					label: 'Choose point',
					icon: 'target',
					onclick: () =>
						actions.pickPoint((point) => {
							animation().lookAt = { enabled: true, point };
							studio.player.applyPose();
							studio.changed();
						}),
				},
				{
					label: 'Clear',
					enabled: () => Boolean(animation().lookAt.point),
					onclick: () => {
						animation().lookAt = { enabled: false, point: null };
						studio.player.applyPose();
						studio.changed();
					},
				},
			]);
		},
		{ open: false },
	);

	p.section(
		'Animation settings',
		() => {
			p.toggle({
				label: 'Link model animation',
				title: 'Plays the model’s own animation in step with the timeline.',
				visible: () => viewer.clips.length > 0,
				get: () => animation().syncModel,
				set: (value) => {
					animation().syncModel = value;
					studio.player.applyPose();
					studio.changed();
				},
			});
			p.toggle({
				label: 'Loop playback',
				get: () => animation().loop,
				set: (value) => {
					animation().loop = value;
					studio.changed();
				},
			});
			p.toggle({
				label: 'Show camera path',
				title: 'Draws the path in the viewport while paused. Never in exports.',
				get: () => animation().showPath,
				set: (value) => {
					animation().showPath = value;
					studio.changed();
				},
			});
		},
		{ open: false },
	);

	let formats = VIDEO_FORMATS.filter((f) => f.id === 'png-sequence');
	let formatsKey = '';
	const bitrate = () =>
		videoBitrate({
			...studio.videoSize,
			fps: animation().fps,
			bits: VIDEO_QUALITY.find((q) => q.id === video().quality).bits,
		});
	/** Asks the browser which formats it can encode at this size. */
	const updateFormats = async () => {
		const size = studio.videoSize;
		const alpha = studio.state.background.mode === 'transparent';
		const key = JSON.stringify([size, alpha, bitrate()]);
		if (key === formatsKey || checkSize(size, { video: true })) return;
		formatsKey = key;
		const list = await supportedFormats({ ...size, bitrate: bitrate(), alpha });
		if (key !== formatsKey) return;
		formats = list;
		p.refresh();
	};
	const formatReady = () => formats.some((f) => f.id === video().format);

	p.section('Export video', () => {
		outputControls(p, studio, video, { video: true });
		p.select({
			label: 'Frame rate',
			options: [24, 25, 30, 50, 60].map((fps) => ({ id: fps, label: `${fps} fps` })),
			get: () => animation().fps,
			set: (fps) => studio.setFps(Number(fps)),
		});
		p.number({
			label: 'Duration',
			unit: 's',
			min: 0.1,
			max: 600,
			step: 0.01,
			get: () => animation().duration,
			set: (value) => studio.setDuration(value),
		});
		p.segmented({
			label: 'Quality',
			options: VIDEO_QUALITY,
			get: () => video().quality,
			set: (id) => {
				video().quality = id;
				studio.changed();
			},
		});
		p.select({
			label: 'Format',
			options: () => [
				...formats,
				...(formatReady()
					? []
					: [
							{
								id: video().format,
								label: `${VIDEO_FORMATS.find((f) => f.id === video().format)?.label || 'Format'} (unavailable)`,
							},
						]),
			],
			get: () => video().format,
			set: (id) => {
				video().format = id;
				studio.changed();
			},
		});
		p.note(
			() =>
				studio.state.background.mode === 'transparent' &&
				!VIDEO_FORMATS.find((f) => f.id === video().format)?.alpha
					? 'This format cannot store transparency. Choose another format or background.'
					: 'This browser cannot encode this format at this size. Choose another format or size.',
			{ kind: 'error', visible: () => !formatReady() && Boolean(formatsKey) },
		);
		p.note(
			'This browser can only record in real time, so frame timing may vary slightly. PNG frames are exact.',
			{ visible: () => video().format === 'webm-recorder' && formatReady() },
		);
		p.note(() => {
			const { duration, fps } = animation();
			const total = Math.round(duration * fps);
			const size =
				video().format === 'png-sequence'
					? ''
					: `, up to about ${formatBytes((bitrate() * duration) / 8)}`;
			return `${total} frames${size}. Uses the shadow, ambient occlusion and lighting settings you see now.`;
		});
	});
	p.section('Background', () => backgroundControls(p, studio), {
		open: false,
		id: 'animation-background',
	});

	const bar = new Panel(h('div', { class: 'panel-actions' }));
	bar.buttons(
		[
			{
				label: 'Export video',
				icon: 'film',
				kind: 'primary wide',
				onclick: () => actions.exportVideo(),
			},
		],
		{ enabled: () => formatReady() && !checkSize(studio.videoSize, { video: true }) },
	);
	p.actions = bar;
	const refresh = p.refresh.bind(p);
	p.refresh = () => {
		refresh();
		bar.refresh();
		updateFormats();
	};
	return p;
}
