/**
 * @fileoverview 土、岩、水をGPUで描く。形は点の集まりで1度だけ渡し、動かすのは時刻とカメラの数字だけ。
 * 川の模様は、川筋に沿った長さで流す。流体の計算はしない。軽くした理由は docs/08-light.md にある。
 */

/** 上の海の岸、崖の上の端、崖の足元。土の座標。 */
export const CLIFF = {shore: -200, lip: -178, foot: -32};
/** 1つの点に入れる数。中心、外への向き、半幅、端からの位置、長さ、先端までの残り、流れの強さ。 */
export const VERTEX_SIZE = 9;
/** 1度に描ける岬の数。 */
const MOST_CAPES = 12;
const NOISE_SIZE = 256;
const NOISE_CELLS = 8;

const HEAD = `#version 300 es
precision highp float;
precision mediump sampler2D;
uniform sampler2D uNoise,uMask;
uniform vec2 uView;
uniform vec3 uCam;
uniform float uTime,uGrow,uLeast,uRatio,uDark,uRim;
/* 崖があるか、崖を置く高さ、縮尺 */
uniform vec3 uCliff;
/* 海を分ける岬の真ん中と、その半分の幅 */
uniform float uCapes[${MOST_CAPES}];
uniform float uCapeCount,uCapeHalf;
uniform vec3 uLand,uBank,uStone,uShallow,uDeep,uLight,uRock;
uniform vec4 uRing;
`;
const SHORE = `${CLIFF.shore}.`;
const LIP = `${CLIFF.lip}.`;
const FOOT = `${CLIFF.foot}.`;

