// Draws one projector's slice of the wall picture, bent to its four corners, with a soft edge.
import { invert, paddedSlice, squareToQuad } from "../scene/optics";
import type { ProjectorSetup } from "../shared/types";

const VERTEX = `#version 300 es
out vec2 at;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  at = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 at;
out vec4 color;
uniform sampler2D picture;
uniform mat3 back;      // output position to slice position
uniform vec2 slice;     // padded slice
uniform vec3 edge;      // overlap, soften left, soften right
float ramp(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
void main() {
  vec3 q = back * vec3(at, 1.0);
  vec2 s = q.xy / q.z;
  vec2 soft = max(fwidth(s), vec2(1e-6));
  // One pixel of smoothing at the picture's border hides stair steps on a slanted edge.
  vec2 cover = clamp(min(s, 1.0 - s) / soft + 0.5, 0.0, 1.0);
  float u = mix(slice.x, slice.y, clamp(s.x, 0.0, 1.0));
  vec3 c = texture(picture, vec2(u, clamp(s.y, 0.0, 1.0))).rgb;
  float share = 1.0;
  if (edge.x > 0.0) {
    if (edge.y > 0.5) share *= ramp((u - slice.x) / edge.x);
    if (edge.z > 0.5) share *= ramp((slice.y - u) / edge.x);
  }
  // Shares add up in light, not in pixel values, so convert before scaling the pixels. 2.2 is a usual projector gamma.
  color = vec4(q.z > 0.0 ? c * pow(share, 1.0 / 2.2) * cover.x * cover.y : vec3(0.0), 1.0);
}`;

/** The graphics process needs a moment to start again. After that, one try a second. */
const FIRST_TRY_MS = 500, NEXT_TRY_MS = 1000;

export class Warp {
  private gl: WebGL2RenderingContext;
  private at!: (name: string) => WebGLUniformLocation | null;
  private nextTry: number | null = null;

  /** `onState` hears "lost" when the graphics card resets, and "back" when a new picture must be uploaded and drawn. */
  constructor(private canvas: HTMLCanvasElement, private readonly onState: (state: "lost" | "back") => void) {
    this.gl = this.open(canvas);
    this.build();
  }

  get lost(): boolean {
    return this.nextTry !== null;
  }

  private open(canvas: HTMLCanvasElement): WebGL2RenderingContext {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, desynchronized: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error("This output needs WebGL 2. Update the graphics driver.");
    return gl;
  }

  /**
   * Call on every frame. After a graphics reset a new canvas takes the old one's place. Chromium can also give the old
   * canvas its context back, but after the graphics process was killed that canvas stayed black whatever was drawn on it.
   */
  check(): void {
    const now = performance.now();
    if (this.nextTry === null) {
      if (!this.gl.isContextLost()) return;
      this.nextTry = now + FIRST_TRY_MS;
      this.onState("lost");
    }
    if (now < this.nextTry) return;
    this.nextTry = now + NEXT_TRY_MS;
    const old = { gl: this.gl, canvas: this.canvas }, fresh = this.canvas.cloneNode() as HTMLCanvasElement;
    try {
      this.gl = this.open(fresh);
      this.build();
      if (this.gl.isContextLost()) throw new Error("The graphics card is not ready.");
    } catch {
      // Keep the old one in the page and try again soon.
      this.gl = old.gl;
      return;
    }
    old.canvas.replaceWith(fresh);
    this.canvas = fresh;
    this.nextTry = null;
    this.onState("back");
  }

  private build(): void {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type);
      if (!shader || !program) throw new Error("The graphics driver refused a shader.");
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader error");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Shader link error");
    gl.useProgram(program);
    this.at = (name) => gl.getUniformLocation(program, name);
    gl.bindVertexArray(gl.createVertexArray());
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  upload(picture: HTMLCanvasElement): void {
    const { gl } = this;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  draw(setup: ProjectorSetup): void {
    const { gl, canvas } = this;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio)), height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    const forward = squareToQuad(setup.corners);
    const back = forward && invert(forward);
    if (!setup.enabled || !back) {
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    // The matrix may come out with any overall sign. The shader needs the inside of the picture to be positive.
    const middle = setup.corners.reduce((s, c) => [s[0]! + c[0] / 4, s[1]! + c[1] / 4], [0, 0]);
    const sign = Math.sign(back[6] * middle[0]! + back[7] * middle[1]! + back[8]) || 1;
    gl.uniformMatrix3fv(this.at("back"), true, back.map((n) => n * sign));
    gl.uniform2f(this.at("slice"), ...paddedSlice(setup));
    gl.uniform3f(this.at("edge"), Math.max(0, setup.overlap), setup.slice[0] > 0 ? 1 : 0, setup.slice[1] < 1 ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
