// Bake the miniature sets once, keeping the lobby free of GPU contexts.
// Run with Playwright available and the local server running. Pass its URL as argv[2].
import { chromium } from 'playwright';
import { writeFile } from 'node:fs/promises';
const browser = await chromium.launch({ headless: false, args: ['--enable-gpu','--use-angle=metal'] });
try {
  const page = await browser.newPage();
  await page.route('**/cover-studio', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.route('**/studio/**', r => r.fulfill({path:'node_modules/three/examples/jsm/'+new URL(r.request().url()).pathname.slice(8)}));
  await page.goto(new URL('/cover-studio',process.argv[2] || 'http://localhost:3152').href);
  await page.addScriptTag({type:'importmap',content:JSON.stringify({imports:{three:'/vendor/three.module.js'}})});
  for (const name of 'tennis bowling duel archery baseball hoops golf hockey flight race isles'.split(' ')) {
    const images = await page.evaluate(render, name);
    for(const [file,image] of Object.entries(images))
      await writeFile('public/assets/covers/'+file+'.webp',Buffer.from(image.split(',')[1],'base64'));
  }
} finally { await browser.close(); }

async function render(name) {
  const T = await import('/vendor/three.module.js');
  const { GLTFLoader } = await import('/vendor/GLTFLoader.js');
  const { Reflector } = await import('/studio/objects/Reflector.js');
  const { UnrealBloomPass } = await import('/studio/postprocessing/UnrealBloomPass.js');
  const { EffectComposer } = await import('/studio/postprocessing/EffectComposer.js');
  const { RenderPass } = await import('/studio/postprocessing/RenderPass.js');
  const { OutputPass } = await import('/studio/postprocessing/OutputPass.js');
  const renderer = new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.setSize(1600,1000);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .91;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(28,1.6,.05,30);
  camera.position.set(0,1.48,4.2);
  camera.lookAt(0,.74,0);
  const white=0xfff5dc,red=0xeb3931,navy=0x16254d,gold=0xffaf15,blue=0x0079cf;
  const [sky,floor,actor] = {
    tennis:[0x50ccff,0x079c88,'pip-the-fox'], bowling:[0x653faf,0xef9150,'waddles-the-penguin'],
    duel:[0xff896b,0xa84b28,'hops-the-rabbit'], archery:[0x94dbcb,0x64ae47,'stilts-the-crane'],
    baseball:[0x6ea5ff,0xdb7239,'bruno-the-bear'], hoops:[0xee7341,0xde8f39,'leap-the-frog'],
    golf:[0x8bdffa,0x64b624,'moss-the-tortoise'], hockey:[0x6278d1,0x89e1fa,'waddles-the-penguin'],
    flight:[0x174791,0xff9160], race:[0xff8d5b,0x0057b8,'pip-the-fox'], isles:[0x33cef8,0x089ee2]
  }[name];
  scene.background = new T.Color(sky);
  scene.fog = new T.Fog(sky,4.5,12);
  scene.add(new T.HemisphereLight(0xfff9ed,0xffd1c4,1.26));
  const key = new T.DirectionalLight(0xffebcc,3.2);
  key.position.set(-3,5,3); key.castShadow=true;
  key.shadow.mapSize.set(2048,2048);
  key.shadow.normalBias=.008;
  scene.add(key);
  const rim = new T.DirectionalLight(0xffdea1,4);
  rim.position.set(2,3,-4); scene.add(rim);
  let seed=72;
  const rand=()=> (seed=seed*16807%2147483647)/2147483647;
  const grain=new T.DataTexture(Uint8Array.from({length:256*256},()=>rand()*255),256,256,T.RedFormat);
  grain.wrapS=grain.wrapT=T.RepeatWrapping; grain.needsUpdate=true;
  function put(obj,x,y,z,parent=scene) {
    obj.position.set(x,y,z); parent.add(obj); return obj;
  }
  function mesh(geo,color,x,y,z,parent) {
    const o=new T.Mesh(geo,new T.MeshStandardMaterial({color,roughness:.88,bumpMap:grain,bumpScale:.0013,flatShading:true,side:T.DoubleSide}));
    o.receiveShadow=o.castShadow=true;
    return put(o,x,y,z,parent);
  }
  const box=(c,x,y,z,w,h,d,p)=>mesh(new T.BoxGeometry(w,h,d),c,x,y,z,p);
  const ball=(c,x,y,z,r,p)=>mesh(new T.IcosahedronGeometry(r,5),c,x,y,z,p);
  const rod=(c,x,y,z,r,h,p,t=r)=>mesh(new T.CylinderGeometry(t,r,h,24),c,x,y,z,p);
  const ring=(c,x,y,z,r,w,p)=>mesh(new T.TorusGeometry(r,w,10,48),c,x,y,z,p);
  const group=(x,y,z,p)=>put(new T.Group(),x,y,z,p);
  const airborne = !actor || name==='race';
  const night = ['bowling','hockey','flight'].includes(name);
  const ground=box(floor,0,-.1,0,30,.2,22);
  if (['bowling','isles','race','hockey'].includes(name)) {
    const mirror=new Reflector(new T.PlaneGeometry(14,15),{color:floor,textureWidth:800,textureHeight:500});
    mirror.rotation.x=-Math.PI/2; put(mirror,0,-.01,0);
    ground.material.transparent=true;ground.material.opacity=.62;
  }
  // Layered cutouts, paper streamers and a stadium of folded spectators.
  for(let i=-6;i<=6;i++){
    const h=1+rand()*1.6;
    rod(night?navy:0x298782,i*.95,h/2,-5-rand()*2,1.5,h,scene,0);
    if(!night) ball(white,i,1.9+rand()*.65,-4,.48).scale.set(2,.6,1);
  }
  if(!airborne){
    for(let j=0;j<4;j++)box(j%2?navy:white,0,.13+j*.2,-2.55-j*.4,12,.22,.45);
    const crowd=new T.InstancedMesh(new T.IcosahedronGeometry(.1,0),new T.MeshStandardMaterial({flatShading:true}),144);
    for(let i=0;i<144;i++){
      const row=Math.floor(i/36);
      crowd.setMatrixAt(i,new T.Matrix4().makeTranslation((i%36-18)*.24,.31+row*.2+rand()*.08,-2.5-row*.4));
      crowd.setColorAt(i,new T.Color([red,white,gold,blue,0x33ccaa][Math.floor(rand()*5)]));
    }
    scene.add(crowd);
  }
  for(let i=0;i<(airborne?0:42);i++){
    const strip=box([white,gold,red,0x08becd][i%4],rand()*5-2.5,.66+rand()*1.65,-1.7+rand()*1.8,.036,.092,.007);
    strip.rotation.set(rand(),rand(),rand()*6);
  }
  // Bright practical lamps with tapered, translucent shafts through the air.
  if(!airborne) for(const s of [-1,1]){
    const lamp=box(navy,s*1.93,1.85,-2,.68,.22,.09);
    lamp.rotation.z=s*.28;
    for(let i=-2;i<=2;i++) ball(white,i*.12,0,.05,.052,lamp).material.emissive.setRGB(6,4,2);
    const cone=rod(white,s*1.42,.94,-1.94,.83,2,scene,.19);
    cone.rotation.z=s*.53;cone.castShadow=false;
    cone.material=new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,
      vertexShader:'varying float h;void main(){h=uv.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:'varying float h;void main(){gl_FragColor=vec4(1.,.91,.58,.16*h*h);}'});
  }
  async function friend(id,x,scale,y=0) {
    const o=(await new GLTFLoader().loadAsync('/assets/blender/foldverse/'+id+'.glb')).scene;
    o.traverse(m=>{if(m.isMesh)m.castShadow=true});
    put(o,x,y,0); o.scale.setScalar(scale);
    o.rotation.y=x<0?.38:-.5;
    o.rotation.z=x<0?-.11:.13;
    const left = x < 0;
    const reach = o.getObjectByName(left?'ArmR':'ArmL');
    reach.rotation.set(-.78,0,(left?1:-1)*(name==='bowling'?1.92:.98));
    o.getObjectByName(left?'ArmL':'ArmR').rotation.z = left?-.81:.7;
    o.getObjectByName('LegL').rotation.z=-.33;
    o.getObjectByName('LegR').rotation.z=.32;
    o.getObjectByName('Head').rotation.z=left?.15:-.17;
    return o;
  }
  if(actor) await friend(actor,name==='race'?-.42:-.68,['archery','duel'].includes(name)?1.16:name==='race'?1.04:1.42,name==='race'?.24:.025);
  const prop=group(.6,.7,.34);
  let foreground;
  if(name==='tennis'){
    for(const x of [-1.3,1.3])box(white,x,.004,0,.04,.01,6);
    for(let i=0;i<8;i++)box(white,0,.08*i,-1.26,6,.009,.01);
    for(let i=-32;i<32;i++)box(white,i*.09,.28,-1.26,.009,.56,.01);
    box(white,0,.6,-1.26,6,.06,.025);
    prop.position.set(.27,1.14,.33);prop.rotation.z=-.68;
    ring(red,0,0,0,.38,.044,prop).scale.x=.8;
    for(let i=-4;i<=4;i++){
      const a=i*.072,d=Math.sqrt(.38**2-a*a)*2;
      box(white,a*.8,0,0,.009,d,.009,prop);box(white,0,a,0,d*.8,.009,.009,prop);
    }
    rod(navy,0,-.65,0,.045,.53,prop);
    for(let i=0;i<7;i++)rod(white,0,-.61-i*.041,0,.047,.006,prop);
    const b=ball(0xc3f500,.87,.64,1.02,.254);
    for(const i of [-1,1]) ring(white,.17*i,0,0,.192,.011,b).rotation.y=1.57;
    b.rotation.z=.6; foreground=b;
  } else if(name==='bowling'){
    for(let i=0;i<6;i++){
      const p=group(.16+i*.25,0,-.2-Math.abs(i-2)*.33);
      p.rotation.z=(2-i)*.22;
      ball(white,0,.36,0,.16,p).scale.y=2.1;
      rod(white,0,.69,0,.068,.35,p);rod(red,0,.73,0,.075,.08,p);ball(white,0,.9,0,.103,p);
    }
    const b=ball(0x7322cf,.36,.36,.53,.36);b.material.roughness=.26;
    for(const i of [-1,0,1])ball(navy,i*.09,.16+Math.abs(i)*.085,.24,.046,b);
  } else if(name==='archery'){
    prop.rotation.y=-.35;
    for(const [i,c] of [white,navy,blue,red,gold].entries()) rod(c,0,.1,i*.045,.61-i*.12,.08,prop).rotation.x=Math.PI/2;
    rod(navy,0,.1,.58,.018,.8,prop).rotation.x=Math.PI/2;
    box(red,0,.1,.96,.17,.05,.25,prop);
  } else if(name==='duel'){
    await friend('bruno-the-bear',.8,1.27);
    for(const i of [-1,1]){
      const sword=group(.51*i,.4,.42+i*.08);sword.rotation.z=i*.78;
      rod(i===1?white:gold,0,.65,0,.083,1.3,sword,.012);
      box(navy,0,.13,0,.38,.066,.1,sword);
    }
  } else if(name==='hoops'){
    box(white,.83,1.25,-.95,1.13,.74,.1);
    box(red,.83,1.19,-.89,.53,.42,.02);box(white,.83,1.19,-.87,.45,.34,.02);
    ring(red,.83,1.02,-.5,.36,.034).rotation.x=1.57;
    for(let i=0;i<15;i++)rod(white,.83+Math.cos(i*.42)*.31,.84,-.5+Math.sin(i*.42)*.31,.012,.35);
    ball(0xf46316,0,0,0,.346,prop);
    prop.rotation.z=-.6;
    for(let i=0;i<3;i++)ring(navy,0,0,0,.347,.009,prop).rotation.y=i*1.05;
    ring(navy,0,0,0,.347,.009,prop).rotation.x=1.57;
  } else if(name==='golf'){
    rod(navy,.84,.01,-.48,.21,.02);rod(white,.84,.77,-.48,.024,1.54);
    box(red,1.1,1.36,-.48,.5,.3,.02);
    ball(white,.32,.19,.58,.19);
    rod(navy,.01,.63,.54,.024,1.16).rotation.z=.29;
    box(0x95acbc,.17,.1,.54,.31,.15,.2);
  } else if(name==='baseball'||name==='hockey'){
    const bat=name==='baseball';
    rod(bat?0xd68736:navy,.24,.8,.42,.038,1.62,scene,bat?.11:.04).rotation.z=-.49;
    if(bat){
      const b=ball(white,.81,.66,.94,.286);
      for(const i of [-1,1]) ring(red,i*.18,0,0,.224,.01,b).rotation.y=1.57;
      b.rotation.z=.5;
    } else {
      box(navy,.12,.09,.42,.55,.16,.08);rod(navy,.64,.08,.8,.33,.15);
      ring(red,.55,.005,0,1,.023).rotation.x=1.57;
    }
  } else if(name==='race'){
    // Folded page hull, sail and a buoy marking the next turn.
    for(const i of [-1,1]){
      const triangle=new T.BufferGeometry();
      triangle.setAttribute('position',new T.Float32BufferAttribute([0,.03,.77, 1.24*i,.7,.32, .88*i,.01,.32, 0,.03,.77, 0,.54,.77, 1.24*i,.7,.32],3));
      triangle.computeVertexNormals();
      mesh(triangle,i===1?0xf04b26:white,0,0,0);
    }
    rod(navy,.26,.86,.17,.025,1.44);
    const sail=new T.BufferGeometry();
    sail.setAttribute('position',new T.Float32BufferAttribute([.29,.69,.16,.29,1.48,.16,1.04,.69,.16],3));
    sail.computeVertexNormals();mesh(sail,white,0,0,0);
    box(red,.43,1.52,.16,.34,.11,.015);
    for(const i of [-1,1]) {
      rod(red,1.53*i,.21,-1,.22,.42,scene,.11);
      rod(white,1.53*i,.24,-1,.178,.08);
    }
    for(let i=0;i<48;i++)box(white,rand()*5-2.5,.01,rand()*3-1.8,.08+rand()*.34,.018,.026);
  } else {
    for(let i=0;i<3;i++) ring(gold,.67-i*.44,1,-.74-i*1.46,.71,.06).material.emissive.setRGB(.85,.23,.01);
    if(name==='flight') ground.position.y=-4;
    const plane=group(-.2,.77,.42);
    plane.scale.setScalar(.72);
    plane.rotation.set(.23,.69,name==='isles'?-.05:.29);
    for(const s of [-1,1]){
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute([0,0,1, s*1.16,.35,-.86, s*.09,.12,-.58, 0,0,1, s*.09,.12,-.58,0,-.24,-.65],3));
      g.computeVertexNormals();mesh(g,s===1?white:name==="isles"?blue:0xff5336,0,0,0,plane);
    }
    if(name==='isles') for(const x of [-1.4,1.36]){
      rod(0x51ad69,x,.04,-.95,.94,.82,scene,.43);
      for(let i=0;i<3;i++){
        rod(0x07785e,x+.26*(i-1),.68,-.96+i*.13,.23,.55,scene,0);
        rod(0x24a866,x+.26*(i-1),.96,-.96+i*.13,.19,.49,scene,0);
      }
    }
  }
  const fx=new EffectComposer(renderer);
  fx.addPass(new RenderPass(scene,camera));
  fx.addPass(new UnrealBloomPass(new T.Vector2(800,500),.32,.45,1.15));
  fx.addPass(new OutputPass());
  fx.render();
  const output=document.createElement('canvas');
  output.width=['tennis','bowling','hoops','golf'].includes(name)?1120:720;
  output.height=output.width*.625;
  const ctx=output.getContext('2d');
  ctx.drawImage(renderer.domElement,0,0,output.width,output.height);
  const encode=()=>output.toDataURL('image/webp',.92);
  const result={ [name]:encode() };
  if(foreground){
    foreground.visible=false;
    fx.render();
    ctx.drawImage(renderer.domElement,0,0,output.width,output.height);
    result.court=encode();
    const layer=new T.Scene();
    foreground.visible=true;
    layer.add(foreground,...scene.children.filter(child=>child.isLight));
    renderer.render(layer,camera);
    ctx.clearRect(0,0,output.width,output.height);
    ctx.drawImage(renderer.domElement,0,0,output.width,output.height);
    result.ball=encode();
  }
  renderer.dispose();renderer.forceContextLoss();
  return result;
}