const SHAPE_VERTEX = `${HEAD}
in vec2 aAt,aOut;
in vec3 aSize;
in vec2 aMore;
out vec2 vOut;
out float vHalf,vAcross,vAlong,vRest,vPower;
void main(){
  vHalf=max(aSize.x,uLeast)+uGrow;
  vOut=aOut*aSize.y;vAcross=aSize.y;vAlong=aSize.z;vRest=aMore.x;vPower=aMore.y;
  vec2 px=(aAt+vOut*vHalf)*uCam.z+uCam.xy;
  gl_Position=vec4((px/uView*2.-1.)*vec2(1.,-1.),0.,1.);
}`;
const SHAPE_IN = `${HEAD}
in vec2 vOut;
in float vHalf,vAcross,vAlong,vRest,vPower;
out vec4 result;
`;
/** 縁からの深さを、画面の点の数で書く。大きい方を残すと、川と水たまりが継ぎ目なくつながる。 */
const MASK = `${SHAPE_IN}
void main(){
  if(vPower<0.&&mod(vAlong,26.)>11.)discard;
  float inside=min((1.-abs(vAcross))*vHalf,vRest+uGrow)*uCam.z;
  result=vec4(sqrt(clamp(inside/64.,0.,1.)));
}`;
const FULL_VERTEX = `#version 300 es
void main(){
  gl_Position=vec4(vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.),0.,1.);
}`;
const BASE = `${HEAD}
out vec4 result;
vec3 rockAt(vec2 w,float v){
  vec4 a=texture(uNoise,vec2(w.x/310.,w.y/520.+.3));
  vec4 b=texture(uNoise,vec2(w.x/120.+.4,w.y/260.));
  float face=.5+.75*(a.a-.5)+.45*(b.a-.5);
  vec3 col=uRock*(.66+.62*face)*mix(1.16,.74,v);
  col*=mix(.55,1.,smoothstep(.02,.12,a.b))*mix(.8,1.,smoothstep(.02,.1,b.b));
  /* 途中の棚に、上から光が当たる */
  float shelf=.46+.16*(a.r-.5);
  col*=1.+.4*smoothstep(.05,0.,abs(v-shelf-.03))-.35*smoothstep(.09,0.,abs(v-shelf-.1));
  return col*(1.+.55*smoothstep(.07,0.,v));
}
void main(){
  vec2 px=vec2(gl_FragCoord.x,uView.y*uRatio-gl_FragCoord.y)/uRatio;
  vec2 w=(px-uCam.xy)/uCam.z;
  vec2 c=(w-vec2(0.,uCliff.y))/uCliff.z;
  vec2 m=texture(uMask,vec2(px.x,uView.y-px.y)/uView).rg;
  float bed=m.g*m.g*64.-uRim;
  float wet=m.r*m.r*64.-2.;
  if(uCliff.x>.5&&c.y<${LIP}){
    wet=max(wet,(${SHORE}+6.*sin(c.x/61.)+3.*sin(c.x/23.+1.)-c.y)*uCam.z*uCliff.z);
    for(int i=0;i<${MOST_CAPES};i++){
      if(float(i)>=uCapeCount)break;
      float side=abs(w.x-uCapes[i])-uCapeHalf-5.*sin(w.y/19.+uCapes[i])-3.*sin(w.y/7.);
      wet=min(wet,side*uCam.z);
    }
  }
  vec4 grain=texture(uNoise,w/210.);
  vec3 col=uLand*(.97+.06*grain.r);
  float edge=c.x/170.;
  float foot=${FOOT}+20.*(texture(uNoise,vec2(edge,.2)).r-.5);
  float lip=${LIP}+7.*(texture(uNoise,vec2(edge,.7)).r-.5);
  if(uCliff.x<.5){
    foot=lip=-1e6;
  }
  if(c.y<foot+26.){
    if(c.y>lip&&c.y<foot){
      col=rockAt(c,(c.y-lip)/(foot-lip));
    }else if(c.y>=foot){
      /* 崖が土に落とす影 */
      col*=1.-.42*exp(-(c.y-foot)/9.);
    }else{
      col*=.93+.14*smoothstep(8.,0.,lip-c.y);
    }
  }
  if(bed>-uRim+.4&&c.y>foot-30.){
    /* 掘れた川底。左上から光が来るので、上と左の壁が影になる */
    vec2 toward=vec2(dFdx(bed),-dFdy(bed))*uRatio;
    float turn=dot(toward,vec2(.55,.83))/max(length(toward),.3);
    col=mix(col,uBank,smoothstep(-uRim,-uRim*.2,bed)*.75);
    vec3 floorTone=uStone*(.86+.2*grain.g)*(1.-.2*smoothstep(0.,26.,bed));
    floorTone*=mix(.94,1.,smoothstep(.02,.1,texture(uNoise,w/150.).b));
    float wall=1.-smoothstep(0.,9.,bed);
    col=mix(col,floorTone*(1.-turn*.34*wall),smoothstep(-1.,1.,bed));
  }
  if(wet>-1.){
    vec2 a=texture(uNoise,w/118.+vec2(.011,.026)*uTime).rg;
    vec2 b=texture(uNoise,w/71.+vec2(-.019,.017)*uTime+.37).gr;
    float swell=a.x+b.x-1.;
    float deep=smoothstep(0.,30.*max(.45,uCam.z),wet+swell*4.);
    vec3 water=mix(uShallow,uDeep,deep);
    water=mix(water*mix(uStone,vec3(1.),.55),water,smoothstep(0.,9.,wet));
    /* 水面の下でゆれる光 */
    float net=texture(uNoise,w/132.+(a-.5)*.09+vec2(.006,.01)*uTime).b;
    water+=uLight*(1.-smoothstep(0.,.16,net))*mix(.1,.05,uDark)*(1.-deep*.45);
    water+=uLight*smoothstep(.3,.5,swell)*mix(.42,.2,uDark);
    water*=1.-.08*smoothstep(.1,.4,-swell);
    /* 岸の影と、岸に寄る泡 */
    water*=1.-.2*smoothstep(8.,0.,wet);
    water=mix(water,uLight,smoothstep(2.6,1.2,abs(wet-2.6+swell*4.))*(.34+.5*a.x));
    vec2 away=px-uRing.xy;
    float wave=(length(away)-uRing.z*150.)/7.;
    water+=uLight*exp(-wave*wave)*uRing.w*max(0.,1.-uRing.z/1.2)*.5;
    col=mix(col,water,smoothstep(-1.,.6,wet));
  }
  result=vec4(col,1.);
}`;
/** 川筋に沿って、筋を流す。川の上の点だけを塗るので、画面が広くても重くならない。 */
const STREAK = `${SHAPE_IN}
void main(){
  float grow=clamp(.75/uCam.z,1.,3.5);
  float side=vAcross*vHalf;
  float one=texture(uNoise,vec2(side/46.,(vAlong-uTime*52.*grow)/(270.*grow))).r;
  float two=texture(uNoise,vec2(side/30.+.5,(vAlong-uTime*76.*grow)/(390.*grow))).g;
  float line=smoothstep(.55,.72,one)*.85+smoothstep(.6,.74,two)*.8;
  float shore=1.-smoothstep(.7,1.,abs(vAcross));
  float front=(1.-smoothstep(0.,16.,vRest))*step(vRest,900.);
  result=vec4(uLight,clamp(line*shore*vPower+front*.8*shore,0.,.94));
}`;
/** 水が注いだ所から、輪が広がる。1つ広がるのに約4秒。速いと、急かされて見える。 */
const RING = `${SHAPE_IN}
void main(){
  if(vPower<=0.)discard;
  vec2 inlet=vec2(0.,vPower>1.5?-.35:-.86);
  float far=length((vOut-inlet)*vec2(1.,1.25))*vHalf;
  float rough=texture(uNoise,vOut*vHalf/60.+vec2(0.,-uTime*.03)).r;
  float wave=sin(far/2.7-uTime*1.7+rough*3.);
  float ring=smoothstep(.55,1.,wave)*exp(-far/(vHalf*.62))*.75;
  float burst=smoothstep(.35,.7,rough+.75-far/(vHalf*.42))*.9;
  float shore=1.-smoothstep(.72,.96,abs(vAcross));
  result=vec4(uLight,clamp(max(ring,burst*min(1.,vPower)),0.,.92)*shore);
}`;
const FALL_VERTEX = `${HEAD}
in vec4 aFall;
in vec2 aSeed;
out vec2 vSpot;
out float vHalf,vSeed,vKind;
void main(){
  vSpot=aFall.zw;vHalf=aFall.y;vSeed=aSeed.x;vKind=aSeed.y;
  vec2 w=vKind<.5
    ?vec2(vSpot.x*vHalf*2.6,mix(${LIP}-9.,${FOOT}+8.,vSpot.y))
    :vec2(vSpot.x*vHalf*2.9,${FOOT}-4.+vSpot.y*34.);
  w=vec2(aFall.x,uCliff.y)+w*uCliff.z;
  vec2 px=w*uCam.z+uCam.xy;
  gl_Position=vec4((px/uView*2.-1.)*vec2(1.,-1.),0.,1.);
}`;
/**
 * 滝。岩の棚で一度くだけて広がる、二段の幕。
 * 細い筋の間に岩が透けると、管ではなく滝に見える。
 * 大きな滝は、遠くからはゆっくり落ちて見える。速さは、急かさないように、それに合わせる。
 */
