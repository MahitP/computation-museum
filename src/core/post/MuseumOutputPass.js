import { Color, RawShaderMaterial, UniformsUtils, Vector3 } from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OutputShader } from 'three/addons/shaders/OutputShader.js';
import {
  GRADE, VIGNETTE, DITHER_LSB, START_COMPRESSION, DESATURATION,
} from '../DisplayTransform.js';
import { GROUND } from '../../world/cutaway.js';

/**
 * three's OutputShader, plus the museum's finishing in the same full-screen draw:
 * a lift/gain grade, a multiplicative vignette and a triangular dither.
 *
 * The order is the one `DisplayTransform.displayedLuminance` models, so a contrast
 * or bloom claim tested there is a claim about this shader:
 *
 *  1. Tone map (whichever curve the renderer asks for; the museum uses Neutral,
 *     without its black offset: see `neutralToneMap`).
 *  2. Grade, `rgb * gain + lift * (1 - rgb)`, on tone-mapped linear colour.
 *  3. Vignette, multiplying only: 1 - amount * smoothstep(inner, outer, r), with r
 *     the distance from the centre scaled so a corner is 1. three's VignetteShader
 *     mixes toward grey instead, which *brightens* a dark corner (audit-3); this
 *     can only darken: by 16% in the very corner, and not at all within 0.45 of
 *     the way from the centre to a corner.
 *  4. sRGB encode.
 *  5. Dither, after the encode, because what it hides is the 8-bit quantisation
 *     of the encoded value. The sky's horizon band and the fog it melts into are
 *     long, nearly flat gradients of a dim grey, exactly where 8 bits band.
 *     Triangular noise of one LSB each way (two uniform hashes summed, minus 1)
 *     removes the bands without a visible grain. It makes both the mean and the
 *     power of the quantisation error independent of the signal; rectangular
 *     noise fixes only the mean, so its grain would come and go across a ramp.
 *
 * The constants come from DisplayTransform and nothing here restates them.
 *
 * The noise is static, not animated: a frame-varying dither would shimmer on a
 * still image, and nothing in a still image needs it to move. The second hash is
 * Dave Hoskins' sine-free hash rather than `fract(sin(x) * 43758.5)`, because
 * `sin` of a large argument loses its low bits on many mobile GPUs and the
 * pattern it returns at gl_FragCoord in the thousands is visibly structured.
 */
