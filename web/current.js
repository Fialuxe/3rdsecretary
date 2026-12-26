/**
 * @fileoverview 水の動きを計算する。流れの速さと圧力、水面の波、流される泡を、毎コマ画面の大きさの格子で解く。
 * 形と流す向きは water.js の絵から受け取り、結果を1枚の絵（速さ、波の高さ）と泡の絵で返す。
 * 色は付けない。計算できない端末では null を返し、water.js は模様だけの水で描く。
 */

/** 格子1つの幅。画面の点の数。泡だけは、筋が見えるように細かくする。 */
const CELL = 3;
const FOAM_CELL = 1.25;
/** 圧力を解く回数。多いほど、水が岸や行き止まりを正しく避ける。 */
const PRESSURE_TURNS = 18;
/** 川の速さ。1秒あたりの、拡大する前の点の数。 */
export const RIVER_SPEED = 118;

const VERTEX = `#version 300 es
in vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;
const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uShape,uFlow,uMove,uPress,uWave,uFoam;
uniform vec2 uGrid,uArea,uCam,uCamWas;
uniform float uZoom,uZoomWas,uTime,uStep;
uniform vec4 uTouch;
out vec4 result;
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
float wetAt(vec2 uv){return smoothstep(.08,.2,texture(uShape,uv).r);}
/* 流す向き。長さは0から1 */
vec2 driveAt(vec2 uv){
  vec2 d=(texture(uFlow,uv).rg-vec2(.502,.549))*2.13;
  return length(d)<.05?vec2(0.):d;
}
/* 前のコマで、同じ土の上にあった所 */
vec2 wasAt(vec2 px){return ((px-uCam)/uZoom*uZoomWas+uCamWas)/uArea;}
bool isOut(vec2 uv){return uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.;}
`;
const MAIN = `void main(){
  vec2 uv=gl_FragCoord.xy/uGrid,cell=1./uGrid,px=uv*uArea,w=(px-uCam)/uZoom;`;

