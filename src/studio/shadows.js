/**
 * Soft shadows and the shadow-catching floor.
 *
 * Three.js' stock PCF filter only blurs by a few shadow-map texels, so softness
 * would depend on shadow-map resolution and stay hard at high quality. This
 * replaces it with percentage-closer soft shadows: sharp at the point of
 * contact, softer with distance, and the same shape at any map size.
 *
 * It only affects lights that cast shadows, which are only ever the studio's.
 */
import {
	CircleGeometry,
	Mesh,
	ShaderChunk,
	ShaderMaterial,
	UniformsLib,
	UniformsUtils,
} from 'three';

/**
 * `light.shadow.radius` reaches the shader as one float. It carries both the
 * light's angular size (UV blur per unit of normalised depth, below 1024) and
 * the anti-aliasing sample index, which rotates the sampling pattern so the
 * grain averages away in multi-sample renders.
 */
export const encodeShadowRadius = (size, sample) => sample * 1024 + Math.min(size, 1023);

const FILTER = /* glsl */ `
		#if defined( SHADOWMAP_TYPE_PCF )

			float lightSize = mod( shadowRadius, 1024.0 );
			float phase = floor( shadowRadius / 1024.0 );
			float grain = fract( 52.9829189 * fract( dot( gl_FragCoord.xy + 5.588238 * phase, vec2( 0.06711056, 0.00583715 ) ) ) );
			float spin = 6.2831853 * fract( grain + phase * 0.61803399 );
			float ring = fract( grain * 13.37 + phase * 0.75487766 ); // Moves the samples in and out.
			float texel = 1.0 / shadowMapSize.x;

			// 1. Average distance of whatever is blocking the light.
			float searchRadius = clamp( lightSize * min( shadowCoord.z, 0.2 ), texel, 0.12 );
			float blockerSum = 0.0;
			float blockers = 0.0;
			// Denser toward the middle, so that small blockers are not missed at random.
			for ( int i = 0; i < 20; i ++ ) {
				float r = ( float( i ) + ring ) / 20.0;
				float a = float( i ) * 2.39996323 + spin;
				vec2 offset = vec2( cos( a ), sin( a ) ) * r * searchRadius;
				float bias = clamp( dot( offset, planeSlope ), - 0.02, 0.02 );
				float depth = unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + offset ) );
				if ( depth < shadowCoord.z + bias ) {
					blockerSum += depth - bias;
					blockers += 1.0;
				}
			}

			// 2. Blur in proportion to the gap between blocker and surface.
			if ( blockers > 0.0 ) {
				float gap = max( shadowCoord.z - blockerSum / blockers, 0.0 );
				float blur = clamp( lightSize * gap, texel * 1.25, 0.12 );
				shadow = 0.0;
				for ( int i = 0; i < 32; i ++ ) {
					float r = sqrt( ( float( i ) + ring ) / 32.0 );
					float a = float( i ) * 2.39996323 + spin;
					vec2 offset = vec2( cos( a ), sin( a ) ) * r * blur;
					float bias = clamp( dot( offset, planeSlope ), - 0.02, 0.02 );
					shadow += texture2DCompare( shadowMap, shadowCoord.xy + offset, shadowCoord.z + bias );
				}
				shadow /= 32.0;
			}

`;

// Slope of the receiving surface in shadow space, so a wide blur does not make
// surfaces shadow themselves. Derivatives must be taken outside the branch.
const SLOPE = /* glsl */ `
		vec3 slopeX = dFdx( shadowCoord.xyz );
		vec3 slopeY = dFdy( shadowCoord.xyz );
		float slopeDet = slopeX.x * slopeY.y - slopeX.y * slopeY.x;
		vec2 planeSlope = abs( slopeDet ) < 1e-14 ? vec2( 0.0 ) : vec2(
			slopeY.y * slopeX.z - slopeX.y * slopeY.z,
			slopeX.x * slopeY.z - slopeY.x * slopeX.z
		) / slopeDet;

		if ( frustumTest ) {
`;

let installed = false;

