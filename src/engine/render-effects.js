// GFX-ASTRA-EFFECTS-01. Session-only renderer contract. Each integer is
// 0 (off), 1 or 2. Omitted grain/vignette inherit the original grade.
// No writes to CONFIG, player settings or storage. The caller owns persistence.
// Game.setRenderEffects({ssr:1,taa:0}) patches the selected preset.
// Pass null to restore it. Query: ?renderFX=high&fx.ssr=0&fx.dof=2
// Room effects fall back to the native scene where no deck field exists.
// The lens is opt-in outside combat. Motion blur tracks the camera only.
export function renderRequest(config, search = globalThis.location?.search) {
  const query = new URLSearchParams(search);
  const request = { preset: query.get('renderFX') ?? config.default };
  for (const key of Object.keys(config.levels)) {
    const text = query.get('fx.' + key);
    if (/^[012]$/.test(text)) request[key] = Number(text);
  }
  return request;
}

export function renderCapabilities(renderer) {
  const caps = renderer.capabilities;
  const webgl2 = !!caps?.isWebGL2 && caps.precision === 'highp';
  const hdr = webgl2 && !!renderer.extensions?.has('EXT_color_buffer_float');
  return { webgl2, hdr, anisotropy: caps?.getMaxAnisotropy?.() || 0 };
}

export function resolveEffects(config, request, caps) {
  const preset = Object.hasOwn(config.presets, request.preset) ? request.preset : 'baseline';
  const levels = {}, values = {}, fallback = {};
  for (const [key, options] of Object.entries(config.levels)) {
    const grade = key === 'grain' || key === 'vignette';
    const defaultLevel = config.presets[preset][key] ?? (grade ? 2 : 0);
    const level = [0,1,2].includes(request[key]) ? request[key] : defaultLevel;
    const missing = grade ? null : key === 'anisotropy' ? (caps.anisotropy < 2 && 'anisotropic-filtering')
      : ['pom','pcss','surfaceDetail'].includes(key) ? (!caps.webgl2 && 'webgl2-highp') : (!caps.hdr && 'webgl2-hdr');
    if (level && missing) fallback[key] = missing;
    levels[key] = missing ? 0 : level;
    values[key] = options[levels[key] - 1] ?? 0;
  }
  if (values.anisotropy > caps.anisotropy) {
    values.anisotropy = caps.anisotropy;
    fallback.anisotropy = 'device-limit';
  }
  if (values.roughSSR && !values.ssr) {
    levels.roughSSR = values.roughSSR = 0;
    fallback.roughSSR = 'ssr-disabled';
  }
  return { preset, levels, values, fallback };
}
