import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {EXTERIOR_SLEEVE_BASE,AIRLOCK_ACTION_DURATION} from './arrival-film.js';

// Dedicated, self-contained GLBs. No sharing with the world loader. Y up,
// metres. Dock at rim origin (+Z outward), ship at lateral hatch (-Z outward), long axis X.
// Airlock origin is the threshold. Use an owned assembly, or animated GLB clip 0.
export const AIRLOCK_ASSEMBLY_PATH='assets/models/intro/airlock-assembly.js';
const TRANSPORT_PATH='assets/models/intro/soltrans-transport.glb';
const DOCK_PATH='assets/models/intro/r7-exterior-dock.glb';

// Small cinematic sleeve/trim only, inside the measured clear central aperture.
// No game interaction, physical simulation or new external asset.
function createVisualConnector(){
  const root=new T.Group(),body=new T.Group(),end=new T.Group();
  root.name='SolTrans_Visual_Connector';root.visible=false;
  const dark=new T.MeshStandardMaterial({color:0x333b42,roughness:.72,metalness:.5});
  const trim=new T.MeshStandardMaterial({color:0x777d7f,roughness:.62,metalness:.55});
  const stripes=new T.MeshStandardMaterial({color:0xa3823e,roughness:.76,metalness:.25});
  const block=(parent,mat,x,y,z,w,h,d)=>{
    const mesh=new T.Mesh(new T.BoxGeometry(w,h,d),mat);
    mesh.position.set(x,y,z);parent.add(mesh);
  };
  for(const sign of [-1,1]){
    block(body,dark,sign*.64,0,.5,.10,1.64,1);
    block(body,trim,0,sign*.84,.5,1.4,.12,1);
    block(end,trim,sign*.64,0,-.03,.12,1.68,.06);
    block(end,stripes,0,sign*.84,-.03,1.4,.12,.06);
  }
  body.position.z=EXTERIOR_SLEEVE_BASE;
  root.add(body,end);
  return {root,draw(s){
    root.visible=s.connectorVisible;
    body.scale.z=Math.max(.01,s.connectorReach-EXTERIOR_SLEEVE_BASE);
    end.position.z=s.connectorReach;
  }};
}
function release(root){
  const resources=new Set(),images=new Set();
  root.traverse(node=>{
    if(node.geometry)resources.add(node.geometry);
    if(node.skeleton)resources.add(node.skeleton);
    for(const mat of [].concat(node.material||[])){
      resources.add(mat);
      for(const value of Object.values(mat))if(value?.isTexture){
        resources.add(value);
        if(value.image?.close)images.add(value.image);
      }
    }
  });
  for(const resource of resources)resource.dispose();
  for(const image of images)image.close();
  root.clear();
}

async function readGLB(path,signal,loader){
  signal.throwIfAborted();
  const url=new URL(path,document.baseURI);
  const response=await fetch(url,{signal});
  if(!response.ok)throw Error(path+' '+response.status);
  const data=await response.arrayBuffer();
  signal.throwIfAborted();
  const glb=await loader.parseAsync(data,new URL('.',url).href);
  if(signal.aborted){release(glb.scene);signal.throwIfAborted();}
  return glb;
}

async function readSet(models,signal,{loadGLB,loadAssembly}={}){
  const loader=new GLTFLoader(),parts={};
  let closed=false;
  const read=loadGLB||((path,sig)=>readGLB(path,sig,loader));
  const assembly=loadAssembly||(()=>import('../../assets/models/intro/airlock-assembly.js'));
  const load=async(path,sig)=>{
    if(closed)throw Error('Arrival set closed');
    const glb=await read(path,sig);
    if(closed||sig.aborted){release(glb.scene);sig.throwIfAborted();throw Error('Arrival set closed');}
    return glb;
  };
  try{
    await Promise.all(Object.entries(models).filter(([,path])=>path).map(async ([role,path])=>{
      if(role==='airlock'&&path===AIRLOCK_ASSEMBLY_PATH){
        const module=await assembly();
        signal.throwIfAborted();
        if(closed)throw Error('Arrival set closed');
        const set=await module.createDockAirlock({load,signal});
        if(closed||signal.aborted){set.stop();release(set.airlock);signal.throwIfAborted();throw Error('Arrival set closed');}
        parts.airlock=set.airlock;parts.animate=set.animate;parts.stop=set.stop;
        return;
      }
      const glb=await load(path,signal);
      if(closed||signal.aborted){release(glb.scene);signal.throwIfAborted();throw Error('Arrival set closed');}
      parts[role]=glb.scene;
      if(role==='airlock'){
        const clip=glb.animations[0];
        if(!clip||clip.duration<AIRLOCK_ACTION_DURATION-.05)throw Error('Expected complete airlock and handoff action');
        const mixer=new T.AnimationMixer(glb.scene);
        const action=mixer.clipAction(clip).setLoop(T.LoopOnce,1);
        action.clampWhenFinished=true;
        action.play();
        parts.animate=t=>mixer.setTime(t);
        parts.stop=()=>{mixer.stopAllAction();mixer.uncacheRoot(glb.scene);};
      }
    }));
    signal.throwIfAborted();
    return parts;
  }catch(error){
    closed=true;
    parts.stop?.();
    for(const part of Object.values(parts))if(part.isObject3D)release(part);
    throw error;
  }
}