export function installSoftShadows() {
	if (installed) return;
	const chunk = ShaderChunk.shadowmap_pars_fragment;
	const start = chunk.indexOf('#if defined( SHADOWMAP_TYPE_PCF )');
	const end = chunk.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )', start);
	const test = chunk.indexOf('if ( frustumTest ) {');
	if (start < 0 || end < 0 || test < 0 || test > start) {
		// A future Three.js changed its shader. Stock shadows still work.
		console.warn('[Model Lighter] Soft shadow filter not installed: unknown Three.js version.');
		return;
	}
	ShaderChunk.shadowmap_pars_fragment =
		chunk.slice(0, test) +
		SLOPE.trim() +
		chunk.slice(test + 'if ( frustumTest ) {'.length, start) +
		FILTER.trim() +
		'\n\n\t\t' +
		chunk.slice(end);
	installed = true;
}

/**
 * An invisible floor that shows only shadows. Unlike THREE.ShadowMaterial it
 * weighs each shadow by how much light it actually removes, so a dim rim light
 * does not leave as dark a mark as the key light. Its output is black with
 * varying alpha, which is what transparent exports need.
 */
export function createShadowFloor() {
	const material = new ShaderMaterial({
		name: 'ShadowFloor',
		lights: true,
		transparent: true,
		depthWrite: false,
		toneMapped: false,
		uniforms: UniformsUtils.merge([
			UniformsLib.lights,
			{ environmentLight: { value: 0 }, fadeRadius: { value: 1 } },
		]),
		vertexShader: /* glsl */ `
			#include <common>
			#include <shadowmap_pars_vertex>
			varying vec3 vViewPosition;
			varying vec2 vFloor;
			void main() {
				#include <beginnormal_vertex>
				#include <defaultnormal_vertex>
				#include <begin_vertex>
				#include <project_vertex>
				#include <worldpos_vertex>
				#include <shadowmap_vertex>
				vViewPosition = - mvPosition.xyz;
				vFloor = position.xy;
			}
		`,
		fragmentShader: /* glsl */ `
			uniform float environmentLight;
			uniform float fadeRadius;
			varying vec3 vViewPosition;
			varying vec2 vFloor;
			#include <common>
			#include <packing>
			#include <bsdfs>
			#include <lights_pars_begin>
			#include <shadowmap_pars_fragment>

			void main() {
				const vec3 LUMA = vec3( 0.2126, 0.7152, 0.0722 );
				vec3 up = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
				float open = environmentLight + dot( ambientLightColor, LUMA ) + 1e-4;
				float lit = open;
				float energy;
				float visible;

				#if NUM_DIR_LIGHTS > 0
					DirectionalLight directionalLight;
					#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
						DirectionalLightShadow directionalLightShadow;
					#endif
					#pragma unroll_loop_start
					for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
						directionalLight = directionalLights[ i ];
						energy = max( dot( up, directionalLight.direction ), 0.0 ) * dot( directionalLight.color, LUMA );
						visible = 1.0;
						#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
							directionalLightShadow = directionalLightShadows[ i ];
							visible = getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] );
						#endif
						open += energy;
						lit += energy * visible;
					}
					#pragma unroll_loop_end
				#endif

				#if NUM_SPOT_LIGHTS > 0
					SpotLight spotLight;
					IncidentLight incident;
					#if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0
						SpotLightShadow spotLightShadow;
					#endif
					#pragma unroll_loop_start
					for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
						spotLight = spotLights[ i ];
						getSpotLightInfo( spotLight, - vViewPosition, incident );
						energy = max( dot( up, incident.direction ), 0.0 ) * dot( incident.color, LUMA );
						visible = 1.0;
						#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
							spotLightShadow = spotLightShadows[ i ];
							visible = getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] );
						#endif
						open += energy;
						lit += energy * visible;
					}
					#pragma unroll_loop_end
				#endif

				float fade = 1.0 - smoothstep( 0.6, 1.0, length( vFloor ) / fadeRadius );
				gl_FragColor = vec4( 0.0, 0.0, 0.0, ( 1.0 - lit / open ) * fade );
			}
		`,
	});

	const floor = new Mesh(new CircleGeometry(1, 64), material);
	floor.name = 'shadow_floor';
	floor.rotation.x = -Math.PI / 2;
	floor.receiveShadow = true;
	floor.renderOrder = -1; // Before other transparent objects, which may stand on it.
	return floor;
}
