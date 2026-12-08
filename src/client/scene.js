import * as THREE from 'three';
import { HALF, WEAPONS, TOWNS, rng } from '../shared/world.js';

const mat = (c, extra={}) => new THREE.MeshLambertMaterial({ color:c, ...extra });
const BOX = new THREE.BoxGeometry(1,1,1);
const mesh = (w,h,d,c,x=0,y=0,z=0,m) => { const o = new THREE.Mesh(BOX, m||mat(c)); o.scale.set(w,h,d); o.position.set(x,y,z); return o; };

export class Scene {
  constructor(canvas, quality) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality!=='low', powerPreference:'high-performance' });
    this.camera = new THREE.PerspectiveCamera(70, 1, .1, 900);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9fd0ee);
    this.scene.fog = new THREE.Fog(0x9fd0ee, 140, 460);
    this.scene.add(new THREE.HemisphereLight(0xdcefff, 0x6b7a45, 1.7));
    this.sun = new THREE.DirectionalLight(0xfff0d0, 1.9);
    this.sun.position.set(60,100,35);
    const c = this.sun.shadow.camera; c.left=c.bottom=-55; c.right=c.top=55; c.far=260;
    this.sun.shadow.mapSize.set(2048,2048); this.sun.shadow.bias = -.0006;
    this.scene.add(this.sun, this.sun.target);
    this.level = new THREE.Group(); this.dyn = new THREE.Group(); this.scene.add(this.level, this.dyn);
    this.setQuality(quality);
    this.fx = [];
    const zg = new THREE.CylinderGeometry(1,1,160,96,1,true);
    this.zone = new THREE.Mesh(zg, new THREE.MeshBasicMaterial({ color:0x3b7bff, transparent:true, opacity:.22, side:THREE.DoubleSide, depthWrite:false, fog:false }));
    this.zone.position.y = 60; this.zone.visible = false; this.scene.add(this.zone);
    this.resize();
  }
  setQuality(q) {
    this.quality = q;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio||1, q==='high'?2:q==='medium'?1.4:1));
    const shadows = q !== 'low';
    this.renderer.shadowMap.enabled = shadows; this.sun.castShadow = shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
    this.resize();
  }
  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w,h,false); this.camera.aspect = w/h; this.camera.updateProjectionMatrix();
  }

  build(world) {
    for (const o of [...this.level.children]) { this.level.remove(o); o.dispose?.(); }
    const R = rng(world.seed+7);
    // ground: painted once onto a texture
    const cv = document.createElement('canvas'); cv.width = cv.height = 1024;
    const g = cv.getContext('2d'), px = v => (v+HALF)/(HALF*2)*1024;
    g.fillStyle = '#78a14e'; g.fillRect(0,0,1024,1024);
    for (let i=0;i<2600;i++) {
      g.fillStyle = ['#6f9747','#83ab57','#8fa851','#6a9150','#99a85c'][R()*5|0];
      g.globalAlpha = .5; g.beginPath(); g.ellipse(R()*1024,R()*1024,4+R()*22,3+R()*16,R()*3,0,7); g.fill();
    }
    g.globalAlpha = 1; g.lineCap = 'round';
    for (const [color,width] of [['#a08b66',20],['#bba67c',13]]) {
      g.strokeStyle=color; g.lineWidth=width;
      for (const t of TOWNS.slice(1)) { g.beginPath(); g.moveTo(px(TOWNS[0].x),px(TOWNS[0].z)); g.quadraticCurveTo(px(t.x),px(0),px(t.x),px(t.z)); g.stroke(); }
    }
    g.fillStyle = '#a39477';
    for (const t of TOWNS) { g.globalAlpha=.55; g.beginPath(); g.arc(px(t.x),px(t.z),88,0,7); g.fill(); }
    g.globalAlpha = 1;
    this.mapImage = document.createElement('canvas'); this.mapImage.width = this.mapImage.height = 1024;
    const mg = this.mapImage.getContext('2d'); mg.drawImage(cv,0,0);
    for (const t of world.trees) { mg.fillStyle='#456b33'; mg.beginPath(); mg.arc(px(t.x),px(t.z),t.s*2,0,7); mg.fill(); }
    for (const b of world.boxes) {
      if (!['roof','rock','crate','container'].includes(b.kind)) continue;
      mg.fillStyle = '#'+b.color.toString(16).padStart(6,'0');
      mg.fillRect(px(b.x0),px(b.z0),(b.x1-b.x0)*2.56,(b.z1-b.z0)*2.56);
    }
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(HALF*2,HALF*2), new THREE.MeshLambertMaterial({map:tex}));
    ground.rotation.x = -Math.PI/2; ground.receiveShadow = true;
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(2400,2400), mat(0x3f86a8)); sea.rotation.x=-Math.PI/2; sea.position.y=-.4;
    this.level.add(ground, sea);

    const dummy = new THREE.Object3D(), color = new THREE.Color();
    const instanced = (geo, list, place) => {
      const m = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial(), list.length);
      list.forEach((it,i) => {
        dummy.rotation.set(0,0,0); const c = place(it, dummy); dummy.updateMatrix(); m.setMatrixAt(i,dummy.matrix);
        m.setColorAt(i, color.setHex(c).offsetHSL(0,0,(R()-.5)*.05));
      });
      m.castShadow = m.receiveShadow = true; m.computeBoundingSphere(); this.level.add(m);
    };
    const setBox = (b,d) => { d.position.set((b.x0+b.x1)/2,(b.y0+b.y1)/2,(b.z0+b.z1)/2); d.scale.set(b.x1-b.x0,b.y1-b.y0,b.z1-b.z0); return b.color; };
    instanced(BOX, world.boxes.filter(b=>b.kind!=='rock'&&b.kind!=='trunk'), setBox);
    instanced(BOX, world.boxes.filter(b=>b.kind==='rock'), setBox);
    instanced(new THREE.CylinderGeometry(.35,.45,1,7), world.trees, (t,d)=>{ d.position.set(t.x,t.h/2,t.z); d.scale.set(1,t.h,1); return 0x6e4b2a; });
    const cone = new THREE.ConeGeometry(1,1,8);
    instanced(cone, world.trees, (t,d)=>{ d.position.set(t.x,t.h,t.z); d.scale.set(t.s*1.25,t.s*1.9,t.s*1.25); return 0x3f7a3a; });
    instanced(cone, world.trees, (t,d)=>{ d.position.set(t.x,t.h+t.s,t.z); d.scale.set(t.s*.85,t.s*1.5,t.s*.85); return 0x4f8f42; });
    // crate and container trim
    instanced(BOX, world.boxes.filter(b=>b.kind==='crate'||b.kind==='container'), (b,d)=>{ setBox(b,d); d.position.y=b.y1; d.scale.set(b.x1-b.x0+.08,.12,b.z1-b.z0+.08); return 0x3d3328; });
    const clouds = new THREE.Group();
    for (let i=0;i<28;i++) {
      const c = mesh(18+R()*30, 3+R()*3, 10+R()*18, 0xffffff, (R()-.5)*700, 150+R()*40, (R()-.5)*700,
        new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.75}));
      clouds.add(c);
    }
    this.level.add(clouds);
  }

  soldier(color, name) {
    const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
    const skin = 0xc99470, dark = 0x2f3a33;
    const legs = [-.17,.17].map(x => { const hip = new THREE.Group(); hip.position.set(x,.8,0);
      hip.add(mesh(.24,.72,.28,dark,0,-.38,0), mesh(.26,.14,.38,0x222222,0,-.74,-.05)); body.add(hip); return hip; });
    const torso = new THREE.Group(); torso.position.y = .8;
    torso.add(mesh(.62,.66,.34,color,0,.34,0));
    const vest = mesh(.68,.46,.42,0x4a5232,0,.38,0); torso.add(vest);
    torso.add(mesh(.46,.5,.22,0x57503a,0,.34,.27));
    const head = new THREE.Group(); head.position.y = .84;
    head.add(mesh(.34,.34,.34,skin), mesh(.06,.05,.02,0x222222,-.08,.04,-.18), mesh(.06,.05,.02,0x222222,.08,.04,-.18));
    const helmet = mesh(.42,.2,.42,0x4a5232,0,.18,0); head.add(helmet);
    torso.add(head);
    const arms = new THREE.Group(); arms.position.y = .55;
    const gun = new THREE.Group(); gun.position.set(.16,-.02,-.45);
    const a1 = mesh(.16,.16,.56,color,.34,-.04,-.2), a2 = mesh(.16,.16,.7,color,-.18,-.08,-.3); a2.rotation.y = -.6;
    arms.add(a1,a2,gun,mesh(.13,.13,.13,skin,.24,-.06,-.48),mesh(.13,.13,.13,skin,.08,-.08,-.62));
    torso.add(arms); body.add(torso);
    body.traverse(o => { if (o.isMesh) o.castShadow = true; });
    const chute = new THREE.Group();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1.9,12,6,0,Math.PI*2,0,Math.PI/2.4), mat(color,{side:THREE.DoubleSide}));
    dome.position.y = 2.6; dome.scale.y = .8; chute.add(dome);
    for (const x of [-1.5,1.5]) { const l = mesh(.03,2.3,.03,0x333333,x*.55,2.6,0); l.rotation.z = -x*.42; chute.add(l); }
    chute.visible = false; root.add(chute);
    const label = name ? this.label(name) : null; if (label) { label.position.y = 2.35; root.add(label); }
    this.dyn.add(root);
    return { root, body, torso, head, arms, legs, gun, chute, label, vest, helmet, weapon:null, walk:0 };
  }
  label(text) {
    const cv = document.createElement('canvas'); cv.width=256; cv.height=64;
    const g = cv.getContext('2d'); g.font='600 30px system-ui,sans-serif'; g.textAlign='center';
    g.lineWidth=6; g.strokeStyle='rgba(0,0,0,.7)'; g.strokeText(text,128,42); g.fillStyle='#8dffb0'; g.fillText(text,128,42);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map:new THREE.CanvasTexture(cv), depthTest:false, transparent:true }));
    s.scale.set(2,.5,1); return s;
  }
  gunModel(w) {
    const W = WEAPONS[w], g = new THREE.Group(), len = W.len;
    g.add(mesh(.09,.13,len,W.color,0,0,-len/4), mesh(.05,.05,len*.6,0x1c1c1c,0,.02,-len*.85), mesh(.07,.18,.09,0x222222,0,-.12,.02));
    if (w==='ar'||w==='smg') g.add(mesh(.06,.24,.1,0x222222,0,-.15,-len*.35));
    if (w==='sniper') g.add(mesh(.07,.07,.3,0x111111,0,.12,-.15));
    if (len>.5) g.add(mesh(.08,.12,.22,0x4b3621,0,-.03,len/3));
    return g;
  }
  setWeapon(s, w) {
    if (s.weapon === w) return; s.weapon = w; s.gun.clear(); if (w) s.gun.add(this.gunModel(w));
  }
  animate(s, speed, crouch, pitch, mode, dt) {
    s.walk += dt*speed*1.7;
    const swing = speed > .5 && mode==='ground' ? Math.sin(s.walk)*Math.min(.9,speed*.13) : 0;
    s.legs[0].rotation.x = swing + (crouch?1:0) + (mode!=='ground'?.3:0);
    s.legs[1].rotation.x = -swing - (crouch?.5:0) + (mode!=='ground'?-.2:0);
    s.body.position.y = crouch ? -.42 : Math.abs(swing)*.06;
    s.arms.rotation.x = s.weapon ? pitch : -swing*.6 - .5;
    s.head.rotation.x = pitch*.5;
    s.chute.visible = mode === 'chute';
    s.body.rotation.x = mode === 'fall' ? -1.25 : 0;
  }

  lootMesh(item) {
    const g = new THREE.Group();
    const colors = { weapon:0xffd34d, ammo:0xd99a3d, vest:0x62a0ff, helmet:0x62a0ff, medkit:0xff4d4d, bandage:0xffb3b3, nade:0x5c8a3a };
    if (item.kind === 'weapon') { const m = this.gunModel(item.w); m.scale.setScalar(1.35); m.rotation.z = Math.PI/2; m.position.y=.35; g.add(m); }
    else if (item.kind === 'medkit') g.add(mesh(.5,.3,.36,0xd93636,0,.3,0), mesh(.24,.02,.08,0xffffff,0,.46,0), mesh(.08,.02,.24,0xffffff,0,.461,0));
    else if (item.kind === 'bandage') g.add(mesh(.28,.18,.28,0xf2ead8,0,.22,0), mesh(.3,.06,.3,0xd96a6a,0,.22,0));
    else if (item.kind === 'vest') g.add(mesh(.55,.5,.22,item.lvl>1?0x2f4a7a:0x5a6a4a,0,.4,0));
    else if (item.kind === 'helmet') { const h = new THREE.Mesh(new THREE.SphereGeometry(.27,10,6,0,Math.PI*2,0,Math.PI/2), mat(item.lvl>1?0x2f4a7a:0x5a6a4a)); h.position.y=.25; g.add(h); }
    else if (item.kind === 'nade') { const n = new THREE.Mesh(new THREE.SphereGeometry(.17,8,6), mat(0x45662c)); n.position.y=.28; g.add(n, mesh(.07,.1,.07,0x999999,0,.47,0)); }
    else g.add(mesh(.34,.24,.24,0xb07a2a,0,.22,0), mesh(.35,.07,.25,0xe8c468,0,.28,0));
    const ring = new THREE.Mesh(new THREE.RingGeometry(.38,.48,20), new THREE.MeshBasicMaterial({color:colors[item.kind],transparent:true,opacity:.85,side:THREE.DoubleSide}));
    ring.rotation.x = -Math.PI/2; ring.position.y = .08; g.add(ring);
    g.position.set(item.x, item.y, item.z);
    this.dyn.add(g); return g;
  }
  planeMesh() {
    const g = new THREE.Group();
    g.add(mesh(3,2.6,16,0xd8dde2), mesh(24,.35,3.4,0x9aa5ae,0,.4,0), mesh(8,.25,1.8,0x9aa5ae,0,.4,7.4), mesh(.3,3.4,2,0xd9534f,0,2.4,7.4));
    this.dyn.add(g); return g;
  }
  nadeMesh() { const n = new THREE.Mesh(new THREE.SphereGeometry(.16,8,6), mat(0x35501f)); this.dyn.add(n); return n; }

  effect(obj, life, update) { this.dyn.add(obj); this.fx.push({obj,life,max:life,update}); }
  tracer(a, b) {
    const g = new THREE.BufferGeometry().setFromPoints([a,b]);
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({color:0xfff2a8,transparent:true}));
    this.effect(l, .09, k => l.material.opacity = k);
  }
  flash(p) {
    const f = new THREE.Mesh(new THREE.OctahedronGeometry(.18), new THREE.MeshBasicMaterial({color:0xffc933}));
    f.position.copy(p); this.effect(f, .05, ()=>f.rotation.set(Math.random()*3,Math.random()*3,0));
  }
  puff(p, color, size=.12, count=4, speed=3, life=.35) {
    for (let i=0;i<count;i++) {
      const m = mesh(size,size,size,color,p.x,p.y,p.z,new THREE.MeshBasicMaterial({color,transparent:true}));
      const v = new THREE.Vector3(Math.random()-.5,Math.random()*.8,Math.random()-.5).multiplyScalar(speed*2);
      this.effect(m, life*(.6+Math.random()*.8), (k,dt)=>{ m.position.addScaledVector(v,dt); v.y-=9*dt; m.material.opacity=k; });
    }
  }
  boom(p) {
    const s = new THREE.Mesh(new THREE.IcosahedronGeometry(1,2), new THREE.MeshBasicMaterial({color:0xff9a2a,transparent:true}));
    s.position.copy(p); this.effect(s, .45, k => { s.scale.setScalar(1+(1-k)*5); s.material.opacity = k*.8; });
    this.puff(p, 0x444444, .45, 22, 6, 1); this.puff(p, 0xffd34d, .18, 18, 10, .5);
  }
  clearDynamic() { this.dyn.clear(); this.fx = []; this.zone.visible = false; }
  update(dt, focus) {
    for (const f of this.fx) { f.life -= dt; f.update?.(Math.max(0,f.life/f.max), dt); if (f.life<=0) { this.dyn.remove(f.obj); f.obj.geometry!==BOX && f.obj.geometry?.dispose(); f.obj.material?.dispose(); } }
    this.fx = this.fx.filter(f=>f.life>0);
    this.sun.position.set(focus.x+60, focus.y+100, focus.z+35); this.sun.target.position.copy(focus);
  }
  render() { this.renderer.render(this.scene, this.camera); }
}
