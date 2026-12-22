import { CancelledError } from '../studio/async.js';
import {
	PROJECT_EXTENSION,
	deleteProject,
	listProjects,
	packProject,
	storeProject,
} from '../studio/project.js';
import { ProgressDialog, confirmDialog, openDialog, toast } from './dialogs.js';
import { button, formatBytes, formatDuration, h, icon, saveBlob } from './dom.js';

const fileName = (name) => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim() || 'untitled';

/** User-facing operations: progress, error messages, files. */
export function createActions(studio, app) {
	let latest = null; // Most recent picture, preview or final.
	let busy = false;

	/** Runs a task, turning any failure into a message. Only one runs at a time. */
	async function run(task) {
		if (busy) return undefined;
		busy = true;
		try {
			return await task();
		} catch (error) {
			if (error instanceof CancelledError) {
				toast('Cancelled. Nothing was saved.');
			} else {
				console.error(error);
				toast(error.message || String(error), { kind: 'error', time: 12000 });
			}
			return undefined;
		} finally {
			busy = false;
			studio.emit('change');
		}
	}

	async function withProgress(options, task) {
		const controller = new AbortController();
		const dialog = new ProgressDialog({ ...options, controller });
		try {
			return await task(controller.signal, dialog);
		} finally {
			dialog.close();
		}
	}

	async function renderFull({ transparent = false } = {}) {
		const { width, height } = studio.renderSize;
		const result = await withProgress(
			{
				title: 'Rendering image',
				detail: `${width} × ${height} px, ${studio.state.render.quality} quality`,
			},
			(signal, dialog) =>
				studio.renderImage({
					transparent,
					signal,
					onProgress: (fraction) => dialog.update(fraction, 'Rendering'),
				}),
		);
		latest = result;
		return result;
	}

	const actions = {
		run,
		latestImage: () => latest,
		clearImage: () => (latest = null),

		preview: () =>
			run(async () => {
				latest = await studio.renderImage({ preview: true });
			}),

		render: () =>
			run(async () => {
				const result = await renderFull();
				actions.openImage(result);
			}),

		/** Saves the last render if it is up to date, otherwise renders first. */
		download: (type, { transparent = false } = {}) =>
			run(async () => {
				const alpha = transparent || studio.state.background.mode === 'transparent';
				if (type === 'image/jpeg' && alpha) {
					throw new Error(
						'JPG files cannot be transparent. Download a PNG, or choose another background.',
					);
				}
				const result = studio.isRenderCurrent(transparent)
					? studio.lastRender
					: await renderFull({ transparent });
				await save(result, type);
			}),

		openImage(result) {
			if (!result) {
				toast('Render an image first.');
				return;
			}
			const canvas = h('canvas', { width: result.width, height: result.height });
			canvas.getContext('2d').drawImage(result.canvas, 0, 0);
			const frame = h(
				'div',
				{ class: `viewer-image ${result.hasAlpha ? 'is-alpha' : ''}` },
				canvas,
			);
			let actual = false;
			const zoom = button('Actual pixels', {
				icon: 'expand',
				onclick: () => {
					actual = !actual;
					frame.classList.toggle('is-actual', actual);
					zoom.lastChild.textContent = actual ? 'Fit' : 'Actual pixels';
				},
			});
			// Canvas pixels are device pixels, so divide to show them one to one.
			canvas.style.setProperty('--actual', `${result.width / window.devicePixelRatio}px`);
			openDialog({
				title: `${result.width} × ${result.height} px`,
				className: 'dialog-image',
				content: [
					frame,
					h(
						'p',
						{ class: 'note' },
						`Rendered in ${formatDuration(result.seconds)}, ${result.samples * 4} samples per pixel. ${
							result.hasAlpha
								? 'The checkerboard marks transparency and is not part of the file.'
								: ''
						}`,
					),
				],
				actions: [
					zoom,
					h('span', { class: 'spacer' }),
					!result.hasAlpha &&
						button('Download JPG', {
							icon: 'download',
							onclick: () => run(() => save(result, 'image/jpeg')),
						}),
					button('Download PNG', {
						icon: 'download',
						kind: 'primary',
						onclick: () => run(() => save(result, 'image/png')),
					}),
				].filter(Boolean),
			});
		},

		exportVideo: () =>
			run(async () => {
				const { width, height } = studio.videoSize;
				const { fps, duration, keyframes } = studio.state.animation;
				if (
					!keyframes.length &&
					!(await confirmDialog({
						title: 'Export without camera movement?',
						message: studio.viewer.clips.length
							? 'There are no camera keyframes, so only the model’s own animation will move.'
							: 'There are no camera keyframes, so the video will be a still picture.',
						confirm: 'Export anyway',
					}))
				) {
					return;
				}
				const result = await withProgress(
					{
						title: 'Exporting video',
						detail: `${width} × ${height} px, ${fps} fps, ${duration} s. You can switch to another tab, but keep this one open.`,
						preview: true,
					},
					(signal, dialog) =>
						studio.exportVideo({
							signal,
							onProgress: ({ frame, total, remaining, pixels }) => {
								dialog.update(
									frame / total,
									`Frame ${frame} of ${total}`,
									remaining,
								);
								dialog.showPixels(pixels, width, height);
							},
						}),
				);
				const name = `${fileName(studio.modelName)}-${width}x${height}-${fps}fps.${result.extension}`;
				studio.lastVideo = result;
				showVideo(result, name);
			}),

		saveProject: () =>
			run(async () => {
				if (!studio.hasModel) return;
				const name = studio.projectName || studio.modelName;
				const id = studio.projectId || `p${Date.now().toString(36)}`;
				const project = await studio.createProject(name);
				await storeProject(id, project);
				studio.projectId = id;
				studio.projectName = name;
				studio.emit('model');
				toast(`Saved “${name}” in this browser.`, { kind: 'success' });
			}),

		downloadProject: () =>
			run(async () => {
				if (!studio.hasModel) return;
				const name = studio.projectName || studio.modelName;
				const blob = await packProject(await studio.createProject(name));
				saveBlob(blob, `${fileName(name)}${PROJECT_EXTENSION}`);
				toast(`Downloaded “${name}” (${formatBytes(blob.size)}).`, { kind: 'success' });
			}),

		openProjects: () => run(() => showProjects(app, studio, actions)),
	};

	async function save(result, type) {
		const blob = await studio.encodeImage(result, type);
		const suffix = result.hasAlpha ? '-transparent' : '';
		const extension = type === 'image/jpeg' ? 'jpg' : 'png';
		const name = `${fileName(studio.modelName)}-${result.width}x${result.height}${suffix}.${extension}`;
		saveBlob(blob, name);
		toast(`Saved ${name} (${formatBytes(blob.size)}).`, { kind: 'success' });
	}

	return actions;
}