/** 流れ。前の流れに運ばれ、川では下へ押され、岸で止まる。 */
const MOVE = `${HEAD}${MAIN}
  float wet=wetAt(uv);
  vec2 from=wasAt(px);
  vec2 v=isOut(from)?vec2(0.):texture(uMove,from).xy;
  from=wasAt(px-v*uStep);
  v=isOut(from)?vec2(0.):texture(uMove,from).xy;
  vec2 d=driveAt(uv);
  float push=length(d);
  float speed=${RIVER_SPEED.toFixed(1)}*uZoom;
  /* 川の真ん中は速く、岸は遅い */
  float middle=smoothstep(.1,.5,texture(uShape,uv).r);
  float lively=.72+.56*noise(w/vec2(13.,24.)-vec2(0.,uTime*3.4));
  v=mix(v,d*speed*lively*mix(.5,1.25,middle),(1.-exp(-uStep*11.))*smoothstep(.12,.6,push));
  /* 渦を保つ */
  float l=texture(uMove,uv-vec2(cell.x,0.)).y,r=texture(uMove,uv+vec2(cell.x,0.)).y;
  float b=texture(uMove,uv-vec2(0.,cell.y)).x,t=texture(uMove,uv+vec2(0.,cell.y)).x;
  float spin=(r-l)-(t-b);
  vec2 slip=vec2(noise(w/9.+uTime)-.5,noise(w/9.+40.-uTime)-.5);
  v+=vec2(slip.y,-slip.x)*spin*uStep*14.;
  /* 滝つぼは、落ちた水で煮え立つ */
  float pit=smoothstep(-84.,-62.,w.y)*(1.-smoothstep(-40.,-20.,w.y));
  v+=(vec2(noise(w/17.+uTime*1.9),noise(w/17.+60.-uTime*1.7))-.5)*pit*uStep*620.*uZoom;
  v.y+=pit*uStep*70.*uZoom;
  /* 触った所から、外へ押す */
  vec2 out2=px-uTouch.xy;
  v+=normalize(out2+.01)*uTouch.w*exp(-dot(out2,out2)/900.)*uStep*2600.;
  v*=exp(-uStep*mix(.32,.1,push));
  result=vec4(v*wet,0.,1.);
}`;
const PRESSURE = `${HEAD}${MAIN}
  if(wetAt(uv)<.02){result=vec4(0.);return;}
  float own=texture(uPress,uv).x,sum=0.,div=0.;
  vec2 v=texture(uMove,uv).xy;
  for(int n=0;n<4;n++){
    vec2 side=n==0?vec2(1,0):n==1?vec2(-1,0):n==2?vec2(0,1):vec2(0,-1);
    vec2 to=uv+side*cell;
    float wet=step(.3,wetAt(to));
    sum+=mix(own,texture(uPress,to).x,wet);
    div+=dot(side,mix(-v*abs(side),texture(uMove,to).xy,wet))*.5;
  }
  /* 閉じた水門の前でも、水は少しずつたまれる */
  float leak=mix(.5,.03,smoothstep(.1,.5,length(driveAt(uv))));
  result=vec4((sum-div)/(4.+leak),0.,0.,1.);
}`;
const SETTLE = `${HEAD}${MAIN}
  float own=texture(uPress,uv).x;
  vec2 dx=vec2(cell.x,0.),dy=vec2(0.,cell.y);
  float r=mix(own,texture(uPress,uv+dx).x,step(.3,wetAt(uv+dx)));
  float l=mix(own,texture(uPress,uv-dx).x,step(.3,wetAt(uv-dx)));
  float t=mix(own,texture(uPress,uv+dy).x,step(.3,wetAt(uv+dy)));
  float b=mix(own,texture(uPress,uv-dy).x,step(.3,wetAt(uv-dy)));
  vec2 v=texture(uMove,uv).xy-.5*vec2(r-l,t-b);
  float most=300.*uZoom+60.;
  result=vec4(clamp(v,-most,most)*wetAt(uv),0.,1.);
}`;
/** 波。x が今の高さ、y が前の高さ。岸で跳ね返り、流れに運ばれる。 */
const WAVE = `${HEAD}${MAIN}
  float wet=wetAt(uv);
  vec2 v=texture(uMove,uv).xy;
  vec2 from=wasAt(px-v*uStep*.55);
  if(isOut(from)||wet<.02){result=vec4(0.);return;}
  vec2 own=texture(uWave,from).xy;
  float sum=0.;
  for(int n=0;n<4;n++){
    vec2 side=n==0?vec2(1,0):n==1?vec2(-1,0):n==2?vec2(0,1):vec2(0,-1);
    float open=step(.3,wetAt(uv+side*cell));
    sum+=mix(own.x,texture(uWave,from+side*cell).x,open);
  }
  float next=own.x+(own.x-own.y)*.985+.2*(sum-4.*own.x);
  next*=.988;
  float pit=smoothstep(-84.,-66.,w.y)*(1.-smoothstep(-50.,-28.,w.y));
  float push=length(driveAt(uv));
  /* 速い水が、遅い水にぶつかる所で盛り上がる */
  vec2 step2=normalize(v+.001)*cell*2.;
  float jam=max(0.,length(v)-length(texture(uMove,uv+step2).xy))/(60.*uZoom+20.);
  float boil=noise(w/7.+vec2(uTime*3.1,-uTime*4.3))-.5;
  next+=boil*(pit*.5+jam*.42+push*.13+.012);
  vec2 far=px-uTouch.xy;
  next+=uTouch.w*exp(-dot(far,far)/130.)*.9;
  result=vec4(clamp(next,-3.,3.)*wet,own.x*wet,0.,1.);
}`;
/** 泡。x は白い泡、y は細かい筋。流れにそのまま運ばれる。 */
const FOAM = `${HEAD}${MAIN}
  float wet=wetAt(uv);
  vec2 v=texture(uMove,uv).xy;
  vec2 mid=texture(uMove,clamp(uv-v*uStep*.5/uArea,0.,1.)).xy;
  vec2 from=wasAt(px-mid*uStep);
  vec2 was=isOut(from)?vec2(0.):texture(uFoam,from).xy;
  float push=length(driveAt(uv));
  float speed=length(v)/(${RIVER_SPEED.toFixed(1)}*uZoom);
  float pit0=1.-smoothstep(-60.,-22.,w.y);
  vec2 foam=was*exp(-uStep*vec2(mix(.45,.6,push)+pit0*.9,mix(.42,.3,push)));
  float pit=smoothstep(-82.,-66.,w.y)*(1.-smoothstep(-52.,-34.,w.y));
  float beat=noise(w/8.+vec2(uTime*2.,-uTime*3.));
  foam.x+=pit*smoothstep(.5,.85,beat)*uStep*3.6;
  /* 川の所々で生まれた泡が、筋になって流れる */
  float turn=floor(uTime*7.);
  float seed=hash(floor(w/3.2)+turn*vec2(3.7,9.1)).x;
  foam.y+=step(.968,seed)*smoothstep(.25,.7,push)*.95;
  float knot=noise(w/5.+vec2(turn*1.3,uTime*2.));
  foam.x+=smoothstep(.72,.9,knot)*smoothstep(.45,1.1,speed)*uStep*3.4;
  result=vec4(clamp(foam,0.,1.2)*wet,0.,1.);
}`;

