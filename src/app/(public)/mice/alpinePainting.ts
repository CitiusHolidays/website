const VERTEX = `#version 300 es
out vec2 uv;
uniform vec4 crop;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(corner * 2.0 - 1.0, 0., 1.);
  uv = vec2(corner.x, 1.0 - corner.y) * crop.xy + crop.zw;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D painting, regions;
uniform float t;
uniform vec3 flightPlan; // bird count, height in the sky, direction
in vec2 uv;
out vec4 colour;

// Two tapered wings share a dipped shoulder. Coordinates are in half-size artwork pixels.
float bird(vec2 p, float phase) {
  if (abs(p.x) > 3.2 || abs(p.y) > 2.5) return 0.;
  float wing = abs(p.x) / 3.2;
  float lift = 1.3 + .75 * sin(phase);
  float edge = abs(p.y + lift * wing - .52 * wing * wing + .16 * p.x);
  return (1. - smoothstep(.16, .72, edge)) * (1. - smoothstep(.55, 1., wing));
}
void main() {
  vec3 mask = texture(regions, uv).rgb;
  float flight = mod(t, 16.) - 10.;
  float silhouette = 0.;
  if (flight >= 0. && flight < 6. && uv.y < .25) {
    float along = flight / 6.;
    float progress = flightPlan.z > 0. ? along : 1. - along;
    vec2 flock = vec2(.23 + .62 * progress, flightPlan.y - .026 * sin(along * 3.14));
    vec2 p = (uv - flock) * vec2(836., 470.);
    p.x *= flightPlan.z;
    if (flightPlan.x == 1.) {
      silhouette = bird(p * vec2(.83, 1.12), t * 2.4);
    } else {
      silhouette = max(bird(p, flight * 5.), bird((p - vec2(-8., 3.)) * 1.23, flight * 5.7));
      if (flightPlan.x == 3.) {
        silhouette = max(silhouette, bird((p - vec2(-12., -3.5)) * 1.12, flight * 4.6));
      }
    }
    silhouette *= smoothstep(0., .1, along) * (1. - smoothstep(.87, 1., along));
  }
  float strength = max(mask.r, max(mask.g, mask.b));
  if (strength < .006 && silhouette == 0.) {
    colour = vec4(0.);
    return;
  }
  float breeze = t * 1.08;
  float wind = sin(breeze * .82 + uv.x * 3.) + .27 * sin(breeze * 1.6 + uv.y * 5.);
  float ripple = sin(uv.y * 370. + uv.x * 17. - breeze * 1.35);
  vec2 shift = vec2(.0018 * wind, .00027 * wind) * mask.r;
  shift += vec2(.0008 * ripple, .00115 * ripple) * mask.g;
  shift += vec2(.0044 * sin(breeze * .19 + uv.y * 5.), .00078 * sin(breeze * .28 + uv.x * 4.)) * mask.b;
  vec3 paint = texture(painting, uv + shift).rgb;
  float glint = smoothstep(.78, 1., ripple) * (.5 + .5 * sin(uv.x * 83. - breeze * .66));
  paint += vec3(.026, .021, .013) * mask.g * glint;
  colour = vec4(mix(paint, vec3(.13, .16, .20), silhouette * .85),
                max(smoothstep(.006, .20, strength), silhouette));
}`;

export interface AlpinePainting {
  dispose: () => void;
  play: (running: boolean) => void;
}

/** Pick from all three formations initially, then from the two we didn't just show. */
export function nextFlockSize(previous: number, sample: number) {
  if (previous === 0) {
    return 1 + Math.floor(sample * 3);
  }
  return 1 + ((previous + Math.floor(sample * 2)) % 3);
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
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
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

export function createAlpinePainting(
  host: HTMLElement,
  poster: HTMLImageElement,
  mask: HTMLImageElement
): AlpinePainting | undefined {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    depth: false,
    failIfMajorPerformanceCaveat: true,
    powerPreference: "low-power",
    premultipliedAlpha: false,
    stencil: false,
  });
  if (!gl) {
    return;
  }
  const loseContext = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  try {
    const program = makeProgram(gl);
    for (const [unit, name, source] of [
      [0, "painting", poster],
      [1, "regions", mask],
    ] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.uniform1i(gl.getUniformLocation(program, name), unit);
    }
    const crop = gl.getUniformLocation(program, "crop");
    const time = gl.getUniformLocation(program, "t");
    const flightPlan = gl.getUniformLocation(program, "flightPlan");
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
      gl.uniform4f(
        crop,
        ...paintingCrop(width, height, poster.naturalWidth / poster.naturalHeight, position)
      );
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
    let previous = 0;
    let elapsed = 0;
    let flockSize = 0;
    let nextPass = 0;
    const draw = (now: number) => {
      if (previous) {
        elapsed += (now - previous) / 1000;
      }
      previous = now;
      if (elapsed >= nextPass) {
        flockSize = nextFlockSize(flockSize, Math.random());
        gl.uniform3f(
          flightPlan,
          flockSize,
          0.13 + Math.random() * 0.06,
          Math.random() < 0.5 ? -1 : 1
        );
        nextPass = (Math.floor(elapsed / 16) + 1) * 16;
      }
      gl.uniform1f(time, elapsed);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!canvas.style.opacity) {
        canvas.style.opacity = "1";
      }
      frame = requestAnimationFrame(draw);
    };
    function stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      previous = 0;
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
