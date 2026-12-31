import { abraTrip, PLANE_CLIMB, planeTrip, sceneClock, windowLights } from "./dubaiMotion";

const VERTEX = `#version 300 es
out vec2 uv;
uniform vec4 crop;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(corner * 2. - 1., 0., 1.);
  uv = vec2(corner.x, 1. - corner.y) * crop.xy + crop.zw;
}`;

/**
 * Comments live here because everything inside the shader string is sent to visitors.
 *
 * Distances are in pixels of the 1672 x 941 painting. The motion picture is 418 x 298: its top 236
 * rows are the regions that may move (red leaves, green water, blue sky), and under them sit the
 * abra's colours with its cut-out beside them, then the plane's with its cut-out below. The regions
 * fade out before every trunk, tower, rock and shore. regionAt also drops their compression noise, so
 * nothing solid can move.
 *
 * - life: the first frame is the still painting; the air starts to move over two seconds.
 * - swell: how much light a patch of water catches. Each stroke of reflected light spreads as its
 *   ripple lifts and goes out as it falls. Rows get finer toward the far shore.
 * - stir: palm fronds hinge at the crown, so they lift and dip more than they slide; the tree's leaves
 *   move in clumps.
 * - windows: x, y, then -1 for a light put out and 1 for one put on.
 * - beat: the warning light on the tip breathes; it never flashes.
 * - boat: where the abra's keel is and which way it faces. hull runs 0 to 1 from stern to bow and from
 *   canopy to keel, and clear hides it behind the rocks and shrubs at either end. Its reflection, lamp
 *   streaks and low wake fall only on water and are broken by the same ripples.
 * - plane: where it is and which way it faces. sky is 0 wherever something stands in front of it. By the
 *   trees that is whatever has almost no blue in it, or far more red (lit bark). spire is the tower's
 *   traced outline at that height. The wing lights are steady, green on its right and red on its left, and the
 *   white one on the tail swells and fades every 1.8 seconds.
 */
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D painting, motion;
uniform float t;
uniform vec2 boat;
uniform vec3 plane;
uniform vec3 windows[WINDOWS];
in vec2 uv;
out vec4 colour;

const vec2 ART = vec2(1672., 941.);
const float KEEL = 553.;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(cell), hash(cell + vec2(1., 0.)), f.x),
             mix(hash(cell + vec2(0., 1.)), hash(cell + 1.), f.x), f.y);
}
vec3 regionAt(vec2 at) {
  vec3 region = texture(motion, vec2(at.x, clamp(at.y * 236., .5, 235.5) / 298.)).rgb;
  return max(region - .07, 0.) / .93;
}
vec4 abraAt(vec2 at) {
  vec2 place = vec2(.5, 236.5) + clamp(at, 0., 1.) * vec2(137., 61.);
  float cut = texture(motion, (place + vec2(138., 0.)) / vec2(418., 298.)).g;
  cut = smoothstep(.04, .96, cut);
  return vec4(texture(motion, place / vec2(418., 298.)).rgb * cut, cut);
}
vec3 paintAt(vec2 p) { return texture(painting, p / ART).rgb; }
float glow(vec2 from, float core) {
  float far = dot(from, from);
  return exp(-far / core) + .2 * exp(-far / core / 9.);
}
float gold(vec3 paint) { return smoothstep(.07, .34, paint.r - paint.b); }

