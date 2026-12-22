import { CustomBlending, OneFactor, ShaderMaterial, SrcColorFactor, ZeroFactor } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

export const AO_GLSL = /* glsl */ `
	// Occlusion scales linear light, but is applied to an already encoded image.
	float encodeOcclusion( float ao, float strength ) {
		return pow( mix( 1.0, clamp( ao, 0.0, 1.0 ), strength ), 1.0 / 2.2 );
	}
`;

/** Ground-truth ambient occlusion of the model alone, as a texture. */
export class AmbientOcclusion {
	constructor(viewer) {
		this.viewer = viewer;
		this.pass = null;
		this.hidden = [];
		this.quad = new FullScreenQuad(
			new ShaderMaterial({
				uniforms: { tAO: { value: null }, strength: { value: 1 } },
				vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`,
				fragmentShader: `
					varying vec2 vUv; uniform sampler2D tAO; uniform float strength;
					${AO_GLSL}
					void main() { gl_FragColor = vec4( vec3( encodeOcclusion( texture2D( tAO, vUv ).r, strength ) ), 1.0 ); }
				`,
				depthTest: false,
				depthWrite: false,
				blending: CustomBlending,
				blendSrc: ZeroFactor,
				blendDst: SrcColorFactor,
				blendSrcAlpha: ZeroFactor,
				blendDstAlpha: OneFactor,
			}),
		);
	}

	/** @return {Texture} occlusion in the red channel, 1 = open */
	compute(camera, width, height, radius) {
		const { scene, renderer } = this.viewer;
		if (!this.pass) {
			this.pass = new GTAOPass(scene, camera, width, height);
			this.pass.output = GTAOPass.OUTPUT.Off;
			// Glass, the shadow floor, the backdrop and editor helpers do not occlude.
			this.pass._overrideVisibility = () => this.hideNonOccluders();
			this.pass._restoreVisibility = () => this.restore();
		}
		const { pass } = this;
		pass.camera = camera;
		if (pass.width !== width || pass.height !== height) pass.setSize(width, height);

		const perspective = camera.isPerspectiveCamera ? 1 : 0;
		if (pass.gtaoMaterial.defines.PERSPECTIVE_CAMERA !== perspective) {
			pass.gtaoMaterial.defines.PERSPECTIVE_CAMERA = perspective;
			pass.gtaoMaterial.needsUpdate = true;
		}
		pass.updateGtaoMaterial({
			radius: radius * 0.18,
			distanceExponent: 1,
			thickness: radius * 0.18,
			scale: 1,
			samples: 16,
			distanceFallOff: 1,
			screenSpaceRadius: false,
		});
		// Same denoise footprint relative to the picture at any resolution.
		pass.updatePdMaterial({ radius: Math.max(4, height / 180), samples: 16 });

		const target = renderer.getRenderTarget();
		pass.render(renderer, null, null);
		renderer.setRenderTarget(target);
		return pass.gtaoMap;
	}

	/** Multiplies the occlusion over the current render target. */
	draw(texture, strength) {
		const { renderer } = this.viewer;
		const { uniforms } = this.quad.material;
		uniforms.tAO.value = texture;
		uniforms.strength.value = strength;
		const { autoClear } = renderer;
		renderer.autoClear = false;
		this.quad.render(renderer);
		renderer.autoClear = autoClear;
	}

	hideNonOccluders() {
		const hide = (node) => {
			if (node.visible) {
				node.visible = false;
				this.hidden.push(node);
			}
		};
		this.viewer.editorObjects.forEach(hide);
		hide(this.viewer.rig.floor);
		hide(this.viewer.backdrop.gradient);
		this.viewer.content?.traverse((node) => {
			if (node.isPoints || node.isLine) hide(node);
			else if (node.isMesh) {
				const material = Array.isArray(node.material) ? node.material[0] : node.material;
				// Only hide leaf meshes, so solid children keep contributing.
				if ((material.transparent || material.transmission > 0) && !node.children.length) {
					hide(node);
				}
			}
		});
	}

	restore() {
		this.hidden.forEach((node) => (node.visible = true));
		this.hidden.length = 0;
	}

	dispose() {
		if (this.pass) {
			this.pass.depthTexture.dispose();
			this.pass.dispose();
			this.pass.gtaoMaterial.dispose();
			this.pass = null;
		}
	}
}
