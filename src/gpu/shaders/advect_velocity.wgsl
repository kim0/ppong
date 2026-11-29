@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> velIn: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read_write> velOut: array<vec2<f32>>;

fn sampleVelBilinear(pos: vec2<f32>) -> vec2<f32> {
  let maxCoord = vec2<f32>(f32(u.gridSize.x - 1u), f32(u.gridSize.y - 1u));
  let p = clamp(pos, vec2<f32>(0.0), maxCoord);
  let p0 = vec2<i32>(floor(p));
  let frac = p - vec2<f32>(p0);

  let v00 = velIn[gridIdx(p0.x, p0.y, u.gridSize)];
  let v10 = velIn[gridIdx(p0.x + 1, p0.y, u.gridSize)];
  let v01 = velIn[gridIdx(p0.x, p0.y + 1, u.gridSize)];
  let v11 = velIn[gridIdx(p0.x + 1, p0.y + 1, u.gridSize)];

  return mix(mix(v00, v10, frac.x), mix(v01, v11, frac.x), frac.y);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.gridSize.x || gid.y >= u.gridSize.y) {
    return;
  }

  let idx = gid.y * u.gridSize.x + gid.x;
  let v = velIn[idx];
  let coord = vec2<f32>(gid.xy);
  // Convert normalized arena velocity to grid-cell units
  let velCells = vec2<f32>(v.x * f32(u.gridSize.x) * 0.25, v.y * f32(u.gridSize.y) * 0.25);
  let prev = coord - u.dt * velCells;
  let advected = sampleVelBilinear(prev) * u.velDissipation;

  velOut[idx] = sanitizeVec2(advected, 18.0);
}
