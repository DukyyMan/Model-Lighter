import { FRAME_RATES } from '../studio/state.js';
import { snapTime } from '../studio/camera-path.js';
import { button, h } from './dom.js';

const RULER = 24;
const TRACK = 44;
const PAD = 14;
const SCROLLBAR = 10;
const EASING_LABELS = {
	linear: 'linear',
	smooth: 'smooth',
	easeIn: 'ease in',
	easeOut: 'ease out',
	easeInOut: 'ease in-out',
};

/**
 * The keyframe timeline. Drawn on one canvas, and only the visible part, so it
 * stays quick with thousands of keyframes.
 */
export class Timeline {
	constructor(studio) {
		this.studio = studio;
		this.zoom = 1; // 1 fits the whole duration.
		this.scroll = 0; // Seconds at the left edge.
		this.hover = null;
		this.dirty = true;

		const { player } = studio;
		const act = (label, icon, onclick, extra) =>
			button(label, { icon, iconOnly: true, onclick, ...extra });

		this.playButton = act('Play', 'play', () => player.toggle());
		this.playButton.classList.add('btn-play');
		this.clock = h('output', { class: 'clock', title: 'Current time and frame' });
		this.durationInput = h('input', {
			type: 'number',
			min: 0.1,
			max: 600,
			step: 0.5,
			'aria-label': 'Animation duration in seconds',
		});
		this.durationInput.addEventListener('change', () => {
			const wanted = this.durationInput.valueAsNumber;
			if (Number.isFinite(wanted)) studio.setDuration(wanted);
			this.refresh();
		});
		this.fpsSelect = h(
			'select',
			{ 'aria-label': 'Frames per second' },
			FRAME_RATES.map((fps) => h('option', { value: fps }, `${fps} fps`)),
		);
		this.fpsSelect.addEventListener('change', () =>
			studio.setFps(Number(this.fpsSelect.value)),
		);
		this.loopButton = act('Loop playback', 'loop', () => {
			studio.state.animation.loop = !studio.state.animation.loop;
			this.refresh();
		});
		this.deleteButton = act('Delete selected keyframes (Delete)', 'trash', () =>
			studio.deleteSelection(),
		);
		this.duplicateButton = act('Duplicate selected keyframes (Ctrl+D)', 'copy', () =>
			studio.duplicateSelection(),
		);

		this.canvas = h('canvas', {
			class: 'timeline-canvas',
			tabIndex: 0,
			role: 'application',
			'aria-label': 'Keyframe timeline',
		});
		this.context = this.canvas.getContext('2d');
		this.body = h('div', { class: 'timeline-body' }, this.canvas);

		this.el = h(
			'section',
			{ class: 'timeline', 'aria-label': 'Timeline' },
			h(
				'div',
				{ class: 'timeline-bar' },
				h(
					'div',
					{ class: 'bar-group' },
					act('Go to start (Home)', 'start', () => (player.pause(), player.seek(0))),
					act('Previous frame (←)', 'back', () => player.step(-1)),
					this.playButton,
					act('Stop and return to start', 'stop', () => player.stop()),
					act('Next frame (→)', 'forward', () => player.step(1)),
					act('Go to end (End)', 'end', () => {
						player.pause();
						player.seek(player.lastFrameTime);
					}),
					this.loopButton,
				),
				this.clock,
				h(
					'div',
					{ class: 'bar-group' },
					button('Add keyframe', {
						icon: 'key',
						kind: 'accent',
						title: 'Store the current camera at the playhead (K)',
						onclick: () => studio.addKeyframe(),
					}),
					this.duplicateButton,
					this.deleteButton,
				),
				h('span', { class: 'spacer' }),
				h(
					'div',
					{ class: 'bar-group' },
					h('label', { class: 'bar-field' }, 'Length', this.durationInput, 's'),
					this.fpsSelect,
				),
				h(
					'div',
					{ class: 'bar-group' },
					act('Zoom out', 'minus', () => this.setZoom(this.zoom / 1.5)),
					act('Zoom in', 'plus', () => this.setZoom(this.zoom * 1.5)),
					act('Fit whole timeline', 'frame', () => this.setZoom(1)),
				),
			),
			this.body,
		);

		this.canvas.addEventListener('pointerdown', (event) => this.onPointerDown(event));
		this.canvas.addEventListener('pointermove', (event) => {
			const key = this.keyAt(event);
			if ((key?.id || null) !== this.hover) {
				this.hover = key?.id || null;
				this.dirty = true;
			}
			const { y } = this.local(event);
			this.canvas.style.cursor = key ? 'grab' : y < RULER ? 'col-resize' : 'default';
			this.canvas.title = key ? `Keyframe at ${key.time.toFixed(2)} s. Drag to move it.` : '';
		});
		this.canvas.addEventListener('dblclick', (event) => {
			if (this.keyAt(event) || this.local(event).y < RULER) return;
			player.pause();
			player.time = this.snap(this.timeAt(this.local(event).x)); // Keep the current view.
			studio.addKeyframe();
			studio.emit('player');
		});
		this.canvas.addEventListener(
			'wheel',
			(event) => {
				event.preventDefault();
				if (event.ctrlKey || event.metaKey) {
					this.setZoom(this.zoom * Math.exp(-event.deltaY * 0.01), this.local(event).x);
				} else {
					const delta =
						Math.abs(event.deltaX) > Math.abs(event.deltaY)
							? event.deltaX
							: event.deltaY;
					this.setScroll(this.scroll + delta / this.scale);
				}
			},
			{ passive: false },
		);
		new ResizeObserver(() => {
			this.dirty = true;
			this.draw();
		}).observe(this.body);

		studio.on('keyframes', () => this.refresh());
		studio.on('change', () => this.refresh());
		studio.on('player', () => {
			this.followPlayhead();
			this.refresh();
		});
		studio.on('frame', () => this.draw());
		this.refresh();
	}