const FALL = `${HEAD}
in vec2 vSpot;
in float vHalf,vSeed,vKind;
out vec4 result;
void main(){
  if(vKind>.5){
    /* 足元に漂う霧。湧き続けるが、弾けない */
    float a=texture(uNoise,vSpot*vec2(.17,.12)+vec2(vSeed+uTime*.006,uTime*.03)).r;
    float b=texture(uNoise,vSpot*vec2(.33,.24)+vec2(vSeed+.4-uTime*.008,uTime*.05)).g;
    float body=a*.6+b*.4+.5-length(vSpot*vec2(1.,.95));
    result=vec4(uLight,smoothstep(.12,.78,body)*.92);
    return;
  }
  float v=vSpot.y;
  float x=vSpot.x*2.6*vHalf;
  /* 棚は、岩なので高さがそろわない */
  float shelf=.5+.3*(texture(uNoise,vec2(x/150.+vSeed,.6)).r-.5)+.08*(texture(uNoise,vec2(x/46.+vSeed,.3)).g-.5);
  float low=smoothstep(shelf-.03,shelf+.08,v-.1*pow(min(1.,abs(x)/(vHalf*1.5)),2.));
  float drop=low>.5?max(0.,v-shelf)/(1.-shelf):v/shelf;
  float fell=sqrt(max(drop,0.)+.06);
  /* 縁は、筋ごとに出入りする。まっすぐな線にしない */
  float ragged=texture(uNoise,vec2(x/70.+vSeed,v*.55)).g-.5;
  float wide=vHalf*(mix(.92+.6*v*v,1.3+.7*(v-shelf),low)+.6*ragged);
  float one=texture(uNoise,vec2(x/44.+vSeed+low*.37,fell*.15-uTime*.075)).r;
  float two=texture(uNoise,vec2(x/19.+vSeed*3.+low*.21,fell*.22-uTime*.11)).g;
  float still=texture(uNoise,vec2(x/30.+vSeed*2.+low*.5,.5+v*.05)).r;
  float strand=smoothstep(.34,.68,one*.5+two*.32+still*.18);
  float across=abs(x)/wide;
  /* 縁ほど筋がまばらになり、間に岩が見える */
  float thin=smoothstep(.42,1.,across)*mix(.8,1.,low);
  float cover=smoothstep(thin*.62-.06,thin*.62+.12,still*.72+two*.28)*(1.-smoothstep(.82,1.08,across));
  cover*=smoothstep(0.,.06,v)*smoothstep(1.,.86,v);
  vec3 col=mix(uDeep,uShallow,.35+.5*strand);
  col=mix(col,uLight,clamp(strand*(.42+.4*drop)+.16*drop,0.,1.));
  /* 落ち口の曲がりのつやと、棚でくだける白 */
  col=mix(col,uLight,smoothstep(.045,0.,abs(v-.1))*.45);
  float crash=exp(-pow((v-shelf-.03)/.07,2.))*smoothstep(.35,.6,still*.6+one*.4);
  col=mix(col,uLight,crash*.6);
  /* 水のすぐ脇の、ぬれて暗い岩 */
  float damp=(1.-smoothstep(.95,1.5,across))*.42*smoothstep(.04,.14,v)*smoothstep(1.,.9,v);
  float full=cover+(1.-cover)*damp;
  result=vec4(mix(uRock*.22,col,cover/max(full,.001)),full);
}`;

