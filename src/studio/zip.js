/**
 * Minimal ZIP reader/writer for project files and image sequences. Entries are
 * written uncompressed: the payloads (GLB, PNG, JPG) are already compressed.
 */

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
	for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
	return n;
});

export function crc32(bytes) {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

const UTF8 = 0x0800;
const LIMIT = 0xffffffff;

function header(signature, size) {
	const view = new DataView(new ArrayBuffer(size));
	view.setUint32(0, signature, true);
	return view;
}

export class ZipWriter {
	constructor() {
		this.parts = [];
		this.entries = [];
		this.offset = 0;
	}

	/**
	 * @param {string} name
	 * @param {Blob|Uint8Array} data
	 */
	async add(name, data) {
		const bytes = data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());
		const path = new TextEncoder().encode(name);
		if (this.offset + bytes.length + path.length + 30 > LIMIT || this.entries.length >= 65534) {
			throw new Error('The archive would exceed the 4 GB ZIP limit.');
		}
		const crc = crc32(bytes);
		const local = header(0x04034b50, 30);
		local.setUint16(4, 20, true);
		local.setUint16(6, UTF8, true);
		local.setUint32(14, crc, true);
		local.setUint32(18, bytes.length, true);
		local.setUint32(22, bytes.length, true);
		local.setUint16(26, path.length, true);
		this.entries.push({ path, crc, size: bytes.length, offset: this.offset });
		// Blobs let the browser spill large archives to disk instead of the JS heap.
		this.parts.push(local.buffer, path, data instanceof Uint8Array ? new Blob([data]) : data);
		this.offset += 30 + path.length + bytes.length;
	}

	finish(type = 'application/zip') {
		const start = this.offset;
		let size = 0;
		for (const { path, crc, size: length, offset } of this.entries) {
			const entry = header(0x02014b50, 46);
			entry.setUint16(4, 20, true);
			entry.setUint16(6, 20, true);
			entry.setUint16(8, UTF8, true);
			entry.setUint32(16, crc, true);
			entry.setUint32(20, length, true);
			entry.setUint32(24, length, true);
			entry.setUint16(28, path.length, true);
			entry.setUint32(42, offset, true);
			this.parts.push(entry.buffer, path);
			size += 46 + path.length;
		}
		const end = header(0x06054b50, 22);
		end.setUint16(8, this.entries.length, true);
		end.setUint16(10, this.entries.length, true);
		end.setUint32(12, size, true);
		end.setUint32(16, start, true);
		this.parts.push(end.buffer);
		return new Blob(this.parts, { type });
	}
}

/**
 * @param {Blob} blob
 * @return {Promise<Map<string, Blob>>}
 */
export async function readZip(blob) {
	const tailStart = Math.max(0, blob.size - 65557);
	const tail = new DataView(await blob.slice(tailStart).arrayBuffer());
	let end = tail.byteLength - 22;
	while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
	if (end < 0) throw new Error('This is not a valid project archive.');

	const count = tail.getUint16(end + 10, true);
	const start = tail.getUint32(end + 16, true);
	const size = tail.getUint32(end + 12, true);
	const directory = new DataView(await blob.slice(start, start + size).arrayBuffer());
	const files = new Map();

	for (let i = 0, p = 0; i < count; i++) {
		if (p + 46 > directory.byteLength || directory.getUint32(p, true) !== 0x02014b50) {
			throw new Error('The project archive is damaged.');
		}
		const method = directory.getUint16(p + 10, true);
		const packed = directory.getUint32(p + 20, true);
		const nameLength = directory.getUint16(p + 28, true);
		const extra = directory.getUint16(p + 30, true) + directory.getUint16(p + 32, true);
		const offset = directory.getUint32(p + 42, true);
		const name = new TextDecoder().decode(new Uint8Array(directory.buffer, p + 46, nameLength));
		p += 46 + nameLength + extra;

		const local = new DataView(await blob.slice(offset, offset + 30).arrayBuffer());
		const data = offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
		let body = blob.slice(data, data + packed);
		if (body.size !== packed) throw new Error('The project archive is incomplete.');
		if (method === 8) {
			// Not written by us, but someone may have re-zipped the project.
			const stream = body.stream().pipeThrough(new DecompressionStream('deflate-raw'));
			body = await new Response(stream).blob();
		} else if (method !== 0) {
			throw new Error('The project archive uses an unsupported compression method.');
		}
		if (!name.endsWith('/')) files.set(name, body);
	}
	return files;
}
