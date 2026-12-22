import { button, formatDuration, h } from './dom.js';

/** Short message at the top of the window. */
export function toast(message, { kind = 'info', time = 5000 } = {}) {
	let stack = document.querySelector('.toasts');
	if (!stack) {
		stack = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
		document.body.append(stack);
	}
	const el = h('div', { class: `toast ${kind}` }, message);
	el.append(button('Dismiss', { icon: 'close', iconOnly: true, onclick: () => el.remove() }));
	stack.append(el);
	if (time) setTimeout(() => el.remove(), time);
	return el;
}

export function openDialog({ title, className = '', content, actions = [], onclose }) {
	const dialog = h(
		'dialog',
		{ class: `dialog ${className}` },
		h(
			'header',
			{},
			h('h2', {}, title),
			button('Close', { icon: 'close', iconOnly: true, onclick: () => dialog.close() }),
		),
		h('div', { class: 'dialog-body' }, content),
		actions.length > 0 && h('footer', {}, actions),
	);
	dialog.addEventListener('close', () => {
		dialog.remove();
		onclose?.();
	});
	dialog.addEventListener('pointerdown', (event) => event.target === dialog && dialog.close());
	document.body.append(dialog);
	dialog.showModal();
	return dialog;
}

export function confirmDialog({ title, message, confirm, danger = false }) {
	return new Promise((resolve) => {
		let answer = false;
		const dialog = openDialog({
			title,
			className: 'dialog-small',
			content: h('p', {}, message),
			actions: [
				button('Cancel', { onclick: () => dialog.close() }),
				button(confirm, {
					kind: danger ? 'danger' : 'primary',
					onclick: () => {
						answer = true;
						dialog.close();
					},
				}),
			],
			onclose: () => resolve(answer),
		});
	});
}

/** Modal progress display. Blocks editing, which would change the picture half way. */
export class ProgressDialog {
	constructor({ title, detail, controller, preview = false }) {
		this.bar = h('div', { class: 'progress-fill' });
		this.status = h('span', {}, 'Preparing…');
		this.time = h('span', { class: 'muted' });
		this.canvas = preview ? h('canvas', { class: 'progress-preview' }) : null;
		this.track = h(
			'div',
			{ class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 },
			this.bar,
		);
		this.cancel = button('Cancel', {
			onclick: () => {
				this.cancel.disabled = true;
				this.status.textContent = 'Cancelling…';
				controller.abort();
			},
		});
		this.dialog = h(
			'dialog',
			{ class: 'dialog dialog-progress' },
			h('header', {}, h('h2', {}, title)),
			h(
				'div',
				{ class: 'dialog-body' },
				this.canvas,
				h('p', { class: 'muted' }, detail),
				this.track,
				h('div', { class: 'progress-text' }, this.status, this.time),
			),
			h('footer', {}, this.cancel),
		);
		this.dialog.addEventListener('cancel', (event) => {
			event.preventDefault(); // Escape cancels the render, rather than just hiding it.
			this.cancel.click();
		});
		document.body.append(this.dialog);
		this.dialog.showModal();
		this.started = performance.now();
		this.lastPreview = 0;
	}

	update(fraction, text, remaining) {
		const percent = Math.floor(fraction * 100);
		this.bar.style.width = `${fraction * 100}%`;
		this.track.setAttribute('aria-valuenow', percent);
		if (!this.cancel.disabled) this.status.textContent = `${text} (${percent}%)`;
		if (remaining === undefined && fraction > 0.02) {
			const elapsed = (performance.now() - this.started) / 1000;
			remaining = (elapsed / fraction) * (1 - fraction);
		}
		this.time.textContent =
			remaining === undefined ? '' : `About ${formatDuration(remaining)} left`;
	}

	/** Shows the latest frame, a few times a second at most. */
	showPixels(pixels, width, height) {
		const now = performance.now();
		if (!this.canvas || now - this.lastPreview < 200) return;
		this.lastPreview = now;
		const scale = Math.min(1, 440 / width, 250 / height);
		const w = Math.max(1, Math.round(width * scale));
		const hgt = Math.max(1, Math.round(height * scale));
		if (this.canvas.width !== w || this.canvas.height !== hgt) {
			this.canvas.width = w;
			this.canvas.height = hgt;
		}
		const image = new ImageData(w, hgt);
		const source = new Uint32Array(pixels.buffer);
		const target = new Uint32Array(image.data.buffer);
		for (let y = 0; y < hgt; y++) {
			const row = Math.floor((y + 0.5) / scale) * width;
			for (let x = 0; x < w; x++)
				target[y * w + x] = source[row + Math.floor((x + 0.5) / scale)];
		}
		this.canvas.getContext('2d').putImageData(image, 0, 0);
	}

	close() {
		this.dialog.close();
		this.dialog.remove();
	}
}
