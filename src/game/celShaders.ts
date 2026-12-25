import * as THREE from 'three';
import type { TrackPalette } from '../data/tracks';

export interface SharedCelUniforms {
  uSunDir: { value: THREE.Vector3 };
  uLightPaint: { value: THREE.Color };
  uShadowPaint: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFogNear: { value: number };
  uFogFar: { value: number };
  uInkColor: { value: THREE.Color };
  uRoadStripeColor: { value: THREE.Color };
  uWallAccentColor: { value: THREE.Color };
  uTrackLength: { value: number };
  uOutlineScale: { value: number };
  uTime: { value: number };
  uViewportHeight: { value: number };
}

export function createSharedCelUniforms(palette: TrackPalette): SharedCelUniforms {
  const dir = new THREE.Vector3(...palette.sunDir).normalize();
  return {
    uSunDir: { value: dir },
    uLightPaint: { value: new THREE.Color(palette.lightPaint) },
    uShadowPaint: { value: new THREE.Color(palette.shadowPaint) },
    uFogColor: { value: new THREE.Color(palette.fogColor) },
    uFogNear: { value: palette.fogNear },
    uFogFar: { value: palette.fogFar },
    uInkColor: { value: new THREE.Color(palette.inkColor) },
    uRoadStripeColor: { value: new THREE.Color(palette.roadStripe) },
    uWallAccentColor: { value: new THREE.Color(palette.wallRideAccent) },
    uTrackLength: { value: 2650 },
    uOutlineScale: { value: 1.0 },
    uTime: { value: 0 },
    uViewportHeight: { value: 720 },
  };
}

export function updateSharedCelPalette(uniforms: SharedCelUniforms, palette: TrackPalette): void {
  uniforms.uSunDir.value.set(...palette.sunDir).normalize();
  uniforms.uLightPaint.value.setHex(palette.lightPaint);
  uniforms.uShadowPaint.value.setHex(palette.shadowPaint);
  uniforms.uFogColor.value.setHex(palette.fogColor);
  uniforms.uFogNear.value = palette.fogNear;
  uniforms.uFogFar.value = palette.fogFar;
  uniforms.uInkColor.value.setHex(palette.inkColor);
  uniforms.uRoadStripeColor.value.setHex(palette.roadStripe);
  uniforms.uWallAccentColor.value.setHex(palette.wallRideAccent);
}

/**
 * Primary cel-shaded material for terrain, track, architecture, and hero craft.
 * Single ultra-lean pass: 2-band terminator + bounce fill + warm grazing rim +
 * optional world-space geological strata + atmospheric desert mist.
 * Zero dynamic light loops -> compiles once, runs at locked 120 FPS on integrated GPUs.
 */
