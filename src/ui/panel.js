import { button, h, icon } from './dom.js';

let uid = 0;
const openSections = new Map(); // Remembers which sections are open between workspaces.

const decimals = (step) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
const trim = (value, step) => String(Number(value.toFixed(decimals(step))));

/**
 * Builds a settings panel. Every control reads its value through `get` and
 * writes it through `set`, and refresh() brings the whole panel up to date, so
 * controls can never disagree with the state they edit.
 *
 * Options shared by all controls: label, title (tooltip), visible(), enabled().
 */
export class Panel {
	constructor(el) {
		this.el = el || h('div', { class: 'panel' });
		this.container = this.el;
		this.updates = [];
	}

	refresh() {
		this.updates.forEach((update) => update());
	}

	/** Runs `build` with new controls going into `el`. */
	inside(el, build) {
		const previous = this.container;
		this.container = el;
		build();
		this.container = previous;
		return el;
	}

	add(el, { visible, enabled } = {}, update) {
		this.container.append(el);
		this.updates.push(() => {
			if (visible) el.hidden = !visible();
			if (enabled) {
				const on = enabled();
				el.classList.toggle('is-disabled', !on);
				el.querySelectorAll('input, select, button').forEach((c) => (c.disabled = !on));
			}
			// Hidden controls may have nothing to show, such as a light that is not selected.
			if (update && !el.closest('[hidden]')) update();
		});
		return el;
	}

	section(title, build, { open = true, visible, id = title } = {}) {
		const body = h('div', { class: 'section-body' });
		const details = h(
			'details',
			{
				class: 'section',
				open: openSections.get(id) ?? open,
				ontoggle: () => openSections.set(id, details.open),
			},
			h('summary', {}, h('span', {}, title), icon('forward')),
			body,
		);
		this.add(details, { visible });
		this.inside(body, build);
		return details;
	}

	group(options, build) {
		const el = h('div', { class: `group ${options.class || ''}` });
		this.add(el, options);
		this.inside(el, build);
		return el;
	}

	row(label, options, ...controls) {
		const el = h(
			'div',
			{ class: `row ${options.class || ''}`, title: options.title },
			label && h('label', { for: options.for, class: 'row-label' }, label),
			...controls,
		);
		return el;
	}

	note(text, options = {}) {
		const el = h('p', { class: `note ${options.kind || ''}` });
		return this.add(el, options, () => {
			el.textContent = typeof text === 'function' ? text() : text;
		});
	}

	slider(options) {
		const { label, min, max, step = 0.01, unit = '', get, set, title } = options;
		const id = `c${++uid}`;
		const range = h('input', { type: 'range', id, min, max, step });
		const box = h('input', { type: 'number', step, 'aria-label': label });
		const commit = (value) => {
			if (!Number.isFinite(value)) return this.refresh();
			set(value);
			sync();
		};
		const sync = () => {
			const value = get();
			range.value = value;
			const low = Number(range.min);
			const high = Number(range.max);
			range.style.setProperty(
				'--fill',
				`${Math.max(0, Math.min(1, (value - low) / (high - low))) * 100}%`,
			);
			if (document.activeElement !== box) box.value = trim(value, step);
		};
		range.addEventListener('input', () => commit(range.valueAsNumber));
		// Typing may go beyond the slider unless the option says it is a hard limit.
		const typed = () => {
			let value = box.valueAsNumber;
			const [low, high] = options.limits || [min, max];
			value = Math.max(low, Math.min(high, value));
			commit(value);
		};
		box.addEventListener('change', () => {
			typed();
			box.value = trim(get(), step);
		});
		box.addEventListener('keydown', (event) => event.key === 'Enter' && box.blur());
		const el = this.row(
			label,
			{ for: id, title, class: 'row-slider' },
			range,
			h('span', { class: 'box' }, box, unit && h('span', { class: 'unit' }, unit)),
		);
		return this.add(el, options, sync);
	}

	number(options) {
		const { label, get, set, step = 0.01, min, max, title, unit } = options;
		const id = `c${++uid}`;
		const box = numberBox({ id, step, min, max, get, set, label });
		const el = this.row(
			label,
			{ for: id, title },
			h(
				'span',
				{ class: 'box box-wide' },
				box.el,
				unit && h('span', { class: 'unit' }, unit),
			),
		);
		return this.add(el, options, box.sync);
	}