async function previewSet(models,signal,options){
  const set=preview();
  if(!models||!Object.values(models).some(Boolean))return set;
  try{
    const loaded=await readSet(models,signal,options);
    for(const role of ['transport','dock','airlock'])if(loaded[role]){
      release(set[role]);set[role]=loaded[role];
    }
    if(loaded.airlock){set.animate=loaded.animate;set.stop=loaded.stop;}
    return set;
  }catch(error){
    for(const role of ['transport','dock','airlock'])release(set[role]);
    throw error;
  }
}

export async function createArrivalSet(mode,models,signal,options){
  const interiorOnly=options?.interiorOnly===true;
  if(interiorOnly&&!models?.airlock)throw Error('Missing approved interior set');
  const set=interiorOnly?await readSet({airlock:models.airlock},signal,options):
    mode==='preview'?await previewSet(models,signal,options):await readSet(models,signal,options);
  const exterior=new T.Scene(),interior=new T.Scene();
  const camera=new T.PerspectiveCamera(42,1,.08,500);
  const key=new T.DirectionalLight(0xffe2ba,3.1);
  key.position.set(34,25,-14);
  exterior.background=new T.Color(0x04080d);
  if(!interiorOnly)exterior.add(set.dock,set.transport,key,new T.HemisphereLight(0xa5c9ef,0x473933,.92));
  // These only have the measured attachment anchors on the exact two production masters.
  const connector=!interiorOnly&&models?.transport===TRANSPORT_PATH&&models?.dock===DOCK_PATH?createVisualConnector():null;
  if(connector)exterior.add(connector.root);
  const latch=new T.PointLight(0xffac50,95,28);
  latch.position.set(-1.25,1.6,2.5);
  exterior.add(latch);
  interior.background=new T.Color(0x101419);
  const rim=new T.PointLight(0xffc078,38,9),fill=new T.PointLight(0xaddcff,21,8);
  rim.position.set(-1,2.8,-.6);
  fill.position.set(1.5,3,5.5);
  interior.add(set.airlock,rim,fill,new T.HemisphereLight(0xd1e5ef,0x756058,.6));
  let disposed=false;
  return {
    draw(renderer,s){
      if(disposed)return;
      const inside=s.shot==='airlock'||s.shot==='handoff';
      if(interiorOnly&&!inside)throw Error('Interior-only stage cannot render exterior');
      if(inside)set.animate(s.clipTime);
      else{
        set.transport.position.z=s.shipGap;
        connector?.draw(s);
        latch.intensity=s.latched?210:85;
      }
      camera.aspect=renderer.domElement.width/renderer.domElement.height;
      camera.fov=2*Math.atan(Math.tan(s.fov*Math.PI/360)*Math.max(1,1.5/camera.aspect))*180/Math.PI;
      camera.updateProjectionMatrix();
      camera.position.set(...s.eye);
      camera.lookAt(...s.target);
      renderer.info.reset();
      renderer.render(inside?interior:exterior,camera);
    },
    dispose(){if(disposed)return;disposed=true;set.stop?.();release(exterior);release(interior);}
  };
}