	get duration() {
		return this.studio.state.animation.duration;
	}

	get width() {
		return this.body.clientWidth;
	}

	/** Pixels per second. */
	get scale() {
		return (Math.max(1, this.width - PAD * 2) / this.duration) * this.zoom;
	}

	get visibleSpan() {
		return this.duration / this.zoom;
	}

	xAt(time) {
		return PAD + (time - this.scroll) * this.scale;
	}

	timeAt(x) {
		return Math.max(0, Math.min(this.duration, this.scroll + (x - PAD) / this.scale));
	}

	snap(time) {
		return Math.min(this.duration, snapTime(time, this.studio.state.animation.fps));
	}

	setZoom(zoom, x = this.xAt(this.studio.player.time)) {
		const time = this.timeAt(x);
		// Far enough in to separate individual frames.
		const max = Math.max(
			1,
			(this.duration * this.studio.state.animation.fps * 16) / this.width,
		);
		this.zoom = Math.max(1, Math.min(max, zoom));
		this.setScroll(time - (x - PAD) / this.scale);
	}

	setScroll(seconds) {
		this.scroll = Math.max(0, Math.min(this.duration - this.visibleSpan, seconds));
		this.dirty = true;
	}

	followPlayhead() {
		const { time, playing } = this.studio.player;
		if (this.dragging) return;
		if (time < this.scroll || time > this.scroll + this.visibleSpan) {
			this.setScroll(playing ? time : time - this.visibleSpan / 2);
		}
	}

	local(event) {
		const rect = this.canvas.getBoundingClientRect();
		return { x: event.clientX - rect.left, y: event.clientY - rect.top };
	}

	keyAt(event) {
		const { x, y } = this.local(event);
		if (y < RULER || y > RULER + TRACK) return null;
		let best = null;
		let distance = event.pointerType === 'touch' ? 18 : 9;
		for (const key of this.studio.keyframes) {
			const d = Math.abs(this.xAt(key.time) - x);
			if (d <= distance) {
				best = key;
				distance = d;
			}
		}
		return best;
	}

