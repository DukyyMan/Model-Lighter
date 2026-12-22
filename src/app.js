import * as THREE from 'three';
import WebGL from 'three/addons/capabilities/WebGL.js';
import { Viewer } from './viewer.js';
import { SimpleDropzone } from 'simple-dropzone';
import { Validator } from './validator.js';
import { Studio } from './studio/studio.js';
import { PROJECT_EXTENSION, fetchProject, unpackProject } from './studio/project.js';
import { Shell } from './ui/shell.js';
import { toast } from './ui/dialogs.js';
import queryString from 'query-string';

window.THREE = THREE;
window.VIEWER = {};

if (!(window.File && window.FileReader && window.FileList && window.Blob)) {
	console.error('The File APIs are not fully supported in this browser.');
}

class App {
	/**
	 * @param  {Element} el
	 * @param  {Location} location
	 */
	constructor(el, location) {
		const hash = location.hash ? queryString.parse(location.hash) : {};
		this.options = {
			kiosk: Boolean(hash.kiosk),
			model: hash.model || '',
			preset: hash.preset || '',
			cameraPosition: hash.cameraPosition ? hash.cameraPosition.split(',').map(Number) : null,
		};

		this.el = el;
		this.spinnerEl = el.querySelector('.loading');
		this.dropEl = el.querySelector('.dropzone');
		this.inputEl = el.querySelector('#file-input');
		this.hideSpinner();

		if (!WebGL.isWebGL2Available()) {
			this.showUnsupported();
			return;
		}

		this.viewer = new Viewer(el.querySelector('.viewer'), this.options);
		this.viewer.onWarning = (message) => toast(message, { kind: 'error', time: 9000 });
		this.studio = new Studio(this.viewer);
		this.shell = new Shell(this.studio, this);
		this.validator = new Validator(el.querySelector('.stage'));
		this.viewer.renderer.domElement.addEventListener('webglcontextlost', () => {
			toast(
				'The browser lost its connection to the graphics card. If the picture does not return, reload the page.',
				{ kind: 'error', time: 0 },
			);
		});

		this.createDropzone();

		const { options } = this;
		if (options.kiosk) document.body.classList.add('kiosk', 'panel-hidden');
		if (options.model) this.view(options.model, '', new Map());

		el.querySelector('#open-sample').addEventListener('click', () => this.openSample());
		el.querySelector('#open-projects').addEventListener('click', () =>
			this.shell.actions.openProjects(),
		);
	}

	showUnsupported() {
		const message = this.el.querySelector('.welcome');
		message.querySelector('h2').textContent = 'WebGL 2 is not available';
		message.querySelector('p').textContent =
			'Model Lighter draws with your graphics card through WebGL 2. Turn on hardware acceleration in the browser settings, or try a current version of Chrome, Edge, Firefox or Safari.';
		message.querySelector('.welcome-actions').remove();
	}

	/**
	 * Sets up the drag-and-drop controller.
	 */
	createDropzone() {
		const dropCtrl = new SimpleDropzone(this.dropEl, this.inputEl);
		dropCtrl.on('drop', ({ files }) => this.load(files));
		dropCtrl.on('dropstart', () => this.showSpinner());
		dropCtrl.on('droperror', ({ message }) => {
			this.hideSpinner();
			toast(message || 'Those files could not be read.', { kind: 'error' });
		});
		const highlight = (on) => () => document.body.classList.toggle('is-dropping', on);
		this.dropEl.addEventListener('dragover', highlight(true));
		this.dropEl.addEventListener('dragleave', highlight(false));
		this.dropEl.addEventListener('drop', (event) => {
			highlight(false)();
			// Dragged text or links contain no files, and the dropzone stays silent about them.
			if (!event.dataTransfer.types.includes('Files')) this.hideSpinner();
		});
	}

	/** Opens the file picker. */
	browse() {
		this.inputEl.value = ''; // So choosing the same file again still counts.
		this.inputEl.click();
	}

	/**
	 * Loads a fileset provided by user action.
	 * @param  {Map<string, File>} fileMap
	 */
	load(fileMap) {
		let rootFile;
		let rootPath;
		for (const [path, file] of fileMap) {
			if (file.name.toLowerCase().endsWith(PROJECT_EXTENSION))
				return this.openProjectFile(file);
			if (file.name.match(/\.(gltf|glb)$/i)) {
				rootFile = file;
				rootPath = path.slice(0, path.length - file.name.length);
			}
		}

		if (!rootFile) {
			this.hideSpinner();
			this.onError(
				new Error(
					'No .gltf or .glb file found. If the model has several files, choose or drop all of them together.',
				),
			);
			return undefined;
		}

		return this.view(rootFile, rootPath, fileMap);
	}

