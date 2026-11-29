@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> velIn: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read_write> curlOut: array<f32>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.gridSize.x || gid.y >= u.gridSize.y) {
    return;
  }

  let x = i32(gid.x);
  let y = i32(gid.y);
  let vL = velIn[gridIdx(x - 1, y, u.gridSize)];
  let vR = velIn[gridIdx(x + 1, y, u.gridSize)];
  let vB = velIn[gridIdx(x, y - 1, u.gridSize)];
  let vT = velIn[gridIdx(x, y + 1, u.gridSize)];

  let curl = 0.5 * ((vR.y - vL.y) - (vT.x - vB.x));
  curlOut[gid.y * u.gridSize.x + gid.x] = curl;
}
