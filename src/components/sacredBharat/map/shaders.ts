/*
 * The night water and the lamps. All light is baked or painted here, so there are no real lights.
 * Each lamp is one instance: iA holds x, z, yaw and size, iB holds glow, light from neighbours,
 * 1 or 0 for shown or dimmed, and a seed.
 */

/** How bright the baked light of the moon and of the flame is, from the bake. */
const MOON_BAKE = "0.2478";
const FLAME_BAKE = "0.5107";
/** The steepness of the stored waves, from the bake, and how much of it the water uses. */
export const WAVE_SLOPE = 0.9191 * 0.42;

const COMMON = `
precision highp float;
uniform float uTime, uLive;
uniform vec3 uCam;
uniform vec4 uFog;
vec3 toned(vec3 c) {
  c = max(c, 0.);
  c = (c * (2.51 * c + .03)) / (c * (2.43 * c + .59) + .14);
  return pow(clamp(c, 0., 1.), vec3(1. / 2.2));
}
float flicker(float s) {
  return 1. - uLive * .13 * (.5 + .5 * sin(uTime * 7.1 + s * 41.)) * (.6 + .4 * sin(uTime * 2.7 + s * 17.));
}
float fogAt(float d) { return 1. - exp(-pow(max(0., d / uFog.w - .85), 2.) * 1.1); }
const vec3 WARM = vec3(1., .47, .13);
`;

const WAVES = `
uniform sampler2D uWave;
uniform float uSlope, uPx;
vec2 slope(vec2 p) {
  float t = uTime * .035;
  vec2 s = vec2(0.);
  vec3 w = 1. - smoothstep(vec3(.05), vec3(.45), uPx * vec3(20., 62., 200.) / 9.);
  s += texture2D(uWave, p / 9. + vec2(t * .35, t * .2)).rg * .55;
  s += texture2D(uWave, p.yx / 2.9 + vec2(-t * .5, t * .7)).gr * .75 * w.y;
  s += texture2D(uWave, p / .93 + vec2(t, -t * .8)).rg * .62 * w.z;
  return s * uSlope;
}
`;

const LAMP = `
attribute vec4 iA;
attribute vec4 iB;
mat2 turned(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
vec3 wick() {
  return vec3(iA.x, 0., iA.y) + vec3(0., .59, 0.) * iA.w + iA.w * 1.2 * vec3(cos(iA.z), 0., -sin(iA.z));
}
`;

const FACING = `
uniform vec3 uUp, uRight;
uniform float uBoost;
`;

/** Puts a corner outside the picture, so that nothing is drawn for it. */
const NOWHERE = "gl_Position = vec4(2., 2., 2., 1.);";

const shader = (vertex: string, fragment: string) => ({
  fragmentShader: COMMON + fragment,
  vertexShader: COMMON + vertex,
});

/** Warm light lying on the water, painted from above into a small map. */
export const LIGHT_ON_WATER = shader(
  `${LAMP}
  varying vec2 q;
  varying float l;
  uniform vec4 uRect;
  void main() {
    q = position.xy * 9.;
    l = iB.x * flicker(iB.w) * iB.z;
    vec2 p = wick().xz + q * iA.w;
    gl_Position = vec4((p - uRect.xy) / uRect.z, 0., 1.);
    if (l < .002) { ${NOWHERE} }
  }`,
  `varying vec2 q;
  varying float l;
  void main() {
    float d = dot(q, q);
    gl_FragColor = vec4(l * max(0., 1. / (1. + d * .55) - .0227) * smoothstep(81., 30., d), 0., 0., 1.);
  }`
);

export const WATER = shader(
  `varying vec3 w;
  void main() {
    w = vec3(uCam.x + position.x * 260., 0., uCam.z - position.y * 260.);
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
  }`,
  `${WAVES}
  varying vec3 w;
  uniform sampler2D uField;
  uniform vec4 uRect;
  void main() {
    vec2 s = slope(w.xz);
    vec3 n = normalize(vec3(-s.x, 1., -s.y)), v = normalize(uCam - w), r = reflect(-v, n);
    r.y = abs(r.y);
    float f = .02 + .98 * pow(1. - max(dot(n, v), 0.), 5.);
    vec3 sky = mix(vec3(.085, .19, .55), vec3(.010, .030, .135), smoothstep(.05, .85, r.y));
    vec3 m = normalize(vec3(-.42, .62, -.66));
    float g = pow(max(dot(r, m), 0.), 90.);
    vec3 c = vec3(.0030, .0178, .078) * (.86 + .9 * (s.x - s.y)) + sky * f * 1.5 + vec3(.45, .62, 1.) * g * .035;
    vec2 u = (w.xz + s * .5 - uRect.xy) / uRect.z * .5 + .5;
    float l = texture2D(uField, u).r;
    c += WARM * l * (.10 + .34 * clamp(.35 + s.x * 3.4 + s.y * 4.6, 0., 1.5));
    c = mix(c, uFog.rgb, fogAt(length(uCam - w)));
    gl_FragColor = vec4(toned(c), 1.);
  }`
);