	onPointerDown(event) {
		if (event.button !== 0) return;
		const { studio } = this;
		const { player } = studio;
		const { x, y } = this.local(event);
		this.canvas.focus({ preventScroll: true });
		this.canvas.setPointerCapture(event.pointerId);
		const height = this.body.clientHeight;

		const drag = (onMove, onEnd) => {
			this.dragging = true;
			const end = () => {
				this.dragging = false;
				this.canvas.removeEventListener('pointermove', onMove);
				this.canvas.removeEventListener('pointerup', end);
				this.canvas.removeEventListener('pointercancel', end);
				onEnd?.();
			};
			this.canvas.addEventListener('pointermove', onMove);
			this.canvas.addEventListener('pointerup', end);
			this.canvas.addEventListener('pointercancel', end);
		};

		if (this.zoom > 1 && y > height - SCROLLBAR) {
			const perPixel = this.duration / (this.width - PAD * 2);
			const from = this.scroll;
			const inside = (x - PAD) * perPixel;
			if (inside < from || inside > from + this.visibleSpan) {
				this.setScroll(inside - this.visibleSpan / 2);
			}
			const start = this.scroll;
			drag((e) => this.setScroll(start + (this.local(e).x - x) * perPixel));
			return;
		}

		const key = this.keyAt(event);
		if (key) {
			player.pause();
			if (event.shiftKey || event.ctrlKey || event.metaKey) {
				const ids = new Set(studio.selection);
				if (ids.has(key.id)) ids.delete(key.id);
				else ids.add(key.id);
				studio.select(ids);
				return;
			}
			if (!studio.selection.has(key.id)) studio.select([key.id]);
			// Always moved from the original positions, so keyframes that are passed
			// over during a drag are not lost.
			const original = studio.keyframes;
			const ids = new Set(studio.selection);
			let moved = false;
			drag(
				(e) => {
					const dx = this.local(e).x - x;
					if (!moved && Math.abs(dx) < 3) return;
					moved = true;
					this.canvas.style.cursor = 'grabbing';
					studio.shiftSelection(dx / this.scale, ids, original);
				},
				() => {
					if (!moved) studio.select([key.id]);
					const current = studio.keyframes.find((k) => k.id === key.id);
					if (current) player.seek(current.time);
				},
			);
			return;
		}

		if (y > RULER) studio.select([]);
		player.pause();
		player.seek(this.snap(this.timeAt(x)));
		drag((e) => {
			const px = this.local(e).x;
			if (px > this.width - PAD) this.setScroll(this.scroll + 8 / this.scale);
			if (px < PAD) this.setScroll(this.scroll - 8 / this.scale);
			player.seek(this.snap(this.timeAt(px)));
		});
	}

	refresh() {
		const { state, player, selection } = this.studio;
		const { animation } = state;
		if (document.activeElement !== this.durationInput) {
			this.durationInput.value = Number(animation.duration.toFixed(3));
		}
		this.fpsSelect.value = animation.fps;
		this.loopButton.setAttribute('aria-pressed', String(animation.loop));
		this.deleteButton.disabled = this.duplicateButton.disabled = !selection.size;
		if (this.playShown !== player.playing) {
			this.playShown = player.playing;
			const label = player.playing ? 'Pause (Space)' : 'Play (Space)';
			const next = button(label, {
				icon: player.playing ? 'pause' : 'play',
				iconOnly: true,
			});
			this.playButton.replaceChildren(...next.childNodes);
			this.playButton.title = label;
			this.playButton.setAttribute('aria-label', label);
		}
		const frame = Math.round(player.time * animation.fps);
		const minutes = Math.floor(player.time / 60);
		const seconds = (player.time % 60).toFixed(2).padStart(5, '0');
		this.clock.textContent = `${minutes}:${seconds}  ·  frame ${frame}`;
		this.setScroll(this.scroll);
		this.dirty = true;
	}

