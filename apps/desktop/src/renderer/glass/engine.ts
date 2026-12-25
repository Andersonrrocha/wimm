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
const BLUR_SCALE = 7

const VERTEX = `#version 300 es
void main(){gl_Position=vec4(vec2(gl_VertexID%2*4-1,gl_VertexID/2*4-1),0,1);}`

const HEAD = `#version 300 es
precision highp float;out vec4 o;uniform vec2 R;`

// Dusk behind mountains. Below the first screen the ridges go on, with warm mist
// in the valleys, so there is always something for the glass to bend.
const SCENE = `${HEAD}uniform float VH,Y;
float h1(float n){return fract(sin(n*127.1)*43758.5453);}
float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float ns(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h1(i),h1(i+1.),f);}
float ridge(float x,float s){return ns(x+s)*.62+ns(x*2.3+s*1.7)*.26+ns(x*5.9+s*3.1)*.12;}
void main(){
  vec2 px=vec2(gl_FragCoord.x,R.y-gl_FragCoord.y+Y),p=px/VH;float asp=R.x/VH;
  vec2 sun=vec2(asp*.665,.085);float ds=distance(p,sun);
  vec3 top=vec3(.050,.060,.125),mid=vec3(.21,.12,.20),hor=vec3(.86,.36,.17);
  vec3 nearc=vec3(.050,.046,.082),farc=vec3(.55,.22,.20),warm=vec3(.85,.30,.12);
  float y=clamp((p.y+.06)/.24,0.,1.);
  vec3 c=mix(mix(top,mid,smoothstep(0.,.62,y)),hor,smoothstep(.45,1.05,y)*.75);
  c+=vec3(.95,.36,.12)*exp(-ds*5.)*.55;
  c=mix(c,vec3(1.,.72,.42),smoothstep(.0405,.0390,ds));
  for(int i=0;i<6;i++){float f=float(i),t=f/5.;
    float amp=.13+.05*sin(f*2.1),x=p.x*(1.5-.12*f),s=f*7.3+2.;
    float r=.135+t*t*.52+t*.20+amp*.45-amp*ridge(x,s);
    float sl=(ns(x+s+.05)-ns(x+s-.05))*6.2;
    float lit=(.14+.10*clamp(sl*clamp((sun.x-p.x)*2.,-1.,1.)*-1.,-1.,1.))*exp(-(p.y-r)*16.);
    vec3 l=mix(farc,nearc,pow(t,.6))+warm*lit*(1.-t*.55);
    c=mix(c,l,smoothstep(-.0012,.0012,p.y-r));}
  float k0=floor((p.y-.855)/.26);
  for(int j=-1;j<=1;j++){float k=k0+float(j);if(k<1.)continue;
    float x=p.x*(.85+.15*sin(k*1.7)),s=k*5.1+40.,r=.855+k*.26+.058-.13*ridge(x,s);
    c=mix(c,vec3(.40,.16,.16),.62*exp(-max(r-p.y,0.)*11.));
    vec3 l=mix(vec3(.16,.080,.105),nearc,clamp((p.y-r)*6.,0.,1.))+warm*.10*exp(-max(p.y-r,0.)*30.);
    c=mix(c,l,smoothstep(-.0012,.0012,p.y-r));}
  c+=(h2(px)-.5)*.012;o=vec4(c,1);}`

const BLUR = `${HEAD}uniform sampler2D T;uniform vec2 D;
void main(){vec2 u=gl_FragCoord.xy/R;vec3 s=vec3(0);float w=0.;
for(int i=-8;i<=8;i++){float g=exp(-float(i*i)/28.);s+=texture(T,u+D*float(i)/R).rgb*g;w+=g;}
o=vec4(s/w,1);}`

// Each plate is a distance; a smooth minimum joins them, so plates that get close
// melt together and plates that part keep a neck for a moment, like drops.
const PLATES = `${HEAD}uniform sampler2D S,B;uniform float DPR,K;uniform int N;uniform vec4 Q[${MAX_PLATES}];
float box(vec2 p,vec4 q){vec2 h=q.zw*.5;float r=min(20.,min(h.x,h.y));vec2 a=abs(p-q.xy-h)-h+r;return length(max(a,0.))+min(max(a.x,a.y),0.)-r;}
float smin(float a,float b,float k){if(k<.5)return min(a,b);float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float map(vec2 p){float d=1e4;for(int i=0;i<N;i++)d=smin(d,box(p,Q[i]),K);return d;}
void main(){
  vec2 p=vec2(gl_FragCoord.x,R.y-gl_FragCoord.y)/DPR,sz=R/DPR;
  #define UV(q) vec2((q).x/sz.x,1.-(q).y/sz.y)
  float d=map(p);vec3 bg=texture(S,UV(p)).rgb;
  bg*=1.-exp(-max(map(p-vec2(0,9)),0.)/15.)*.42*smoothstep(-1.,1.,d);
  vec3 c=bg;
  if(d<1.){
    float b=clamp(1.+d/17.,0.,1.);vec2 n=vec2(0);
    if(b>0.){n=vec2(map(p+vec2(.8,0))-map(p-vec2(.8,0)),map(p+vec2(0,.8))-map(p-vec2(0,.8)));n/=max(length(n),1e-3);}
    vec2 q=p-n*pow(b,2.2)*30.;
    vec3 g=mix(texture(B,UV(q)).rgb,texture(S,UV(q)).rgb,pow(b,3.)*.55);
    g=mix(g*1.12,vec3(.060,.050,.070),.64*(1.-b*b*.42));
    float f=dot(n,normalize(vec2(-.55,-.84)));
    float spec=.13+.62*pow(max(f,0.),2.4)+.30*pow(max(-f,0.),3.);
    g+=smoothstep(1.35,0.,abs(d+1.1))*spec*vec3(1.,.93,.88)*.80;
    g+=pow(b,3.)*max(f,0.)*.075;g*=1.-b*b*max(-f,0.)*.22;
    c=mix(bg,g,smoothstep(.7,-.7,d));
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
