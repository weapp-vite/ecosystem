import { FOCAL_LENGTH } from '../3d/matrices'

// 水面、植被、天空统一使用世界时间与太阳方向。雨雪最后以预乘透明度覆盖。
const common = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform float uMode;
uniform vec4 uLight;
uniform vec4 uClimate;
uniform vec4 uSea;
uniform vec4 uWind;
varying vec3 vColor;
varying vec3 vPoint;
varying vec2 vUV;
`

export const islandVertex = `${common}
attribute vec3 aPosition;
attribute vec3 aData;
attribute vec4 aUV;
uniform mat4 uView;
vec3 ground(float m, float h, float slope){
  vec3 sand=vec3(.98,.81,.51);
  vec3 grass=mix(vec3(.26,.67,.35),vec3(.69,.82,.32),.5+.5*sin(aPosition.x*1.6+aPosition.z));
  vec3 rock=vec3(.51,.49,.46);
  vec3 snow=vec3(.94,.97,1.);
  if(m>.5) return m<1.5 ? grass : (m<2.5 ? sand : (m<3.5 ? rock : snow));
  vec3 c=mix(sand,grass,smoothstep(.16,.44,h));
  c=mix(c,rock,max(smoothstep(.15,.43,slope),smoothstep(1.25,2.16,h)));
  return mix(c,snow,smoothstep(2.24,2.68,h));
}
void main(){
  vec3 p=aPosition;
  vUV=p.xy*.5+.5;
  vPoint=p;
  vColor=vec3(1.);
  if(uMode<-.5 || uMode>2.5){
    // 由投影矩阵的前三行恢复世界视线；全屏三角形在线性插值后再归一化。
    vec3 forward=vec3(uView[0].w,uView[1].w,uView[2].w);
    vec3 right=vec3(uView[0].x,0.,uView[2].x);
    vec3 up=vec3(uView[0].y,uView[1].y,uView[2].y);
    vPoint=forward+(right*p.x*uWind.z*uWind.z+up*p.y)*${1 / (FOCAL_LENGTH ** 2)};
    gl_Position=vec4(p.xy,1.,1.);
    return;
  }
  float t=uWind.x;
  float h=p.y-uSea.x;
  if(uMode>1.5){
    p.y=uSea.x+uSea.y*(.6*sin(p.x*1.8+p.z*.8+uSea.z)+.4*sin(p.z*2.4-p.x*.6-uSea.z*1.35));
    vUV=vec2(p.y-aPosition.y,p.y-uSea.x);
  }else{
    vec3 n=aData;
    vec3 base;
    if(uMode>.5){
      p.x+=sin(t*1.9+p.x*1.2+p.z)*.047*uWind.y*aUV.a;
      base=aUV.rgb;
    }else{
      base=ground(aUV.x,h,1.-n.y);
    }
    vec3 s=normalize(vec3(uLight.x,max(.12,abs(uLight.y)),uLight.z));
    float sun=max(0.,dot(n,s));
    float day=uLight.a;
    float warm=uClimate.x;
    base=mix(base,vec3(.96,.985,1.),uWind.w*smoothstep(.36,.89,n.y)*.87);
    vec3 ambient=mix(vec3(.16,.24,.46),vec3(.55,.65,.69),day);
    vec3 direct=mix(vec3(.2,.23,.32),vec3(.65,.61,.49),day);
    direct=mix(direct,vec3(1.,.49,.19),warm);
    vColor=base*(ambient+direct*sun*(1.-.68*uClimate.y))*(.9+.1*n.y);
  }
  vPoint=p;
  gl_Position=uView*vec4(p,1.);
}`

export const islandFragment = `${common}
uniform vec3 uEye;
uniform vec4 uBrush;
float hash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1137,.0973));
  q+=dot(q,q.yzx+19.19);
  return fract((q.x+q.y)*q.z);
}
float cloudNoise(vec2 p){
  vec2 b=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(b),hash(b+vec2(1.,0.)),f.x),mix(hash(b+vec2(0.,1.)),hash(b+1.),f.x),f.y);
}
void main(){
  float t=uWind.x;
  float day=uLight.a;
  float warm=uClimate.x;
  float cloud=uClimate.y;
  float fog=uClimate.z;
  float rain=uClimate.w;
  vec3 horizon=mix(vec3(.09,.16,.32),vec3(.89,.95,.91),day);
  horizon=mix(horizon,vec3(1.,.58,.35),warm);
  horizon=mix(horizon,vec3(.63,.72,.81)*(.4+.6*day),.73*cloud);
  if(uMode>2.5){
    vec2 p=vUV;
    p.x*=uWind.z;
    p.x-=rain*.17*p.y;
    p+=vec2(-.09*uWind.y,rain>.5 ? 1.35 : .14)*t;
    p*=rain>.5 ? vec2(68.,16.) : vec2(32.);
    float id=hash(floor(p));
    vec2 q=fract(p)-.5;
    q.x-=(id-.5)*.64;
    q.y-=(fract(id*37.)-.5)*.6;
    float a=rain>.5 ? (1.-smoothstep(.018,.084,abs(q.x)))*(1.-smoothstep(.05,.27,abs(q.y))) : (1.-smoothstep(.02,.105,length(q)));
    a*=smoothstep(.41,.85,id)*(rain>.5 ? .6 : .96);
    gl_FragColor=vec4(vec3(.89,.96,1.)*a,a);
    return;
  }
  vec3 c=vColor;
  if(uMode<-.5){
    vec3 ray=normalize(vPoint);
    vec2 p=ray.xz/(max(ray.y,0.)+.3);
    vec3 blue=mix(vec3(.018,.032,.13),vec3(.11,.55,.82),day);
    blue=mix(blue,vec3(.29,.22,.48),warm);
    c=mix(horizon,blue,smoothstep(0.,.19,ray.y));
    float s=hash(floor(p*vec2(50.,47.)));
    c+=vec3(.68,.8,1.)*(1.-day)*step(.993,s)*(1.-smoothstep(.04,.24,length(fract(p*vec2(50.,47.))-.5)));
    float d=length(ray-(uLight.y<0. ? -uLight.xyz : uLight.xyz));
    c+=vec3(1.,.86,.56)*(.78*(1.-smoothstep(.044,.047,d))+.42*exp(-12.*d))*(1.-cloud*.84);
    vec2 uv=p*vec2(1.6,2.7)-vec2(.04*uWind.y*t,0.);
    float mist=cloudNoise(uv)*.7+cloudNoise(uv*2.6)*.3;
    c=mix(c,mix(horizon,vec3(.25,.34,.46),rain*.42),smoothstep(.63-.35*cloud,.82-.31*cloud,mist));
    gl_FragColor=vec4(c,1.);
    return;
  }
  float depth=length(vPoint-uEye);
  if(uMode>1.5){
    float wave=sin(vPoint.x*3.+vPoint.z*6.2+uSea.z+sin(vPoint.x*3.1));
    float shimmer=wave*.5+.5;
    vec3 shallow=vec3(.27,.87,.76);
    c=mix(shallow,vec3(.055,.46,.65),smoothstep(.06,1.5,vUV.x));
    float band=sin(vUV.x*40.-uSea.z*2.5+wave*1.1);
    float foam=1.-smoothstep(.03,.17+.065*band,vUV.x);
    c=mix(c,vec3(.88,1.,.93),foam*.85);
    c+=vec3(.19,.21,.17)*smoothstep(.92,1.,shimmer)*smoothstep(.7,.92,sin(vPoint.x*1.9+vPoint.z*3.7+uSea.z));
    c+=vUV.y*.52;
    c*=mix(vec3(.17,.26,.46),vec3(.98,1.,1.),day)*(1.-cloud*.32);
    c=mix(c,vec3(.98,.55,.32),warm*(.16+.29*shimmer));
  }
  float haze=1.-exp(-depth*fog);
  c=mix(c,horizon,max(haze,smoothstep(uSea.w*1.22,uSea.w*3.7,depth)));
  if(uBrush.z>0.){
    float r=length(vPoint.xz-uBrush.xy);
    c=mix(c,vec3(1.,.88,.45),(.22*(1.-step(uBrush.z,r))+.7*(1.-smoothstep(.015,.07,abs(r-uBrush.z)))));
  }
  gl_FragColor=vec4(c,1.);
}`
