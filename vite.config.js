import { createReadStream, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig } from 'vite';

const require = createRequire(import.meta.url);
const LIBS = join(dirname(require.resolve('three')), '../examples/jsm/libs');

/** Decoders that three.js loads at run time, served with the app so models open offline. */
const DECODERS = {
	'decoders/draco/draco_wasm_wrapper.js': 'draco/gltf/draco_wasm_wrapper.js',
	'decoders/draco/draco_decoder.wasm': 'draco/gltf/draco_decoder.wasm',
	'decoders/draco/draco_decoder.js': 'draco/gltf/draco_decoder.js',
	'decoders/basis/basis_transcoder.js': 'basis/basis_transcoder.js',
	'decoders/basis/basis_transcoder.wasm': 'basis/basis_transcoder.wasm',
};

function decoders() {
	return {
		name: 'three-decoders',
		configureServer(server) {
			const { base } = server.config;
			server.middlewares.use((req, res, next) => {
				const path = req.url.split('?')[0];
				const source = path.startsWith(base) && DECODERS[path.slice(base.length)];
				if (!source) return next();
				res.setHeader(
					'Content-Type',
					source.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
				);
				createReadStream(join(LIBS, source)).pipe(res);
			});
		},
		generateBundle() {
			for (const [fileName, source] of Object.entries(DECODERS)) {
				this.emitFile({
					type: 'asset',
					fileName,
					source: readFileSync(join(LIBS, source)),
				});
			}
		},
	};
}

export default defineConfig({
	base: '/Model-Lighter/', // The GitHub Pages address. Elsewhere, build with --base=./
	plugins: [decoders()],
	build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
