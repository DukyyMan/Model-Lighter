import { Quaternion, Vector3 } from 'three';
import { directionToAngles, lightColor, lightDirection } from '../studio/lighting-presets.js';
import { h } from './dom.js';

const DEG = Math.PI / 180;
const _v = new Vector3();

const channel = (hex) => {
	const n = parseInt(hex.slice(1), 16);
	return [n >> 16, (n >> 8) & 255, n & 255].map((c) => (c / 255) ** 2.2);
};

/**
 * Paints a sphere as the given lighting would light it.
 * @param {CanvasRenderingContext2D} context
 * @param {number} cx @param {number} cy @param {number} radius in canvas pixels
 * @param {Object} lighting lighting state
 * @param {Quaternion} view camera orientation
 */
export function paintLitSphere(context, cx, cy, radius, lighting, view) {
	const inverse = view.clone().invert();
	const lights = lighting.enabled
		? lighting.lights
				.filter((l) => l.enabled)
				.map((l) => {
					_v.fromArray(lightDirection(l));
					if (l.attach === 'model') _v.applyQuaternion(inverse);
					return {
						d: _v.toArray(),
						c: channel(lightColor(l)).map((c) => (c * l.intensity) / 3.6),
					};
				})
		: [];
	const ambient = channel(lighting.ambient.color).map(
		(c) => c * lighting.ambient.intensity * 0.3,
	);
	const environment = lighting.environment === 'None' ? 0 : lighting.envIntensity * 0.13;

	const size = Math.ceil(radius * 2);
	const image = context.createImageData(size, size);
	const { data } = image;
	for (let py = 0; py < size; py++) {
		for (let px = 0; px < size; px++) {
			const x = (px + 0.5 - radius) / radius;
			const y = -(py + 0.5 - radius) / radius;
			const rr = x * x + y * y;
			if (rr > 1.03) continue;
			const z = Math.sqrt(Math.max(0, 1 - rr));
			let r = 0.012 + ambient[0] + environment;
			let g = 0.012 + ambient[1] + environment;
			let b = 0.013 + ambient[2] + environment;
			for (const { d, c } of lights) {
				const n = Math.max(0, x * d[0] + y * d[1] + z * d[2]) * 0.75;
				r += n * c[0];
				g += n * c[1];
				b += n * c[2];
			}
			const i = (py * size + px) * 4;
			data[i] = 255 * Math.min(1, r) ** (1 / 2.2);
			data[i + 1] = 255 * Math.min(1, g) ** (1 / 2.2);
			data[i + 2] = 255 * Math.min(1, b) ** (1 / 2.2);
			data[i + 3] = 255 * Math.max(0, Math.min(1, (1 - Math.sqrt(rr)) * radius + 0.5));
		}
	}
	context.putImageData(image, Math.round(cx - radius), Math.round(cy - radius));
}

/**
 * Direction control: a sphere seen from the current camera angle, lit by the
 * scene's lights, with a handle where the selected light comes from.
 */
export class LightSphere {
	/**
	 * @param {Object} options
	 * @param {function(): Object} options.getLighting
	 * @param {function(): Object|null} options.getLight the light being aimed
	 * @param {function(): Quaternion} options.getView
	 * @param {function({azimuth, elevation})} options.onChange
	 */
	constructor({ getLighting, getLight, getView, onChange, size = 168 }) {
		Object.assign(this, { getLighting, getLight, getView, onChange, size });
		this.canvas = h('canvas', {
			class: 'light-sphere',
			tabIndex: 0,
			role: 'application',
			'aria-label': 'Light direction. Drag, or use the arrow keys.',
			title: 'Drag to move the light around the model. Keep dragging past the edge to go behind it.',
		});
		this.canvas.style.width = this.canvas.style.height = `${size}px`;
		this.context = this.canvas.getContext('2d');
		this.key = '';

		this.canvas.addEventListener('pointerdown', (event) => this.startDrag(event));
		this.canvas.addEventListener('keydown', (event) => {
			const step = event.shiftKey ? 15 : 3;
			const move = {
				ArrowLeft: [-step, 0],
				ArrowRight: [step, 0],
				ArrowUp: [0, step],
				ArrowDown: [0, -step],
			}[event.key];
			if (!move || !this.getLight()) return;
			event.preventDefault();
			event.stopPropagation();
			this.nudge(...move);
		});
	}

	get radius() {
		return this.size / 2 - 16;
	}

	nudge(azimuth, elevation) {
		const light = this.getLight();
		let az = light.azimuth + azimuth;
		az = ((((az + 180) % 360) + 360) % 360) - 180;
		this.onChange({
			azimuth: az,
			elevation: Math.max(-90, Math.min(90, light.elevation + elevation)),
		});
	}

	/** Light direction in the camera's frame: +x right, +y up, +z toward the viewer. */
	viewDirection(light) {
		_v.fromArray(lightDirection(light));
		if (light.attach === 'model') _v.applyQuaternion(this.getView().clone().invert());
		return _v;
	}

