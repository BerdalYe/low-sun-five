// Every GLSL program of the game, as the game assembles it: [name, vertex, fragment].
// Used by the WebGPU shader build (tools/wgsl.mjs) and by the WebGPU start (gpu.js checks every program has its WGSL).
// Keep in step with the `new Program(...)` calls: tools/wgsl.mjs counts them.
const src = new URL('./', import.meta.url).href;
const m = async (f) => import(src + f + '.js');
export async function programs() {
  const w = await m('sh_world'), o = await m('sh_objects'), c = await m('sh_car'), p = await m('sh_post');
  const gp = await m('sh_gpart');
  const ca = await m('sh_casse'), fx = await m('sh_fx'), cm = await m('sh_carmesh'), pd = (await m('pietons3d')).SHADERS_3D;
  return [
    ['road', w.STRIP_VS, w.ROAD_FS], ['beach', w.STRIP_VS, w.RIGHT_FS], ['city', w.STRIP_VS, w.LEFT_FS],
    ['sea', w.OCEAN_VS, w.OCEAN_FS], ['sky', w.SKY_VS, w.SKY_FS],
    ['boxes', o.BOX_VS, o.BOX_FS], ['palms', o.PALM_VS, o.PALM_FS], ['people', o.PEOPLE_VS, o.PEOPLE_FS],
    ['cards', o.CARD_VS, o.CARD_FS], ['gulls', o.BIRD_VS, o.BIRD_FS],
    ['car', c.CAR_VS, c.CAR_FS],
    ['bloomDown', p.FS_VS, p.DOWN_FS], ['bloomUp', p.FS_VS, p.UP_FS], ['composite', p.FS_VS, p.COMPOSITE_FS], ['final', p.FS_VS, p.FINAL_FS], ['taa', p.FS_VS, p.TAA_FS], ['ssr', p.FS_VS, p.SSR_FS], ['ao', p.FS_VS, p.AO_FS], ['lensDrops', p.LENSDROP_VS, p.LENSDROP_FS], ['nightLights', p.FS_VS, p.NIGHT_FS], ['nightLightsAdd', p.FS_VS, p.NL_ADD_FS],
    ['gpuParticlesVel', gp.GP_FS_VS, gp.GP_VEL_FS], ['gpuParticlesPos', gp.GP_FS_VS, gp.GP_POS_FS], ['gpuParticlesSpawn', gp.GP_SPAWN_VS, gp.GP_SPAWN_FS], ['gpuParticlesDraw', gp.GP_DRAW_VS, gp.GP_DRAW_FS], ['gpuParticlesShards', gp.GP_SHARD_VS, gp.GP_SHARD_FS],
    ['gpuParticlesDust', gp.GP_DUST_VS, gp.GP_DUST_FS], ['gpuParticlesShift', gp.GP_FS_VS, gp.GP_SHIFT_FS], ['gpuParticlesCopy', gp.GP_FS_VS, gp.GP_COPY_FS],
    ['pieces', ca.MORCEAU_VS, ca.MORCEAU_FS], ['grains', ca.GRAIN_VS, ca.GRAIN_FS], ['ruts', ca.ORNIERE_VS, ca.ORNIERE_FS], ['palmShadows', ca.OMBRE_VS, ca.OMBRE_FS],
    ['crashFx', fx.FX_VS, fx.FX_FS], ['skids', fx.SKID_VS, fx.SKID_FS], ['debris', fx.DEB_VS, fx.DEB_FS],
    ['carMesh', cm.CARMESH_VS, cm.CARMESH_FS], ['carMeshDepth', cm.CARMESH_VS, cm.CARMESH_DEPTH_FS],
    ['peds3d', pd.VS, pd.FS], ['ragdollShadows', pd.OMBRE_VS, pd.OMBRE_FS],
  ];
}