	/**
	 * Passes a model to the viewer, given file and resources.
	 * @param  {File|string} rootFile
	 * @param  {string} rootPath
	 * @param  {Map<string, File>} fileMap
	 * @return {Promise<boolean>} whether the model loaded
	 */
	async view(rootFile, rootPath, fileMap, rootName = rootFile.name) {
		if (this.viewer.paused) {
			toast('Wait for the current render to finish, or cancel it.');
			this.hideSpinner();
			return false;
		}
		this.showSpinner();
		const fileURL = typeof rootFile === 'string' ? rootFile : URL.createObjectURL(rootFile);
		let gltf = null;
		try {
			gltf = await this.viewer.load(fileURL, rootPath, fileMap);
			this.studio.modelLoaded(
				typeof rootFile === 'string'
					? { url: rootFile }
					: {
							rootPath,
							rootName,
							files: [...fileMap].map(([path, blob]) => ({ path, blob })),
						},
			);
		} catch (error) {
			this.onError(error);
		} finally {
			this.hideSpinner();
		}

		// TODO: GLTFLoader parsing can fail on invalid files. Ideally,
		// we could run the validator either way.
		const validation =
			gltf && !this.options.kiosk
				? this.validator.validate(fileURL, rootPath, fileMap, gltf)
				: Promise.resolve();
		validation.finally(() => {
			if (typeof rootFile === 'object') URL.revokeObjectURL(fileURL);
		});
		return Boolean(gltf);
	}

	async openSample() {
		this.showSpinner();
		try {
			const { createSampleFile } = await import('./studio/sample-scene.js');
			const file = await createSampleFile();
			if (await this.view(file, '', new Map([[file.name, file]]))) {
				this.studio.state.background.mode = 'gradient';
				this.studio.applyPreset('studio');
			}
		} catch (error) {
			this.onError(error);
			this.hideSpinner();
		}
	}

	openProjectFile(file) {
		return this.openProject(async () => ({ blob: file }));
	}

	openStoredProject(id) {
		return this.openProject(async () => ({ blob: await fetchProject(id), id }));
	}

	async openProject(read) {
		this.showSpinner();
		try {
			const { blob, id = null } = await read();
			const project = await unpackProject(blob);
			const { model } = project;
			let loaded;
			if (model.url) {
				loaded = await this.view(String(model.url), '', new Map());
			} else {
				const files = new Map(model.files.map(({ path, blob: data }) => [path, data]));
				const root = files.get(`${model.rootPath}${model.rootName}`);
				if (!root) throw new Error('The project file has no model in it.');
				loaded = await this.view(root, model.rootPath, files, model.rootName);
			}
			if (!loaded) return;
			this.studio.restoreProject(project);
			this.studio.projectId = id;
			this.shell.refresh();
			toast(`Opened “${this.studio.projectName}”.`, { kind: 'success' });
		} catch (error) {
			this.onError(error);
		} finally {
			this.hideSpinner();
		}
	}

	/**
	 * @param  {Error} error
	 */
	onError(error) {
		let message = (error || {}).message || String(error);
		if (message.match(/ProgressEvent/)) {
			message = 'Unable to retrieve this file. Check JS console and browser network tab.';
		} else if (message.match(/Failed to fetch|Failed to load buffer|NetworkError/)) {
			message = `Part of this model could not be loaded. If it has several files, open all of them together. (${message})`;
		} else if (message.match(/Unexpected token|Unexpected end of JSON|not valid JSON/)) {
			message = `Unable to parse file content. Verify that this file is valid. Error: “${message}”`;
		} else if (error && error.target && error.target instanceof Image) {
			message = 'Missing texture: ' + error.target.src.split('/').pop();
		}
		toast(message, { kind: 'error', time: 15000 });
		console.error(error);
	}

	showSpinner() {
		this.spinnerEl.hidden = false;
	}

	hideSpinner() {
		this.spinnerEl.hidden = true;
	}
}

document.addEventListener('DOMContentLoaded', () => {
	const app = new App(document.body, location);

	window.VIEWER.app = app;

	console.info('[Model Lighter] Debugging data exported as `window.VIEWER`.');
});
