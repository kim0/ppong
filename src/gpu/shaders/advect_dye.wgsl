@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> velIn: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read> dyeIn: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> dyeOut: array<vec4<f32>>;

fn sampleDyeBilinear(pos: vec2<f32>) -> vec4<f32> {
  let maxCoord = vec2<f32>(f32(u.gridSize.x - 1u), f32(u.gridSize.y - 1u));
  let p = clamp(pos, vec2<f32>(0.0), maxCoord);
  let p0 = vec2<i32>(floor(p));
  let frac = p - vec2<f32>(p0);

  let d00 = dyeIn[gridIdx(p0.x, p0.y, u.gridSize)];
  let d10 = dyeIn[gridIdx(p0.x + 1, p0.y, u.gridSize)];
  let d01 = dyeIn[gridIdx(p0.x, p0.y + 1, u.gridSize)];
  let d11 = dyeIn[gridIdx(p0.x + 1, p0.y + 1, u.gridSize)];

  return mix(mix(d00, d10, frac.x), mix(d01, d11, frac.x), frac.y);
}

fn vacuumDyeDrain(uv: vec2<f32>, paddlePos: vec2<f32>, suction: f32, facingDir: f32) -> f32 {
  if (suction <= 0.01) {
    return 0.0;
  }
  let nozzlePos = vec2<f32>(paddlePos.x + facingDir * (u.paddleHalfSize.x + 0.012), paddlePos.y);
  let d = vec2<f32>((uv.x - nozzlePos.x) * u.aspect, uv.y - nozzlePos.y);
  let mask = exp(-dot(d, d) / (2.0 * 0.036 * 0.036));
  return min(0.28, suction * mask * 0.28);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.gridSize.x || gid.y >= u.gridSize.y) {
    return;
  }

  let idx = gid.y * u.gridSize.x + gid.x;
  let v = velIn[idx];
  let coord = vec2<f32>(gid.xy);
  let velCells = vec2<f32>(v.x * f32(u.gridSize.x) * 0.42, v.y * f32(u.gridSize.y) * 0.42);
  let prev = coord - u.dt * velCells;

  var d = sampleDyeBilinear(prev) * u.dyeDissipation;
  if (u.sandboxMode == 0u) {
    let uv = (coord + vec2<f32>(0.5, 0.5)) * u.invGridSize;
    let drain =
      vacuumDyeDrain(uv, u.p1Pos, u.p1Action.y, 1.0) +
      vacuumDyeDrain(uv, u.p2Pos, u.p2Action.y, -1.0);
    d *= (1.0 - min(0.45, drain));
  }
  if (gid.x == 0u || gid.x == u.gridSize.x - 1u) {
    d *= 0.96;
  }
  let safe = select(vec4<f32>(0.0), d, d == d);
  dyeOut[idx] = clamp(safe, vec4<f32>(0.0), vec4<f32>(6.0));
}
