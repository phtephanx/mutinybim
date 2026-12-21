/**
 * Ink that reads on whatever it crosses. A plan line or a highlight's outline runs over grass,
 * paving and white walls in one stroke, so no single color can stand out along all of it. These
 * materials look at the pixel they are about to cover: they keep their own color where it stands
 * out, and turn dark or light where it doesn't. One thin line, with no rim beside it.
 */
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

/** WCAG luminance at which black and white stand out equally well. */
export const INK_TURN_LUMINANCE = 0.179;

export function luminance(c: THREE.Color): number {
  // three.js keeps colors in linear light, which is what WCAG luminance sums.
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/** WCAG contrast ratio of two colors, 1 to 21. */
export function colorContrast(a: THREE.Color, b: THREE.Color): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export interface InkRule {
  /** The least contrast at which the ink keeps its own color. */
  readonly keepAt: number;
  /** The contrast it aims for where it can't: just enough, so it stays as close to its own color as the ground allows. */
  readonly aimFor: number;
}

/** Lines and text: black or white where their own color is lost. Always at least 4.5:1. */
export const TEXT_INK: InkRule = { keepAt: 4.5, aimFor: 21 };

/** Highlight outlines: a darker or lighter shade of their own color, so they still read as the highlight. At least 3:1. */
export const OUTLINE_INK: InkRule = { keepAt: 3, aimFor: 3.3 };

/** The color drawn over `ground`. The same rule as `INK_GLSL`, for tests. */
export function inkOver(own: THREE.Color, ink: InkRule, ground: THREE.Color): THREE.Color {
  if (colorContrast(own, ground) >= ink.keepAt) return own;
  const groundY = luminance(ground), ownY = luminance(own);
  if (groundY > INK_TURN_LUMINANCE) {
    const aim = Math.max(0, (groundY + 0.05) / ink.aimFor - 0.05);
    return own.clone().multiplyScalar(Math.min(1, aim / Math.max(ownY, 1e-4)));
  }
  const aim = Math.min(1, (groundY + 0.05) * ink.aimFor - 0.05);
  return own.clone().lerp(new THREE.Color(0xffffff), Math.min(1, Math.max(0, (aim - ownY) / Math.max(1 - ownY, 1e-4))));
}

const INK_UNIFORMS = `uniform sampler2D inkGround;
uniform vec2 inkGroundSize;
uniform float inkGroundOn;
uniform float inkKeepAt;
uniform float inkAimFor;`;

const INK_GLSL = `
	if (inkGroundOn > 0.5) {
		const vec3 toY = vec3(0.2126, 0.7152, 0.0722);
		vec3 under = texture2D(inkGround, gl_FragCoord.xy / inkGroundSize).rgb;
		under = mix(under / 12.92, pow((under + 0.055) / 1.055, vec3(2.4)), step(0.04045, under));
		float groundY = dot(under, toY);
		float ownY = dot(gl_FragColor.rgb, toY);
		float kept = (max(groundY, ownY) + 0.05) / (min(groundY, ownY) + 0.05);
		if (kept < inkKeepAt) {
			if (groundY > ${INK_TURN_LUMINANCE}) {
				float aim = max(0.0, (groundY + 0.05) / inkAimFor - 0.05);
				gl_FragColor.rgb *= min(1.0, aim / max(ownY, 1e-4));
			} else {
				float aim = min(1.0, (groundY + 0.05) * inkAimFor - 0.05);
				gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), clamp((aim - ownY) / max(1.0 - ownY, 1e-4), 0.0, 1.0));
			}
		}
	}
	#include <tonemapping_fragment>`;

/** A copy of the picture so far, taken at most once per frame, when the first material that needs it is drawn. */
class FrameCopy {
  readonly texture = { value: null as THREE.FramebufferTexture | null };
  readonly size = { value: new THREE.Vector2(1, 1) };
  /** 1 while there is a copy to read. Only the canvas can be copied, not a still or an effects pass. */
  readonly on = { value: 0 };
  private frame = -1;

  readonly take = (renderer: THREE.WebGLRenderer): void => {
    if (this.frame === renderer.info.render.frame) return;
    this.frame = renderer.info.render.frame;
    this.on.value = renderer.getRenderTarget() === null ? 1 : 0;
    renderer.getDrawingBufferSize(this.size.value);
    if (!this.on.value) return;
    const { x: width, y: height } = this.size.value;
    const image = this.texture.value?.image as { width: number; height: number } | undefined;
    if (image?.width !== width || image.height !== height) {
      this.texture.value?.dispose();
      this.texture.value = new THREE.FramebufferTexture(width, height);
    }
    if (this.texture.value) renderer.copyFramebufferToTexture(this.texture.value);
  };

  dispose(): void {
    this.texture.value?.dispose();
    this.texture.value = null;
    this.frame = -1;
  }
}

/** Makes line and text materials adapt to what they cross. */
export class InkGround {
  private readonly copy = new FrameCopy();

  adapt<M extends THREE.Material>(material: M, ink: InkRule): M {
    const own = { inkGround: this.copy.texture, inkGroundSize: this.copy.size, inkGroundOn: this.copy.on, inkKeepAt: { value: ink.keepAt }, inkAimFor: { value: ink.aimFor } };
    material.toneMapped = false;
    material.onBeforeRender = this.copy.take;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, own);
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", `${INK_UNIFORMS}\nvoid main() {`)
        .replace("#include <tonemapping_fragment>", INK_GLSL);
    };
    material.customProgramCacheKey = () => "mutiny-ink";
    return material;
  }

  dispose(): void {
    this.copy.dispose();
  }
}

