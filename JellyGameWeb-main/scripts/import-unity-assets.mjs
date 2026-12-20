import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

const UNITY_ASSETS = 'D:/Git/JellyGameProject/Assets';
const WEB_PUBLIC_ASSETS = path.resolve('public/assets');
const OUT_LEVEL_JSON = path.resolve('src/data/levelData.json');

// ---------------------------------------------------------------------------
// 1. Copy assets from Unity project to public/assets/
// ---------------------------------------------------------------------------
const FILE_COPIES = [
  // Models - Player Bear
  ['Resources/Models/BearJelly/heart bear animation Walk_Unity.fbx', 'models/heartbear_walk.fbx'],
  ['Animation/HeartBear/heart bear standing  animation.fbx', 'models/heartbear_idle.fbx'],
  ['Resources/Models/BearJelly/heart bear jumping animation fixed 1.fbx', 'models/heartbear_jump.fbx'],
  ['Animation/HeartBear/heart bear fail animation.fbx', 'models/heartbear_fail.fbx'],
  // Models - Enemy Jelly
  ['Resources/Models/BearJelly/red jelly bear for test walking anim.fbx', 'models/enemy_jelly.fbx'],
  // Models - Core world & mechanics
  ['Resources/Models/CookieGround/cookie.fbx', 'models/cookie_tile.fbx'],
  ['Resources/Models/BackGroundObjects/Models/저울.fbx', 'models/scale.fbx'],
  ['Resources/Models/BackGroundObjects/Models/plate (1).fbx', 'models/plate.fbx'],
  ['Resources/Models/BackGroundObjects/Models/mach.fbx', 'models/machine.fbx'],
  ['Resources/Models/BackGroundObjects/Models/milk.fbx', 'models/milk.fbx'],
  ['Resources/Models/arrow (1).fbx', 'models/arrow.fbx'],
  // Models - Dessert props
  ['Resources/Models/BackGroundObjects/Models/bread.fbx', 'models/bread.fbx'],
  ['Resources/Models/BackGroundObjects/Models/candy.fbx', 'models/candy.fbx'],
  ['Resources/Models/BackGroundObjects/Models/caramel.fbx', 'models/caramel.fbx'],
  ['Resources/Models/BackGroundObjects/Models/chocoball.fbx', 'models/chocoball.fbx'],
  ['Resources/Models/BackGroundObjects/Models/cookie1.fbx', 'models/cookie1.fbx'],
  ['Resources/Models/BackGroundObjects/Models/cookie3.fbx', 'models/cookie3.fbx'],
  ['Resources/Models/BackGroundObjects/Models/cookie_round.fbx', 'models/cookie_round.fbx'],
  ['Resources/Models/BackGroundObjects/Models/donnut.fbx', 'models/donnut.fbx'],
  ['Resources/Models/BackGroundObjects/Models/dubai.fbx', 'models/dubai.fbx'],
  ['Resources/Models/BackGroundObjects/Models/maka.fbx', 'models/maka.fbx'],
  ['Resources/Models/BackGroundObjects/Models/mashmellow1.fbx', 'models/mashmellow1.fbx'],
  ['Resources/Models/BackGroundObjects/Models/mashmellow2.fbx', 'models/mashmellow2.fbx'],
  ['Resources/Models/BackGroundObjects/Models/muffin.fbx', 'models/muffin.fbx'],
  ['Resources/Models/BackGroundObjects/Models/oreo.fbx', 'models/oreo.fbx'],
  ['Resources/Models/BackGroundObjects/Models/pancake.fbx', 'models/pancake.fbx'],
  ['Resources/Models/BackGroundObjects/Models/pretzel.fbx', 'models/pretzel.fbx'],
  ['Resources/Models/BackGroundObjects/Models/pudding1.fbx', 'models/pudding1.fbx'],
  ['Resources/Models/BackGroundObjects/Models/pudding2.fbx', 'models/pudding2.fbx'],
  ['Resources/Models/BackGroundObjects/Models/stick_candy.fbx', 'models/stick_candy.fbx'],
  ['Resources/Models/BackGroundObjects/Models/suger.fbx', 'models/suger.fbx'],
  ['Resources/Models/BackGroundObjects/Models/tang.fbx', 'models/tang.fbx'],
  // Textures
  ['Resources/Models/CookieGround/Textures/c_low__AlbedoTransparency.png', 'textures/cookie_albedo.png'],
  ['Resources/Models/CookieGround/Textures/c_low__Normal.png', 'textures/cookie_normal.png'],
  ['Resources/Models/BackGroundObjects/Textures/MapObjects_UV_AlbedoTransparency.png', 'textures/map_objects_albedo.png'],
  ['Resources/Models/BackGroundObjects/Textures/MapObjects_UV_Normal.png', 'textures/map_objects_normal.png'],
  ['Resources/Models/BackGroundObjects/Textures/Scale/Scale_AlbedoTransparency.png', 'textures/scale_albedo.png'],
  ['Resources/Models/BackGroundObjects/Textures/Scale/Scale_Emission.png', 'textures/scale_emission.png'],
  ['Resources/Models/BackGroundObjects/Textures/Scale/Scale_Normal.png', 'textures/scale_normal.png'],
  ['Resources/Models/BackGroundObjects/Textures/Machine/mach_machine_AlbedoTransparency.png', 'textures/machine_albedo.png'],
  ['Resources/Models/BackGroundObjects/Textures/Machine/mach_machine_Normal.png', 'textures/machine_normal.png'],
  ['Resources/Models/BackGroundObjects/Textures/Pudding/pudding_jelly_DefaultMaterial_AlbedoTransparency.png', 'textures/pudding_albedo.png'],
  ['Resources/Models/BackGroundObjects/Textures/Pudding/pudding_jelly_DefaultMaterial_Normal.png', 'textures/pudding_normal.png'],
  ['Resources/Models/BackGroundObjects/Textures/MNMChocolate/m_chocolate_DefaultMaterial_AlbedoTransparency.png', 'textures/mnm_albedo.png'],
  ['Resources/Models/BackGroundObjects/Textures/SphereCandy/sphere_candy_DefaultMaterial_AlbedoTransparency.png', 'textures/sphere_candy_albedo.png'],
  // UI Images
  ['Resources/Assets/Jelly UI/BG/MainBG.jpg', 'ui/main_bg.jpg'],
  ['Resources/Assets/Jelly UI/BG/StartBtBG.png', 'ui/start_btn.png'],
  ['Resources/Assets/Jelly UI/BG/OptionBtBG.png', 'ui/option_btn.png'],
  ['Resources/Assets/Jelly UI/BG/ExitBtBG.png', 'ui/exit_btn.png'],
  ['Resources/Assets/Jelly UI/BG/LoadingBG.png', 'ui/loading_bg.png'],
  ['Resources/Assets/Jelly UI/Character/5.png', 'ui/char_bear.png'],
  ['Resources/Assets/Jelly UI/UI/IMG_5958.png', 'ui/prologue_1.png'],
  ['Resources/Assets/Jelly UI/UI/IMG_5961.png', 'ui/prologue_2.png'],
  ['Resources/Assets/Jelly UI/UI/IMG_5962.png', 'ui/prologue_3.png'],
  ['Resources/Sprites/HowToPlayBG.png', 'ui/howtoplay_bg.png'],
  ['Resources/Sprites/Epilogue.png', 'ui/epilogue.png'],
  ['Resources/Assets/Jelly UI/UI/Star (1).png', 'ui/star_filled.png'],
  ['Resources/Assets/Jelly UI/UI/Star (2).png', 'ui/star_empty.png'],
  ['Resources/Assets/Jelly UI/2-5.png', 'ui/panel_bg.png'],
  ['Resources/Assets/Jelly UI/2-4.png', 'ui/btn_bg.png'],
  ['Resources/Assets/Jelly UI/2-6.png', 'ui/tag_bg.png'],
  ['Resources/Sprites/2-15.png', 'ui/check_icon.png'],
  ['Resources/Sprites/minimap_btn.png', 'ui/minimap_btn.png'],
  ['Resources/Assets/Jelly UI/JellyImage_GreyScale-Photoroom.png', 'ui/jelly_grey.png'],
  // Fonts
  ['Resources/Assets/CookieRunFont_OTF/CookieRun Black.otf', 'fonts/CookieRunBlack.otf'],
  ['Resources/Assets/CookieRunFont_OTF/CookieRun Bold.otf', 'fonts/CookieRunBold.otf'],
  ['Resources/Assets/CookieRunFont_OTF/CookieRun Regular.otf', 'fonts/CookieRunRegular.otf'],
  ['Resources/Assets/MissionFont/Gumi Romance.otf', 'fonts/GumiRomance.otf'],
  // Audio
  ['Resources/Audio/BGM_1.mp3', 'audio/bgm.mp3'],
  ['Resources/Audio/젤리걷는소리1.mp3', 'audio/walk.mp3'],
  ['Footsteps - Essentials/Footsteps_Water/Footsteps_Water_Walk/Footsteps_WaterV1_Walk_02.wav', 'audio/milk_walk.wav'],
  ['Resources/Audio/점프.mp3', 'audio/jump.mp3'],
  ['Resources/Audio/색변하는소리2.._.mp3', 'audio/color_mix.mp3'],
  ['Resources/Audio/커짐.mp3', 'audio/scale_up.mp3'],
  ['Resources/Audio/부딪힘.mp3', 'audio/crash.mp3'],
  ['Resources/Audio/젤리기계소리.mp3', 'audio/machine.mp3'],
  ['Resources/Audio/미션달성.mp3', 'audio/mission_complete.mp3'],
  ['Resources/Audio/실패.mp3', 'audio/fail.mp3'],
  ['Resources/Audio/버튼소리2.mp3', 'audio/btn_1.mp3'],
  ['Resources/Audio/버튼누르는소리.mp3', 'audio/btn_click.mp3'],
  ['Resources/Audio/줌인.mp3', 'audio/zoom_in.mp3'],
  ['Resources/Audio/줌아웃.mp3', 'audio/zoom_out.mp3'],
];

