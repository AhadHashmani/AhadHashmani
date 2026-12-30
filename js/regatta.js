// A moving miniature seascape behind the original race projection. The
// gameplay camera, gate hitboxes and input loop never depend on the GPU.
import * as T from '/AhadHashmani/vendor/three.module.js';

const vertex = `varying vec2 v;
void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const finish = `
varying vec2 v;
uniform sampler2D sceneColor,depthMap;
uniform vec2 pixel;
uniform float aspect;
uniform vec2 sun;
float distanceAt(vec2 uv){
  return .25/(1.-texture2D(depthMap,uv).r*(1.-.25/320.));
}
void main(){
  vec3 c=texture2D(sceneColor,v).rgb;
  float z=distanceAt(v);
  float shade=0.;
  vec3 glow=vec3(0.);
  // Sample near occluders at two radii. Reject silhouettes at a different
  // depth, and gather the brightest highlights for a soft bloom.
  for(int i=0;i<10;i++){
    float a=float(i)*2.4;
    vec2 d=vec2(cos(a),sin(a))*pixel;
    float dz=(z-distanceAt(v+d*(2.+float(i)*.72)))/max(z,1.);
    shade+=smoothstep(.004,.055,dz)*(1.-smoothstep(.12,.36,dz));
    vec3 b=texture2D(sceneColor,v+d*(2.+float(i)*1.6)).rgb;
    glow+=max(b-1.,0.)*.032;
  }
  c=c*(1.-.059*shade)+glow;
  // Integrate the light shafts only up to the nearest opaque surface.
  vec2 ray=(v-sun)*vec2(aspect,1.);
  float mist=0.;
  for(int i=0;i<8;i++){
    float t=(float(i)+.5)/8.;
    float x=ray.x-.64*ray.y+.045*t;
    float column=sin(x*25.+t*.8)*.5+.5;
    mist+=pow(column,5.)*step(t*100.,z)*.012;
  }
  c+=mist*vec3(1.,.72,.36)*smoothstep(.04,.22,-ray.y);
  c*=vec3(1.04,1.,.98);
  c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);
  c*=1.-.13*dot(v-.5,v-.5);
  gl_FragColor=vec4(c,1.);
  #include <colorspace_fragment>
}`;
const horizon = `
varying vec2 v;
uniform vec3 top, haze;
uniform vec2 sun;
uniform float aspect;
void main(){
  vec2 q=(v-sun)*vec2(aspect,1.);
  float d=length(q);
  vec3 c=mix(haze,top,smoothstep(.43,.98,v.y));
  float clouds=smoothstep(.018,.12,v.y-.5);
  c+=vec3(1.,.68,.26)*(exp(-d*8.)*.45+4.*(1.-smoothstep(.052,.055,d)))*clouds;
  gl_FragColor=vec4(c,1.);
}`;
const waves = `
varying vec2 v;
uniform sampler2D reflection;
uniform float clock, level, flying;
uniform vec3 tint;
void main(){
  vec2 uv=gl_FragCoord.xy/v;
  float depth=max(.001,level-uv.y);
  vec2 at=vec2((uv.x-.5)*8.,3.)/depth;
  float wave=sin(at.y+clock*1.8+sin(at.x*4.))*.62+sin(at.x*7.-at.y*2.+clock)*.38;
  vec2 coord=vec2(uv.x,1.-uv.y)+depth*vec2(wave*.012,wave*.042);
  vec3 reflected=texture2D(reflection,coord).rgb;
  vec3 c=mix(tint,reflected,.58*exp(-depth*3.)+.15);
  c+=wave*.023+step(.91,wave)*.09;
  c=mix(c,vec3(.28,.72,.86),flying*.26);
  gl_FragColor=vec4(c,1.);
}`;

export function makeRegatta(track) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { alpha:false, antialias:false });
  if (!context?.getExtension('EXT_color_buffer_float')) return null;
  const renderer = new T.WebGLRenderer({ canvas, context });
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(53.13, 1, .25, 320);
  const mirror = camera.clone();
  const target = new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthTexture:new T.DepthTexture(1,1)});
  const reflected = new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType});
  const uniforms = {
    clock:{value:0}, aspect:{value:1}, level:{value:.5}, flying:{value:0},
    pixel:{value:new T.Vector2()}, sun:{value:new T.Vector2(.73,.8)},
    top:{value:new T.Color()}, haze:{value:new T.Color()}, tint:{value:new T.Color(track.sea)},
    sceneColor:{value:target.texture}, depthMap:{value:target.depthTexture},
    reflection:{value:reflected.texture}, dimensions:{value:new T.Vector2()},
  };
  const quad = new T.PlaneGeometry(2,2);
  const shader = (fragmentShader,vert=vertex) => new T.ShaderMaterial({
    uniforms, vertexShader:vert, fragmentShader, depthWrite:false,
  });
  const screen = new T.Mesh(quad, shader(finish));
  screen.frustumCulled=false;
  const sky = new T.Mesh(quad, shader(horizon));
  sky.frustumCulled=false;
  sky.renderOrder=-100;
  sky.material.depthTest=false;
  scene.add(sky);
  const sea = new T.Mesh(new T.PlaneGeometry(650,650),shader(waves,`
    varying vec2 v; uniform vec2 dimensions;
    void main(){v=dimensions;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`));
  sea.rotation.x=-Math.PI/2;
  sea.material.depthWrite=true;
  scene.add(sea);
  scene.fog=new T.FogExp2(0xffe3bb,.008);
  const light=new T.DirectionalLight(0xffe0b1,2.5);
  light.position.set(6,9,-4);
  scene.add(light,new T.HemisphereLight(0xfff6ef,0xc7d6f5,1.36));

  let seed=77;
  const rand=()=> (seed=seed*16807%2147483647)/2147483647;
  const grain=new T.DataTexture(Uint8Array.from({length:128*128},()=>rand()*255),128,128,T.RedFormat);
  grain.wrapS=grain.wrapT=T.RepeatWrapping;
  grain.magFilter=T.LinearFilter;
  grain.repeat.set(2,2);
  grain.needsUpdate=true;
  const paper=(color)=>new T.MeshStandardMaterial({
    color,roughness:.92,bumpMap:grain,bumpScale:.0035,flatShading:true,side:T.DoubleSide,
  });

  // One repeating strip of torn paper cliffs, pine crowns and port houses.
  const coast=new T.Group();
  scene.add(coast);
  const transform=new T.Object3D();
  function scatter(geometry,count,build){
    const batch=new T.InstancedMesh(geometry,paper(0xffffff),count);
    for(let i=0;i<count;i++){
      const [x,y,z,w,h,d,color,angle=rand()*.5]=build(i);
      transform.position.set(x,y,z);
      transform.scale.set(w,h,d);
      transform.rotation.y=angle;
      transform.updateMatrix();
      batch.setMatrixAt(i,transform.matrix);
      batch.setColorAt(i,new T.Color(color));
    }
    coast.add(batch);
  }
  const palette = track.id==='volcano' ? [0x473655,0x825560,0xc57352] :
    track.id==='rainbow' ? [0x65789b,0x9974a8,0x63b992] :
    track.id==='candy' ? [0x7d84cf,0xe378a8,0xffd480] : [0x164861,0x157978,0x82b773];
  const cone=new T.ConeGeometry(1,1,7);
  const box=new T.BoxGeometry();
  const banks=Array.from({length:30},(_,i)=>({
    x:(i%2?1:-1)*(26+rand()*18), z:-(i>>1)*12, h:2+rand()*5,
  }));
  scatter(cone,42,i=>[(i%2?1:-1)*(48+rand()*50),2,-rand()*180,20+rand()*19,30+rand()*54,32,palette[i%2]]);
  scatter(new T.CylinderGeometry(.69,1,1,8),banks.length,i=>{
    const {x,z,h}=banks[i]; return [x,0,z,15,h,15,palette[2]];
  });
  scatter(cone,270,i=>{
    const {x,z,h}=banks[i%banks.length];
    const height=1+rand()*6;
    return [x+rand()*11-5,h*.5+height*.44,z+rand()*12-6,height*.29,height,height*.29,palette[i%2]];
  });
  const houses=banks.map(({x,z,h})=>[x-Math.sign(x)*6,h*.5,z]);
  const { wall, wall2, roof }=track.scenery;
  scatter(box,30,i=>[houses[i][0],houses[i][1]+1,houses[i][2],3,2,3,i%2?wall:wall2,0]);
  const pyramid=new T.ConeGeometry(1,1,4);
  scatter(pyramid,30,i=>[houses[i][0],houses[i][1]+2.7,houses[i][2],2.65,1.7,2.65,
    i%3?track.edge:roof,Math.PI/4]);
  // Wrap two walls in small cut-out windows. The long side faces the player.
  scatter(box,90,i=>{
    const [x,y,z]=houses[Math.floor(i/3)], front=i%3===0;
    return [x-(front?0:1.51*Math.sign(x)),y+(front ? .7 : 1.2),z+(front?1.51:i%3===1 ? .68 : -.68),
      front ? .72 : .08,front?1.4:.7,front ? .08 : .64,0x254151,0];
  });
  // Striped beacons give the shoreline a landmark even at racing speed.
  if(track.id==='harbour'){
    const tower=new T.CylinderGeometry(.88,1,1,9);
    scatter(tower,10,i=>{
      const [x,y,z]=houses[i<5 ? 6:23], band=i%5, r=1.32-band*.12;
      return [x+Math.sign(x)*2,y+.9+band*1.8,z+4,r,1.8,r,band%2?0xe23826:0xfff3d2];
    });
  }
  const second=coast.clone();
  scene.add(second);

  // Lit paper lanterns lead the camera through the flock.
  const lightPaper=paper(0xffb744);
  lightPaper.emissive.setRGB(3.8,1.05,.12);
  const lanterns=new T.InstancedMesh(new T.OctahedronGeometry(.28),lightPaper,48);
  scene.add(lanterns);
  for(let i=0;i<lanterns.count;i++){
    transform.position.set((rand()-.5)*40,rand()*13,-rand()*92);
    transform.rotation.y=rand()*Math.PI;
    transform.scale.setScalar(.58+rand()*.65);
    transform.updateMatrix();
    lanterns.setMatrixAt(i,transform.matrix);
  }

  const flock=new T.Group();
  scene.add(flock);
  const birds=[];
  const ivory=paper(0xfff6d5);
  function face(parent,material,...coords){
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(coords,3));
    g.computeVertexNormals();
    parent.add(new T.Mesh(g,material));
  }
  for(const color of [0xff4b20,0x11bfc2,0xebad27,0x9254c2]){
    const bird=new T.Group(), wingMat=paper(color), wings=[];
    flock.add(bird);
    for(const s of [-1,1]){
      const wing=new T.Group();
      wing.position.x=s*.13;
      bird.add(wing);
      wings.push(wing);
      face(wing,wingMat,0,0,-.44,s*1.83,.24,.38, s*.73,-.18,.61);
      face(wing,ivory,0,0,-.44,s*.73,-.18,.61,0,0,.45);
      face(bird,ivory,s*.13,0,-.45,s*.13,0,.45,0,-.34,.08);
      face(bird,wingMat,s*.13,0,-.45,s*.13,0,.45,0,.2,0);
      face(bird,wingMat,0,-.34,.08,s*.13,0,.45,0,.46,1.15);
      face(bird,ivory,s*.13,0,-.45,0,-.34,.08,0,.89,-.95);
      face(bird,wingMat,0,.89,-.95,s*.06,.68,-.88,0,.59,-1.23);
    }
    birds.push({bird,wings});
  }

  const dawn=new T.Color(track.sky[0]);
  const evening=new T.Color(0x843767);
  const horizonColor=new T.Color(track.sky[2]);
  const sunset=new T.Color(0xff983e);
  let width=0,height=0;
  function draw(ctx,w,h,time,distance,air,turn,film=null){
    if(renderer.getContext().isContextLost()) return false;
    const scale=Math.min(1,Math.sqrt(550000/(w*h)));
    const W=Math.max(1,Math.round(w*scale)), H=Math.max(1,Math.round(h*scale));
    if(width!==W || height!==H){
      width=W; height=H;
      renderer.setSize(W,H,false);
      target.setSize(W,H);
      reflected.setSize(Math.ceil(W*.5),Math.ceil(H*.5));
      uniforms.dimensions.value.set(W,H);
      uniforms.pixel.value.set(1/W,1/H);
    }
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    const cinema=film!==null;
    const rise=cinema ? Math.sin(Math.PI*film) : 0;
    const y=cinema ? 4+rise*4 : air ? 9 : 1.9;
    camera.position.set(0,y,0);
    camera.rotation.y=cinema ? 0 : turn*.13;
    camera.rotation.x=cinema ? -.10*rise : air ? -.035 : 0;
    const level=.5-Math.tan(camera.rotation.x);
    uniforms.level.value=level;
    uniforms.flying.value=air&&!cinema ? 1 : 0;
    uniforms.clock.value=time;
    uniforms.aspect.value=w/h;
    uniforms.top.value.copy(dawn).lerp(evening,cinema ? .74 : 0);
    uniforms.haze.value.copy(horizonColor).lerp(sunset,cinema ? .78 : 0);
    scene.fog.color.copy(uniforms.haze.value);
    scene.fog.density=cinema ? .008 : .0058;
    coast.position.z=distance%180;
    second.position.z=coast.position.z-180;
    lanterns.visible=flock.visible=cinema;
    if(cinema){
      lanterns.position.z=film*51;
      const size=Math.min(1,w/h*1.3);
      for(const [i,{bird,wings}] of birds.entries()){
        const phase=time*5+i;
        const off=i===0 ? 0 : (i%2 ? -1 : 1)*(i===3?4:2.6);
        bird.position.set((off+.67*Math.sin(film*5+i))*size,
          y-.42+i*.42+.22*Math.sin(phase),-4.3-i*2.2);
        bird.rotation.y=.35+Math.sin(film*5)*.91;
        bird.rotation.z=.14*Math.sin(film*6+i);
        bird.scale.setScalar(size*(i===0?1:.82));
        wings[0].rotation.z=-.19-.58*Math.sin(phase);
        wings[1].rotation.z=-wings[0].rotation.z;
      }
    }
    // Mirror the scene across y=0. Projecting the reflected view onto the
    // water lets the flock and passing lanterns reflect at their true depth.
    mirror.copy(camera,false);
    mirror.position.y=-y;
    mirror.rotation.x=-camera.rotation.x;
    sea.visible=false;
    renderer.setRenderTarget(reflected);
    renderer.render(scene,mirror);
    sea.visible=true;
    renderer.setRenderTarget(target);
    renderer.render(scene,camera);
    renderer.setRenderTarget(null);
    renderer.render(screen,camera);
    ctx.drawImage(renderer.domElement,0,0,w,h);
    return true;
  }
  function dispose(){
    const resources=new Set([screen.material,grain,target,reflected]);
    scene.traverse(o=>{
      if(o.geometry) resources.add(o.geometry);
      if(o.material) resources.add(o.material);
      if(o.isInstancedMesh) resources.add(o);
    });
    for(const o of resources) o.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return {draw,dispose};
}