/** Flat marks painted over the object while its outline is worked out, and painted over again before the frame is shown. */
const MARKS = {
  /** Behind something that merely stands in front, such as the ground behind a tree. */
  behind: "vec3(0.0, 1.0, 0.996)",
  /** Just covered by something that touches it, such as a wall's foot in a roof. */
  touching: "vec3(1.0, 1.0, 0.004)",
  visible: "vec3(1.0, 0.0, 0.996)",
} as const;

/** How near in front, in metres, counts as touching. */
const TOUCHING_M = 0.75;

/**
 * How a highlight is drawn: one line just inside the visible edge of the object, and nothing else.
 * The object keeps its real surface, so a highlight can't pass for a material. The line runs along
 * the object's own edge and along whatever touches it, but not around things that stand in front:
 * a tree isn't ringed because the ground behind it is selected. Objects highlighted together and
 * touching share one outline.
 *
 * The object is marked in three passes (all of it, the part that shows or is barely covered, the
 * part that shows). The last pass puts the picture back and draws the line.
 */
export class HighlightLook {
  readonly color = new THREE.Color();
  /** In drawing order; the last one is the line. */
  readonly passes: readonly [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial, THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  /** Hard edges, for pictures that can't be copied (stills, realistic effects). Draws nothing otherwise. */
  readonly edges: LineMaterial;
  private readonly before = new FrameCopy();
  private readonly marked = new FrameCopy();
  private readonly width = { value: 1 };

  /**
   * `order`: the render order of the first pass. Between two whole numbers, with the passes a tenth
   * apart, so no other layer is drawn between them and lost when the picture is put back.
   */
  constructor(private readonly widthPx: number, readonly order: number, throughObjects = false) {
    this.passes = [
      this.markPass("behind", false),
      this.markPass("touching", !throughObjects),
      this.markPass("visible", !throughObjects),
      this.linePass(),
    ];
    this.edges = new LineMaterial({ linewidth: widthPx, transparent: true, depthWrite: false, depthTest: !throughObjects, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this.edges.onBeforeCompile = (shader) => {
      shader.uniforms.inkGroundOn = this.before.on;
      shader.fragmentShader = shader.fragmentShader.replace("void main() {", "uniform float inkGroundOn;\nvoid main() {\n\tif (inkGroundOn > 0.5) discard;");
    };
    this.edges.customProgramCacheKey = () => "mutiny-highlight-edges";
  }

  /** The render order of pass `i`. */
  orderOf(i: number): number {
    return Math.round(this.order * 10 + i) / 10;
  }

  get line(): THREE.MeshBasicMaterial {
    return this.passes[3];
  }

  private markPass(mark: keyof typeof MARKS, depthTest: boolean): THREE.MeshBasicMaterial {
    const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest, fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    material.onBeforeRender = this.before.take;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.inkGroundOn = this.before.on;
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform float inkGroundOn;\nvoid main() {\n\tif (inkGroundOn < 0.5) discard;")
        .replace("#include <dithering_fragment>", `gl_FragColor = vec4(${MARKS[mark]}, 1.0);`);
      if (mark !== "touching") return;
      // The same place on screen, with the depth it would have a little nearer.
      shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>
	vec4 nearer = projectionMatrix * (mvPosition + vec4(0.0, 0.0, ${TOUCHING_M}, 0.0));
	if (nearer.w > 0.0) gl_Position.z = nearer.z / nearer.w * gl_Position.w;`);
    };
    material.customProgramCacheKey = () => `mutiny-mark-${mark}`;
    return material;
  }

  private linePass(): THREE.MeshBasicMaterial {
    // No depth test: every marked pixel has to be put back, the hidden ones too.
    const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false });
    material.onBeforeRender = (renderer) => {
      this.marked.take(renderer);
      this.width.value = this.widthPx * renderer.getPixelRatio();
    };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        inkGround: this.before.texture, inkGroundSize: this.before.size, inkGroundOn: this.before.on, inkMarked: this.marked.texture,
        inkWidth: this.width, inkKeepAt: { value: OUTLINE_INK.keepAt }, inkAimFor: { value: OUTLINE_INK.aimFor },
      });
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", `${INK_UNIFORMS}
uniform sampler2D inkMarked;
uniform float inkWidth;
bool hasMark(vec3 pixel, vec3 mark) { return distance(pixel, mark) < 0.05; }
bool pastEdge(vec2 px) {
	vec2 at = (gl_FragCoord.xy + px) / inkGroundSize;
	if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) return false;
	vec3 pixel = texture2D(inkMarked, at).rgb;
	return !hasMark(pixel, ${MARKS.visible}) && !hasMark(pixel, ${MARKS.behind});
}
void main() {
	if (inkGroundOn < 0.5) discard;`)
        .replace("#include <tonemapping_fragment>", INK_GLSL)
        .replace("#include <dithering_fragment>", `bool line = false;
	if (hasMark(texture2D(inkMarked, gl_FragCoord.xy / inkGroundSize).rgb, ${MARKS.visible})) {
		for (int i = 0; i < 12; i++) {
			float turn = float(i) * 0.5235988;
			line = line || pastEdge(vec2(cos(turn), sin(turn)) * inkWidth);
		}
	}
	if (!line) gl_FragColor.rgb = texture2D(inkGround, gl_FragCoord.xy / inkGroundSize).rgb;
	gl_FragColor.a = 1.0;`);
    };
    material.customProgramCacheKey = () => "mutiny-outline";
    return material;
  }

  setColor(hue: THREE.Color): void {
    this.color.copy(hue);
    this.line.color.copy(hue);
    this.edges.color.copy(hue);
  }

  dispose(): void {
    for (const pass of this.passes) pass.dispose();
    this.edges.dispose();
    this.before.dispose();
    this.marked.dispose();
  }
}