	startDrag(event) {
		if (!this.getLight()) return;
		event.preventDefault();
		this.canvas.focus({ preventScroll: true });
		this.canvas.setPointerCapture(event.pointerId);

		// Clicking away from the handle moves the light straight there.
		const rect = this.canvas.getBoundingClientRect();
		const x = (event.clientX - rect.left - this.size / 2) / this.radius;
		const y = -(event.clientY - rect.top - this.size / 2) / this.radius;
		const now = this.viewDirection(this.getLight());
		if (Math.hypot(x - now.x, y - now.y) * this.radius > 16 && Math.hypot(x, y) <= 1) {
			const direction = new Vector3(x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y)));
			if (this.getLight().attach === 'model') direction.applyQuaternion(this.getView());
			this.onChange(directionToAngles(direction.toArray()));
		}

		let { clientX, clientY } = event;
		const move = (e) => {
			const scale = 1 / DEG / this.radius;
			this.nudge((e.clientX - clientX) * scale, -(e.clientY - clientY) * scale);
			({ clientX, clientY } = e);
		};
		const end = () => {
			this.canvas.removeEventListener('pointermove', move);
			this.canvas.removeEventListener('pointerup', end);
			this.canvas.removeEventListener('pointercancel', end);
		};
		this.canvas.addEventListener('pointermove', move);
		this.canvas.addEventListener('pointerup', end);
		this.canvas.addEventListener('pointercancel', end);
	}

	/** Repaints if anything it shows has changed. */
	update() {
		const light = this.getLight();
		const lighting = this.getLighting();
		const view = this.getView();
		const ratio = window.devicePixelRatio || 1;
		const key =
			view
				.toArray()
				.map((v) => v.toFixed(3))
				.join() + JSON.stringify([lighting, light?.id, ratio]);
		if (key === this.key) return;
		this.key = key;

		const { canvas, context, size, radius } = this;
		canvas.width = canvas.height = size * ratio;
		context.setTransform(1, 0, 0, 1, 0, 0);
		context.clearRect(0, 0, canvas.width, canvas.height);
		paintLitSphere(
			context,
			canvas.width / 2,
			canvas.height / 2,
			radius * ratio,
			lighting,
			view,
		);

		context.setTransform(ratio, 0, 0, ratio, (size / 2) * ratio, (size / 2) * ratio);
		const inverse = view.clone().invert();
		this.drawCircle(inverse, (a) => [Math.sin(a), 0, Math.cos(a)]); // Horizon.
		this.drawCircle(inverse, (a) => [0, Math.sin(a), Math.cos(a)]); // Front, top, back.

		context.font = '600 10px system-ui, sans-serif';
		context.textAlign = 'center';
		context.textBaseline = 'middle';
		for (const [label, d] of [
			['Front', [0, 0, 1]],
			['Back', [0, 0, -1]],
			['Top', [0, 1, 0]],
		]) {
			_v.fromArray(d).applyQuaternion(inverse);
			if (_v.z < 0.15) continue;
			context.fillStyle = `rgba(255,255,255,${0.75 * _v.z})`;
			context.strokeStyle = `rgba(0,0,0,${0.5 * _v.z})`;
			context.lineWidth = 2.5;
			context.strokeText(label, _v.x * radius, -_v.y * radius);
			context.fillText(label, _v.x * radius, -_v.y * radius);
		}

		if (!light) return;
		const d = this.viewDirection(light);
		const x = d.x * radius;
		const y = -d.y * radius;
		const behind = d.z < 0;
		context.beginPath();
		context.moveTo(0, 0);
		context.lineTo(x, y);
		context.strokeStyle = behind ? 'rgba(255,255,255,.25)' : 'rgba(255,255,255,.55)';
		context.lineWidth = 1.5;
		context.setLineDash(behind ? [3, 3] : []);
		context.stroke();
		context.setLineDash([]);
		context.beginPath();
		context.arc(x, y, behind ? 7 : 9, 0, Math.PI * 2);
		context.fillStyle = behind ? 'rgba(20,20,22,.85)' : lightColor(light);
		context.fill();
		context.lineWidth = 2.5;
		context.strokeStyle = behind ? lightColor(light) : '#111';
		context.stroke();
		context.beginPath();
		context.arc(x, y, behind ? 9 : 11.5, 0, Math.PI * 2);
		context.lineWidth = 1;
		context.strokeStyle = behind ? 'rgba(0,0,0,.5)' : 'rgba(255,255,255,.9)';
		context.stroke();
	}

	drawCircle(inverse, point) {
		const { context, radius } = this;
		const steps = 64;
		let previous = null;
		for (let i = 0; i <= steps; i++) {
			_v.fromArray(point((i / steps) * Math.PI * 2)).applyQuaternion(inverse);
			const p = [_v.x * radius, -_v.y * radius, _v.z];
			if (previous) {
				context.beginPath();
				context.moveTo(previous[0], previous[1]);
				context.lineTo(p[0], p[1]);
				context.strokeStyle = p[2] > 0 ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.08)';
				context.lineWidth = 1;
				context.stroke();
			}
			previous = p;
		}
	}
}