	draw() {
		if (!this.dirty || !this.el.isConnected || !this.width) return;
		this.dirty = false;
		const { studio, context: c, canvas } = this;
		const { fps } = studio.state.animation;
		const width = this.width;
		const height = this.body.clientHeight;
		const ratio = window.devicePixelRatio || 1;
		if (
			canvas.width !== Math.round(width * ratio) ||
			canvas.height !== Math.round(height * ratio)
		) {
			canvas.width = Math.round(width * ratio);
			canvas.height = Math.round(height * ratio);
		}
		c.setTransform(ratio, 0, 0, ratio, 0, 0);
		c.clearRect(0, 0, width, height);
		c.font = '11px system-ui, sans-serif';
		c.textBaseline = 'middle';

		// Ruler
		c.fillStyle = '#202225';
		c.fillRect(0, 0, width, RULER);
		const step =
			[1 / fps, 2 / fps, 5 / fps, 0.5, 1, 2, 5, 10, 15, 30, 60, 120].find(
				(s) => s * this.scale >= 64,
			) || 300;
		const minor = step <= 5 / fps + 1e-9 ? 1 / fps : step / 5;
		const from = Math.floor(this.scroll / minor) * minor;
		const to = Math.min(this.duration, this.scroll + this.visibleSpan + minor);
		if (minor * this.scale >= 4) {
			c.fillStyle = '#4a4d53';
			for (let i = 0; from + i * minor <= to + 1e-9; i++) {
				c.fillRect(Math.round(this.xAt(from + i * minor)), RULER - 5, 1, 5);
			}
		}
		c.textAlign = 'left';
		for (let i = Math.floor(this.scroll / step); i * step <= to + 1e-9; i++) {
			const x = Math.round(this.xAt(i * step));
			c.fillStyle = '#6b6f76';
			c.fillRect(x, RULER - 10, 1, 10);
			c.fillStyle = '#a4a8af';
			const label =
				step < 0.5 ? `${Math.round(i * step * fps)}f` : `${Number((i * step).toFixed(2))}s`;
			c.fillText(label, x + 4, 9);
		}

		// Track
		const middle = RULER + TRACK / 2;
		c.fillStyle = '#1b1c1f';
		c.fillRect(0, RULER, width, height - RULER);
		c.fillStyle = '#26282c';
		const left = this.xAt(0);
		c.fillRect(left, RULER + 5, this.xAt(this.duration) - left, TRACK - 10);

		const keys = studio.keyframes;
		if (!keys.length) {
			c.fillStyle = '#8d9198';
			c.textAlign = 'center';
			c.fillText('Frame a view, then press K to add the first keyframe.', width / 2, middle);
		}

		// Segments
		c.textAlign = 'center';
		c.font = '10px system-ui, sans-serif';
		for (let i = 0; i < keys.length - 1; i++) {
			const x1 = this.xAt(keys[i].time);
			const x2 = this.xAt(keys[i + 1].time);
			if (x2 < 0 || x1 > width) continue;
			c.strokeStyle = '#6d5a3a';
			c.lineWidth = 2;
			c.beginPath();
			c.moveTo(x1, middle);
			c.lineTo(x2, middle);
			c.stroke();
			if (x2 - x1 > 84) {
				c.fillStyle = '#26282c';
				c.fillRect((x1 + x2) / 2 - 30, middle - 7, 60, 14);
				c.fillStyle = '#9b9fa6';
				c.fillText(EASING_LABELS[keys[i].easing], (x1 + x2) / 2, middle + 0.5);
			}
		}

		// Keyframes
		let lastX = -Infinity;
		for (const key of keys) {
			const x = this.xAt(key.time);
			if (x < -10 || x > width + 10) continue;
			const selected = studio.selection.has(key.id);
			if (!selected && x - lastX < 1) continue; // Thousands of keys on one pixel.
			lastX = x;
			const r = selected || key.id === this.hover ? 8 : 7;
			c.beginPath();
			c.moveTo(x, middle - r);
			c.lineTo(x + r, middle);
			c.lineTo(x, middle + r);
			c.lineTo(x - r, middle);
			c.closePath();
			c.fillStyle = selected ? '#fff' : '#f0a63c';
			c.fill();
			c.lineWidth = selected ? 2 : 1;
			c.strokeStyle = selected ? '#f0a63c' : '#14151700';
			c.stroke();
		}

		// Playhead
		const x = Math.round(this.xAt(studio.player.time));
		c.fillStyle = '#ff5a4f';
		c.fillRect(x - 0.5, 0, 1.5, RULER + TRACK);
		c.beginPath();
		c.moveTo(x - 5.5, 0);
		c.lineTo(x + 6.5, 0);
		c.lineTo(x + 6.5, 7);
		c.lineTo(x + 0.5, 13);
		c.lineTo(x - 5.5, 7);
		c.closePath();
		c.fill();

		if (this.zoom > 1) {
			const track = width - PAD * 2;
			c.fillStyle = '#2b2d31';
			c.fillRect(PAD, height - SCROLLBAR + 2, track, 5);
			c.fillStyle = '#6b6f76';
			c.fillRect(
				PAD + (this.scroll / this.duration) * track,
				height - SCROLLBAR + 2,
				Math.max(20, track / this.zoom),
				5,
			);
		}
	}
}