/**
 * 継ぎ目なく並ぶ模様の絵を作る。画面を描く時に毎回計算せず、読むだけにする。
 * 赤と緑はなめらかなむら、青は石の境目、残りは石ごとの明るさ。
 * @return {!Uint8Array}
 */
function createNoise() {
  const out = new Uint8Array(NOISE_SIZE * NOISE_SIZE * 4);
  const random = (x, y, salt) => {
    const n = Math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const wrap = (n, size) => ((n % size) + size) % size;
  const smooth = (x, y, size, salt) => {
    const [left, top] = [Math.floor(x), Math.floor(y)];
    const [across, down] = [x - left, y - top].map((f) => f * f * (3 - 2 * f));
    const at = (i, j) =>
      random(wrap(left + i, size), wrap(top + j, size), salt);
    const upper = at(0, 0) * (1 - across) + at(1, 0) * across;
    const lower = at(0, 1) * (1 - across) + at(1, 1) * across;
    return upper * (1 - down) + lower * down;
  };
  const cloud = (x, y, salt) =>
    0.5 +
    1.35 *
      (smooth(x, y, NOISE_CELLS, salt) * 0.6 +
        smooth(x * 2, y * 2, NOISE_CELLS * 2, salt + 1) * 0.28 +
        smooth(x * 4, y * 4, NOISE_CELLS * 4, salt + 2) * 0.12 -
        0.5);
  for (let row = 0; row < NOISE_SIZE; row++) {
    for (let column = 0; column < NOISE_SIZE; column++) {
      const x = (column / NOISE_SIZE) * NOISE_CELLS;
      const y = (row / NOISE_SIZE) * NOISE_CELLS;
      let [first, second, own] = [9, 9, 0];
      for (let below = -1; below <= 1; below++) {
        for (let right = -1; right <= 1; right++) {
          const cellX = Math.floor(x) + right;
          const cellY = Math.floor(y) + below;
          const [wrapX, wrapY] = [
            wrap(cellX, NOISE_CELLS),
            wrap(cellY, NOISE_CELLS),
          ];
          const far = Math.hypot(
            cellX + random(wrapX, wrapY, 9) - x,
            cellY + random(wrapX, wrapY, 10) - y,
          );
          if (far < first) {
            [first, second, own] = [far, first, random(wrapX, wrapY, 11)];
          } else if (far < second) {
            second = far;
          }
        }
      }
      const parts = [cloud(x, y, 1), cloud(x, y, 5), second - first, own];
      parts.forEach((part, index) => {
        out[(row * NOISE_SIZE + column) * 4 + index] = Math.round(
          Math.max(0, Math.min(1, part)) * 255,
        );
      });
    }
  }
  return out;
}

/**
 * 描く用意をする。使えない端末では null を返し、water.js が平らな色で塗る。
 * @param {!HTMLCanvasElement} canvas
 * @return {?{setShape: function(*): void, draw: function(*): void}}
 */
export function createSurface(canvas) {
  const glass = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    powerPreference: 'low-power',
  });
  if (!glass) {
    return null;
  }
  /** @type {*} */
  let kit = null;
  const attributes = ['aAt', 'aOut', 'aSize', 'aMore', 'aFall', 'aSeed'];

  const build = (vertex, fragment) => {
    const program = glass.createProgram();
    for (const [type, text] of [
      [glass.VERTEX_SHADER, vertex],
      [glass.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = glass.createShader(type);
      glass.shaderSource(shader, text);
      glass.compileShader(shader);
      if (!glass.getShaderParameter(shader, glass.COMPILE_STATUS)) {
        console.error(glass.getShaderInfoLog(shader));
      }
      glass.attachShader(program, shader);
    }
    attributes.forEach((name, index) =>
      glass.bindAttribLocation(program, index, name),
    );
    glass.linkProgram(program);
    const spots = {};
    const count = glass.getProgramParameter(program, glass.ACTIVE_UNIFORMS);
    for (let index = 0; index < count; index++) {
      const {name} = glass.getActiveUniform(program, index);
      spots[name] = glass.getUniformLocation(program, name);
    }
    return {program, spots};
  };
  const createLayout = (parts, stride) => {
    const layout = glass.createVertexArray();
    const buffer = glass.createBuffer();
    glass.bindVertexArray(layout);
    glass.bindBuffer(glass.ARRAY_BUFFER, buffer);
    let offset = 0;
    for (const [place, size] of parts) {
      glass.enableVertexAttribArray(place);
      glass.vertexAttribPointer(
        place,
        size,
        glass.FLOAT,
        false,
        stride * 4,
        offset * 4,
      );
      offset += size;
    }
    glass.bindVertexArray(null);
    return {layout, buffer, count: 0};
  };
  const prepare = () => {
    const passes = {
      mask: build(SHAPE_VERTEX, MASK),
      base: build(FULL_VERTEX, BASE),
      streak: build(SHAPE_VERTEX, STREAK),
      ring: build(SHAPE_VERTEX, RING),
      fall: build(FALL_VERTEX, FALL),
    };
    const shapeParts = [
      [0, 2],
      [1, 2],
      [2, 3],
      [3, 2],
    ];
    const noise = glass.createTexture();
    glass.bindTexture(glass.TEXTURE_2D, noise);
    glass.texImage2D(
      glass.TEXTURE_2D,
      0,
      glass.RGBA8,
      NOISE_SIZE,
      NOISE_SIZE,
      0,
      glass.RGBA,
      glass.UNSIGNED_BYTE,
      createNoise(),
    );
    glass.generateMipmap(glass.TEXTURE_2D);
    glass.texParameteri(
      glass.TEXTURE_2D,
      glass.TEXTURE_MIN_FILTER,
      glass.LINEAR_MIPMAP_LINEAR,
    );
    kit = {
      passes,
      noise,
      empty: glass.createVertexArray(),
      bed: createLayout(shapeParts, VERTEX_SIZE),
      water: createLayout(shapeParts, VERTEX_SIZE),
      falls: createLayout(
        [
          [4, 4],
          [5, 2],
        ],
        6,
      ),
      mask: glass.createTexture(),
      frame: glass.createFramebuffer(),
      maskSize: '',
    };
  };
  prepare();
  /** @type {*} */
  let given = null;
  // 裏に回っている間に、端末が絵の置き場を取り上げることがある。戻ったら作り直す
  canvas.addEventListener('webglcontextlost', (event) =>
    event.preventDefault(),
  );
  canvas.addEventListener('webglcontextrestored', () => {
    prepare();
    if (given) {
      upload(given);
    }
  });

  const upload = (shape) => {
    for (const [target, points, stride] of [
      [kit.bed, shape.bed, VERTEX_SIZE],
      [kit.water, shape.water, VERTEX_SIZE],
      [kit.falls, shape.falls, 6],
    ]) {
      target.count = points.length / stride;
      glass.bindBuffer(glass.ARRAY_BUFFER, target.buffer);
      glass.bufferData(
        glass.ARRAY_BUFFER,
        new Float32Array(points),
        glass.DYNAMIC_DRAW,
      );
    }
  };
  const resizeMask = (wide, high) => {
    glass.bindTexture(glass.TEXTURE_2D, kit.mask);
    if (kit.maskSize === `${wide}x${high}`) {
      return;
    }
    kit.maskSize = `${wide}x${high}`;
    glass.texImage2D(
      glass.TEXTURE_2D,
      0,
      glass.RG8,
      wide,
      high,
      0,
      glass.RG,
      glass.UNSIGNED_BYTE,
      null,
    );
    for (const [key, value] of [
      [glass.TEXTURE_MIN_FILTER, glass.LINEAR],
      [glass.TEXTURE_WRAP_S, glass.CLAMP_TO_EDGE],
      [glass.TEXTURE_WRAP_T, glass.CLAMP_TO_EDGE],
    ]) {
      glass.texParameteri(glass.TEXTURE_2D, key, value);
    }
    glass.bindFramebuffer(glass.FRAMEBUFFER, kit.frame);
    glass.framebufferTexture2D(
      glass.FRAMEBUFFER,
      glass.COLOR_ATTACHMENT0,
      glass.TEXTURE_2D,
      kit.mask,
      0,
    );
  };

  return {
    /**
     * 形を渡す。水たまりや川が変わった時だけ呼ぶ。
     * @param {{bed: !Array<number>, water: !Array<number>, ribbons: number, falls: !Array<number>}} shape ribbons は、water のうち川の点の数。
     */
    setShape(shape) {
      given = shape;
      if (!glass.isContextLost()) {
        upload(shape);
      }
    },
    /**
     * 1こま描く。
     * @param {{camera: {x: number, y: number, z: number}, wide: number, high: number, ratio: number, time: number, colors: *, ring: *, isFresh: boolean, hasCliff: boolean, top: number, tall: number, bank: number, capes: !Array<number>, capeHalf: number}} scene isFresh は、形かカメラが変わったかどうか。top と tall は、崖を置く高さと縮尺。bank は岸の幅。0なら、寄り具合で決める。
     */
    draw({
      camera,
      wide,
      high,
      ratio,
      time,
      colors,
      ring,
      isFresh,
      hasCliff,
      top,
      tall,
      bank,
      capes,
      capeHalf,
    }) {
      if (glass.isContextLost() || !given) {
        return;
      }
      const rim = bank || Math.max(2.5, Math.min(8, camera.z * 11));
      const begin = (name, grow = 0) => {
        const {program, spots} = kit.passes[name];
        glass.useProgram(program);
        glass.uniform1i(spots.uNoise, 0);
        glass.uniform1i(spots.uMask, 1);
        glass.uniform2f(spots.uView, wide, high);
        glass.uniform3f(spots.uCam, camera.x, camera.y, camera.z);
        glass.uniform1f(spots.uTime, time);
        glass.uniform1f(spots.uRatio, ratio);
        glass.uniform1f(spots.uRim, rim);
        glass.uniform3f(spots.uCliff, hasCliff ? 1 : 0, top, tall);
        if (spots['uCapes[0]']) {
          // 岬が多い時は、今見えている所に近い方を描く
          const middle = (wide / 2 - camera.x) / camera.z;
          const near = capes
            .toSorted((a, b) => Math.abs(a - middle) - Math.abs(b - middle))
            .slice(0, MOST_CAPES);
          glass.uniform1f(spots.uCapeCount, near.length);
          glass.uniform1f(spots.uCapeHalf, capeHalf);
          if (near.length) {
            glass.uniform1fv(spots['uCapes[0]'], near);
          }
        }
        glass.uniform1f(spots.uGrow, grow);
        glass.uniform1f(spots.uLeast, 2 / camera.z);
        glass.uniform1f(spots.uDark, colors.isDark ? 1 : 0);
        glass.uniform4f(spots.uRing, ring.x, ring.y, ring.age, ring.power);
        for (const [key, name] of [
          ['uLand', 'land'],
          ['uBank', 'bank'],
          ['uStone', 'stone'],
          ['uShallow', 'shallow'],
          ['uDeep', 'deep'],
          ['uLight', 'light'],
          ['uRock', 'rock'],
        ]) {
          glass.uniform3fv(spots[key] ?? null, colors[name]);
        }
      };
      glass.activeTexture(glass.TEXTURE1);
      resizeMask(Math.max(1, Math.round(wide)), Math.max(1, Math.round(high)));
      glass.activeTexture(glass.TEXTURE0);
      glass.bindTexture(glass.TEXTURE_2D, kit.noise);
      if (isFresh) {
        glass.bindFramebuffer(glass.FRAMEBUFFER, kit.frame);
        glass.viewport(0, 0, Math.round(wide), Math.round(high));
        glass.clearColor(0, 0, 0, 0);
        glass.clear(glass.COLOR_BUFFER_BIT);
        glass.enable(glass.BLEND);
        glass.blendEquation(glass.MAX);
        for (const [target, grow, isBed] of [
          [kit.bed, (bank ? 1.5 / camera.z : 5) + rim / camera.z, true],
          [kit.water, 2 / camera.z, false],
        ]) {
          glass.colorMask(!isBed, isBed, false, false);
          begin('mask', grow);
          glass.bindVertexArray(target.layout);
          glass.drawArrays(glass.TRIANGLES, 0, target.count);
        }
        glass.colorMask(true, true, true, true);
        glass.blendEquation(glass.FUNC_ADD);
      }
      glass.bindFramebuffer(glass.FRAMEBUFFER, null);
      glass.viewport(0, 0, canvas.width, canvas.height);
      glass.disable(glass.BLEND);
      begin('base');
      glass.bindVertexArray(kit.empty);
      glass.drawArrays(glass.TRIANGLES, 0, 3);
      glass.enable(glass.BLEND);
      glass.blendFunc(glass.SRC_ALPHA, glass.ONE_MINUS_SRC_ALPHA);
      glass.bindVertexArray(kit.water.layout);
      begin('ring');
      glass.drawArrays(
        glass.TRIANGLES,
        given.ribbons,
        kit.water.count - given.ribbons,
      );
      begin('streak');
      glass.drawArrays(glass.TRIANGLES, 0, given.ribbons);
      begin('fall');
      glass.bindVertexArray(kit.falls.layout);
      glass.drawArrays(glass.TRIANGLES, 0, kit.falls.count);
      glass.bindVertexArray(null);
    },
  };
}