/** The soft shadow where a lamp touches the water. */
export const SHADOW = shader(
  `${LAMP}
  varying vec2 q;
  varying float a;
  void main() {
    q = position.xy;
    a = iB.z;
    vec3 p = vec3(iA.x + (q.x * 1.75 + .12) * iA.w, .004 * iA.w, iA.y - (q.y * 1.6 - .22) * iA.w);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  }`,
  `varying vec2 q;
  varying float a;
  void main() {
    gl_FragColor = vec4(.0, .02, .09, .72 * a * smoothstep(1., .35, length(q)));
  }`
);

/** The flame mirrored in moving water: follow the reflected ray and see how near it passes. */
export const MIRRORED_FLAME = shader(
  `${LAMP}
  varying vec3 w, t, k;
  varying float e;
  uniform vec2 uFwd;
  void main() {
    e = abs(position.x);
    t = wick() + vec3(0., .45 * iA.w, 0.);
    k = vec3(iB.x * flicker(iB.w) * iB.z, iA.w, 0.);
    vec2 side = vec2(-uFwd.y, uFwd.x);
    vec2 g = t.xz + (uFwd * (4.2 + position.y * 5.) + side * position.x * 2.6) * iA.w;
    w = vec3(g.x, .008 * iA.w, g.y);
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
    if (k.x < .002) { ${NOWHERE} }
  }`,
  `${WAVES}
  varying vec3 w, t, k;
  varying float e;
  void main() {
    vec2 s = slope(w.xz) * 1.7;
    vec3 n = normalize(vec3(-s.x, 1., -s.y)), v = normalize(uCam - w), r = reflect(-v, n), o = t - w;
    float a = max(0., dot(o, r));
    vec3 d = (r * a - o) / k.y;
    d.y *= .42;
    float z = dot(d, d), fade = (1. - smoothstep(5., 9.2, length(o.xz) / k.y)) * (1. - smoothstep(.7, 1., e));
    vec3 c = WARM * 1.5 * exp(-z * 2.6) + vec3(1., .72, .36) * 3.2 * exp(-z * 14.);
    gl_FragColor = vec4(toned(c * k.x * fade), 1.);
  }`
);

/** The dashed way between places. iS holds both ends. */
export const ROUTE = shader(
  `attribute vec4 iS;
  varying vec2 q;
  uniform float uW;
  void main() {
    vec2 a = iS.xy, b = iS.zw, d = b - a;
    float L = max(length(d), 1e-4);
    d /= L;
    vec2 p = mix(a, b, position.y * .5 + .5) + vec2(-d.y, d.x) * position.x * uW;
    q = vec2(position.x, (position.y * .5 + .5) * L / uW);
    gl_Position = projectionMatrix * viewMatrix * vec4(p.x, uW * .5, p.y, 1.);
  }`,
  `varying vec2 q;
  void main() {
    float y = mod(q.y, 7.) - 2., d = length(vec2(q.x, max(0., abs(y) - 1.)));
    float a = 1. - smoothstep(.75, 1., d);
    if (a < .02) discard;
    gl_FragColor = vec4(1., 1., 1., a * .85);
  }`
);

/** A white ring for a planned place, an orange one for the chosen place. iR.w is 1 for chosen. */
export const RING = shader(
  `attribute vec4 iR;
  varying vec2 q;
  varying float c;
  void main() {
    c = iR.w;
    q = position.xy * 2.2;
    vec4 at = vec4(iR.x + q.x * iR.z, .02 * iR.z, iR.y - q.y * iR.z, 1.);
    gl_Position = projectionMatrix * viewMatrix * at;
  }`,
  `varying vec2 q;
  varying float c;
  void main() {
    float d = abs(length(q) - (c > .5 ? 1.92 : 1.66)), w = fwidth(length(q)), h = max(.085, w * .8);
    float a = 1. - smoothstep(h, h + w * 1.2, d);
    if (a < .02) discard;
    gl_FragColor = vec4(c > .5 ? vec3(1., .60, .20) : vec3(1.), a);
  }`
);

/** The flag beside a planned place, so that it reads without colour. */
export const FLAG = shader(
  `attribute vec4 iR;
  ${FACING}
  varying vec2 q;
  void main() {
    q = position.xy * .5 + .5;
    vec3 up = normalize(uUp + vec3(0., .8, 0.));
    vec3 p = vec3(iR.x, 0., iR.y) + (uRight * (q.x * 1.9 - .16) + up * q.y * 3.7) * iR.z * uBoost;
    p.z -= 1.35 * iR.z;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
    if (iR.w > .5) { ${NOWHERE} }
  }`,
  `varying vec2 q;
  void main() {
    vec2 p = vec2(q.x * 1.9 - .16, q.y * 3.7), w = fwidth(p);
    float pole = 1. - smoothstep(.06 + w.x * .3, .06 + w.x * 1.3, abs(p.x));
    float t = 1. - abs(p.y - 2.95) / .72, f = step(0., p.x) * smoothstep(-.02, w.x * .8, t * 1.6 - p.x);
    float a = max(pole, f);
    if (a < .03) discard;
    gl_FragColor = vec4(1., 1., 1., a);
  }`
);