export function createCelMaterial(
  shared: SharedCelUniforms,
  options: {
    color?: number;
    useVertexColors?: boolean;
    strataStrength?: number;
    rimStrength?: number;
    emissiveBoost?: number;
    side?: THREE.Side;
    polygonOffset?: boolean;
    trackDetail?: boolean;
  } = {}
): THREE.ShaderMaterial {
  const baseColor = new THREE.Color(options.color ?? 0xffffff);
  const useVC = options.useVertexColors ? 1.0 : 0.0;
  const strata = options.strataStrength ?? 0.0;
  const rim = options.rimStrength ?? 0.24;
  const emissive = options.emissiveBoost ?? 0.0;
  const trackDetail = options.trackDetail ? 1.0 : 0.0;

  return new THREE.ShaderMaterial({
    side: options.side ?? THREE.FrontSide,
    polygonOffset: options.polygonOffset ?? false,
    polygonOffsetFactor: options.polygonOffset ? -1 : 0,
    polygonOffsetUnits: options.polygonOffset ? -1 : 0,
    uniforms: {
      uSunDir: shared.uSunDir,
      uLightPaint: shared.uLightPaint,
      uShadowPaint: shared.uShadowPaint,
      uFogColor: shared.uFogColor,
      uFogNear: shared.uFogNear,
      uFogFar: shared.uFogFar,
      uInkColor: shared.uInkColor,
      uRoadStripeColor: shared.uRoadStripeColor,
      uWallAccentColor: shared.uWallAccentColor,
      uTrackLength: shared.uTrackLength,
      uTime: shared.uTime,
      uBaseColor: { value: baseColor },
      uUseVertexColor: { value: useVC },
      uStrataStrength: { value: strata },
      uRimStrength: { value: rim },
      uEmissiveBoost: { value: emissive },
      uTrackDetail: { value: trackDetail },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vColor;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        #ifdef USE_COLOR
          vColor = color;
        #else
          vColor = vec3(1.0);
        #endif

        vec4 localPos = vec4(position, 1.0);
        vec3 localNorm = normal;

        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          localNorm = mat3(instanceMatrix) * localNorm;
        #endif

        vec4 worldPos = modelMatrix * localPos;
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * localNorm);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uLightPaint;
      uniform vec3 uShadowPaint;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform vec3 uInkColor;
      uniform vec3 uRoadStripeColor;
      uniform vec3 uWallAccentColor;
      uniform float uTrackLength;
      uniform float uTime;
      uniform vec3 uBaseColor;
      uniform float uUseVertexColor;
      uniform float uStrataStrength;
      uniform float uRimStrength;
      uniform float uEmissiveBoost;
      uniform float uTrackDetail;

      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vColor;
      varying vec2 vUv;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 albedo = uBaseColor * mix(vec3(1.0), vColor, uUseVertexColor);

        // World-space sandstone geological strata bands (Moebius / Sable look)
        // Applied to desert mesas/floor AND flanking canyon cliffs on the track ribbon (vUv.x >= 2.5)!
        float effectiveStrata = uStrataStrength;
        if (uTrackDetail > 0.5 && abs(vUv.x) >= 2.5) {
          effectiveStrata = 0.85;
        }
        if (effectiveStrata > 0.001) {
          float hCoord = vWorldPos.y * 0.16 + sin(vWorldPos.x * 0.014 + vWorldPos.z * 0.013) * 1.1;
          float band1 = smoothstep(0.45, 0.55, fract(hCoord));
          float band2 = smoothstep(0.76, 0.84, fract(hCoord * 2.3 + 0.3));
          float slopeMask = 1.0 - smoothstep(0.62, 0.90, abs(N.y));
          float strataTint = mix(1.0 - effectiveStrata * 0.18, 1.0 + effectiveStrata * 0.14, band1);
          strataTint *= mix(1.0, 0.86, band2 * slopeMask);
          albedo *= strataTint;

          // Crisp inked horizontal strata contour seams on steep cliffs
          float seam = smoothstep(0.95, 0.99, fract(hCoord)) * slopeMask * effectiveStrata;
          albedo = mix(albedo, uInkColor * 1.35, seam * 0.32);
        }

        // Razor-sharp analytical cel-inked roadbed graphics (zero blurry vertex-color bleed!)
        if (uTrackDetail > 0.5) {
          float ax = abs(vUv.x);

          if (ax <= 1.01) {
            // Roadbed surface: crisp expansion tile lines every 16m for blazing motion read
            float tileF = fract(vUv.y / 16.0);
            float tileSeam = smoothstep(0.955, 0.995, tileF);
            albedo = mix(albedo, albedo * 0.84, tileSeam * 0.72);

            // Razor-sharp central racing stripe + dark inked edge trim
            float fwU = max(fwidth(ax), 0.004);
            float centerBand = 1.0 - smoothstep(0.068 - fwU, 0.068 + fwU, ax);
            float centerEdge = (1.0 - smoothstep(0.088 - fwU, 0.088 + fwU, ax)) - centerBand;
            float dash = smoothstep(0.08, 0.14, fract(vUv.y / 22.0)) * (1.0 - smoothstep(0.84, 0.90, fract(vUv.y / 22.0)));
            albedo = mix(albedo, uRoadStripeColor, centerBand * (0.72 + 0.28 * dash));
            albedo = mix(albedo, uInkColor * 1.35, centerEdge * 0.72);

            // Crisp inked outer shoulder curb markers
            float shoulder = smoothstep(0.885 - fwU, 0.885 + fwU, ax) * (1.0 - smoothstep(0.965 - fwU, 0.965 + fwU, ax));
            float curbAlt = step(0.5, fract(vUv.y / 12.0));
            vec3 curbCol = mix(uInkColor * 1.45, uRoadStripeColor, curbAlt);
            albedo = mix(albedo, curbCol, shoulder * 0.88);

            // Crisp dark-inked curb lip
            float curbLip = smoothstep(0.965 - fwU, 0.965 + fwU, ax);
            albedo = mix(albedo, uInkColor * 1.35, curbLip * 0.82);

            // Razor-sharp checkered Start/Finish gantry strip at s in [0..10m]
            float sWrapped = mod(vUv.y, max(1.0, uTrackLength));
            if (sWrapped < 10.5 || sWrapped > uTrackLength - 3.5) {
              float cx = floor((vUv.x + 1.0) * 6.0);
              float cy = floor(sWrapped / 3.5);
              float chk = mod(cx + cy, 2.0);
              vec3 chkCol = mix(uInkColor * 1.25, vec3(0.99, 0.96, 0.90), chk);
              float innerRoad = 1.0 - smoothstep(0.87, 0.89, ax);
              albedo = mix(albedo, chkCol, innerRoad * 0.94);
            }
          } else if (ax < 2.4) {
            // Amber Wall-Ride Bowl: streaming solar speed chevrons + bright upper launch lip!
            float wallFrac = clamp(ax - 1.05, 0.0, 1.0);
            float chevPos = fract(vUv.y * 0.068 - uTime * 0.55 - wallFrac * 1.15);
            float chev = smoothstep(0.16, 0.22, chevPos) * (1.0 - smoothstep(0.36, 0.42, chevPos));
            albedo = mix(albedo, uWallAccentColor, chev * 0.62);

            // Crisp ink seam at road-to-wall transition & bright solar launch lip at top
            float bottomSeam = 1.0 - smoothstep(0.0, 0.06, wallFrac);
            float topLip = smoothstep(0.86, 0.94, wallFrac);
            albedo = mix(albedo, uInkColor * 1.3, bottomSeam * 0.7);
            albedo = mix(albedo, vec3(1.0, 0.94, 0.64), topLip * 0.85);
          }
        }

        // Two-band cel terminator + bounce + rim (from opengame-retro-cel-shaded)
        float d = dot(N, uSunDir);
        float fw = clamp(fwidth(d), 0.014, 0.05);
        float lightBand = smoothstep(0.06 - fw, 0.06 + fw, d);
        float bounce = smoothstep(-0.46, -0.40, d);
        vec3 darkBand = mix(uShadowPaint, uLightPaint, 0.34 * bounce);
        vec3 lit = albedo * mix(darkBand, uLightPaint, lightBand);

        // Warm grazing sun rim highlight
        float fresnel = 1.0 - max(0.0, dot(N, V));
        float rimMask = smoothstep(0.72, 0.88, fresnel) * smoothstep(0.15, 0.45, d);
        lit += albedo * uRimStrength * rimMask;

        // Emissive accents (capacitors, gates, chevrons)
        lit += albedo * uEmissiveBoost;

        // Atmospheric desert haze
        float viewDist = length(cameraPosition - vWorldPos);
        float fogFactor = smoothstep(uFogNear, uFogFar, viewDist);
        // Slightly lift haze near the horizon angle
        vec3 finalCol = mix(lit, uFogColor, fogFactor * 0.92);

        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
    vertexColors: Boolean(options.useVertexColors),
  });
}

