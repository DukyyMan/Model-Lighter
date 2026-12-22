/** Scheduling helpers for long renders. */

let ticker = null;
const waiting = new Map();
let ticket = 0;

/**
 * A timer that keeps its pace in background tabs. Browsers slow window timers to
 * once a second or worse there, which would stall an export the user has left
 * running; timers inside a worker are not slowed.
 */
export function sleep(ms) {
	if (!ticker) {
		try {
			const source = 'onmessage=e=>setTimeout(()=>postMessage(e.data.id),e.data.ms)';
			const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
			ticker = new Worker(url);
			ticker.onmessage = ({ data }) => {
				waiting.get(data)?.();
				waiting.delete(data);
			};
		} catch {
			ticker = 'unavailable';
		}
	}
	if (ticker === 'unavailable') return new Promise((resolve) => setTimeout(resolve, ms));
	return new Promise((resolve) => {
		waiting.set(++ticket, resolve);
		ticker.postMessage({ id: ticket, ms });
	});
}

const channel = new MessageChannel();
const queue = [];
channel.port1.onmessage = () => queue.shift()?.();

/** Lets the browser handle input and paint, then continues as soon as it can. */
export function yieldToBrowser() {
	return new Promise((resolve) => {
		queue.push(resolve);
		channel.port2.postMessage(0);
	});
}

export class CancelledError extends Error {
	constructor() {
		super('Cancelled.');
		this.name = 'CancelledError';
	}
}

export function throwIfAborted(signal) {
	if (signal?.aborted) throw new CancelledError();
}