	/** Three linked number boxes. */
	vector(options) {
		const { label, get, set, step = 0.01, title } = options;
		const boxes = ['X', 'Y', 'Z'].map((axis, i) =>
			numberBox({
				step,
				label: `${label} ${axis}`,
				get: () => get()[i],
				set: (value) => {
					const next = [...get()];
					next[i] = value;
					set(next);
				},
			}),
		);
		const el = this.row(
			label,
			{ title, class: 'row-vector' },
			h(
				'span',
				{ class: 'vector' },
				boxes.map((box, i) =>
					h('span', { class: 'box' }, h('span', { class: 'axis' }, 'XYZ'[i]), box.el),
				),
			),
		);
		return this.add(el, options, () => boxes.forEach((box) => box.sync()));
	}

	color(options) {
		const { label, get, set, title } = options;
		const id = `c${++uid}`;
		const input = h('input', { type: 'color', id });
		const text = h('input', {
			type: 'text',
			class: 'hex',
			maxlength: 7,
			spellcheck: 'false',
			'aria-label': `${label} hex value`,
		});
		input.addEventListener('input', () => set(input.value));
		text.addEventListener('change', () => {
			const value = text.value.startsWith('#') ? text.value : `#${text.value}`;
			if (/^#[0-9a-f]{6}$/i.test(value)) set(value.toLowerCase());
			this.refresh();
		});
		return this.add(this.row(label, { for: id, title }, text, input), options, () => {
			input.value = get();
			if (document.activeElement !== text) text.value = get();
		});
	}

	select(options) {
		const { label, get, set, title } = options;
		const id = `c${++uid}`;
		const select = h('select', { id });
		select.addEventListener('change', () => set(select.value));
		let shown = null;
		return this.add(this.row(label, { for: id, title }, select), options, () => {
			const list =
				typeof options.options === 'function' ? options.options() : options.options;
			const key = JSON.stringify(list);
			if (key !== shown) {
				select.replaceChildren(
					...list.map((o) => h('option', { value: String(o.id) }, String(o.label))),
				);
				shown = key;
			}
			select.value = String(get());
		});
	}

	toggle(options) {
		const { label, get, set, title } = options;
		const id = `c${++uid}`;
		const input = h('input', { type: 'checkbox', id, class: 'switch', role: 'switch' });
		input.addEventListener('change', () => set(input.checked));
		return this.add(this.row(label, { for: id, title }, input), options, () => {
			input.checked = Boolean(get());
		});
	}

	/** A set of buttons of which one is active. */
	segmented(options) {
		const { label, get, set, title, options: list } = options;
		const buttons = list.map((o) =>
			h(
				'button',
				{
					type: 'button',
					title: o.hint,
					'aria-label': o.icon ? o.label : undefined,
					onclick: () => set(o.id),
				},
				o.icon ? icon(o.icon) : o.label,
			),
		);
		const group = h(
			'span',
			{ class: 'segmented', role: 'group', 'aria-label': label },
			buttons,
		);
		const el = this.row(
			options.hideLabel ? null : label,
			{ title, class: 'row-segmented' },
			group,
		);
		return this.add(el, options, () => {
			const value = get();
			buttons.forEach((b, i) => {
				b.setAttribute('aria-pressed', String(list[i].id === value));
			});
		});
	}

	button(label, options) {
		return this.add(button(label, options), options);
	}

	buttons(items, options = {}) {
		const controls = items.map((item) => button(item.label, item));
		const el = h('div', { class: `buttons ${options.class || ''}` }, controls);
		return this.add(el, options, () => {
			items.forEach(({ enabled }, i) => {
				if (enabled) controls[i].disabled = !enabled();
			});
		});
	}

	/** Any element, with an optional function to keep it up to date. */
	custom(el, update, options = {}) {
		return this.add(el, options, update);
	}
}

function numberBox({ id, step, min, max, get, set, label }) {
	const el = h('input', { type: 'number', id, step, min, max, 'aria-label': label });
	const sync = () => {
		if (document.activeElement !== el) el.value = trim(get(), step);
	};
	el.addEventListener('change', () => {
		let value = el.valueAsNumber;
		if (Number.isFinite(value)) {
			if (min !== undefined) value = Math.max(min, value);
			if (max !== undefined) value = Math.min(max, value);
			set(value);
		}
		el.value = trim(get(), step);
	});
	el.addEventListener('keydown', (event) => event.key === 'Enter' && el.blur());
	return { el, sync };
}
