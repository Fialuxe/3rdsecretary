/**
 * @fileoverview 水を描く。river.js の形を受け取り、水面、川底、水門、名前を出す。
 * 人が水だと分かる手がかりは、上の滝と、川筋に沿って下へ動く筋。そこだけは計算を惜しまない。
 * 根拠は docs/07-river.md にある。
 */

import {createCurrent} from './current.js';
import {isYours, toJitter} from './river.js';

/** 触らない間、これだけたったら水面を止める。短いと、見ている間に流れが止まる。 */
const REST_AFTER_MS = 180000;
/** 流れの筋。速さと、点と間の長さ、太さ、川の中での寄り。速さの違う筋が混ざると、流れに見える。 */
const DRIFTS = [
  {speed: 105, dash: [22, 46], width: 2.6, side: -0.5, sway: 1.7},
  {speed: 135, dash: [32, 60], width: 3.2, side: 0.05, sway: 2.3},
  {speed: 95, dash: [15, 38], width: 2.4, side: 0.55, sway: 2},
  {speed: 118, dash: [0.1, 33], width: 4.2, side: 0.3, sway: 3},
  {speed: 110, dash: [0.1, 51], width: 3.4, side: -0.3, sway: 2.6},
];
/** 水の形を渡す絵の細かさ。ぼかして使うので、画面より粗くてよい。 */
const MASK_SCALE = 0.75;
const DEPTH_STEPS = 6;
const LEAST_TOUCH = 44;

const VERTEX = `attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;
/**
 * 1. 形の絵から、水の深さと川底の深さを読む。
 * 2. 川底の小石を、水ごしには揺らして、乾いた所ではそのまま置く。
 * 3. 光の網、岸の泡、流れの筋を、水のある所だけに足す。
 */
const FRAGMENT = `
precision highp float;
uniform sampler2D uShape,uFlow;
uniform vec2 uSize,uCam;
uniform float uZoom,uTime,uDark;
uniform vec3 uLand,uBank,uStone,uShallow,uDeep,uLight;
uniform vec4 uRing;
/* 計算した水。uLive が0なら使わない */
uniform sampler2D uMove,uWave,uFoam;
uniform vec2 uCell;
uniform float uLive;

