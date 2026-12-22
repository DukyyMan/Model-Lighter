import { Color, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';

export const BACKGROUND_MODES = [
	{ id: 'original', label: 'Original' },
	{ id: 'solid', label: 'Solid' },
	{ id: 'gradient', label: 'Gradient' },
	{ id: 'transparent', label: 'Transparent' },
];
export const MAX_STOPS = 5;

/**
 * What the camera sees behind the model. Purely visual: scene.environment, which
 * lights the model, is never touched, so every mode is lit identically.
 */
export class Backdrop {
	constructor(scene) {
		this.scene = scene;
		this.solid = new Color();
		this.transparent = false;

		// The gradient is evaluated per pixel at output resolution, not stretched
		// from a texture, and dithered so it does not band.
		this.gradient = new Mesh(
			new PlaneGeometry(2, 2),
			new ShaderMaterial({
				name: 'GradientBackdrop',
				depthTest: false,
				depthWrite: false,
				toneMapped: false,
				uniforms: {
					region: { value: new Vector4(0, 0, 1, 1) },
					axis: { value: new Vector2(0, 1) },
					radial: { value: false },
					count: { value: 2 },
					colors: { value: Array.from({ length: MAX_STOPS }, () => new Vector3()) },
					stops: { value: new Array(MAX_STOPS).fill(1) },
				},
				vertexShader: /* glsl */ `
					void main() { gl_Position = vec4( position.xy, 1.0, 1.0 ); }
				`,
				fragmentShader: /* glsl */ `
					uniform vec4 region;
					uniform vec2 axis;
					uniform bool radial;
					uniform int count;
					uniform vec3 colors[ ${MAX_STOPS} ];
					uniform float stops[ ${MAX_STOPS} ];
					void main() {
						vec2 p = gl_FragCoord.xy - region.xy - region.zw * 0.5;
						float t = radial
							? length( p ) / ( length( region.zw ) * 0.5 )
							: dot( p, axis ) / dot( abs( axis ), region.zw ) + 0.5;
						vec3 color = colors[ 0 ];
						for ( int i = 1; i < ${MAX_STOPS}; i ++ ) {
							if ( i >= count ) break;
							float span = max( stops[ i ] - stops[ i - 1 ], 1e-5 );
							color = mix( color, colors[ i ], clamp( ( t - stops[ i - 1 ] ) / span, 0.0, 1.0 ) );
						}
						float grain = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
						color = clamp( color + ( grain - 0.5 ) / 255.0, 0.0, 1.0 );
						// Colours are picked and blended in sRGB, as in any paint program.
						vec3 linear = mix( pow( ( color + 0.055 ) / 1.055, vec3( 2.4 ) ), color / 12.92, step( color, vec3( 0.04045 ) ) );
						gl_FragColor = vec4( linear, 1.0 );
						#include <colorspace_fragment>
					}
				`,
			}),
		);
		this.gradient.name = 'gradient_backdrop';
		this.gradient.frustumCulled = false;
		this.gradient.renderOrder = -1000;
		this.gradient.visible = false;
		scene.add(this.gradient);
	}

	/**
	 * @param {Object} state background settings
	 * @param {Color|Texture} original the viewer's own background
	 */
	apply(state, original) {
		const { mode } = state;
		this.transparent = mode === 'transparent';
		this.gradient.visible = mode === 'gradient';
		this.scene.background =
			mode === 'original' ? original : mode === 'solid' ? this.solid.set(state.color) : null;

		if (mode === 'gradient') {
			const { uniforms } = this.gradient.material;
			const stops = [...state.gradient.stops].sort((a, b) => a.position - b.position);
			const angle = (state.gradient.angle * Math.PI) / 180; // As in CSS: 0° up, 90° right.
			uniforms.axis.value.set(Math.sin(angle), Math.cos(angle));
			uniforms.radial.value = state.gradient.type === 'radial';
			uniforms.count.value = stops.length;
			stops.forEach((stop, i) => {
				const hex = parseInt(stop.color.slice(1), 16);
				uniforms.colors.value[i]
					.set(hex >> 16, (hex >> 8) & 255, hex & 255)
					.divideScalar(255);
				uniforms.stops.value[i] = stop.position;
			});
		}
	}

	/** Pixel rectangle (origin bottom left) of the full picture, relative to the render target. */
	setRegion(x, y, width, height) {
		this.gradient.material.uniforms.region.value.set(x, y, width, height);
	}
}
