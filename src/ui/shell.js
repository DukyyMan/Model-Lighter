import { createActions } from './actions.js';
import { button, h, icon } from './dom.js';
import { openDialog } from './dialogs.js';
import { createAnimationPanel } from './panel-animation.js';
import { createLightingPanel } from './panel-lighting.js';
import { createRenderPanel } from './panel-render.js';
import { createViewerPanel } from './panel-viewer.js';
import { Timeline } from './timeline.js';
import { ViewportTools } from './viewport-tools.js';

const TABS = [
	{ id: 'viewer', label: 'Model Viewer', short: 'View', icon: 'cube' },
	{ id: 'lighting', label: 'Lighting Studio', short: 'Light', icon: 'light' },
	{ id: 'render', label: 'Render Studio', short: 'Render', icon: 'camera' },
	{ id: 'animation', label: 'Animation Studio', short: 'Animate', icon: 'film' },
];

const SHORTCUTS = [
	['Drag', 'Orbit, or look around in look mode'],
	['Right-drag', 'Pan'],
	['Wheel', 'Move closer or further'],
	['W A S D', 'Move forward, left, backward, right (click the viewport first)'],
	['Q E', 'Move down, up'],
	['F', 'Focus on the model'],
	['1 – 4', 'Switch workspace'],
	['Space', 'Play or pause'],
	['K', 'Add a keyframe'],
	['← →', 'Previous or next frame'],
	['Home End', 'Start or end of the timeline'],
	['Delete', 'Delete selected keyframes'],
	['Ctrl D', 'Duplicate selected keyframes'],
	['Shift-click', 'Select several keyframes'],
	['Ctrl-wheel', 'Zoom the timeline'],
	['Ctrl S', 'Save the project in this browser'],
];

/** Builds the workspaces around the viewport and connects them to the studio. */
export class Shell {
	constructor(studio, app) {
		this.studio = studio;
		this.stage = document.querySelector('.stage');
		this.sidebar = document.querySelector('.sidebar');
		this.dock = document.querySelector('.dock');
		this.actions = createActions(studio, app);
		this.tools = new ViewportTools(studio, this.stage);
		this.actions.pickPoint = (onPick) => this.tools.pick(onPick);
		this.timeline = new Timeline(studio);
		this.dock.append(this.timeline.el);

		this.panels = {
			viewer: createViewerPanel(studio),
			lighting: createLightingPanel(studio),
			render: createRenderPanel(studio, this.actions),
			animation: createAnimationPanel(studio, this.actions),
		};

		this.tabs = TABS.map((tab) =>
			h(
				'button',
				{
					type: 'button',
					role: 'tab',
					class: 'tab',
					id: `tab-${tab.id}`,
					'aria-controls': 'sidebar',
					'aria-label': tab.label,
					title: tab.label,
					dataset: { workspace: tab.id },
					onclick: () => studio.setWorkspace(tab.id),
				},
				icon(tab.icon),
				h('span', { class: 'tab-long' }, tab.label),
				h('span', { class: 'tab-short' }, tab.short),
			),
		);
		document.querySelector('.tabs').append(...this.tabs);

		this.title = h('span', { class: 'project-title' });
		document.querySelector('.header-actions').append(
			this.title,
			button('Open model', {
				icon: 'upload',
				title: 'Open a glTF or GLB file. You can also drop files anywhere.',
				onclick: () => app.browse(),
			}),
			button('Projects', {
				icon: 'folder',
				title: 'Save, open and download projects',
				onclick: () => this.actions.openProjects(),
			}),
			button('Shortcuts', { icon: 'help', iconOnly: true, onclick: showShortcuts }),
			button('Hide or show the settings panel', {
				icon: 'panel',
				iconOnly: true,
				onclick: () => document.body.classList.toggle('panel-hidden'),
			}),
		);

		studio.on('workspace', () => this.showWorkspace());
		studio.on('change', () => this.refresh());
		studio.on('keyframes', () => this.refresh());
		studio.on('model', () => {
			document.body.classList.toggle('has-model', studio.hasModel);
			this.actions.clearImage();
			this.showWorkspace();
		});

		// Camera readouts follow the mouse, at a rate that costs nothing.
		let last = '';
		let checked = 0;
		studio.on('frame', () => {
			const now = performance.now();
			if (now - checked < 120) return;
			checked = now;
			const key = JSON.stringify(studio.viewer.getPose());
			if (key === last) return;
			last = key;
			this.panel.refresh();
		});

		window.addEventListener('keydown', (event) => this.onKeyDown(event));
		this.showWorkspace();
	}

	get panel() {
		return this.panels[this.studio.workspace];
	}

	refresh() {
		this.panel.refresh();
		const { studio } = this;
		this.title.textContent = studio.hasModel ? studio.projectName || studio.modelName : '';
	}

	showWorkspace() {
		const { workspace } = this.studio;
		document.body.dataset.workspace = workspace;
		this.tabs.forEach((tab) => {
			const on = tab.dataset.workspace === workspace;
			tab.setAttribute('aria-selected', String(on));
			tab.tabIndex = on ? 0 : -1;
		});
		this.sidebar.setAttribute('aria-labelledby', `tab-${workspace}`);
		const { panel } = this;
		this.sidebar.replaceChildren(...[panel.el, panel.actions?.el].filter(Boolean));
		this.dock.hidden = workspace !== 'animation';
		this.timeline.dirty = true;
		this.refresh();
	}

	onKeyDown(event) {
		const { studio, actions } = this;
		if (!studio.hasModel || document.querySelector('dialog[open]')) return;
		const command = event.ctrlKey || event.metaKey;
		if (command && event.code === 'KeyS') {
			event.preventDefault();
			actions.saveProject();
			return;
		}
		if (event.key === 'Escape') return this.tools.endPick();
		const { target } = event;
		if (target.matches?.('input, select, textarea') && target.type !== 'checkbox') return;

		const animating = studio.workspace === 'animation';
		if (command) {
			if (animating && event.code === 'KeyD') {
				event.preventDefault();
				studio.duplicateSelection();
			}
			return;
		}
		if (event.altKey) return;

		const { player } = studio;
		const run = {
			Digit1: () => studio.setWorkspace('viewer'),
			Digit2: () => studio.setWorkspace('lighting'),
			Digit3: () => studio.setWorkspace('render'),
			Digit4: () => studio.setWorkspace('animation'),
			KeyF: () => {
				player.pause();
				studio.camera.frameModel();
			},
			...(animating && {
				KeyK: () => studio.addKeyframe(),
				Delete: () => studio.deleteSelection(),
				Backspace: () => studio.deleteSelection(),
				ArrowLeft: () => player.step(event.shiftKey ? -10 : -1),
				ArrowRight: () => player.step(event.shiftKey ? 10 : 1),
				Home: () => (player.pause(), player.seek(0)),
				End: () => (player.pause(), player.seek(player.lastFrameTime)),
				// Space on a focused button should press that button.
				...(!target.matches?.('button, summary, a') && { Space: () => player.toggle() }),
			}),
		}[event.code];
		if (!run) return;
		event.preventDefault();
		run();
	}
}

function showShortcuts() {
	openDialog({
		title: 'Shortcuts',
		className: 'dialog-small',
		content: h(
			'dl',
			{ class: 'shortcuts' },
			SHORTCUTS.flatMap(([keys, action]) => [
				h('dt', {}, h('kbd', {}, keys)),
				h('dd', {}, action),
			]),
		),
	});
}
