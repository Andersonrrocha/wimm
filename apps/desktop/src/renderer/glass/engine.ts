import type { Rect } from './plates'

/** The part of the page the canvas covers, in CSS pixels. */
export interface GlassWindow {
  width: number
  height: number
  /** Distance from the top of the page. */
  top: number
  /** Height of the visible area: the scale of the landscape. */
  view: number
}

export interface GlassEngine {
  /** Returns false when the canvas already covers exactly this. */
  place(window: GlassWindow): boolean
  draw(plates: Rect[], goo: number): void
  destroy(): void
}

const MAX_PLATES = 24
const MAX_PIXELS = 5e6
const BLUR_SCALE = 4

const VERTEX = `#version 300 es
void main(){gl_Position=vec4(vec2(gl_VertexID%2*4-1,gl_VertexID/2*4-1),0,1);}`

const HEAD = `#version 300 es
precision highp float;out vec4 o;uniform vec2 R;`

// The last light behind three quiet ridges. One glow and a few long edges: enough
// for the glass to bend, never enough to compete with what is written on it. It
// sits high, so the page header, which has no plate, gets some of its color.
const SCENE = `${HEAD}uniform float VH,Y;
float h1(float n){return fract(sin(n*127.1)*43758.5453);}
float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float ns(float x){float i=floor(x),f=fract(x);f=f*f*f*(f*(f*6.-15.)+10.);return mix(h1(i),h1(i+1.),f);}
float ridge(float x,float s){return ns(x+s)*.8+ns(x*2.1+s*1.7)*.2;}
void main(){
  vec2 px=vec2(gl_FragCoord.x,R.y-gl_FragCoord.y+Y),p=px/VH;float asp=R.x/VH;
  vec2 sun=vec2(asp*.71,.22),e=(p-sun)*vec2(.60,1.35);float ds=length(e);
  vec3 c=mix(vec3(.054,.054,.098),vec3(.118,.100,.158),smoothstep(-.08,.42,p.y));
  c+=vec3(.66,.320,.180)*exp(-ds*ds*21.)*.50+vec3(.24,.092,.124)*exp(-ds*ds*2.2)*.72;
  for(int i=0;i<3;i++){float f=float(i),t=f*.5;
    float x=p.x*(1.05-.18*f),s=f*7.3+3.,r=.36+f*.21-(.15-.02*f)*ridge(x,s)+.03*f;
    float dx=p.x-sun.x,lit=exp(-dx*dx*(2.2+f))*exp(-max(p.y-r,0.)*(9.+4.*f));
    vec3 l=mix(vec3(.128,.098,.146),vec3(.050,.050,.078),t)+vec3(.185,.095,.092)*lit*(1.-t*.7);
    float w=.009-.0065*t;c=mix(c,l,smoothstep(-w,w,p.y-r));}
  // Further down the page: night, with a faint light now on one side, now on the other.
  float far=smoothstep(.80,1.35,p.y);c=mix(c,vec3(.050,.050,.080),far*.7);
  float k0=floor((p.y-.95)/.80);
  for(int j=-1;j<=1;j++){float k=k0+float(j);if(k<0.)continue;
    float side=mod(k,2.);vec2 g=(p-vec2(asp*mix(.28,.80,side),1.30+k*.80))*vec2(.62,1.3);
    c+=mix(vec3(.050,.058,.112),vec3(.130,.066,.066),side)*exp(-dot(g,g)*7.);}
  c+=(h2(px)-.5)*.010;o=vec4(c,1);}`

const BLUR = `${HEAD}uniform sampler2D T;uniform vec2 D;
void main(){vec2 u=gl_FragCoord.xy/R;vec3 s=vec3(0);float w=0.;
for(int i=-8;i<=8;i++){float g=exp(-float(i*i)/16.);s+=texture(T,u+D*float(i)/R).rgb*g;w+=g;}
o=vec4(s/w,1);}`

