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
  const [height,aim,bank]={
    bowling:[.52,.77,.08],duel:[.92,.83,-.05],archery:[1.32,.84,-.04],
    hoops:[.43,1.04,.075],baseball:[1.47,.85,.1],golf:[2.15,.67,0],
    hockey:[2.18,.82,-.07],flight:[1.7,.8,-.25],race:[.81,.83,.03],isles:[2.65,.7,0]
  }[name] || [1.48,.74,0];
  camera.position.set(0,height,4.2);
  camera.lookAt(0,aim,0);
  camera.rotateZ(bank);
  const white=0xfff5dc,red=0xeb3931,navy=0x16254d,gold=0xffaf15,blue=0x0079cf;
  const [sky,floor,actor] = {
    tennis:[0x50ccff,0x079c88,'pip-the-fox'], bowling:[0x653faf,0xef9150,'waddles-the-penguin'],
    duel:[0xff896b,0xa84b28,'hops-the-rabbit'], archery:[0x94dbcb,0x64ae47,'stilts-the-crane'],
    baseball:[0x6ea5ff,0xdb7239,'bruno-the-bear'], hoops:[0xff6a31,0xde8f39,'leap-the-frog'],
    golf:[0x8bdffa,0x64b624,'moss-the-tortoise'], hockey:[0x5b3392,0x89e1fa,'luma-the-moth'],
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
  let seed=name.charCodeAt(1)*name.length;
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
  const stadium = ['tennis','baseball','hoops'].includes(name);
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
  if(stadium){
    for(let j=0;j<4;j++)box(j%2?navy:white,0,.13+j*.2,-2.55-j*.4,12,.22,.45);
    const crowd=new T.InstancedMesh(new T.IcosahedronGeometry(.1,0),new T.MeshStandardMaterial({flatShading:true}),144);
    for(let i=0;i<144;i++){
      const row=Math.floor(i/36);
      crowd.setMatrixAt(i,new T.Matrix4().makeTranslation((i%36-18)*.24,.31+row*.2+rand()*.08,-2.5-row*.4));
      crowd.setColorAt(i,new T.Color([red,white,gold,blue,0x33ccaa][Math.floor(rand()*5)]));
    }
    scene.add(crowd);
  }
  for(let i=0;i<(stadium?31:0);i++){
    const strip=box([white,gold,red,0x08becd][i%4],rand()*5-2.5,.66+rand()*1.65,-1.7+rand()*1.8,.036,.092,.007);
    strip.rotation.set(rand(),rand(),rand()*6);
  }
  // Bright practical lamps with tapered, translucent shafts through the air.
  if(stadium || night && actor) for(const s of [-1,1]){
    const lamp=box(navy,s*1.93,1.85,-2,.68,.22,.09);
    lamp.rotation.z=s*.28;
    for(let i=-2;i<=2;i++) ball(white,i*.12,0,.05,.052,lamp).material.emissive.setRGB(6,4,2);
    const cone=rod(white,s*1.42,.94,-1.94,.83,2,scene,.19);
    cone.rotation.z=s*.53;cone.castShadow=false;
    cone.material=new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,
      vertexShader:'varying float h;void main(){h=uv.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:'varying float h;void main(){gl_FragColor=vec4(1.,.91,.58,.16*h*h);}'});
  }
  if(name==='duel'){
    ball(0xffda67,0,1.17,-3,1.16).material.emissive.setRGB(1,.35,.08);
    for(const i of [-1,1])rod(red,i*1.87,.97,-1.53,.14,1.94);
    box(navy,0,1.92,-1.55,5,.16,.29);
  }
  if(name==='bowling'||name==='hockey'){
    for(let i=0;i<8;i++){
      box(navy,i*.79-2.8,.73,-2.46,.76,1.46,.11);
      box(white,i*.79-2.8,.78,-2.35,.04,1.24,.08).material.emissive.setRGB(.06,1.2,3.4);
    }
  }
  if(name==='archery'||name==='golf'){
    for(let i=0;i<17;i++)rod(i%2 ? 0x34ae74 : 0x068474,i*.43-3.54,.43,-1.95-rand(),.44,1.15+rand(),scene,0);
  }
  const v=(...args)=>new T.Vector3(...args);
  function shaft(c,start,end,r,tip=r) {
    const axis=end.clone().sub(start);
    const o=rod(c,0,0,0,r,axis.length(),scene,tip);
    o.position.lerpVectors(start,end,.5);
    o.quaternion.setFromUnitVectors(v(0,1,0),axis.normalize());
    return o;
  }
  // Each scene uses the friend's articulated joints. Aim the hands in the
  // coordinate system of the set, then attach the equipment to the paw.
  async function friend(id,x,scale,y,yaw,lean,head,leftLeg,rightLeg) {
    const o=(await new GLTFLoader().loadAsync('/assets/blender/foldverse/'+id+'.glb')).scene;
    o.traverse(m=>{if(m.isMesh)m.castShadow=true});
    put(o,x,y,0);o.scale.setScalar(scale);
    const part=key=>o.getObjectByName(key);
    part('Body').rotation.set(0,yaw,lean,'ZXY');
    part('Head').rotation.set(head,-yaw*.32,-lean*.68);
    part('LegL').rotation.z=leftLeg-lean;part('LegR').rotation.z=rightLeg-lean;
    for(const side of ['L','R']){
      const brow=part('Brow'+side);
      brow.rotation.z=(side==='L'?-1:1)*(['duel','tennis','baseball'].includes(name)?.3:-.12);
    }
    function reach(side,x,y,z) {
      const arm=part('Arm'+side);
      const local=arm.parent.worldToLocal(v(x,y,z)).sub(arm.position);
      arm.quaternion.setFromUnitVectors(v(0,-1,.04).normalize(),local.normalize());
      return part('Arm'+side+'Paw').getWorldPosition(v());
    }
    return {part,reach};
  }
  const prop=group(.6,.7,.34);
  let foreground;
  if(name==='tennis'){
    for(const x of [-1.3,1.3])box(white,x,.004,0,.04,.01,6);
    for(let i=0;i<8;i++)box(white,0,.08*i,-1.26,6,.009,.01);
    for(let i=-32;i<32;i++)box(white,i*.09,.28,-1.26,.009,.56,.01);
    box(white,0,.6,-1.26,6,.06,.025);
    const fox=await friend(actor,-.74,1.4,.08,.47,-.28,-.11,-.79,.27);
    fox.reach('L',-1.71,.82,-.08);
    const hand=fox.reach('R',.1,.66,.44);
    prop.position.copy(hand).add(v(.49,.55,0));prop.rotation.z=-.73;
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
    const skater=await friend(actor,-.73,1.43,.02,.24,-.49,.24,-1.31,-.16);
    skater.reach('R',.43,1.75,.35);skater.reach('L',-1.5,1.2,0);
    for(let i=0;i<6;i++){
      const p=group(.16+i*.25,0,-.2-Math.abs(i-2)*.33);
      p.rotation.z=(2-i)*.22;
      ball(white,0,.36,0,.16,p).scale.y=2.1;
      rod(white,0,.69,0,.068,.35,p);rod(red,0,.73,0,.075,.08,p);ball(white,0,.9,0,.103,p);
    }
    const b=ball(0x7322cf,.36,.36,.53,.36);b.material.roughness=.26;
    for(const i of [-1,0,1])ball(navy,i*.09,.16+Math.abs(i)*.085,.24,.046,b);
  } else if(name==='archery'){
    const crane=await friend(actor,.95,1.29,.015,-.43,-.04,.05,-.52,.19);
    const grip=crane.reach('L',-.4,.81,.1);
    const pull=crane.reach('R',.52,.75,.3);
    prop.position.set(-.96,.76,-.7);prop.rotation.y=.51;
    for(const [i,c] of [white,navy,blue,red,gold].entries()) rod(c,0,0,i*.045,.69-i*.134,.08,prop).rotation.x=Math.PI/2;
    for(const s of [-1,1]){
      const end=grip.clone().add(v(.15,.58*s,0));
      const limb=new T.QuadraticBezierCurve3(grip,grip.clone().add(v(-.06,.44*s,0)),end);
      mesh(new T.TubeGeometry(limb,16,.034,8),red,0,0,0);
      shaft(navy,end,pull,.008);
    }
    const point=grip.clone().add(v(-.35,0,0));
    shaft(navy,pull,point,.015);shaft(gold,point,point.clone().add(v(-.15,0,0)),.056,0);
  } else if(name==='duel'){
    const bunny=await friend(actor,-1.03,1.05,.19,.93,-.26,-.1,-.94,.34);
    const bear=await friend('bruno-the-bear',.94,1.38,.06,-.65,.17,-.03,-.21,.86);
    bunny.reach('L',-1.6,1,0);bear.reach('R',1.65,.16,.14);
    const clash=v(0,1.05,.42);
    for(const [hero,side,sign] of [[bunny,'R',1],[bear,'L',-1]]){
      const h=hero.reach(side,0,.48,.54);
      const axis=clash.clone().sub(h);
      shaft(navy,h.clone().addScaledVector(axis,-.22),h,.048);
      shaft(gold,h.clone().addScaledVector(axis,.08),h.clone().addScaledVector(axis,.14),.115);
      shaft(sign===1?0x299fff:0xf65119,h,clash.clone().addScaledVector(axis,.6),.069,.021);
    }
    for(let i=0;i<14;i++){
      const spark=box(gold,0,0,0,.024,.067+rand()*.18,.03,group(...clash.toArray()));
      spark.parent.rotation.z=i*.45;spark.position.y=.17+rand()*.18;
      spark.material.emissive.setRGB(4,1.4,.2);
    }
  } else if(name==='hoops'){
    const frog=await friend(actor,-.62,1.32,.32,.36,-.27,-.24,-1,.29);
    // Keep only the frog's raised eyes for the dunk.
    for(const side of ['L','R'])for(const eye of ['EyeWhite','Eye','EyeShine','Brow'])frog.part(eye+side).visible=false;
    const hand=frog.reach('R',.52,1.76,.14);
    frog.reach('L',-1.66,.49,.1);
    prop.position.copy(hand).add(v(.23,.02,0));
    prop.scale.setScalar(.83);
    box(white,1.03,1.31,-.9,1.2,.82,.1);
    box(red,1.03,1.29,-.83,.61,.46,.02);box(white,1.03,1.29,-.81,.52,.37,.02);
    rod(navy,1.03,.54,-.97,.055,1.1);
    ring(red,.95,1.07,-.42,.38,.034).rotation.x=1.57;
    for(let i=0;i<14;i++){
      const hoop=(a,r,y)=>v(.95+Math.cos(a)*r,y,-.42+Math.sin(a)*r);
      for(const s of [-1,1])shaft(white,hoop(i*.45,.37,1.07),hoop(i*.45+s*.67,.25,.59),.012);
    }
    ball(0xf46316,0,0,0,.346,prop);
    prop.rotation.z=-.6;
    for(let i=0;i<3;i++)ring(navy,0,0,0,.347,.009,prop).rotation.y=i*1.05;
    ring(navy,0,0,0,.347,.009,prop).rotation.x=1.57;
  } else if(name==='golf'){
    const turtle=await friend(actor,-.59,1.52,0,.59,-.18,.39,-.15,.18);
    const a=turtle.reach('L',-.12,.57,.56), b=turtle.reach('R',-.52,.57,.64);
    const end=v(.04,.096,.6);
    shaft(navy,a,b,.045);shaft(navy,b,end,.024);
    box(0x95acbc,...end.toArray(),.17,.155,.3);
    rod(navy,.96,.012,-.49,.2,.026);rod(white,.96,.68,-.49,.024,1.36);
    box(red,1.18,1.22,-.49,.46,.3,.02);
    ball(white,.29,.16,.6,.16);
    // Oversized desk stationery beside the putting green.
    for(const i of [-1,1]){
      rod(gold,i*2,.55,-1.25,.23,1.1);
      rod(white,i*2,1.39,-1.25,.23,.58,scene,0);
      rod(navy,i*2,1.62,-1.25,.07,.19,scene,0);
    }
  } else if(name==='baseball'){
    const hitter=await friend(actor,.61,1.52,.07,-.61,.18,.08,-.72,.12);
    const hand=hitter.reach('L',.14,.81,.58);
    const grip=hitter.reach('R',-.06,.75,.69);
    const tip=v(-.96,1.32,.58);
    shaft(navy,grip,hand,.039);shaft(0xd68736,hand,tip,.036,.129);
    const b=ball(white,-.72,.61,1,.281);
    for(const i of [-1,1])ring(red,i*.18,0,0,.22,.011,b).rotation.y=1.57;
    b.rotation.z=.6;
  } else if(name==='hockey'){
    const moth=await friend(actor,.54,1.44,.04,-.24,.44,.34,-.53,.51);
    moth.reach('R',1.34,1.26,0);
    const hand=moth.reach('L',0,.13,.6);
    box(0x70d8fb,0,.16,.99,5,.2,1.8);
    ring(white,0,.27,.9,.67,.021).rotation.x=1.57;
    rod(red,hand.x,.32,hand.z,.275,.109);
    shaft(red,hand,v(hand.x,.32,hand.z),.094);
    rod(navy,-.58,.34,.85,.215,.125);
  } else if(name==='race'){
    const sailor=await friend(actor,-.27,1.13,.24,.12,.11,-.07,-.5,.4);
    sailor.reach('R',.26,.86,.17);sailor.reach('L',-1.4,2,.19);
    for(const i of [-1,1]){
      const head=sailor.part('Head');
      ball(0x073960,i*.091,.03,.183,.097,head).scale.z=.55;
      ring(gold,i*.091,.03,.189,.094,.017,head);
    }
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
    for(let i=0;i<3;i++){
      const isles=name==='isles';
      const hoop=ring(gold,(isles?-.65:.67)-i*(isles?-.44:.44),isles?.76:1,-.74-i*1.46,isles?.47:.71,.06);
      hoop.material.emissive.setRGB(.85,.23,.01);
    }
    if(name==='flight'){
      ground.position.y=-4;
      for(let i=0;i<45;i++){
        const dot=ball(white,rand()*6-3,.6+rand()*2,-1-rand()*3,.018);
        dot.material.emissive.setRGB(2,2,2);
      }
    }
    const plane=group(-.2,.77,.42);
    plane.scale.setScalar(.72);
    if(name==='isles'){
      plane.rotation.set(-.23,-.94,-.48);
      plane.position.set(.13,.82,.65);
      plane.scale.setScalar(.63);
      for(const side of [-1,1]){
        const page=group(side*.66,.04,.27);
        page.rotation.z=-side*.12;
        box(red,0,0,0,1.38,.062,1.1,page);
        box(white,0,.06,0,1.33,.085,1.05,page);
        for(let line=0; line<7; line++)box(navy,0,.105,line*.115-.33,.9,.002,.017,page);
      }
    }else plane.rotation.set(.23,.69,.29);
    for(const s of [-1,1]){
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute([0,0,1, s*1.16,.35,-.86, s*.09,.12,-.58, 0,0,1, s*.09,.12,-.58,0,-.24,-.65],3));
      g.computeVertexNormals();mesh(g,s===1?(name==="isles"?red:white):name==="isles"?blue:0xff5336,0,0,0,plane);
    }
    if(name==='isles') for(const x of [-1.77,1.73]){
      rod(0x51ad69,x,.04,-.95,.94,.82,scene,.43);
      for(let i=0;i<3;i++){
        rod(0x07785e,x+.26*(i-1),.68,-.96+i*.13,.23,.55,scene,0);
        rod(0x24a866,x+.26*(i-1),.96,-.96+i*.13,.19,.49,scene,0);
      }
    }
  }
  const fx=new EffectComposer(renderer);
  fx.addPass(new RenderPass(scene,camera));
  fx.addPass(new UnrealBloomPass(new T.Vector2(800,500),name==="isles"?.03:.32,.45,1.15));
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