void main() {
  vec2 p = uv * ART;
  vec3 mask = regionAt(uv);
  float life = smoothstep(0., 2., t);
  float gust = life * (.72 + .28 * sin(t * .31) * sin(t * .173 + 1.));
  vec3 paint;
  float swell = .5;

  if (mask.g > .004) {
    float near = max(p.y - 511., 0.);
    float row = 16. * log(near + 40.);
    float width = 20. + near * .2;
    float a = noise(vec2(p.x / width + t * .11, row - t * .42));
    float b = noise(vec2(p.x / width * 1.31 - t * .14 + 7., row * 1.27 + t * .3 + 3.));
    float calm = life * mask.g;
    swell = mix(.5, smoothstep(.24, .76, (a + b) * .5), calm);
    vec2 ripple = vec2((a - .5) * (2.2 + near * .042), (b - .5) * (1.4 + near * .022)) * calm;
    paint = paintAt(p + ripple);
    vec3 stretched = paintAt(p + ripple * 1.4 + vec2(b - .5, a - .5) * vec2(5. + near * .04, 4. + near * .03) * calm);
    paint = mix(paint, max(paint, stretched), smoothstep(.5, .95, swell));
    float lit = gold(paint);
    vec3 trough = mix(vec3(.30, .25, .36), vec3(.2, .27, .74), smoothstep(8., 100., near));
    paint *= mix(vec3(1.), trough, lit * .85 * (1. - smoothstep(.04, .5, swell)));
    paint += vec3(.13, .085, .025) * lit * smoothstep(.55, 1., swell);
    paint *= 1. + (swell - .5) * .16;
  } else {
    vec2 drift = vec2(11. * sin(t * .09), 1.6 * sin(t * .061)) * mask.b;
    vec2 stir;
    if (p.x > 800.) {
      float along = p.x * .0062 + p.y * .0045;
      stir = vec2(1.1, 3.1) * (sin(t * .93 + along) + .34 * sin(t * 1.71 + along * 2.3));
    } else {
      float clump = p.x * .021 + p.y * .017;
      stir = vec2(1.9, 1.3) * (sin(t * 1.07 + clump) + .4 * sin(t * 2.03 - clump * 1.7));
    }
    stir += .55 * sin(t * 3.1 + p.x * .11 + vec2(p.y * .07, p.y * .09 + 2.));
    paint = paintAt(p + drift + stir * mask.r * gust);

    if (p.y > 360. && p.y < 480.) {
      for (int i = 0; i < WINDOWS; i++) {
        vec2 pane = abs(p - windows[i].xy) / vec2(1.25, 1.45);
        float shape = 1. - smoothstep(.55, 1.15, max(pane.x, pane.y));
        paint = mix(paint, windows[i].z < 0. ? vec3(.15, .165, .235) : vec3(.93, .66, .34),
                    shape * abs(windows[i].z) * .88);
      }
    }
    float beat = .5 + .5 * cos(t * 1.45 + 3.14159);
    vec2 tip = p - vec2(850.4, 96.5);
    float far = dot(tip, tip);
    paint += vec3(1., .30, .20) * (.95 * exp(-far / 3.2) + .16 * exp(-far / 60.)) * beat * beat * life;

    vec2 fly = p - plane.xy;
    fly = vec2(fly.x * plane.z, fly.y + fly.x * CLIMB);
    if (abs(fly.x) < 52. && abs(fly.y) < 26.) {
      float sky = p.x < 330. || p.x > 1365. ? smoothstep(.19, .25, paint.b) * smoothstep(.6, .75, paint.b / max(paint.r, .01)) : 1.;
      vec2 spire = p.y < 155. ? vec2(847.8, 854.) : p.y < 175. ? vec2(845.8, 855.3) : vec2(844.3, 858.);
      sky *= 1. - smoothstep(-.5, .5, p.x - spire.x) * smoothstep(-.5, .5, spire.y - p.x);
      vec2 craft = fly / vec2(SPAN, SPAN * .277) + vec2(.5, .65);
      if (craft == clamp(craft, 0., 1.)) {
        vec2 place = vec2(278.5, 236.5) + craft * vec2(111., 30.);
        float cut = smoothstep(.08, .92, texture(motion, (place + vec2(0., 31.)) / vec2(418., 298.)).g);
        paint = mix(paint, texture(motion, place / vec2(418., 298.)).rgb, cut * sky);
      }
      vec3 green = vec3(.15, .95, .5), red = vec3(1., .2, .16);
      paint += sky * (glow(fly - vec2(-.205, .091) * SPAN, 1.6) * (plane.z > 0. ? green : red)
        + glow(fly - vec2(-.085, -.12) * SPAN, 1.3) * (plane.z > 0. ? red : green)
        + glow(fly - vec2(-.485, -.045) * SPAN, 2.4) * vec3(.95, .97, 1.) * pow(.5 + .5 * cos(t * 3.5), 6.));
    }
  }

  vec2 hull = vec2((p.x - boat.x) * boat.y / 94. + .5, (p.y - KEEL) / 42.6 + .965);
  if (abs(hull.x) < 1.2 && p.y > 505. && p.y < 640.) {
    float clear = smoothstep(0., 4., p.x - 158. - max(p.y - 531., 0.) * 1.28)
                * smoothstep(0., 4., 1571. - max(p.y - 557., 0.) * 1.6 - p.x);
    hull.y += .02 * sin(t * 1.3);
    float below = p.y - KEEL;
    float afloat = clear * smoothstep(.1, .7, mask.g);
    if (below > 0.) {
      vec2 mirror = vec2(hull.x + (swell - .5) * .09, .965 - below / 37.);
      vec2 inside = smoothstep(vec2(0.), vec2(.04), mirror) * smoothstep(vec2(0.), vec2(.04), 1. - mirror);
      vec4 wood = abraAt(mirror) * inside.x * inside.y * exp(-below / 30.) * .75 * afloat;
      paint = paint * (1. - wood.a) + wood.rgb * .8;
      for (int i = 0; i < 3; i++) {
        float across = (hull.x - .262 - .239 * float(i) + .01 * float(i * i)) * 94. + (swell - .5) * 5.;
        paint += vec3(1., .57, .17) * exp(-across * across / 8.) * exp(-below / 38.)
          * smoothstep(.25, .8, swell) * smoothstep(2., 9., below) * .95 * afloat;
      }
    }
    float astern = -hull.x * 94. + 8.;
    if (astern > 0.) {
      float spread = below / (1.6 + astern * .05);
      paint += vec3(.10, .115, .16) * exp(-spread * spread) * smoothstep(0., 14., astern) * exp(-astern / 42.)
        * smoothstep(.3, .75, swell) * step(0., below + 4.) * afloat;
    }
    if (hull.x > 0. && hull.x < 1. && hull.y > 0. && hull.y < 1.) {
      vec4 wood = abraAt(hull) * clear;
      paint = paint * (1. - wood.a) + wood.rgb;
    }
  }
  colour = vec4(paint, 1.);
}`;

/** In painting pixels, as the shader reads it. */
const PLANE_LENGTH = "78.";
const PAINTING_WIDTH = 1672;

export interface DubaiPainting {
  dispose: () => void;
  play: (running: boolean) => void;
}

/** Source rectangle used by the poster's object-cover and percentage object-position. */
export function paintingCrop(width: number, height: number, aspect: number, position: string) {
  const visibleWidth = Math.min(1, width / height / aspect);
  const visibleHeight = Math.min(1, (height / width) * aspect);
  const [x, y] = position.split(" ").map((value) => Number.parseFloat(value) / 100);
  return [visibleWidth, visibleHeight, (1 - visibleWidth) * x, (1 - visibleHeight) * y] as const;
}

function makeProgram(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  const fragment = FRAGMENT.replaceAll("WINDOWS", String(windowLights(0).length / 3))
    .replaceAll("CLIMB", String(PLANE_CLIMB))
    .replaceAll("SPAN", PLANE_LENGTH);
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) {
      throw new Error("Shader unavailable");
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error("Painting shader unavailable");
  }
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL binds the linked shader program.
  gl.useProgram(program);
  return program;
}

export function createDubaiPainting(
  host: HTMLElement,
  poster: HTMLImageElement,
  motion: HTMLImageElement
): DubaiPainting | undefined {
  const canvas = document.createElement("canvas");
  // Opaque: the whole painting goes through one sampler, so moving and still parts cannot show a seam.
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    failIfMajorPerformanceCaveat: true,
    powerPreference: "low-power",
    stencil: false,
  });
  if (!gl) {
    return;
  }
  const loseContext = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  try {
    const program = makeProgram(gl);
    const at = (name: string) => gl.getUniformLocation(program, name);
    for (const [unit, name, source] of [
      [0, "painting", poster],
      [1, "motion", motion],
    ] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      // Fronds that sway past the frame fold back into themselves instead of smearing its last row.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.uniform1i(at(name), unit);
    }
    const crop = at("crop");
    const time = at("t");
    const boat = at("boat");
    const plane = at("plane");
    let west = 0;
    let east = 0;
    const windows = at("windows");
    const resize = () => {
      const { width, height } = host.getBoundingClientRect();
      if (!(width && height)) {
        return;
      }
      const ratio = Math.min(window.devicePixelRatio, 1.5, 1920 / Math.max(width, height));
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      gl.viewport(0, 0, canvas.width, canvas.height);
      const position = getComputedStyle(poster).objectPosition;
      const seen = paintingCrop(
        width,
        height,
        poster.naturalWidth / poster.naturalHeight,
        position
      );
      gl.uniform4f(crop, ...seen);
      west = seen[2] * PAINTING_WIDTH;
      east = west + seen[0] * PAINTING_WIDTH;
    };
    const refreshPoster = () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, poster);
      resize();
    };
    const sizeObserver = new ResizeObserver(resize);
    sizeObserver.observe(host);
    poster.addEventListener("load", refreshPoster);
    canvas.className = "block size-full opacity-0 transition-opacity duration-1000 ease-out";
    host.append(canvas);
    resize();

    let frame = 0;
    const clock = sceneClock();
    const draw = (now: number) => {
      const elapsed = clock.tick(now);
      const { facing, x } = abraTrip(elapsed);
      gl.uniform1f(time, elapsed);
      gl.uniform2f(boat, x, facing);
      const flight = planeTrip(elapsed, west, east);
      gl.uniform3f(plane, flight.x, flight.y, flight.facing);
      gl.uniform3fv(windows, windowLights(elapsed));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!canvas.style.opacity) {
        canvas.style.opacity = "1";
      }
      frame = requestAnimationFrame(draw);
    };
    function stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      clock.pause();
    }
    function onLost() {
      stop();
      canvas.remove();
    }
    canvas.addEventListener("webglcontextlost", onLost);
    return {
      dispose() {
        stop();
        sizeObserver.disconnect();
        poster.removeEventListener("load", refreshPoster);
        canvas.removeEventListener("webglcontextlost", onLost);
        canvas.remove();
        loseContext();
      },
      play(running) {
        if (!running) {
          stop();
        } else if (!(frame || gl.isContextLost())) {
          frame = requestAnimationFrame(draw);
        }
      },
    };
  } catch {
    loseContext();
  }
}