// Each plate is a distance; a smooth minimum joins them, so plates that get close
// melt together and plates that part keep a neck for a moment, like drops.
//
// The glass is thin: it lifts what is behind it instead of covering it. What keeps
// text readable is the ceiling on its brightness (CEIL), not a dark tint.
const PLATES = `${HEAD}uniform sampler2D S,B;uniform float DPR,K;uniform int N;uniform vec4 Q[${MAX_PLATES}];
const float CEIL=.31;
float box(vec2 p,vec4 q){vec2 h=q.zw*.5;float r=min(20.,min(h.x,h.y));vec2 a=abs(p-q.xy-h)-h+r;return length(max(a,0.))+min(max(a.x,a.y),0.)-r;}
float smin(float a,float b,float k){if(k<.5)return min(a,b);float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float map(vec2 p){float d=1e4;for(int i=0;i<N;i++)d=smin(d,box(p,Q[i]),K);return d;}
void main(){
  vec2 p=vec2(gl_FragCoord.x,R.y-gl_FragCoord.y)/DPR,sz=R/DPR;
  #define UV(q) vec2((q).x/sz.x,1.-(q).y/sz.y)
  float d=map(p);vec3 bg=texture(S,UV(p)).rgb;
  bg*=1.-exp(-max(map(p-vec2(0,7)),0.)/20.)*.30*smoothstep(-1.,1.,d);
  vec3 c=bg;
  if(d<1.){
    float b=clamp(1.+d/30.,0.,1.);vec2 n=vec2(0);
    if(b>0.){n=vec2(map(p+vec2(.8,0))-map(p-vec2(.8,0)),map(p+vec2(0,.8))-map(p-vec2(0,.8)));n/=max(length(n),1e-3);}
    // The edge is a lens: it pulls in what lies inside, red a little less than blue.
    float bend=b*b;vec2 q=p-n*bend*58.,s=n*bend*2.6;
    vec3 soft=vec3(texture(B,UV(q+s)).r,texture(B,UV(q)).g,texture(B,UV(q-s)).b);
    vec3 crisp=vec3(texture(S,UV(q+s)).r,texture(S,UV(q)).g,texture(S,UV(q-s)).b);
    vec3 g=mix(soft,crisp,.18+bend*.7);
    float y=dot(g,vec3(.299,.587,.114));g=mix(vec3(y),g,1.20)*1.14+vec3(.022,.021,.025);
    y=dot(g,vec3(.299,.587,.114));float knee=CEIL*.68;
    if(y>knee)g*=(knee+(CEIL-knee)*(1.-exp(-(y-knee)/(CEIL-knee))))/y;
    // Light from the top left: a hairline where it lands, a fainter one where it leaves.
    float f=dot(n,normalize(vec2(-.50,-.87)));
    float spec=.10+.62*pow(max(f,0.),3.)+.34*pow(max(-f,0.),4.);
    g+=smoothstep(1.,0.,abs(d+.8))*spec*vec3(1.,.95,.91)*.72;
    g+=pow(b,4.)*(max(f,0.)*.070+max(-f,0.)*.030);
    c=mix(bg,g,smoothstep(.6,-.6,d));
  }
  o=vec4(c+(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/160.,1);}`

interface Program {
  use(): void
  at(name: string): WebGLUniformLocation | null
  delete(): void
}

interface Target {
  texture: WebGLTexture
  buffer: WebGLFramebuffer
  w: number
  h: number
}

