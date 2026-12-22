import { PROJECT_VERSION } from './state.js';
import { ZipWriter, readZip } from './zip.js';

export const PROJECT_EXTENSION = '.mlight';
const DATABASE = 'model-lighter';
const STORE = 'projects';

/**
 * A project file is a ZIP archive of project.json plus the original model files,
 * byte for byte, so it opens anywhere and never depends on the original paths.
 *
 * @param {Object} project { name, savedAt, thumbnail, state, model }
 *   where model is { rootPath, rootName, files: [{ path, blob }] } or { url }
 */
export async function packProject(project) {
	const zip = new ZipWriter();
	const { files = [], ...model } = project.model;
	const manifest = {
		app: 'Model Lighter',
		version: PROJECT_VERSION,
		...project,
		model: { ...model, files: files.map(({ path }, i) => ({ path, entry: `model/${i}` })) },
	};
	await zip.add('project.json', new TextEncoder().encode(JSON.stringify(manifest, null, '\t')));
	for (const [i, { blob }] of files.entries()) await zip.add(`model/${i}`, blob);
	return zip.finish('application/zip');
}

export async function unpackProject(blob) {
	const entries = await readZip(blob);
	const json = entries.get('project.json');
	if (!json) throw new Error('This file is not a Model Lighter project.');
	let manifest;
	try {
		manifest = JSON.parse(await json.text());
	} catch {
		throw new Error('The project file is damaged: its settings cannot be read.');
	}
	if (manifest.app !== 'Model Lighter' || !manifest.model) {
		throw new Error('This file is not a Model Lighter project.');
	}
	if (manifest.version > PROJECT_VERSION) {
		throw new Error('This project was made with a newer version of Model Lighter.');
	}
	const files = (manifest.model.files || []).map(({ path, entry }) => {
		const file = entries.get(entry);
		if (!file) throw new Error(`The project file is missing “${path}”.`);
		return { path: String(path), blob: file };
	});
	return { ...manifest, model: { ...manifest.model, files } };
}

/******************************************************************************
 * Browser storage
 */

const request = (req) =>
	new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});

async function transact(mode, run) {
	const open = indexedDB.open(DATABASE, 1);
	open.onupgradeneeded = () => {
		// Summaries are separate, so listing projects does not load every model.
		open.result.createObjectStore(STORE, { keyPath: 'id' });
		open.result.createObjectStore('summaries', { keyPath: 'id' });
	};
	const db = await request(open);
	try {
		const transaction = db.transaction([STORE, 'summaries'], mode);
		const finished = new Promise((resolve, reject) => {
			transaction.oncomplete = resolve;
			transaction.onabort = transaction.onerror = () => reject(transaction.error);
		});
		const result = await run(
			transaction.objectStore(STORE),
			transaction.objectStore('summaries'),
		);
		await finished;
		return result;
	} finally {
		db.close();
	}
}

export async function storeProject(id, project) {
	const data = await packProject(project);
	const { name, savedAt, thumbnail } = project;
	// An ArrayBuffer rather than a Blob: Safari has lost stored Blobs.
	const buffer = await data.arrayBuffer();
	try {
		await transact('readwrite', (projects, summaries) => {
			projects.put({ id, buffer });
			summaries.put({ id, name, savedAt, thumbnail, size: data.size });
		});
	} catch (error) {
		if (error?.name === 'QuotaExceededError') {
			throw new Error(
				'There is not enough browser storage for this project. Download it as a file instead.',
			);
		}
		throw error;
	}
}

export async function listProjects() {
	const list = await transact('readonly', (_, summaries) => request(summaries.getAll()));
	return list.sort((a, b) => b.savedAt - a.savedAt);
}

export async function fetchProject(id) {
	const record = await transact('readonly', (projects) => request(projects.get(id)));
	if (!record) throw new Error('That project is no longer in this browser.');
	return new Blob([record.buffer]);
}

export function deleteProject(id) {
	return transact('readwrite', (projects, summaries) => {
		projects.delete(id);
		summaries.delete(id);
	});
}