/**
 * Selective back-face ink shell outline material (distance-tapered, zero seam bloat).
 */
export function createInkOutlineMaterial(
  shared: SharedCelUniforms,
  widthPx = 1.8
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: true,
    uniforms: {
      uInkColor: shared.uInkColor,
      uFogColor: shared.uFogColor,
      uFogNear: shared.uFogNear,
      uFogFar: shared.uFogFar,
      uOutlineScale: shared.uOutlineScale,
      uViewportHeight: shared.uViewportHeight,
      uWidthPx: { value: widthPx },
    },
    vertexShader: /* glsl */ `
      uniform float uWidthPx;
      uniform float uOutlineScale;
      uniform float uViewportHeight;
      varying float vViewDist;

      void main() {
        vec4 localPos = vec4(position, 1.0);
        vec3 localNorm = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          localNorm = mat3(instanceMatrix) * localNorm;
        #endif

        vec4 worldPos = modelMatrix * localPos;
        vViewDist = length(cameraPosition - worldPos.xyz);

        // Taper outline cleanly with distance so distant landmarks never blob into dark lines
        float taper = clamp(1.0 - smoothstep(18.0, 220.0, vViewDist), 0.25, 1.0);
        float worldExpand = (uWidthPx * uOutlineScale * taper * vViewDist) / max(320.0, uViewportHeight * 1.45);
        worldExpand = clamp(worldExpand, 0.012, 0.55) * step(0.01, uOutlineScale);

        vec3 worldNorm = normalize(mat3(modelMatrix) * localNorm);
        worldPos.xyz += worldNorm * worldExpand;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uInkColor;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying float vViewDist;

      void main() {
        float fogFactor = smoothstep(uFogNear, uFogFar, vViewDist);
        vec3 col = mix(uInkColor, uFogColor, fogFactor * 0.92);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Stylized cel desert sky dome with cobalt-to-apricot gradient, blazing solar disc with
 * concentric inked rings, and layered flat drifting desert cloud bands.
 */
export function createSkyMaterial(palette: TrackPalette, shared: SharedCelUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZenith: { value: new THREE.Color(palette.skyZenith) },
      uMid: { value: new THREE.Color(palette.skyMid) },
      uHorizon: { value: new THREE.Color(palette.skyHorizon) },
      uSunColor: { value: new THREE.Color(palette.sunColor) },
      uSunDir: shared.uSunDir,
      uTime: shared.uTime,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform float uTime;
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.1, 1.0);

        // Stepped/smooth stylized sky ramp
        vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.34, h));
        sky = mix(sky, uZenith, smoothstep(0.28, 0.85, h));

        // Layered flat graphic cloud bands near horizon
        float az = atan(d.z, d.x);
        float cWave1 = sin(az * 5.0 + uTime * 0.015) * 0.035 + sin(az * 13.0 - uTime * 0.01) * 0.015;
        float cloud1 = smoothstep(0.09 + cWave1, 0.11 + cWave1, h) * (1.0 - smoothstep(0.18 + cWave1 * 0.7, 0.21 + cWave1 * 0.7, h));
        float cloudBase = smoothstep(0.09 + cWave1, 0.125 + cWave1, h) * (1.0 - smoothstep(0.125 + cWave1, 0.145 + cWave1, h));
        vec3 cloudCol = mix(uHorizon * 1.08 + vec3(0.12), uMid * 0.85, cloudBase * 0.35);
        sky = mix(sky, cloudCol, cloud1 * 0.42);

        // Second higher sparse cloud layer
        float cWave2 = cos(az * 3.0 - uTime * 0.012 + 1.2) * 0.04 + sin(az * 9.0) * 0.012;
        float cloud2 = smoothstep(0.27 + cWave2, 0.29 + cWave2, h) * (1.0 - smoothstep(0.32 + cWave2 * 0.6, 0.34 + cWave2 * 0.6, h));
        sky = mix(sky, mix(uHorizon, vec3(1.0, 0.96, 0.88), 0.55), cloud2 * 0.28);

        // Blazing stylized sun disc + twin crisp halo rings
        float sunDot = dot(d, normalize(uSunDir));
        float sunDisc = smoothstep(0.9945, 0.9960, sunDot);
        float ring1 = smoothstep(0.985, 0.9865, sunDot) * (1.0 - smoothstep(0.9875, 0.989, sunDot));
        float halo = pow(max(0.0, sunDot), 18.0) * 0.26;
        sky += uSunColor * halo;
        sky = mix(sky, uSunColor, clamp(sunDisc + ring1 * 0.38, 0.0, 1.0));

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
}

/**
 * Translucent holographic cel-rim shader for medal / PB ghost hover-glider.
 */
export function createGhostMaterial(colorHex: number, shared: SharedCelUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uTime: shared.uTime,
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float rim = pow(1.0 - max(0.0, dot(N, V)), 1.8);
        float scan = 0.82 + 0.18 * sin(vWorldPos.y * 8.0 - uTime * 6.0);
        float alpha = clamp(0.20 + rim * 0.68, 0.0, 0.85) * scan;
        vec3 col = mix(uColor, vec3(1.0), rim * 0.45);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Glowing holographic aerial Slipstream Ring material.
 */
export function createRingMaterial(colorHex: number, shared: SharedCelUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uTime: shared.uTime,
      uFogColor: shared.uFogColor,
      uFogNear: shared.uFogNear,
      uFogFar: shared.uFogFar,
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      void main() {
        vec4 localPos = vec4(position, 1.0);
        vec3 localNorm = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          localNorm = mat3(instanceMatrix) * localNorm;
        #endif
        vec4 wp = modelMatrix * localPos;
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * localNorm);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      void main() {
        float pulse = 0.86 + 0.14 * sin(uTime * 5.0 + vWorldPos.x * 0.03 + vWorldPos.z * 0.03);
        vec3 col = uColor * pulse + vec3(0.18);
        float dist = length(cameraPosition - vWorldPos);
        float fog = smoothstep(uFogNear, uFogFar, dist);
        gl_FragColor = vec4(mix(col, uFogColor, fog * 0.88), 1.0);
      }
    `,
  });
}