/**
 * 計算を用意する。
 * @param {!WebGL2RenderingContext} glass
 * @return {?{
 *   advance: function(*): void,
 *   getImages: function(): {move: ?WebGLTexture, wave: ?WebGLTexture, foam: ?WebGLTexture},
 * }}
 */
export function createCurrent(glass) {
  if (
    !glass.getExtension('EXT_color_buffer_float') &&
    !glass.getExtension('EXT_color_buffer_half_float')
  ) {
    return null;
  }
  const names = [
    'uShape',
    'uFlow',
    'uMove',
    'uPress',
    'uWave',
    'uFoam',
    'uGrid',
    'uArea',
    'uCam',
    'uCamWas',
    'uZoom',
    'uZoomWas',
    'uTime',
    'uStep',
    'uTouch',
  ];
  const build = (source) => {
    const program = glass.createProgram();
    for (const [type, text] of [
      [glass.VERTEX_SHADER, VERTEX],
      [glass.FRAGMENT_SHADER, source],
    ]) {
      const shader = glass.createShader(type);
      glass.shaderSource(shader, text);
      glass.compileShader(shader);
      if (!glass.getShaderParameter(shader, glass.COMPILE_STATUS)) {
        console.error(glass.getShaderInfoLog(shader));
        return null;
      }
      glass.attachShader(program, shader);
    }
    glass.bindAttribLocation(program, 0, 'p');
    glass.linkProgram(program);
    const spots = Object.fromEntries(
      names.map((name) => [name, glass.getUniformLocation(program, name)]),
    );
    return {program, spots};
  };
  const passes = {
    move: build(MOVE),
    pressure: build(PRESSURE),
    settle: build(SETTLE),
    wave: build(WAVE),
    foam: build(FOAM),
  };
  if (Object.values(passes).some((pass) => !pass)) {
    return null;
  }
  /** 読む絵と書く絵の2枚組。1回ごとに入れ替える。 */
  const fields = {};
  let size = '';
  let was = null;

  const createField = (width, height) => {
    const sides = [0, 1].map(() => {
      const image = glass.createTexture();
      glass.bindTexture(glass.TEXTURE_2D, image);
      for (const [key, value] of [
        [glass.TEXTURE_MIN_FILTER, glass.LINEAR],
        [glass.TEXTURE_MAG_FILTER, glass.LINEAR],
        [glass.TEXTURE_WRAP_S, glass.CLAMP_TO_EDGE],
        [glass.TEXTURE_WRAP_T, glass.CLAMP_TO_EDGE],
      ]) {
        glass.texParameteri(glass.TEXTURE_2D, key, value);
      }
      glass.texImage2D(
        glass.TEXTURE_2D,
        0,
        glass.RGBA16F,
        width,
        height,
        0,
        glass.RGBA,
        glass.HALF_FLOAT,
        null,
      );
      const frame = glass.createFramebuffer();
      glass.bindFramebuffer(glass.FRAMEBUFFER, frame);
      glass.framebufferTexture2D(
        glass.FRAMEBUFFER,
        glass.COLOR_ATTACHMENT0,
        glass.TEXTURE_2D,
        image,
        0,
      );
      glass.clearColor(0, 0, 0, 1);
      glass.clear(glass.COLOR_BUFFER_BIT);
      return {image, frame};
    });
    return {width, height, sides};
  };
  const resize = (wide, high) => {
    const next = `${wide}x${high}`;
    if (size === next) {
      return;
    }
    size = next;
    glass.activeTexture(glass.TEXTURE0 + 5);
    for (const field of Object.values(fields)) {
      for (const {image, frame} of field.sides) {
        glass.deleteTexture(image);
        glass.deleteFramebuffer(frame);
      }
    }
    for (const [name, cell] of [
      ['move', CELL],
      ['press', CELL],
      ['wave', CELL],
      ['foam', FOAM_CELL],
    ]) {
      fields[name] = createField(
        Math.max(2, Math.round(wide / cell)),
        Math.max(2, Math.round(high / cell)),
      );
    }
    was = null;
  };

  const run = (pass, target, given) => {
    const {program, spots} = passes[pass];
    const field = fields[target];
    glass.useProgram(program);
    glass.bindFramebuffer(glass.FRAMEBUFFER, field.sides[1].frame);
    glass.viewport(0, 0, field.width, field.height);
    [
      ['uShape', given.shape],
      ['uFlow', given.flow],
      ['uMove', fields.move.sides[0].image],
      ['uPress', fields.press.sides[0].image],
      ['uWave', fields.wave.sides[0].image],
      ['uFoam', fields.foam.sides[0].image],
    ].forEach(([name, image], unit) => {
      glass.activeTexture(glass.TEXTURE0 + unit);
      glass.bindTexture(glass.TEXTURE_2D, image);
      glass.uniform1i(spots[name], unit);
    });
    const {camera, touch} = given;
    // 同じコマの2回目からは、もう今の場所にある
    const past = given.isMoved ? camera : was;
    glass.uniform2f(spots.uGrid, field.width, field.height);
    glass.uniform2f(spots.uArea, given.wide, given.high);
    glass.uniform2f(spots.uCam, camera.x, camera.y);
    glass.uniform2f(spots.uCamWas, past.x, past.y);
    glass.uniform1f(spots.uZoom, camera.z);
    glass.uniform1f(spots.uZoomWas, past.z);
    glass.uniform1f(spots.uTime, given.time);
    glass.uniform1f(spots.uStep, given.step);
    glass.uniform4f(spots.uTouch, touch.x, touch.y, 0, touch.power);
    glass.drawArrays(glass.TRIANGLES, 0, 3);
    field.sides.reverse();
  };

  return {
    /**
     * 1コマ進める。
     * @param {{
     *   shape: !WebGLTexture,
     *   flow: !WebGLTexture,
     *   wide: number,
     *   high: number,
     *   camera: {x: number, y: number, z: number},
     *   time: number,
     *   step: number,
     *   touch: {x: number, y: number, power: number},
     * }} given
     */
    advance(given) {
      resize(given.wide, given.high);
      was ??= {...given.camera};
      const first = {...given, step: Math.min(0.034, given.step)};
      run('move', 'move', first);
      for (let turn = 0; turn < PRESSURE_TURNS; turn++) {
        run('pressure', 'press', first);
      }
      run('settle', 'move', first);
      run('wave', 'wave', first);
      run('wave', 'wave', {
        ...first,
        isMoved: true,
        touch: {x: 0, y: 0, power: 0},
      });
      run('foam', 'foam', first);
      was = {...given.camera};
      glass.bindFramebuffer(glass.FRAMEBUFFER, null);
    },
    getImages: () => ({
      move: fields.move?.sides[0].image,
      wave: fields.wave?.sides[0].image,
      foam: fields.foam?.sides[0].image,
    }),
  };
}