// Private blocking only. Keep coordinates identical to the production sockets.
function preview(){
  const transport=new T.Group(),dock=new T.Group(),airlock=new T.Group();
  const steel=0x58636c,carbon=0x252e36,yellow=0xbb8c34;
  function box(root,color,x,y,z,w,h,d,lit=false){
    const mat=lit?new T.MeshBasicMaterial({color}):new T.MeshStandardMaterial({color,roughness:.68});
    const mesh=new T.Mesh(new T.BoxGeometry(w,h,d),mat);
    mesh.position.set(x,y,z);
    root.add(mesh);
    return mesh;
  }
  box(transport,carbon,0,0,24,8,8,48);
  box(transport,steel,0,0,10,15,11,16);
  for(const side of [-1,1]){
    box(transport,yellow,7.51*side,-.5,10,.1,.48,16);
    for(let i=0;i<7;i++)box(transport,0xffd590,side*7.51,1.35,4+i*2,.15,.7,1,true);
    for(let i=0;i<3;i++){
      box(transport,i===1?steel:carbon,side*4.1,0,23+i*9.4,7.8,12,8.8);
      box(transport,yellow,side*4.1,0,20+i*9.4,7.95,12.1,.5);
    }
    box(dock,carbon,side*29,0,-6,36,58,12);
    box(dock,steel,0,side*19,-6,22,20,12);
    box(dock,0xffbb61,side*11,0,.2,.25,18,.25,true);
    for(let i=0;i<5;i++)box(dock,steel,side*14,-8+i*4,1.5,5,3.2,3);
    for(let i=0;i<10;i++){
      const rock=new T.Mesh(new T.DodecahedronGeometry(18+i%3*5),new T.MeshStandardMaterial({color:0x423d39,flatShading:true}));
      rock.position.set(side*(36+i%2*9),-55+i*12,-10);
      dock.add(rock);
    }
    box(airlock,steel,side*3.1,1.75,3,.2,3.5,16);
    box(airlock,carbon,side*2.5,1.55,0,1,3.1,.4);
    box(airlock,0xffbf71,side*2.02,1.55,.22,.05,3,.06,true);
    box(airlock,yellow,side*1.82,.01,5,.08,.02,10);
  }
  box(dock,carbon,0,0,-12,23,19,1);
  // Face of the receiving collar terminates exactly at z=0.
  box(dock,steel,0,0,-6,10,10,12);
  box(dock,carbon,0,0,-.4,11,11,.8);
  box(dock,yellow,0,0,-.18,11.05,11.05,.18);
  box(transport,steel,0,0,.47,9,9,.94);
  for(const side of [-1,1]){
    box(transport,yellow,side*4.52,0,.51,.08,8,.18);
  }
  box(airlock,steel,0,-.1,3,6,.2,16);
  box(airlock,carbon,0,3.3,3,6,.4,16);
  box(airlock,steel,0,1.5,-5,6,3,.2);
  box(airlock,carbon,-2.4,.55,2,1,1.1,1.7);
  const doors=[-1,1].map(sign=>box(airlock,steel,sign,1.5,0,2,3,.12));
  function figure(color,x,z){
    const torso=new T.Group();
    torso.position.set(x,0,z);airlock.add(torso);
    box(torso,color,0,1.17,0,.46,.68,.29);
    box(torso,steel,0,1.67,0,.26,.31,.27);
    const limbs=[-1,1].map(side=>{
      const leg=new T.Group(),arm=new T.Group();
      leg.position.set(side*.13,.85,0);arm.position.set(side*.29,1.45,0);
      torso.add(leg,arm);
      box(leg,carbon,0,-.42,0,.18,.84,.2);
      box(arm,color,0,-.32,0,.12,.67,.14);
      return {leg,arm,side};
    });
    return {torso,limbs,z};
  }
  const staff=figure(yellow,-2.23,.93);
  const passengers=[figure(steel,-.67,-.35),figure(carbon,.54,-1.26),figure(steel,-.42,-2.34)];
  const ship=new T.Group();ship.add(transport);
  transport.rotation.y=Math.PI/2;transport.position.set(-14.4,0,4.2);
  return {transport:ship,dock,airlock,animate(t){
    doors.forEach((door,i)=>door.position.x=(i?1:-1)*(1+Math.min(1,t/.72)*1.95));
    staff.torso.rotation.y=.75+.3*Math.sin(t*1.5);
    staff.limbs[1].arm.rotation.x=-.95-.35*Math.sin(t*3.1);
    passengers.forEach(({torso,limbs,z},i)=>{
      const walk=Math.max(0,t-.44-i*.21);
      torso.position.z=z+walk*1.17;
      for(const {leg,arm,side} of limbs){
        leg.rotation.x=side*Math.sin(walk*Math.PI/.53)*.39;
        arm.rotation.x=-leg.rotation.x*.8;
      }
    });
  }};
}