function showVideo(result, name) {
	const url = URL.createObjectURL(result.blob);
	const playable = result.extension !== 'zip';
	openDialog({
		title: playable ? 'Video ready' : 'Frames ready',
		className: 'dialog-image',
		content: [
			playable
				? h('video', { src: url, controls: true, loop: true, autoplay: true, muted: true })
				: h(
						'p',
						{},
						'The archive holds one numbered PNG per frame, ready for a video editor.',
					),
			h(
				'p',
				{ class: 'note' },
				`${result.frames} frames, ${result.width} × ${result.height} px, ${formatBytes(result.blob.size)}, exported in ${formatDuration(result.seconds)}.`,
			),
		],
		actions: [
			button(playable ? 'Download video' : 'Download ZIP', {
				icon: 'download',
				kind: 'primary',
				onclick: () => {
					saveBlob(result.blob, name);
					toast(`Saved ${name}.`, { kind: 'success' });
				},
			}),
		],
		onclose: () => URL.revokeObjectURL(url),
	});
}

async function showProjects(app, studio, actions) {
	const list = h('div', { class: 'projects' });
	const input = h('input', { type: 'file', accept: PROJECT_EXTENSION, hidden: true });
	let dialog = null;
	input.addEventListener('change', () => {
		const [file] = input.files;
		if (!file) return;
		dialog.close();
		app.openProjectFile(file);
	});

	const refresh = async () => {
		const projects = await listProjects();
		list.replaceChildren(
			...(projects.length
				? projects.map((project) =>
						h(
							'div',
							{ class: 'project' },
							h(
								'button',
								{
									type: 'button',
									class: 'project-open',
									onclick: () => {
										dialog.close();
										app.openStoredProject(project.id);
									},
								},
								/^data:image\//.test(project.thumbnail)
									? h('img', { src: project.thumbnail, alt: '' })
									: icon('cube'),
								h(
									'span',
									{},
									h('strong', {}, project.name),
									h(
										'span',
										{ class: 'muted' },
										`${new Date(project.savedAt).toLocaleString()} · ${formatBytes(project.size)}`,
									),
								),
							),
							button(`Delete ${project.name}`, {
								icon: 'trash',
								iconOnly: true,
								onclick: async () => {
									const sure = await confirmDialog({
										title: 'Delete project?',
										message: `“${project.name}” will be removed from this browser. Downloaded copies are not affected.`,
										confirm: 'Delete',
										danger: true,
									});
									if (!sure) return;
									await deleteProject(project.id);
									if (studio.projectId === project.id) studio.projectId = null;
									await refresh();
								},
							}),
						),
					)
				: [h('p', { class: 'muted' }, 'No saved projects in this browser yet.')]),
		);
	};

	const name = h('input', {
		type: 'text',
		value: studio.projectName || (studio.hasModel ? studio.modelName : ''),
		maxlength: 80,
		'aria-label': 'Project name',
	});
	const rename = () => {
		const value = name.value.trim();
		if (value && value !== studio.projectName) {
			studio.projectName = value;
			studio.emit('model');
		}
	};
	const saver =
		studio.hasModel &&
		h(
			'div',
			{ class: 'project-save' },
			h('label', {}, 'Project name', name),
			h(
				'div',
				{ class: 'buttons' },
				button('Save in browser', {
					icon: 'save',
					kind: 'primary',
					onclick: () => {
						rename();
						dialog.close();
						// Lets the dialog's own task end first.
						setTimeout(() => actions.saveProject());
					},
				}),
				button('Save as new', {
					icon: 'copy',
					title: 'Keep the existing project and store this as another one',
					onclick: () => {
						rename();
						studio.projectId = null;
						dialog.close();
						setTimeout(() => actions.saveProject());
					},
				}),
				button('Download file', {
					icon: 'download',
					onclick: () => {
						rename();
						dialog.close();
						setTimeout(() => actions.downloadProject());
					},
				}),
			),
		);

	await refresh();
	dialog = openDialog({
		title: 'Projects',
		className: 'dialog-projects',
		content: [
			saver,
			h('h3', {}, 'Saved in this browser'),
			list,
			h(
				'p',
				{ class: 'note' },
				'Browser storage can be cleared by the browser or by you. Download a project file to keep a permanent copy.',
			),
			input,
		],
		actions: [button('Open project file…', { icon: 'folder', onclick: () => input.click() })],
	});
}
