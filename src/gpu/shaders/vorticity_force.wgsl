@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> velIn: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read> curlIn: array<f32>;
@group(0) @binding(3) var<storage, read_write> velOut: array<vec2<f32>>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.gridSize.x || gid.y >= u.gridSize.y) {
    return;
  }

  let x = i32(gid.x);
  let y = i32(gid.y);
  let idx = gid.y * u.gridSize.x + gid.x;

  let cL = abs(curlIn[gridIdx(x - 1, y, u.gridSize)]);
  let cR = abs(curlIn[gridIdx(x + 1, y, u.gridSize)]);
  let cB = abs(curlIn[gridIdx(x, y - 1, u.gridSize)]);
  let cT = abs(curlIn[gridIdx(x, y + 1, u.gridSize)]);
  let cC = curlIn[idx];

  var grad = vec2<f32>(cR - cL, cT - cB);
  let len = length(grad) + 1e-5;
  grad = grad / len;

  // N x curl in 2D = (grad.y * curl, -grad.x * curl)
  let force = vec2<f32>(grad.y * cC, -grad.x * cC) * u.vorticityStrength * u.turbulenceScale;
  velOut[idx] = sanitizeVec2(velIn[idx] + force * u.dt * 0.25, 18.0);
}