let copied = 0;
for (const [srcRel, dstRel] of FILE_COPIES) {
  const src = path.join(UNITY_ASSETS, srcRel);
  const dst = path.join(WEB_PUBLIC_ASSETS, dstRel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing source Unity asset: ${src}`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  copied++;
}
console.log(`Copied ${copied} assets to public/assets/`);

// ---------------------------------------------------------------------------
// 2. Build GUID map & parse Game.unity scene transforms
// ---------------------------------------------------------------------------
const guidMap = new Map();
function walkMeta(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkMeta(full);
    } else if (entry.name.endsWith('.meta')) {
      const m = fs.readFileSync(full, 'utf8').match(/^guid: ([a-f0-9]+)/m);
      if (m) {
        guidMap.set(m[1], path.relative(UNITY_ASSETS, full.slice(0, -5)).replace(/\\/g, '/'));
      }
    }
  }
}
walkMeta(UNITY_ASSETS);

// Read default root transforms from prefabs so non-overridden scale/rotation match Unity
const prefabDefaultCache = new Map();
function getPrefabRootTransform(prefabRel) {
  if (prefabDefaultCache.has(prefabRel)) return prefabDefaultCache.get(prefabRel);
  const def = {
    pos: [0, 0, 0],
    rot: [0, 0, 0, 1],
    scale: [1, 1, 1],
    rootFileId: null,
  };
  const full = path.join(UNITY_ASSETS, prefabRel);
  if (prefabRel.endsWith('.prefab') && fs.existsSync(full)) {
    const txt = fs.readFileSync(full, 'utf8');
    const docs = txt.split(/(?=--- !u!)/);
    for (const d of docs) {
      const hm = d.match(/^--- !u!4 &(\d+)/);
      if (!hm) continue;
      if (/m_Father: \{fileID: 0\}/.test(d)) {
        const pos = d.match(/m_LocalPosition: \{x: ([^,]+), y: ([^,]+), z: ([^}]+)\}/);
        const rot = d.match(/m_LocalRotation: \{x: ([^,]+), y: ([^,]+), z: ([^,]+), w: ([^}]+)\}/);
        const sc = d.match(/m_LocalScale: \{x: ([^,]+), y: ([^,]+), z: ([^}]+)\}/);
        def.rootFileId = hm[1];
        if (pos) def.pos = [+pos[1], +pos[2], +pos[3]];
        if (rot) def.rot = [+rot[1], +rot[2], +rot[3], +rot[4]];
        if (sc) def.scale = [+sc[1], +sc[2], +sc[3]];
        break;
      }
    }
  }
  prefabDefaultCache.set(prefabRel, def);
  return def;
}

const sceneText = fs.readFileSync(path.join(UNITY_ASSETS, 'Scenes/Game.unity'), 'utf8');
const docs = sceneText.split(/(?=--- !u!)/);

const gameObjects = new Map(); // id -> { name }
const transforms = new Map();  // tid -> { go, parent, pos, rot, scale, prefabInstance, csoFileId }
const prefabInstances = new Map(); // pid -> { prefabRel, parentTid, modsByTarget, rawDoc }

for (const doc of docs) {
  const hm = doc.match(/^--- !u!(\d+) &(-?\d+)/);
  if (!hm) continue;
  const [, type, id] = hm;

  if (type === '1') {
    const nm = doc.match(/m_Name: (.*)/);
    gameObjects.set(id, { name: nm ? nm[1].trim() : '' });
  } else if (type === '4') {
    const go = doc.match(/m_GameObject: \{fileID: (-?\d+)/);
    const par = doc.match(/m_Father: \{fileID: (-?\d+)/);
    const pos = doc.match(/m_LocalPosition: \{x: ([^,]+), y: ([^,]+), z: ([^}]+)\}/);
    const rot = doc.match(/m_LocalRotation: \{x: ([^,]+), y: ([^,]+), z: ([^,]+), w: ([^}]+)\}/);
    const sc = doc.match(/m_LocalScale: \{x: ([^,]+), y: ([^,]+), z: ([^}]+)\}/);
    const pi = doc.match(/m_PrefabInstance: \{fileID: (-?\d+)/);
    const cso = doc.match(/m_CorrespondingSourceObject: \{fileID: (-?\d+), guid: ([a-f0-9]{32})/);
    transforms.set(id, {
      go: go ? go[1] : '0',
      parent: par ? par[1] : '0',
      pos: pos ? [+pos[1], +pos[2], +pos[3]] : [0, 0, 0],
      rot: rot ? [+rot[1], +rot[2], +rot[3], +rot[4]] : [0, 0, 0, 1],
      scale: sc ? [+sc[1], +sc[2], +sc[3]] : [1, 1, 1],
      prefabInstance: pi ? pi[1] : '0',
      csoFileId: cso ? cso[1] : null,
      stripped: doc.includes('stripped'),
    });
  } else if (type === '1001') {
    const src = doc.match(/m_SourcePrefab: \{fileID: \d+, guid: ([a-f0-9]{32})/);
    const par = doc.match(/m_TransformParent: \{fileID: (-?\d+)/);
    const prefabRel = src ? (guidMap.get(src[1]) || src[1]) : 'unknown';

    // Parse each modification block
    const modsByTarget = new Map();
    const modBlocks = doc.split(/\n\s*- target: /).slice(1);
    for (const blk of modBlocks) {
      const tm = blk.match(/^\{fileID: (-?\d+),/);
      const pm = blk.match(/propertyPath: ([^\r\n]+)/);
      const vm = blk.match(/value: ([^\r\n]*)/);
      const rm = blk.match(/objectReference: \{fileID: (-?\d+)/);
      if (!tm || !pm) continue;
      const tid = tm[1];
      const prop = pm[1].trim().replace(/^'|'$/g, '');
      const val = vm ? vm[1].trim() : '';
      const refId = rm ? rm[1] : '0';
      if (!modsByTarget.has(tid)) modsByTarget.set(tid, {});
      modsByTarget.get(tid)[prop] = { val, refId };
    }

    prefabInstances.set(id, {
      id,
      prefabRel,
      parentTid: par ? par[1] : '0',
      modsByTarget,
      rawDoc: doc,
    });
  }
}

// Helper to get local TRS for a PrefabInstance root
function getPrefabLocalTRS(pi) {
  const def = getPrefabRootTransform(pi.prefabRel);
  // Find which target fileId has m_LocalPosition/Rotation/Scale
  let mods = def.rootFileId ? pi.modsByTarget.get(def.rootFileId) : null;
  if (!mods) {
    for (const [, m] of pi.modsByTarget.entries()) {
      if (
        m['m_LocalPosition.x'] || m['m_LocalPosition.y'] || m['m_LocalPosition.z'] ||
        m['m_LocalRotation.x'] || m['m_LocalRotation.w'] ||
        m['m_LocalScale.x']
      ) {
        // For FBX root transform in Unity, fileID is -8679921383154817045
        if (pi.modsByTarget.has('-8679921383154817045')) {
          mods = pi.modsByTarget.get('-8679921383154817045');
          break;
        }
        mods = m;
        break;
      }
    }
  }
  mods = mods || {};
  const num = (k, fallback) => (mods[k] && mods[k].val !== '' ? parseFloat(mods[k].val) : fallback);
  return {
    pos: [num('m_LocalPosition.x', def.pos[0]), num('m_LocalPosition.y', def.pos[1]), num('m_LocalPosition.z', def.pos[2])],
    rot: [num('m_LocalRotation.x', def.rot[0]), num('m_LocalRotation.y', def.rot[1]), num('m_LocalRotation.z', def.rot[2]), num('m_LocalRotation.w', def.rot[3])],
    scale: [num('m_LocalScale.x', def.scale[0]), num('m_LocalScale.y', def.scale[1]), num('m_LocalScale.z', def.scale[2])],
  };
}

function makeMatrix(pos, rot, scale) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion(rot[0], rot[1], rot[2], rot[3]).normalize();
  m.compose(new THREE.Vector3(pos[0], pos[1], pos[2]), q, new THREE.Vector3(scale[0], scale[1], scale[2]));
  return m;
}

const worldMatrixCache = new Map();
function getTransformWorldMatrix(tid) {
  if (!tid || tid === '0') return new THREE.Matrix4();
  if (worldMatrixCache.has(tid)) return worldMatrixCache.get(tid).clone();

  const t = transforms.get(tid);
  if (!t) return new THREE.Matrix4();

  let localMat;
  let parentTid = t.parent;
  if (t.stripped && t.prefabInstance !== '0' && prefabInstances.has(t.prefabInstance)) {
    const pi = prefabInstances.get(t.prefabInstance);
    const trs = getPrefabLocalTRS(pi);
    localMat = makeMatrix(trs.pos, trs.rot, trs.scale);
    parentTid = pi.parentTid;
  } else {
    localMat = makeMatrix(t.pos, t.rot, t.scale);
  }

  const parentMat = getTransformWorldMatrix(parentTid);
  const worldMat = parentMat.multiply(localMat);
  worldMatrixCache.set(tid, worldMat.clone());
  return worldMat;
}

function getPrefabWorldTRS(pi) {
  const trs = getPrefabLocalTRS(pi);
  const localMat = makeMatrix(trs.pos, trs.rot, trs.scale);
  const parentMat = getTransformWorldMatrix(pi.parentTid);
  const worldMat = parentMat.multiply(localMat);
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  worldMat.decompose(p, q, s);
  return {
    pos: [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)],
    rot: [+q.x.toFixed(5), +q.y.toFixed(5), +q.z.toFixed(5), +q.w.toFixed(5)],
    scale: [+s.x.toFixed(4), +s.y.toFixed(4), +s.z.toFixed(4)],
  };
}

function getTransformWorldTRS(tid) {
  const worldMat = getTransformWorldMatrix(tid);
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  worldMat.decompose(p, q, s);
  return {
    pos: [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)],
    rot: [+q.x.toFixed(5), +q.y.toFixed(5), +q.z.toFixed(5), +q.w.toFixed(5)],
    scale: [+s.x.toFixed(4), +s.y.toFixed(4), +s.z.toFixed(4)],
  };
}

// ---------------------------------------------------------------------------
// 3. Extract level entities into structured JSON
// ---------------------------------------------------------------------------
const levelData = {
  plate: null,
  addedCookies: [],
  playerSpawn: null,
  scalePlatform: null,
  chocolateZones: [],
  milkPuddles: [],
  machines: [],
  props: [],
  jellies: [],
};

// Added cookie_high.* tiles & Chocolate zones
for (const [tid, t] of transforms.entries()) {
  if (t.stripped) continue;
  const go = gameObjects.get(t.go);
  const name = go ? go.name : '';
  if (name.startsWith('cookie_high')) {
    levelData.addedCookies.push({ name, ...getTransformWorldTRS(tid) });
  } else if (name === 'ChocolateWater' || name === 'ChocolateFluid') {
    levelData.chocolateZones.push({ name, ...getTransformWorldTRS(tid) });
  }
}

// Prefab instances
const PROP_MAP = {
  'bread.prefab': 'bread',
  'candy.prefab': 'candy',
  'caramel.prefab': 'caramel',
  'chocoball.prefab': 'chocoball',
  'cookie1.prefab': 'cookie1',
  'cookie3.prefab': 'cookie3',
  'cookie_round.prefab': 'cookie_round',
  'donnut.prefab': 'donnut',
  'dubai.prefab': 'dubai',
  'maka.prefab': 'maka',
  'mashmellow1.prefab': 'mashmellow1',
  'mashmellow2.prefab': 'mashmellow2',
  'muffin.prefab': 'muffin',
  'oreo.prefab': 'oreo',
  'pancake.prefab': 'pancake',
  'pretzel.prefab': 'pretzel',
  'pudding1.prefab': 'pudding1',
  'pudding2.prefab': 'pudding2',
  'stick_candy.prefab': 'stick_candy',
  'suger.prefab': 'suger',
  'tang.prefab': 'tang',
  'jelly pudding jiggling animation.prefab': 'pudding1',
  'sphere candy rolling animation.prefab': 'candy',
  'm chocolate.prefab': 'chocoball',
};

for (const pi of prefabInstances.values()) {
  const rel = pi.prefabRel;
  const trs = getPrefabWorldTRS(pi);

  if (rel === 'Resources/Models/BackGroundObjects/Models/plate (1).fbx') {
    levelData.plate = trs;
  } else if (rel === 'heart bear animation Walk_Unity.prefab') {
    levelData.playerSpawn = trs;
  } else if (rel === 'Resources/Models/BackGroundObjects/Models/저울.fbx') {
    levelData.scalePlatform = trs;
  } else if (rel === 'Prefabs/BackGroundObjects/milk.prefab') {
    levelData.milkPuddles.push(trs);
  } else if (rel.startsWith('Prefabs/BackGroundObjects/machine_')) {
    const colorMatch = rel.match(/machine_(\w+)\.prefab$/);
    const colorMap = { red: 'Red', green: 'Green', blue: 'Blue', white: 'White' };
    levelData.machines.push({
      color: colorMap[colorMatch?.[1]] || 'Red',
      ...trs,
    });
  } else if (rel.startsWith('Prefabs/EnemyJellies/')) {
    const m = rel.match(/EnemyJellies\/([^/]+)\/Jelly_([A-Za-z]+?)(?:_NonAI)?\.prefab$/);
    if (m) {
      const folder = m[1].toLowerCase();
      const color = m[2];
      const aiType = folder === 'patrolai' ? 'patrol' : folder === 'wanderingai' ? 'wandering' : 'nonai';
      const waypoints = [];
      if (aiType === 'patrol') {
        for (const [, mods] of pi.modsByTarget.entries()) {
          for (let i = 0; i < 10; i++) {
            const key = `waypoints.Array.data[${i}]`;
            if (mods[key] && mods[key].refId && mods[key].refId !== '0') {
              const wpTrs = getTransformWorldTRS(mods[key].refId);
              waypoints.push(wpTrs.pos);
            }
          }
        }
      }
      levelData.jellies.push({
        color,
        aiType,
        ...trs,
        ...(waypoints.length ? { waypoints } : {}),
      });
    }
  } else if (rel.startsWith('Prefabs/BackGroundObjects/')) {
    const file = path.basename(rel);
    const kind = PROP_MAP[file];
    if (kind) {
      levelData.props.push({ kind, ...trs });
    }
  }
}

fs.mkdirSync(path.dirname(OUT_LEVEL_JSON), { recursive: true });
fs.writeFileSync(OUT_LEVEL_JSON, JSON.stringify(levelData, null, 2));

console.log('Extracted levelData.json:');
console.log('  plate:', levelData.plate);
console.log('  playerSpawn:', levelData.playerSpawn);
console.log('  scalePlatform:', levelData.scalePlatform);
console.log('  addedCookies:', levelData.addedCookies.length);
console.log('  chocolateZones:', levelData.chocolateZones);
console.log('  milkPuddles:', levelData.milkPuddles.length);
console.log('  machines:', levelData.machines.length);
console.log('  props:', levelData.props.length);
console.log('  jellies:', levelData.jellies.length);