vec2 hash(vec2 p){
  p=vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3)));
  return fract(sin(p)*43758.5453);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i).x,hash(i+vec2(1,0)).x,f.x),
             mix(hash(i+vec2(0,1)).x,hash(i+vec2(1,1)).x,f.x),f.y);
}
/* x: 近い石までの距離, y: 2番目との差, z: 石ごとの明るさ */
vec3 cells(vec2 p,float t){
  vec2 i=floor(p),f=fract(p);
  float a=9.,b=9.,id=0.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 g=vec2(float(x),float(y)),o=hash(i+g);
    vec2 c=t<0.?o:.5+.42*sin(t+6.2831*o);
    float d=length(g+c-f);
    if(d<a){b=a;a=d;id=o.x;}else if(d<b){b=d;}
  }
  return vec3(a,b-a,id);
}
vec2 shapeAt(vec2 uv){
  vec2 s=3.2/uSize;
  vec4 c=texture2D(uShape,uv)*.28;
  c+=(texture2D(uShape,uv+vec2(s.x,0.))+texture2D(uShape,uv-vec2(s.x,0.))
     +texture2D(uShape,uv+vec2(0.,s.y))+texture2D(uShape,uv-vec2(0.,s.y)))*.11;
  c+=(texture2D(uShape,uv+s)+texture2D(uShape,uv-s)
     +texture2D(uShape,uv+vec2(s.x,-s.y))+texture2D(uShape,uv+vec2(-s.x,s.y)))*.07;
  return c.rg;
}
/* 光の網。ゆがめた波の山だけを細く残し、2枚の重なりで明るさをゆらす */
float ridge(vec2 p,float t){
  float sum=0.,most=0.,gain=1.;
  for(int n=0;n<3;n++){
    p+=.62*vec2(sin(p.y*1.35+t*1.1+float(n)),cos(p.x*1.2-t*.9+float(n)*2.));
    sum+=gain*(1.-abs(2.*noise(p+vec2(t*.22,-t*.16))-1.));
    most+=gain;
    gain*=.55;
    p=mat2(.8,-.6,.6,.8)*p*1.55+3.7;
  }
  return sum/most;
}
float web(vec2 p,float t){
  float a=ridge(p*1.15,t),b=ridge(p*1.5+9.,t*.8+4.);
  return smoothstep(.74,.97,a)*.75+smoothstep(.76,.97,b)*.55;
}
/* 上の海から落ちる滝。x: 落ちる筋の明るさ, y: しぶき, z: 滝の所かどうか */
vec3 cascade(vec2 w,float t){
  float lip=-170.+4.*sin(w.x/63.)+3.*sin(w.x/23.+1.);
  float zone=smoothstep(lip-2.,lip+3.,w.y)*(1.-smoothstep(-74.,-58.,w.y));
  float drop=max(0.,w.y-lip);
  /* 下ほど速い。落ちた時間で模様を送る */
  float fell=sqrt(drop+9.)*.62;
  float a=noise(vec2(w.x/5.,fell-t*4.6));
  float b=noise(vec2(w.x/11.+7.,fell*.7-t*3.4));
  float c=noise(vec2(w.x/2.6+3.,fell*1.3-t*6.));
  float streak=smoothstep(.42,.86,a*.5+b*.38+c*.24);
  float edge=exp(-pow((w.y-lip-3.)/3.4,2.));
  float puff=noise(vec2(w.x/17.,w.y/13.-t*1.3))*.62+noise(vec2(w.x/8.+t*.6,w.y/8.+t*1.7))*.48;
  float mist=smoothstep(-96.,-66.,w.y)*(1.-smoothstep(-58.,-30.,w.y));
  return vec3(max(streak,edge*.9)*zone,mist*smoothstep(.34,.74,puff*(.55+.6*mist)),zone);
}
vec3 ground(vec2 w,float far){
  vec3 big=cells(w/15.,-1.);
  vec3 tiny=cells(w/6.5+4.,-1.);
  float edge=smoothstep(.02,.2,big.y);
  float tone=mix(.96,1.03,big.z)*mix(.965,1.,edge)+.05*(tiny.z-.5);
  tone*=1.+.12*(.45-big.x);
  return uStone*mix(tone,.93,far);
}
/* 流れに運ばれる細かい模様。伸び切る前に2枚を入れ替える */
float drifted(vec2 w,vec2 v,float size,float t){
  float ph=t*.9,a=fract(ph),b=fract(ph+.5),m=abs(a*2.-1.);
  return mix(noise((w-v*a*1.1)/size),noise((w-v*b*1.1)/size+17.3),m);
}
/* 計算した波と流れと泡から、水の色を決める */
vec3 living(vec2 uv,vec2 w,vec2 s,float far){
  vec2 v=texture2D(uMove,uv).xy/uZoom;
  float speed=min(1.6,length(v)/118.);
  vec2 dx=vec2(uCell.x,0.),dy=vec2(0.,uCell.y);
  float h=texture2D(uWave,uv).x;
  float l=texture2D(uWave,uv-dx).x,r=texture2D(uWave,uv+dx).x;
  float b=texture2D(uWave,uv-dy).x,t=texture2D(uWave,uv+dy).x;
  vec2 slope=vec2(r-l,t-b)*.62;
  /* 格子より細かいさざ波。流れに沿って伸びる */
  float e=1.1;
  float n0=drifted(w,v,4.6,uTime),nx=drifted(w+vec2(e,0.),v,4.6,uTime),ny=drifted(w+vec2(0.,e),v,4.6,uTime);
  slope+=vec2(nx-n0,ny-n0)*(.55+1.1*speed)*(1.-far);
  float big=drifted(w,v*.8,15.,uTime*.8);
  slope+=(vec2(drifted(w+vec2(3.,0.),v*.8,15.,uTime*.8),drifted(w+vec2(0.,3.),v*.8,15.,uTime*.8))-big)*.7;

  float depth=smoothstep(.08,.95,s.r);
  /* 波が集める光。山の下は明るく、谷の下は暗い */
  float focus=clamp((4.*h-l-r-b-t)*.55,-.35,.9);
  vec3 bed=ground(w+slope*(9.+14.*depth),far);
  bed*=1.+focus*.8*(1.-.5*depth)+.16*(big-.5);
  /* 深いほど、赤から先に消える */
  vec3 clear=exp(-vec3(2.5,.95,.6)*(.16+1.05*depth));
  vec3 water=bed*clear*1.12+mix(uShallow,uDeep,.25+.75*pow(depth,.7))*(1.-clear.r)*mix(.62,.6,uDark);

  vec3 n=normalize(vec3(-slope*1.25,1.));
  vec3 sun=normalize(vec3(-.42,-.62,.72));
  vec3 back=reflect(vec3(0.,0.,-1.),n);
  float sky=pow(1.-n.z,1.4);
  water=mix(water,mix(uShallow,uLight,.55),clamp(sky*2.2,0.,.42)*mix(1.,.5,uDark));
  float shine=pow(max(dot(back,sun),0.),26.);
  water+=uLight*(shine*.95+pow(max(dot(n,sun),0.),90.)*.0)*mix(1.,.7,uDark);

  /* 泡。流れが集めた所に寄り、細かい粒に割れて消える */
  vec2 f=texture2D(uFoam,uv).xy;
  float grain=drifted(w,v,2.7,uTime)*.62+drifted(w+9.,v,6.5,uTime)*.5;
  float white=smoothstep(.2,.62,f.x*(.42+grain))*.92;
  float line=smoothstep(.05,.3,f.y)*.9;
  float edge=(1.-smoothstep(.2,.36,s.r))*smoothstep(.42,.7,grain)*(.3+.5*speed);
  float cover=clamp(max(max(white,line),edge),0.,.96);
  vec3 froth=uLight*(1.+.1*clamp(dot(slope,vec2(-.6,-.7)),-.6,.6));
  water=mix(water,froth,cover);
  /* 高い岸の影が、左上から水に落ちる */
  float bank=texture2D(uShape,uv+vec2(-7.,-9.)*uZoom/uSize).r;
  water*=1.-.3*(1.-smoothstep(.04,.24,bank));
  return water;
}
void main(){
  vec2 px=vec2(gl_FragCoord.x,uSize.y-gl_FragCoord.y);
  vec2 uv=px/uSize;
  vec2 w=(px-uCam)/uZoom;
  float far=smoothstep(.62,.24,uZoom);
  vec2 s=shapeAt(uv);
  float bed=smoothstep(.06,.2,s.g);

  vec3 land=uLand*(1.+.035*(noise(w/90.+noise(w/31.))-.5)+.018*(noise(w/5.+noise(w/3.))-.5)*(1.-far));
  vec3 col=mix(land,uBank,smoothstep(.008,.09,s.g));
  if(bed>0.){
    vec3 dry=ground(w,far)*mix(1.06,.8,smoothstep(.2,1.,s.g));
    col=mix(col,dry,bed);
  }
  float wet=smoothstep(.07,.15,s.r);
  /* 川底は掘れている。左上からの光で、縁の片側が明るく、片側が影になる */
  vec2 gap=3.5/uSize;
  float relief=(texture2D(uShape,uv+gap).g-texture2D(uShape,uv-gap).g);
  col*=1.-clamp(relief,-.3,.3)*.75*(1.-far);
  /* 岸の砂は、水ぎわだけ湿って濃い */
  col*=1.-.22*smoothstep(.0,.07,s.r)*(1.-wet);
  if(wet>0.){
    vec2 fs=5./uSize;
    vec4 fl=texture2D(uFlow,uv)*.4+.15*(texture2D(uFlow,uv+vec2(fs.x,0.))
      +texture2D(uFlow,uv-vec2(fs.x,0.))+texture2D(uFlow,uv+vec2(0.,fs.y))
      +texture2D(uFlow,uv-vec2(0.,fs.y)));
    vec2 dir=(fl.rg-.5)*2.;
    float speed=length(dir);
    float grow=max(1.,exp2(floor(log2(.72/uZoom)+.5)));
    float scale=44.*grow;
    /* 流れに乗せて模様を運ぶ。伸び切る前に2枚を入れ替える */
    float ph=uTime*.42,a=fract(ph),b=fract(ph+.5),m=abs(a*2.-1.);
    vec2 pull=dir*78.*grow;
    vec2 wa=w-pull*a,wb=w-pull*b+37.;
    float t=uTime*.95;
    float light=mix(web(wa/scale,t),web(wb/scale,t+1.7),m);
    float e=.16;
    vec2 q=mix(wa,wb,m)/scale*1.6;
    float h=noise(q+t*.3);
    vec2 slope=vec2(noise(q+vec2(e,0.)+t*.3)-h,noise(q+vec2(0.,e)+t*.3)-h)/e;

    /* 触った所から広がる輪 */
    float dist=length(px-uRing.xy),at=uRing.z*190.;
    float ring=uRing.w*exp(-pow((dist-at)/11.,2.))*(1.-smoothstep(.0,1.3,uRing.z));
    slope+=normalize(px-uRing.xy+.01)*ring*2.4;

    float depth=smoothstep(.1,1.,s.r);
    vec3 below=ground(w+slope*(7.+9.*depth)*max(1.,grow*.7),far);
    vec3 tint=mix(uShallow,uDeep,pow(depth,.55));
    vec3 water=mix(below*uShallow*1.15,tint,.5+.46*depth);
    vec3 alive=uLive>.5?living(uv,w,s,far):water;
    water+=uLight*light*mix(.2,.12,depth)*mix(1.,.55,uDark);
    /* 斜めの光を返す面 */
    float glint=smoothstep(.55,1.25,dot(slope,vec2(-.7,-.72))*1.5);
    water+=uLight*glint*.2;
    water+=uLight*ring*.5;

    /* 流れの筋。流れている水にだけ出る */
    if(speed>.3){
      vec2 along=normalize(dir),side=vec2(-along.y,along.x);
      vec2 r=vec2(dot(w,along)/(58.*grow)-uTime*1.5,dot(w,side)/(5.5*grow));
      float line=smoothstep(.66,.86,noise(r)*.7+noise(r*vec2(2.1,1.)+9.)*.36);
      water=mix(water,uLight,line*.62*smoothstep(.3,.8,speed));
    }
    water=mix(water,alive,uLive);
    /* 上の海と、滝と、滝つぼ */
    if(w.y<-24.){
      vec3 fall=cascade(w,uTime);
      water=mix(water,mix(uDeep,uShallow,.42),fall.z);
      water=mix(water,uLight,fall.x*.8);
      water=mix(water,uLight,fall.y*.95);
    }
    /* 岸に寄せる泡 */
    float lap=.018*sin(uTime*1.3+noise(w/42.)*9.);
    float foam=smoothstep(.17+lap,.21+lap,s.r)*(1.-smoothstep(.24+lap,.33+lap,s.r));
    foam*=smoothstep(.3,.62,noise(w/(9.*grow)+uTime*.25));
    foam*=1.-uLive;
    water=mix(water,uLight,clamp(foam*.75+fl.b*smoothstep(.35,.6,noise(w/6.+uTime*2.)+.2),0.,.95));
    col=mix(col,water,wet);
  }
  gl_FragColor=vec4(col,1.);
}`;

/**
 * 水面を描く係を作る。使えない端末では null を返し、平らな色の水で描く。
 * @param {!HTMLCanvasElement} canvas
 * @return {?{draw: function(*): void}}
 */
function createSurface(canvas) {
  const options = {alpha: false, antialias: false};
  const modern = canvas.getContext('webgl2', options);
  const glass = modern ?? canvas.getContext('webgl', options);
  if (!glass) {
    return null;
  }
  const program = glass.createProgram();
  for (const [type, source] of [
    [glass.VERTEX_SHADER, VERTEX],
    [glass.FRAGMENT_SHADER, FRAGMENT],
  ]) {
    const shader = glass.createShader(type);
    glass.shaderSource(shader, source);
    glass.compileShader(shader);
    if (!glass.getShaderParameter(shader, glass.COMPILE_STATUS)) {
      console.error(glass.getShaderInfoLog(shader));
      return null;
    }
    glass.attachShader(program, shader);
  }
  glass.bindAttribLocation(program, 0, 'p');
  glass.linkProgram(program);
  glass.useProgram(program);
  glass.bindBuffer(glass.ARRAY_BUFFER, glass.createBuffer());
  glass.bufferData(
    glass.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    glass.STATIC_DRAW,
  );
  const spot = glass.getAttribLocation(program, 'p');
  glass.enableVertexAttribArray(spot);
  glass.vertexAttribPointer(spot, 2, glass.FLOAT, false, 0, 0);
  const locate = (name) => glass.getUniformLocation(program, name);
  const names = Object.fromEntries(
    [
      'uShape',
      'uFlow',
      'uSize',
      'uCam',
      'uZoom',
      'uTime',
      'uDark',
      'uLand',
      'uBank',
      'uStone',
      'uShallow',
      'uDeep',
      'uLight',
      'uRing',
      'uMove',
      'uWave',
      'uFoam',
      'uCell',
      'uLive',
    ].map((name) => [name, locate(name)]),
  );
  const images = [0, 1].map((unit) => {
    const image = glass.createTexture();
    glass.activeTexture(glass.TEXTURE0 + unit);
    glass.bindTexture(glass.TEXTURE_2D, image);
    for (const [key, value] of [
      [glass.TEXTURE_MIN_FILTER, glass.LINEAR],
      [glass.TEXTURE_MAG_FILTER, glass.LINEAR],
      [glass.TEXTURE_WRAP_S, glass.CLAMP_TO_EDGE],
      [glass.TEXTURE_WRAP_T, glass.CLAMP_TO_EDGE],
    ]) {
      glass.texParameteri(glass.TEXTURE_2D, key, value);
    }
    return image;
  });
  const current = modern && createCurrent(modern);
  glass.useProgram(program);
  glass.uniform1i(names.uShape, 0);
  glass.uniform1i(names.uFlow, 1);
  glass.uniform1i(names.uMove, 2);
  glass.uniform1i(names.uWave, 3);
  glass.uniform1i(names.uFoam, 4);
  return {
    canFlow: !!current,
    draw({shape, flow, camera, ratio, time, colors, ring, isFresh, live}) {
      if (glass.isContextLost()) {
        return;
      }
      if (isFresh) {
        [shape, flow].forEach((image, unit) => {
          glass.activeTexture(glass.TEXTURE0 + unit);
          glass.bindTexture(glass.TEXTURE_2D, images[unit]);
          glass.texImage2D(
            glass.TEXTURE_2D,
            0,
            glass.RGB,
            glass.RGB,
            glass.UNSIGNED_BYTE,
            image,
          );
        });
      }
      if (live) {
        current.advance({
          ...live,
          shape: images[0],
          flow: images[1],
          camera,
          time,
        });
        glass.useProgram(program);
        const {move, wave, foam} = current.getImages();
        [images[0], images[1], move, wave, foam].forEach((image, unit) => {
          glass.activeTexture(glass.TEXTURE0 + unit);
          glass.bindTexture(glass.TEXTURE_2D, image);
        });
        glass.uniform2f(names.uCell, 3 / live.wide, 3 / live.high);
      }
      glass.uniform1f(names.uLive, live ? 1 : 0);
      glass.viewport(0, 0, canvas.width, canvas.height);
      glass.uniform2f(names.uSize, canvas.width, canvas.height);
      glass.uniform2f(names.uCam, camera.x * ratio, camera.y * ratio);
      glass.uniform1f(names.uZoom, camera.z * ratio);
      glass.uniform1f(names.uTime, time);
      glass.uniform1f(names.uDark, colors.isDark ? 1 : 0);
      for (const name of [
        'Land',
        'Bank',
        'Stone',
        'Shallow',
        'Deep',
        'Light',
      ]) {
        glass.uniform3fv(names[`u${name}`], colors[name.toLowerCase()]);
      }
      glass.uniform4f(
        names.uRing,
        ring.x * ratio,
        ring.y * ratio,
        ring.age * ratio,
        ring.power,
      );
      glass.drawArrays(glass.TRIANGLES, 0, 3);
    },
  };
}

/**
 * 点をなめらかにつなぐ。両端は真下を向けて、水門から落ち、水たまりへ注ぐ形にする。
 * @param {!Array<{x: number, y: number}>} points
 * @param {string} seed
 * @return {!Array<{x: number, y: number}>}
 */
function smooth(points, seed) {
  const out = [];
  for (let index = 0; index < points.length - 1; index++) {
    const [start, finish] = [points[index], points[index + 1]];
    const reach = Math.max(40, Math.abs(finish.y - start.y) * 0.5);
    const sway = toJitter(seed, index + 3) * 15;
    const count = Math.max(
      10,
      Math.ceil(Math.hypot(finish.x - start.x, finish.y - start.y) / 16),
    );
    for (let part = index ? 1 : 0; part <= count; part++) {
      const along = part / count;
      const rest = 1 - along;
      const [first, second, third, fourth] = [
        rest * rest * rest,
        3 * rest * rest * along,
        3 * rest * along * along,
        along * along * along,
      ];
      out.push({
        x:
          (first + second) * start.x +
          (third + fourth) * finish.x +
          Math.sin(along * Math.PI) * Math.sin(along * Math.PI * 2) * sway,
        y:
          first * start.y +
          second * (start.y + reach) +
          third * (finish.y - reach) +
          fourth * finish.y,
      });
    }
  }
  return out;
}

const clamp = (x, low = 0, high = 1) => Math.max(low, Math.min(high, x));
const isCut = (first, second) =>
  first.x < second.x + second.w &&
  second.x < first.x + first.w &&
  first.y < second.y + second.h &&
  second.y < first.y + first.h;

/**
 * 水の画面を作る。
 * @param {{
 *   area: !HTMLElement,
 *   water: !HTMLCanvasElement,
 *   gates: !HTMLCanvasElement,
 *   names: !HTMLElement,
 *   describe: function(!import('./river.js').Pool): {title: string, sub: string, label: string},
 *   escapeHtml: function(*): string,
 * }} parts
 */
export function createWater({area, water, gates, names, describe, escapeHtml}) {
  const surface = createSurface(water);
  const plain = surface ? null : water.getContext('2d');
  const [shape, flow] = [0, 1].map(() => document.createElement('canvas'));
  const shapeInk = shape.getContext('2d');
  const flowInk = flow.getContext('2d');
  const ink = gates.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  /** @type {?import('./river.js').River} */
  let river = null;
  let camera = {x: 0, y: 0, z: 1};
  let selected = null;
  let colors = null;
  /** 今の水の様子。場所、水の量、水門の開き、水路のどこまで水が来たか。 */
  const pools = new Map();
  const streams = new Map();
  let isStale = true;
  let isShown = false;
  let frame = 0;
  let last = 0;
  let clock = 4;
  let touchedAt = 0;
  /** 水面の細かさ。描くのが間に合わない端末では下げて、動きを優先する。 */
  let fineness = 1.5;
  /** 水の動きを計算するかどうか。間に合わない端末では、模様だけの水にする。 */
  let isLive = !!surface?.canFlow;
  let step = 0.016;
  let pace = 16;
  let ring = {x: 0, y: 0, start: -9, power: 0};
  /** 持ち上げて動かしている水たまり。 */
  let held = null;

  const readColors = () => {
    const probe = document.createElement('i');
    names.append(probe);
    const read = (name) => {
      probe.style.color = `var(--${name})`;
      return getComputedStyle(probe).color;
    };
    const toParts = (text) =>
      text
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map((x) => +x / 255);
    colors = {
      isDark: toParts(read('land'))[1] < 0.5,
      land: toParts(read('land')),
      bank: toParts(read('bank')),
      stone: toParts(read('stone')),
      shallow: toParts(read('shallow')),
      deep: toParts(read('deep')),
      light: toParts(read('foam')),
      gold: read('gold'),
      wait: read('wait'),
      post: read('post'),
      line: read('line'),
      drift: read('foam'),
    };
    probe.remove();
  };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    colors = null;
    wake();
  });

  const keyOf = (c) => `${c.from}|${c.to}|${c.when}`;

  /**
   * 1こま進める。まだ変わり続けていれば true。
   * @param step
   */
  function advance(step) {
    let isMoving = false;
    const approach = (now, goal, rate) => {
      const next =
        now < goal
          ? Math.min(goal, now + rate * step)
          : Math.max(goal, now - rate * step);
      isMoving ||= next !== goal;
      return next;
    };
    for (const pool of river.pools.values()) {
      const now = pools.get(pool.id);
      const ease = 1 - Math.exp(-step * 9);
      for (const axis of ['x', 'y', 'r']) {
        const goal =
          pool[axis] + (held?.id === pool.id ? (held[axis] ?? 0) : 0);
        const gap = goal - now[axis];
        if (Math.abs(gap) > 0.4) {
          now[axis] += held?.id === pool.id ? gap : gap * ease;
          isMoving = true;
        } else {
          now[axis] = goal;
        }
      }
      const into = river.channels.filter((c) => c.to === pool.id);
      const wet = into.filter((c) => c.isWet);
      const came = wet.length
        ? wet.filter((c) => streams.get(keyOf(c)).reach >= 0.97).length /
          wet.length
        : 1;
      now.fill = approach(now.fill, Math.min(pool.fill, pool.fill * came), 1.5);
      const isOpen = pool.gate === 'open';
      now.open = approach(now.open, isOpen && now.fill > 0.5 ? 1 : 0, 3.2);
      isMoving ||= isOpen !== now.open > 0.99;
    }
    for (const channel of river.channels) {
      const now = streams.get(keyOf(channel));
      const from = pools.get(channel.from);
      const isFlowing = channel.isWet && (!from || from.open > 0.55);
      const long = Math.max(140, now.length ?? 200);
      now.reach = approach(
        now.reach,
        isFlowing ? 1 : 0,
        clamp(620 / long, 0.75, 3.4),
      );
      isMoving ||= channel.isWet !== now.reach > 0.99;
    }
    return isMoving;
  }

  /**
   * 水路の中心の線を、今の水たまりの場所から引き直す。
   * @param channel
   */
  function trace(channel) {
    const now = streams.get(keyOf(channel));
    const from = pools.get(channel.from);
    const to = pools.get(channel.to);
    const stamp = [from?.x, from?.y, from?.r, to.x, to.y, to.r].join();
    if (now.stamp !== stamp) {
      now.stamp = stamp;
      const mid = channel.points.slice(1, -1);
      now.line = smooth(
        [
          from ? {x: from.x, y: from.y + from.r * 0.6} : {x: to.x, y: -36},
          ...mid,
          {x: to.x, y: to.y - to.r * 0.5},
        ],
        keyOf(channel),
      );
      now.length = now.line
        .slice(1)
        .reduce(
          (t, p, i) => t + Math.hypot(p.x - now.line[i].x, p.y - now.line[i].y),
          0,
        );
    }
    return now;
  }

  const drawLine = (pen, line, reach = 1) => {
    const end = (line.length - 1) * reach;
    pen.beginPath();
    pen.moveTo(line[0].x, line[0].y);
    for (let i = 1; i <= end; i++) {
      pen.lineTo(line[i].x, line[i].y);
    }
    const rest = end - Math.floor(end);
    if (rest) {
      const [a, b] = [line[Math.floor(end)], line[Math.ceil(end)]];
      pen.lineTo(a.x + (b.x - a.x) * rest, a.y + (b.y - a.y) * rest);
    }
  };
  /**
   * 水たまりの輪郭。用事ごとに決まった、いびつな形にする。
   * @param pen
   * @param id
   * @param x
   * @param y
   * @param radius
   * @param wide
   */
  const drawBlob = (pen, id, x, y, radius, wide = 1) => {
    pen.beginPath();
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const own =
        radius *
        (1 +
          0.08 * Math.sin(a * 2 + toJitter(id, 1) * 3) +
          0.055 * Math.sin(a * 3 + toJitter(id, 2) * 3));
      pen.lineTo(x + Math.cos(a) * own * wide, y + Math.sin(a) * own * 0.92);
    }
    pen.closePath();
  };
  const drawLake = (pen, inset) => {
    const {left, right, top} = river.lake;
    pen.beginPath();
    pen.moveTo(left + inset, top - 900);
    pen.lineTo(right - inset, top - 900);
    pen.lineTo(right - inset, -60 - inset);
    for (let x = right - inset; x >= left + inset; x -= 24) {
      pen.lineTo(
        x,
        -22 - inset + 13 * Math.sin(x / 97) + 8 * Math.sin(x / 41 + 2),
      );
    }
    pen.closePath();
  };

  /** 形の絵を描く。赤が水の深さ、緑が川底の深さ。もう1枚に、流れの向きと泡。 */
  function drawShape() {
    const width = Math.max(1, Math.round(area.clientWidth * MASK_SCALE));
    const height = Math.max(1, Math.round(area.clientHeight * MASK_SCALE));
    for (const image of [shape, flow]) {
      if (image.width !== width || image.height !== height) {
        image.width = width;
        image.height = height;
      }
    }
    const z = camera.z * MASK_SCALE;
    for (const [pen, base] of [
      [shapeInk, '#000'],
      [flowInk, 'rgb(128,140,0)'],
    ]) {
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.globalCompositeOperation = 'source-over';
      pen.fillStyle = base;
      pen.fillRect(0, 0, width, height);
      pen.setTransform(
        z,
        0,
        0,
        z,
        camera.x * MASK_SCALE,
        camera.y * MASK_SCALE,
      );
      pen.lineCap = 'round';
      pen.lineJoin = 'round';
    }
    shapeInk.globalCompositeOperation = 'lighten';
    // 引いた時も、水路が糸にならない太さを保つ
    const least = 2.6 / camera.z;
    const box = {
      x: -camera.x / camera.z - 260,
      y: -camera.y / camera.z - 260,
      w: area.clientWidth / camera.z + 520,
      h: area.clientHeight / camera.z + 520,
    };
    const lines = river.channels
      .map((c) => ({c, now: trace(c), half: Math.max(least, c.half)}))
      .filter(({now}) => {
        const across = now.line.map((p) => p.x);
        const down = now.line.map((p) => p.y);
        const x = Math.min(...across);
        const y = Math.min(...down);
        return isCut(box, {
          x,
          y,
          w: Math.max(...across) - x + 1,
          h: Math.max(...down) - y + 1,
        });
      });
    const spots = [...river.pools.values()]
      .map((p) => ({p, now: pools.get(p.id)}))
      .filter(({now}) => isCut(box, {x: now.x, y: now.y, w: 1, h: 1}));
    const wideOf = (p) => (p.isSea ? 1.62 : 1);
    for (let index = 0; index < DEPTH_STEPS; index++) {
      const part = index / (DEPTH_STEPS - 1);
      const tone = Math.round(70 + 185 * part);
      shapeInk.strokeStyle = shapeInk.fillStyle = `rgb(0,${tone},0)`;
      for (const {c, now, half} of lines) {
        shapeInk.setLineDash(c.isOff ? [10, 16] : []);
        shapeInk.lineWidth = Math.max(0.5, (half + 5) * 2 * (1 - part * 0.8));
        drawLine(shapeInk, now.line);
        shapeInk.stroke();
      }
      shapeInk.setLineDash([]);
      for (const {p: pool, now} of spots) {
        drawBlob(
          shapeInk,
          pool.id,
          now.x,
          now.y,
          (now.r + 6) * (1 - part * 0.55),
          wideOf(pool),
        );
        shapeInk.fill();
      }
      shapeInk.strokeStyle = shapeInk.fillStyle = `rgb(${tone},0,0)`;
      // 湖は水路より深い
      shapeInk.fillStyle = `rgb(${tone},${tone},0)`;
      drawLake(shapeInk, part * 58);
      shapeInk.fill();
      const shallow = Math.round(70 + 105 * part);
      shapeInk.strokeStyle = `rgb(${shallow},0,0)`;
      for (const {now, half} of lines) {
        if (now.reach > 0.01) {
          shapeInk.lineWidth = Math.max(0.5, half * 2 * (1 - part * 0.8));
          drawLine(shapeInk, now.line, now.reach);
          shapeInk.stroke();
        }
      }
      for (const {p: pool, now} of spots) {
        if (now.fill > 0.01) {
          const depth = Math.round(
            70 + (pool.isSea ? 185 : 95 + 70 * now.fill) * part,
          );
          shapeInk.fillStyle = `rgb(${depth},0,0)`;
          drawBlob(
            shapeInk,
            pool.id,
            now.x,
            now.y,
            now.r * (0.3 + 0.7 * Math.sqrt(now.fill)) * (1 - part * 0.6),
            wideOf(pool),
          );
          shapeInk.fill();
        }
      }
    }
    for (const {c: first, now, half} of lines) {
      if (now.reach <= 0.01) {
        continue;
      }
      const from = pools.get(first.from);
      const isFlowing = now.reach < 1 || !from || from.open > 0.5;
      // 相手の水門で止まっている水は、流れずにたまっている
      const push = isFlowing ? (from ? 1 : 0.62) : 0.1;
      flowInk.lineWidth = half * 2.4;
      const {line} = now;
      const end = Math.ceil((line.length - 1) * now.reach);
      for (let index = 1; index <= end; index++) {
        const [start, finish] = [line[index - 1], line[index]];
        const far = Math.hypot(finish.x - start.x, finish.y - start.y) || 1;
        // 水たまりと湖に入ると、流れは広がって静まる
        const still = Math.min(
          clamp((-14 - finish.y) / -40),
          ...[from, pools.get(first.to)].map((p) =>
            p
              ? clamp(
                  (Math.hypot(finish.x - p.x, finish.y - p.y) - p.r * 0.7) / 16,
                )
              : 1,
          ),
        );
        const power = 120 * push * (0.12 + 0.88 * still);
        const isFront = now.reach < 1 && end - index < 3;
        flowInk.strokeStyle = `rgb(${128 + ((finish.x - start.x) / far) * power},${128 + ((finish.y - start.y) / far) * power},${isFront ? 220 : 0})`;
        flowInk.beginPath();
        flowInk.moveTo(start.x, start.y);
        flowInk.lineTo(finish.x, finish.y);
        flowInk.stroke();
      }
    }
  }

  /**
   * 水面を使えない端末では、平らな色で塗る。
   * @param ratio
   */
  function drawPlain(ratio) {
    const toCss = (c) => `rgb(${c.map((x) => x * 255).join()})`;
    plain.setTransform(1, 0, 0, 1, 0, 0);
    plain.fillStyle = toCss(colors.land);
    plain.fillRect(0, 0, water.width, water.height);
    plain.setTransform(
      camera.z * ratio,
      0,
      0,
      camera.z * ratio,
      camera.x * ratio,
      camera.y * ratio,
    );
    plain.lineCap = 'round';
    for (const isWet of [false, true]) {
      plain.fillStyle = plain.strokeStyle = toCss(
        isWet ? colors.deep : colors.stone,
      );
      for (const c of river.channels) {
        const now = trace(c);
        if (!isWet || now.reach > 0.01) {
          plain.lineWidth = (c.half + (isWet ? 0 : 4)) * 2;
          drawLine(plain, now.line, isWet ? now.reach : 1);
          plain.stroke();
        }
      }
      for (const p of river.pools.values()) {
        const now = pools.get(p.id);
        if (!isWet || now.fill > 0.01) {
          const r = isWet
            ? now.r * (0.3 + 0.7 * Math.sqrt(now.fill))
            : now.r + 5;
          drawBlob(plain, p.id, now.x, now.y, r, p.isSea ? 1.62 : 1);
          plain.fill();
        }
      }
    }
    drawLake(plain, 0);
    plain.fill();
  }

  /**
   * 川筋に沿って流れる、筋と泡を描く。流れの向きは、これで読む。
   * @param {number} ratio
   */
  function drawDrift(ratio) {
    ink.setTransform(1, 0, 0, 1, 0, 0);
    ink.clearRect(0, 0, gates.width, gates.height);
    // 引いた時は、細かい筋がちらつくだけになる
    const fade = clamp((camera.z - 0.16) / 0.2);
    if (!fade) {
      return;
    }
    const zoom = camera.z * ratio;
    ink.setTransform(zoom, 0, 0, zoom, camera.x * ratio, camera.y * ratio);
    ink.lineCap = 'round';
    ink.lineJoin = 'round';
    ink.strokeStyle = colors.drift;
    const top = -camera.y / camera.z - 40;
    const low = top + area.clientHeight / camera.z + 80;
    const left = -camera.x / camera.z - 60;
    const right = left + area.clientWidth / camera.z + 120;
    // 遠いほど、筋を大きく、まばらにする
    const grow = clamp(0.8 / camera.z, 1, 2.6);
    for (const channel of river.channels) {
      const now = trace(channel);
      const {line, reach} = now;
      const [first, end] = [line[0], line.at(-1)];
      if (
        reach < 0.02 ||
        end.y < top ||
        first.y > low ||
        Math.max(first.x, end.x) < left ||
        Math.min(first.x, end.x) > right
      ) {
        continue;
      }
      const shown = Math.max(1, Math.floor((line.length - 1) * reach));
      DRIFTS.forEach((drift, index) => {
        const phase = toJitter(keyOf(channel), index + 5) * 40;
        ink.beginPath();
        for (let spot = 0; spot <= shown; spot++) {
          const ahead = line[Math.min(spot + 1, line.length - 1)];
          const behind = line[Math.max(spot - 1, 0)];
          const long = Math.hypot(ahead.x - behind.x, ahead.y - behind.y) || 1;
          const off =
            channel.half * 0.72 * drift.side +
            Math.sin(spot * 0.24 + phase) * drift.sway;
          ink.lineTo(
            line[spot].x - ((ahead.y - behind.y) / long) * off,
            line[spot].y + ((ahead.x - behind.x) / long) * off,
          );
        }
        ink.setLineDash(drift.dash.map((part) => part * grow));
        ink.lineDashOffset = phase - clock * drift.speed * Math.sqrt(grow);
        ink.lineWidth = drift.width * grow;
        // 計算した泡が流れている時は、控えめに添える
        ink.globalAlpha = fade * (index % 2 ? 0.95 : 0.8) * (isLive ? 0.16 : 1);
        ink.stroke();
      });
    }
    ink.setLineDash([]);
    ink.globalAlpha = 1;
  }

  /**
   * 水門を描く。閉じた板は番の人の色。開く時は、両側へ引き込む。
   * @param ratio
   */
  function drawGates(ratio) {
    ink.setTransform(ratio, 0, 0, ratio, 0, 0);
    for (const pool of river.pools.values()) {
      const now = pools.get(pool.id);
      const x = now.x * camera.z + camera.x;
      const y = now.y * camera.z + camera.y;
      const radius = now.r * camera.z;
      if (
        x < -radius * 2 ||
        y < -radius * 2 ||
        x > area.clientWidth + radius * 2 ||
        y > area.clientHeight + radius * 2
      ) {
        continue;
      }
      if (now.lead) {
        ink.strokeStyle = colors.line;
        ink.lineWidth = 1.5;
        ink.beginPath();
        ink.moveTo(now.lead.x, now.lead.y);
        ink.lineTo(now.lead.x, now.lead.to);
        ink.stroke();
      }
      if (pool.id === selected) {
        ink.strokeStyle = colors.gold;
        ink.lineWidth = 3;
        drawBlob(ink, pool.id, x, y, radius + 11, pool.isSea ? 1.62 : 1);
        ink.stroke();
      }
      const isMine = isYours(pool.gate);
      const isTheirs = pool.gate === 'other';
      const isLeaving = pool.gate === 'open' && now.open < 1 && now.fill > 0.3;
      if (!isMine && !isTheirs && !isLeaving) {
        continue;
      }
      const size = clamp(camera.z * 1.15, 0.5, 1.25);
      const outs = river.channels.filter((c) => c.from === pool.id);
      const half = Math.max(
        15 * size,
        ...outs.map((c) => (c.half + 9) * camera.z),
      );
      const top = y + radius * 0.92 + 4 * size;
      const thick = 9 * size;
      const slide = now.open * half;
      const post = 6 * size;
      ink.fillStyle = isTheirs ? colors.wait : colors.gold;
      ink.strokeStyle = colors.post;
      ink.lineWidth = 1.6 * size;
      for (const side of [-1, 1]) {
        const wide = half - slide;
        if (wide > 0.5) {
          ink.beginPath();
          ink.rect(
            side < 0 ? x - half : x + half - wide,
            top - thick / 2,
            wide,
            thick,
          );
          ink.fill();
          ink.stroke();
        }
        ink.save();
        ink.fillStyle = colors.post;
        ink.beginPath();
        ink.roundRect(
          x + side * half - post / 2,
          top - thick * 0.95,
          post,
          thick * 1.9,
          2 * size,
        );
        ink.fill();
        ink.restore();
      }
    }
  }

  const ruler = document.createElement('canvas').getContext('2d');
  /**
   * 名前を何行に折るかを、描かずに見積もる。
   * @param text
   * @param size
   * @param weight
   * @param most
   */
  const measure = (text, size, weight, most) => {
    ruler.font = `${weight} ${size}px ${getComputedStyle(names).fontFamily}`;
    const wide = ruler.measureText(text).width;
    const lines = Math.max(1, Math.ceil((wide * 1.06) / most));
    return {w: Math.min(most, Math.ceil(wide) + 2), lines};
  };

  /** 名前を作り直す。 */
  function writeNames() {
    names.innerHTML = [...river.pools.values()]
      .toSorted((a, b) => a.y - b.y || a.x - b.x)
      .map((pool) => {
        const {title, sub, label} = describe(pool);
        const id = escapeHtml(pool.id);
        const now = pools.get(pool.id);
        const most = pool.isSea ? 210 : 128;
        const head = measure(title, pool.isSea ? 20 : 15, 700, most);
        const tail = sub ? measure(sub, 13, 500, most) : {w: 0, lines: 0};
        const rows = Math.min(3, head.lines);
        now.box = {
          w: Math.max(head.w, tail.w),
          h: rows * (pool.isSea ? 25 : 19) + (sub ? 18 : 0),
        };
        return `<button class="pool ${pool.isSea ? 'is-sea' : ''} is-${pool.gate} ${pool.id === selected ? 'is-selected' : ''}" data-node-id="${id}" ${pool.more.length ? '' : `data-wire-card="${id}"`} aria-label="${escapeHtml(label)}"><span style="width:${now.box.w}px"><b>${escapeHtml(title)}</b>${sub ? `<small>${escapeHtml(sub)}</small>` : ''}</span></button>${
          pool.more.length
            ? ''
            : `<i class="port is-in" data-port="${id}" data-source="${escapeHtml(river.channels.find((c) => c.to === pool.id)?.from ?? '')}"></i><i class="port is-out" data-port="${id}"></i>`
        }`;
      })
      .join('');
    for (const element of names.querySelectorAll('.pool')) {
      pools.get(element.dataset.nodeId).element = element;
    }
    for (const element of names.querySelectorAll('.port')) {
      const now = pools.get(element.dataset.port);
      now[element.classList.contains('is-in') ? 'inPort' : 'outPort'] = element;
    }
  }

  const lakeName = document.createElement('b');
  lakeName.className = 'lake-name';
  lakeName.textContent = '今';
  names.before(lakeName);
  /** 名前を置く。文字の大きさは変えず、重なる時は大事でない方をしまう。 */
  function placeNames() {
    const taken = [];
    // 滝の名前は、横へ動いても左に残す
    const shore = camera.y - 122 * camera.z;
    lakeName.hidden = shore < 14 || !river.pools.size;
    lakeName.style.transform = `translateY(${Math.min(shore, shore / 2 + 24) - 17}px)`;
    const rank = (pool) =>
      pool.id === selected
        ? 0
        : pool.isSea
          ? 1
          : isYours(pool.gate)
            ? 2 - pool.behind / 1000
            : pool.gate === 'other'
              ? 3
              : pool.gate === 'none'
                ? 4 - pool.fill
                : 5;
    const list = [...river.pools.values()].map((p) => {
      const now = pools.get(p.id);
      return {
        p,
        now,
        x: now.x * camera.z + camera.x,
        y: now.y * camera.z + camera.y,
        r: now.r * camera.z,
      };
    });
    const discs = list.map(({p, x, y, r}) => {
      const wide = r * (p.isSea ? 1.55 : 0.92);
      return {id: p.id, x: x - wide, y: y - r * 0.85, w: wide * 2, h: r * 1.9};
    });
    const beds = river.channels.flatMap((c) =>
      trace(c).line.map((b) => ({
        x: b.x * camera.z + camera.x,
        y: b.y * camera.z + camera.y,
      })),
    );
    for (const {p: pool, now, x, y, r: radius} of list.toSorted(
      (a, b) => rank(a.p) - rank(b.p),
    )) {
      const {element, box} = now;
      const touch = Math.max(LEAST_TOUCH, radius * 2);
      const wide = pool.isSea ? Math.max(touch, radius * 3) : touch;
      element.style.width = `${wide}px`;
      element.style.height = `${touch}px`;
      element.style.transform = `translate(${x - wide / 2}px,${y - touch / 2}px)`;
      const gap = pool.id === selected ? 15 : 9;
      const spots = pool.isSea
        ? [
            {x: x - box.w / 2, y: y - box.h / 2},
            // 引いて混み合ったら、下の空いた土に段をずらして出す
            ...[0, 1, 2, 3, 4, 5].map((step) => ({
              x: clamp(x - box.w / 2, 4, area.clientWidth - box.w - 4),
              y: y + radius + 12 + step * (box.h + 6),
            })),
          ]
        : [
            {x: x + radius + gap, y: y - box.h / 2},
            {x: x - radius - gap - box.w, y: y - box.h / 2},
            {x: x + radius * 0.8 + gap, y: y + radius * 0.55},
          ];
      const free = spots.filter((s, i) => {
        const own = {x: s.x - 2, y: s.y - 1, w: box.w + 4, h: box.h + 2};
        return (
          (!i || s.x > 4) &&
          !taken.some((b) => isCut(own, b)) &&
          !discs.some((d) => d.id !== pool.id && isCut(own, d))
        );
      });
      // 水路に重ならない所があれば、そこを選ぶ
      const spot =
        free.find(
          (s) =>
            pool.isSea ||
            !beds.some(
              (b) =>
                b.x > s.x - 6 &&
                b.x < s.x + box.w + 6 &&
                b.y > s.y - 2 &&
                b.y < s.y + box.h + 2,
            ),
        ) ?? free[0];
      const isNamed = !!spot || pool.id === selected;
      now.lead = null;
      element.classList.toggle('is-nameless', !isNamed);
      if (isNamed) {
        const chosen = spot ?? spots[0];
        now.lead = pool.isSea && chosen.y > y ? {x, y, to: chosen.y + 2} : null;
        taken.push({x: chosen.x, y: chosen.y, w: box.w, h: box.h});
        element.firstChild.style.transform = `translate(${chosen.x - x + wide / 2}px,${chosen.y - y + touch / 2}px)`;
      }
      // 端子は、寄った時だけ出す。引いた時は、水の形を隠さない
      const reach = Math.max(radius, LEAST_TOUCH / 2);
      const hasPorts = now.inPort && (camera.z >= 1.15 || pool.id === selected);
      for (const [port, top] of [
        [now.inPort, y - reach - 24],
        [
          now.outPort,
          y + reach + (isYours(pool.gate) || pool.gate === 'other' ? 12 : 2),
        ],
      ]) {
        if (port) {
          port.classList.toggle('is-quiet', !hasPorts);
          port.classList.toggle('is-shut', camera.z < 0.3);
          port.style.transform = `translate(${x - 28}px,${top}px)`;
        }
      }
    }
  }

  function draw() {
    const ratio = Math.min(devicePixelRatio || 1, fineness);
    const sharp = Math.min(devicePixelRatio || 1, 3);
    for (const [canvas, part] of [
      [water, ratio],
      [gates, sharp],
    ]) {
      const width = Math.round(area.clientWidth * part);
      const height = Math.round(area.clientHeight * part);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        isStale = true;
      }
    }
    if (!water.width || !water.height) {
      return;
    }
    if (!colors) {
      readColors();
    }
    const isFresh = isStale;
    if (isStale) {
      if (surface) {
        drawShape();
      }
      placeNames();
      isStale = false;
    }
    drawDrift(sharp);
    drawGates(sharp);
    if (surface) {
      surface.draw({
        shape,
        flow,
        camera,
        ratio,
        time: clock,
        colors,
        isFresh,
        live:
          isLive && !calm.matches
            ? {
                wide: area.clientWidth,
                high: area.clientHeight,
                step,
                touch: {
                  x: ring.x,
                  y: ring.y,
                  power: clock - ring.start < 0.12 ? ring.power : 0,
                },
              }
            : null,
        ring: {
          x: ring.x,
          y: ring.y,
          age: clock - ring.start,
          power: clock - ring.start < 1.3 ? ring.power : 0,
        },
      });
    } else if (isFresh) {
      drawPlain(ratio);
    }
  }

  function tick(now) {
    frame = 0;
    if (!isShown || !river) {
      return;
    }
    const gap = now - last;
    step = Math.min(0.1, gap / 1000 || 0.016);
    pace += (Math.min(200, gap) - pace) * 0.08;
    if (pace > 38 && fineness > 0.6) {
      fineness = Math.max(
        0.6,
        Math.min(devicePixelRatio || 1, fineness) * 0.75,
      );
      pace = 16;
    } else if (pace > 38 && isLive) {
      isLive = false;
      pace = 16;
    }
    last = now;
    let isMoving = false;
    if (calm.matches) {
      // 動きを減らす設定では、水を運ばず、結果だけを見せる
      settle();
    } else {
      isMoving = advance(step);
      // 止める前に、ゆっくりにする
      const idle = now - touchedAt - REST_AFTER_MS;
      clock += step * clamp(1 - idle / 4000);
    }
    isStale ||= isMoving;
    draw();
    if (
      !document.hidden &&
      !calm.matches &&
      (isMoving || now - touchedAt < REST_AFTER_MS + 4000)
    ) {
      frame = requestAnimationFrame(tick);
    }
  }
  /** 描き始める。すでに描いていれば、止める時を延ばすだけ。 */
  function wake() {
    touchedAt = performance.now();
    if (isShown && !frame) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }
  /** 途中を飛ばして、今の状態にする。 */
  function settle() {
    for (const pool of river.pools.values()) {
      Object.assign(pools.get(pool.id), {
        x: pool.x + (held?.id === pool.id ? held.x : 0),
        y: pool.y + (held?.id === pool.id ? held.y : 0),
        r: pool.r,
        fill: pool.fill,
        open: +(pool.gate === 'open'),
      });
    }
    for (const c of river.channels) {
      streams.get(keyOf(c)).reach = +c.isWet;
    }
    isStale = true;
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      wake();
    }
  });
  new ResizeObserver(() => {
    if (isShown) {
      isStale = true;
      wake();
    }
  }).observe(area);

  return {
    /**
     * 新しい形を渡す。前の様子から、今の様子へ水が動く。
     * @param {!import('./river.js').River} next
     * @param {{selectedId: ?string, isFirst: boolean}} options isFirst なら、滝から水を流して見せる。
     */
    show(next, {selectedId, isFirst}) {
      river = next;
      selected = selectedId;
      for (const id of pools.keys()) {
        if (!next.pools.has(id)) {
          pools.delete(id);
        }
      }
      for (const pool of next.pools.values()) {
        if (!pools.has(pool.id) || isFirst) {
          pools.set(pool.id, {
            x: pool.x,
            y: pool.y,
            r: pool.r,
            fill: 0,
            open: 0,
          });
        }
      }
      const keys = new Set(next.channels.map(keyOf));
      for (const key of streams.keys()) {
        if (!keys.has(key)) {
          streams.delete(key);
        }
      }
      for (const channel of next.channels) {
        const key = keyOf(channel);
        if (!streams.has(key) || isFirst) {
          streams.set(key, {reach: 0});
        }
        // 途中の通り道が変わることがあるので、線は引き直す
        streams.get(key).stamp = '';
      }
      writeNames();
      isStale = true;
      isShown = true;
      wake();
    },
    hide() {
      isShown = false;
    },
    move(next) {
      camera = next;
      isStale = true;
      if (isShown) {
        wake();
        // 指に遅れないように、その場で名前も動かす
        if (river) {
          placeNames();
        }
      }
    },
    /**
     * 触った所から、輪が広がる。
     * @param clientX
     * @param clientY
     */
    ripple(clientX, clientY) {
      const box = area.getBoundingClientRect();
      ring = {
        x: clientX - box.left,
        y: clientY - box.top,
        start: clock,
        power: 1,
      };
      wake();
    },
    /**
     * 水たまりを持ち上げて動かす。null で離す。
     * @param id
     * @param x
     * @param y
     */
    hold(id, x = 0, y = 0) {
      held = id ? {id, x, y} : null;
      isStale = true;
      wake();
    },
    settle() {
      if (river) {
        settle();
        wake();
      }
    },
  };
}