export const CLAY_LAMP = shader(
  `${LAMP}
  varying vec2 u;
  varying vec3 n, w, k;
  void main() {
    u = uv;
    k = iB.xyz;
    k.x *= flicker(iB.w);
    mat2 m = turned(iA.z);
    vec3 p = position;
    float b = uLive * sin(uTime * .9 + iB.w * 50.);
    p.y += p.x * .022 * b - .15 + .02 * b;
    p.xz = m * p.xz;
    n = normal;
    n.xz = m * n.xz;
    w = vec3(iA.x, 0., iA.y) + p * iA.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
  }`,
  `varying vec2 u;
  varying vec3 n, w, k;
  uniform sampler2D uMoon, uFlame;
  void main() {
    vec3 a = pow(texture2D(uMoon, u).rgb, vec3(2.2)) * ${MOON_BAKE};
    vec3 b = pow(texture2D(uFlame, u).rgb, vec3(2.2)) * ${FLAME_BAKE};
    vec3 N = normalize(n), v = normalize(uCam - w), clay = vec3(.52, .21, .10);
    float rim = pow(1. - max(dot(N, v), 0.), 3.);
    vec3 c = a * 1.75 + vec3(.05, .09, .22) * rim + b * k.x * 2.3 + clay * WARM * k.x * .22;
    c += clay * WARM * min(k.y, 1.6) * (.3 + .7 * max(N.y * .5 + .5, 0.)) * .8;
    if (u.y > .71 && u.x < .285) {
      float f = .03 + .97 * pow(1. - max(v.y, 0.), 5.);
      c = c * .42 + vec3(.05, .10, .30) * f * 2. + WARM * k.x * .10;
    }
    c = mix(vec3(.004, .024, .105), c, .16 + .84 * k.z);
    c = mix(c, uFog.rgb, fogAt(length(uCam - w)) * .8);
    gl_FragColor = vec4(toned(c), 1.);
  }`
);

/** The glow in the air around a flame. */
export const HALO = shader(
  `${LAMP}${FACING}
  varying vec2 q;
  varying float k;
  void main() {
    q = position.xy;
    k = iB.x * iB.z * flicker(iB.w);
    vec3 p = wick() + vec3(0., .42 * uBoost * iA.w, 0.) + (uRight * q.x + uUp * q.y) * 3.6 * iA.w * uBoost;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
    if (k < .002) { ${NOWHERE} }
  }`,
  `varying vec2 q;
  varying float k;
  void main() {
    float d = length(q), a = max(0., 1. - d);
    gl_FragColor = vec4(WARM * (a * a * a * .50 + exp(-d * d * 42.) * .62) * k, 1.);
  }`
);

export const FLAME = shader(
  `${LAMP}${FACING}
  varying vec2 q;
  varying vec2 k;
  void main() {
    q = vec2(position.x, position.y * .5 + .5);
    float s = iB.x;
    k = vec2(s * iB.z, iB.w);
    float h = 1.42 * uBoost * (.35 + .65 * s) * (1. + uLive * .07 * sin(uTime * 9. + iB.w * 60.));
    vec3 up = normalize(mix(vec3(0., 1., 0.), uUp, .55));
    vec3 p = wick() + vec3(0., -.05 * iA.w, 0.) + (uRight * q.x * .36 * uBoost + up * q.y * h) * iA.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
    if (s < .002) { ${NOWHERE} }
  }`,
  `varying vec2 q;
  varying vec2 k;
  void main() {
    float y = q.y;
    float sway = .22 * sin(uTime * 4.3 + k.y * 30. - y * 2.) + .1 * sin(uTime * 9.7 + k.y * 11.);
    float x = q.x + uLive * y * y * sway;
    float w = .80 * pow(max(0., sin(3.14159 * pow(y, .58))), .85) * (1. - .30 * y) + .001;
    float d = abs(x) / w, e = fwidth(d) + .16;
    float a = (1. - smoothstep(1. - e, 1. + e * .4, d)) * smoothstep(0., .05, y) * (1. - smoothstep(.93, 1., y));
    float heart = (1. - smoothstep(.0, .95, d)) * smoothstep(.06, .28, y) * (1. - smoothstep(.35, .95, y));
    vec3 c = mix(vec3(1., .43, .06), vec3(1., .90, .58), clamp(heart * 1.5, 0., 1.));
    c = mix(vec3(.30, .32, .9), c, smoothstep(.0, .17, y));
    gl_FragColor = vec4(c * a * k.x, a * k.x);
  }`
);
