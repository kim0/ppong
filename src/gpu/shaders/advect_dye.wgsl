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

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.gridSize.x || gid.y >= u.gridSize.y) {
    return;
  }

  let idx = gid.y * u.gridSize.x + gid.x;
  let v = velIn[idx];
  let coord = vec2<f32>(gid.xy);
  let velCells = vec2<f32>(v.x * f32(u.gridSize.x) * 0.25, v.y * f32(u.gridSize.y) * 0.25);
  let prev = coord - u.dt * velCells;

  var d = sampleDyeBilinear(prev) * u.dyeDissipation;
  if (gid.x == 0u || gid.x == u.gridSize.x - 1u) {
    d *= 0.96;
  }
  let safe = select(vec4<f32>(0.0), d, d == d);
  dyeOut[idx] = clamp(safe, vec4<f32>(0.0), vec4<f32>(6.0));
}
