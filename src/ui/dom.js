/** Creates an element. Text is always set as text, never parsed as HTML. */
export function h(tag, props = {}, ...children) {
	const el = document.createElement(tag);
	for (const [key, value] of Object.entries(props || {})) {
		if (value === undefined || value === null || value === false) continue;
		if (key === 'class') el.className = value;
		else if (key === 'dataset') Object.assign(el.dataset, value);
		else if (key === 'style') Object.assign(el.style, value);
		else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
		else if (key in el && typeof value !== 'string') el[key] = value;
		else el.setAttribute(key, value === true ? '' : value);
	}
	el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
	return el;
}

const PATHS = {
	cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
	light: 'M12 3v2M5 6l1.5 1.5M19 6l-1.5 1.5M3 13h2M19 13h2M8.5 15.5a5 5 0 1 1 7 0c-.7.6-1 1.300-1 2.500h-5c0-1.200-.3-1.900-1-2.500zM10 21h4',
	camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7z',
	film: 'M3 6h12v12H3zM15 10l6-3v10l-6-3z',
	folder: 'M3 6h6l2 2h10v11H3z',
	save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
	upload: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
	download: 'M12 4v12M7 11l5 5 5-5M4 16v4h16v-4',
	play: 'M7 4l13 8-13 8z',
	pause: 'M8 5v14M16 5v14',
	stop: 'M6 6h12v12H6z',
	start: 'M6 5v14M19 5L9 12l10 7z',
	end: 'M18 5v14M5 5l10 7-10 7z',
	back: 'M15 6l-6 6 6 6',
	forward: 'M9 6l6 6-6 6',
	loop: 'M4 11a6 6 0 0 1 6-6h9M16 2l3 3-3 3M20 13a6 6 0 0 1-6 6H5M8 22l-3-3 3-3',
	key: 'M12 3l7 9-7 9-7-9z',
	plus: 'M12 5v14M5 12h14',
	minus: 'M5 12h14',
	trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
	copy: 'M8 8h12v12H8zM4 16V4h12',
	reset: 'M4 5v5h5M4.500 10a8 8 0 1 1-.5 4',
	target: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM12 2v5M12 17v5M2 12h5M17 12h5',
	frame: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
	orbit: 'M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM21 12c0 2.500-4 4.500-9 4.500S3 14.500 3 12s4-4.500 9-4.500M18 5l-3 2.500L18 10',
	look: 'M2 12s3.500-6 10-6 10 6 10 6-3.500 6-10 6S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
	eye: 'M2 12s3.500-6 10-6 10 6 10 6-3.500 6-10 6S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
	eyeOff: 'M4 4l16 16M9.500 6.300A11 11 0 0 1 12 6c6.500 0 10 6 10 6a17 17 0 0 1-3 3.500M6 7.800A17 17 0 0 0 2 12s3.500 6 10 6a10 10 0 0 0 4-.8',
	helpers: 'M12 12L4 20M4 20v-6M4 20h6M17 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
	panel: 'M3 5h18v14H3zM15 5v14',
	close: 'M6 6l12 12M18 6L6 18',
	check: 'M5 13l4 4L19 7',
	expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
	up: 'M12 19V5M6 11l6-6 6 6',
	down: 'M12 5v14M6 13l6 6 6-6',
	left: 'M19 12H5M11 6l-6 6 6 6',
	right: 'M5 12h14M13 6l6 6-6 6',
	help: 'M9 9a3 3 0 1 1 4.500 2.600c-1 .6-1.500 1.100-1.500 2.400M12 17.500v.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
};

export function icon(name) {
	const NS = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(NS, 'svg');
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('class', 'icon');
	svg.setAttribute('aria-hidden', 'true');
	const path = document.createElementNS(NS, 'path');
	path.setAttribute('d', PATHS[name]);
	svg.append(path);
	return svg;
}

/** `visible` and `enabled` are for Panel, not for the element. */
export function button(label, options = {}) {
	const {
		icon: name,
		title,
		onclick,
		kind = '',
		iconOnly = false,
		visible,
		enabled,
		...rest
	} = options;
	return h(
		'button',
		{
			type: 'button',
			class: `btn ${kind} ${iconOnly ? 'btn-icon' : ''}`.trim(),
			title: title || (iconOnly ? label : undefined),
			'aria-label': iconOnly ? label : undefined,
			onclick,
			...rest,
		},
		name && icon(name),
		!iconOnly && h('span', {}, label),
	);
}

export function saveBlob(blob, name) {
	const url = URL.createObjectURL(blob);
	const link = h('a', { href: url, download: name });
	document.body.append(link);
	link.click();
	link.remove();
	// Give the browser time to start reading before the URL goes away.
	setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function formatBytes(bytes) {
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDuration(seconds) {
	if (seconds < 1) return 'under a second';
	const s = Math.round(seconds);
	if (s < 60) return `${s} s`;
	if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
	return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
}