/** Null when this machine cannot draw it well; the caller falls back to CSS. */
export function createGlassEngine(canvas: HTMLCanvasElement): GlassEngine | null {
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    powerPreference: 'low-power',
    failIfMajorPerformanceCaveat: true,
  })
  if (!gl || gl.isContextLost()) return null

  const compile = (fragment: string): Program => {
    const program = gl.createProgram()!
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'glass shader failed to link')
    }
    const known = new Map<string, WebGLUniformLocation | null>()
    return {
      use: () => gl.useProgram(program),
      at: (name) => {
        if (!known.has(name)) known.set(name, gl.getUniformLocation(program, name))
        return known.get(name)!
      },
      delete: () => gl.deleteProgram(program),
    }
  }

  const target = (w: number, h: number): Target => {
    const texture = gl.createTexture()!
    const buffer = gl.createFramebuffer()!
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    return { texture, buffer, w, h }
  }
  const free = (t: Target): void => {
    gl.deleteTexture(t.texture)
    gl.deleteFramebuffer(t.buffer)
  }
  const drawInto = (t: Target | null): void => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t?.buffer ?? null)
    gl.viewport(0, 0, t?.w ?? canvas.width, t?.h ?? canvas.height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  const bind = (unit: number, t: Target): void => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, t.texture)
  }

  let scene: Program
  let blur: Program
  let plates: Program
  try {
    scene = compile(SCENE)
    blur = compile(BLUR)
    plates = compile(PLATES)
  } catch (error) {
    console.error(error)
    return null
  }

  let sharp: Target | null = null
  let soft: [Target, Target] | null = null
  let at: GlassWindow = { width: 0, height: 0, top: 0, view: 0 }
  let dpr = 1
  const quads = new Float32Array(MAX_PLATES * 4)

  const paintScene = (): void => {
    if (!sharp || !soft) return
    scene.use()
    gl.uniform2f(scene.at('R'), sharp.w, sharp.h)
    gl.uniform1f(scene.at('VH'), at.view * dpr)
    gl.uniform1f(scene.at('Y'), at.top * dpr)
    drawInto(sharp)
    blur.use()
    gl.uniform1i(blur.at('T'), 0)
    gl.uniform2f(blur.at('R'), soft[0].w, soft[0].h)
    let source = sharp
    for (let pass = 0; pass < 4; pass++) {
      const into = soft[pass % 2]!
      bind(0, source)
      gl.uniform2f(blur.at('D'), pass % 2 === 0 ? 1 : 0, pass % 2)
      drawInto(into)
      source = into
    }
  }

  return {
    place(next) {
      const { width, height, top, view } = next
      const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (width * height)))
      if (
        width === at.width &&
        height === at.height &&
        top === at.top &&
        view === at.view &&
        ratio === dpr
      ) {
        return false
      }
      at = next
      dpr = ratio
      const w = Math.round(width * dpr)
      const h = Math.round(height * dpr)
      if (!sharp || !soft || sharp.w !== w || sharp.h !== h) {
        canvas.width = w
        canvas.height = h
        if (sharp) free(sharp)
        soft?.forEach(free)
        sharp = target(w, h)
        const small = (): Target =>
          target(Math.ceil(width / BLUR_SCALE), Math.ceil(height / BLUR_SCALE))
        soft = [small(), small()]
      }
      paintScene()
      return true
    },

    draw(rects, goo) {
      if (!sharp || !soft) return
      // A plate out of the canvas still casts a shadow, and pulls while it is close.
      const near = rects.filter(
        (r) => r.y + r.h > at.top - 80 && r.y < at.top + at.height + 80 && r.w > 0 && r.h > 0,
      )
      const count = Math.min(near.length, MAX_PLATES)
      for (let i = 0; i < count; i++) {
        const r = near[i]!
        quads.set([r.x, r.y - at.top, r.w, r.h], i * 4)
      }
      plates.use()
      bind(0, sharp)
      bind(1, soft[1])
      gl.uniform1i(plates.at('S'), 0)
      gl.uniform1i(plates.at('B'), 1)
      gl.uniform2f(plates.at('R'), canvas.width, canvas.height)
      gl.uniform1f(plates.at('DPR'), dpr)
      gl.uniform1f(plates.at('K'), goo)
      gl.uniform1i(plates.at('N'), count)
      gl.uniform4fv(plates.at('Q[0]'), quads)
      drawInto(null)
    },

    destroy() {
      if (sharp) free(sharp)
      soft?.forEach(free)
      sharp = null
      soft = null
      for (const program of [scene, blur, plates]) program.delete()
    },
  }
}