export const MuseumOutputShader = {
  name: 'MuseumOutputShader',

  uniforms: {
    ...UniformsUtils.clone(OutputShader.uniforms),
    uLift: { value: new Vector3(...GRADE.lift) },
    uGain: { value: new Vector3(...GRADE.gain) },
    uVignette: { value: VIGNETTE.amount },
    uVignetteInner: { value: VIGNETTE.inner },
    uVignetteOuter: { value: VIGNETTE.outer },
    uDitherLsb: { value: DITHER_LSB },
    /** 1 while the arrival shows the building on the front page's colour, else 0. */
    uGroundOn: { value: 0 },
    uGround: { value: new Color(GROUND) },
  },

  vertexShader: OutputShader.vertexShader,

  fragmentShader: /* glsl */`
    precision highp float;

    uniform sampler2D tDiffuse;
    uniform vec3 uLift;
    uniform vec3 uGain;
    uniform float uVignette;
    uniform float uVignetteInner;
    uniform float uVignetteOuter;
    uniform float uDitherLsb;
    uniform float uGroundOn;
    uniform vec3 uGround;

    #include <tonemapping_pars_fragment>
    #include <colorspace_pars_fragment>

    varying vec2 vUv;

    // DisplayTransform.neutralToneMap: Khronos Neutral without the black offset.
    vec3 MuseumNeutral( vec3 color ) {
      const float start = ${START_COMPRESSION.toFixed(6)};
      const float d = 1.0 - start;
      color *= toneMappingExposure;
      float peak = max( color.r, max( color.g, color.b ) );
      if ( peak < start ) return color;
      float newPeak = 1.0 - d * d / ( peak + d - start );
      color *= newPeak / peak;
      float g = 1.0 - 1.0 / ( ${DESATURATION.toFixed(6)} * ( peak - newPeak ) + 1.0 );
      return mix( color, vec3( newPeak ), g );
    }

    // Interleaved gradient noise (Jimenez 2014): uniform on [0, 1), well spread.
    float ign( vec2 p ) {
      return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
    }

    // Hash without sine (Hoskins): uniform on [0, 1), stable at large coordinates.
    float hash12( vec2 p ) {
      vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
      p3 += dot( p3, p3.yzx + 33.33 );
      return fract( ( p3.x + p3.y ) * p3.z );
    }

    void main() {

      gl_FragColor = texture2D( tDiffuse, vUv );

      // The front page's marigold is brighter than the tone curve lets a saturated
      // colour be, so where the arrival's background shows it is put back afterwards.
      float ground = uGroundOn * ( 1.0 - smoothstep( 0.02, 0.2, distance( gl_FragColor.rgb, uGround ) ) );

      // tone mapping

      #ifdef LINEAR_TONE_MAPPING

        gl_FragColor.rgb = LinearToneMapping( gl_FragColor.rgb );

      #elif defined( REINHARD_TONE_MAPPING )

        gl_FragColor.rgb = ReinhardToneMapping( gl_FragColor.rgb );

      #elif defined( CINEON_TONE_MAPPING )

        gl_FragColor.rgb = CineonToneMapping( gl_FragColor.rgb );

      #elif defined( ACES_FILMIC_TONE_MAPPING )

        gl_FragColor.rgb = ACESFilmicToneMapping( gl_FragColor.rgb );

      #elif defined( AGX_TONE_MAPPING )

        gl_FragColor.rgb = AgXToneMapping( gl_FragColor.rgb );

      #elif defined( NEUTRAL_TONE_MAPPING )

        gl_FragColor.rgb = MuseumNeutral( gl_FragColor.rgb );

      #elif defined( CUSTOM_TONE_MAPPING )

        gl_FragColor.rgb = CustomToneMapping( gl_FragColor.rgb );

      #endif

      // grade, on tone-mapped linear colour

      gl_FragColor.rgb = gl_FragColor.rgb * uGain + uLift * ( 1.0 - gl_FragColor.rgb );

      // multiplicative vignette: r is 1 in a corner

      float r = length( vUv - 0.5 ) * 1.41421356;
      gl_FragColor.rgb *= 1.0 - uVignette * smoothstep( uVignetteInner, uVignetteOuter, r );

      gl_FragColor.rgb = mix( gl_FragColor.rgb, uGround, ground );

      // color space

      #ifdef SRGB_TRANSFER

        gl_FragColor = sRGBTransferOETF( gl_FragColor );

      #endif

      // triangular dither over [-1, 1) LSB, on the encoded value

      float n = ign( gl_FragCoord.xy ) + hash12( gl_FragCoord.xy + 71.3 ) - 1.0;
      gl_FragColor.rgb += n * uDitherLsb;

    }`,
};

/**
 * OutputPass with `MuseumOutputShader` in place of `OutputShader`.
 *
 * Extending OutputPass, rather than writing a ShaderPass, keeps everything three
 * already does right at the end of the chain: `isOutputPass`, reading the
 * exposure and the tone-mapping curve from the renderer each frame, and rebuilding
 * the tone-map and sRGB defines when either changes. Only the material is swapped.
 * `render()` writes `this.uniforms` and `this.material.defines`, so both are
 * replaced together, and the quad is pointed at the new material.
 */
export class MuseumOutputPass extends OutputPass {
  constructor() {
    super();
    this.material.dispose();

    this.uniforms = UniformsUtils.clone(MuseumOutputShader.uniforms);
    this.material = new RawShaderMaterial({
      name: MuseumOutputShader.name,
      uniforms: this.uniforms,
      vertexShader: MuseumOutputShader.vertexShader,
      fragmentShader: MuseumOutputShader.fragmentShader,
    });
    this._fsQuad.material = this.material;
  }
}
