struct SimUniforms {
  gridSize: vec2<u32>,
  invGridSize: vec2<f32>,
  dt: f32,
  time: f32,
  velDissipation: f32,
  dyeDissipation: f32,
  vorticityStrength: f32,
  turbulenceScale: f32,
  aspect: f32,
  level: f32,
  p1Pos: vec2<f32>,
  p2Pos: vec2<f32>,
  paddleHalfSize: vec2<f32>,
  ballPos: vec2<f32>,
  ballVel: vec2<f32>,
  ballRadius: f32,
  shockwaveAgeP1: f32,
  p1Action: vec4<f32>,
  p2Action: vec4<f32>,
  pointerPos: vec2<f32>,
  pointerDelta: vec2<f32>,
  shockwaveAgeP2: f32,
  goalFlash: f32,
  sandboxMode: u32,
  paletteId: u32,
  pointerMode: u32,
  emitterCount: u32,
  shakeOffset: vec2<f32>,
};

struct Emitter {
  pos: vec2<f32>,
  dir: vec2<f32>,
  mode: u32,
  strength: f32,
  hueOffset: f32,
  isActive: u32,
};

struct Splat {
  pos: vec2<f32>,
  vel: vec2<f32>,
  color: vec3<f32>,
  radius: f32,
};

struct Particle {
  pos: vec2<f32>,
  vel: vec2<f32>,
  color: vec3<f32>,
  life: f32,
};

fn gridIdx(x: i32, y: i32, size: vec2<u32>) -> u32 {
  let cx = clamp(x, 0, i32(size.x) - 1);
  let cy = clamp(y, 0, i32(size.y) - 1);
  return u32(cy) * size.x + u32(cx);
}

fn sanitizeVec2(v: vec2<f32>, maxMag: f32) -> vec2<f32> {
  let okX = (v.x == v.x) && (abs(v.x) < 1e5);
  let okY = (v.y == v.y) && (abs(v.y) < 1e5);
  let safe = vec2<f32>(select(0.0, v.x, okX), select(0.0, v.y, okY));
  let len = length(safe);
  if (len > maxMag && len > 1e-6) {
    return safe * (maxMag / len);
  }
  return safe;
}

fn paletteColor(t: f32, paletteId: u32) -> vec3<f32> {
  let tau = 6.2831853;
  if (paletteId == 1u) {
    // Thermal: deep amber, vermilion, gold, magenta-white
    let a = vec3<f32>(0.55, 0.28, 0.16);
    let b = vec3<f32>(0.45, 0.38, 0.25);
    let c = vec3<f32>(1.0, 0.9, 0.7);
    let d = vec3<f32>(0.0, 0.15, 0.42);
    return max(vec3<f32>(0.0), a + b * cos(tau * (c * t + d)));
  }
  if (paletteId == 2u) {
    // Electric: cobalt, cyan, ultraviolet, ice blue
    let a = vec3<f32>(0.24, 0.48, 0.65);
    let b = vec3<f32>(0.34, 0.45, 0.35);
    let c = vec3<f32>(1.0, 1.0, 0.8);
    let d = vec3<f32>(0.58, 0.22, 0.05);
    return max(vec3<f32>(0.0), a + b * cos(tau * (c * t + d)));
  }
  if (paletteId == 3u) {
    // Acid: emerald, lime, turquoise, chartreuse
    let a = vec3<f32>(0.26, 0.58, 0.32);
    let b = vec3<f32>(0.36, 0.40, 0.42);
    let c = vec3<f32>(1.0, 0.8, 1.0);
    let d = vec3<f32>(0.32, 0.05, 0.52);
    return max(vec3<f32>(0.0), a + b * cos(tau * (c * t + d)));
  }
  // Classic Plasma: silky spectral rainbow cosine palette
  return 0.5 + 0.5 * cos(tau * (t + vec3<f32>(0.0, 0.33, 0.67)));
}

fn pcgHash(input: u32) -> u32 {
  let state = input * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn rand01(seed: u32) -> f32 {
  return f32(pcgHash(seed)) / 4294967295.0;
}

fn sdRoundedBox(p: vec2<f32>, b: vec2<f32>, r: f32) -> f32 {
  let q = abs(p) - b + vec2<f32>(r, r);
  return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
