@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> velIn: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read> pressureIn: array<f32>;
@group(0) @binding(3) var<storage, read_write> velOut: array<vec2<f32>>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.gridSize.x || gid.y >= u.gridSize.y) {
    return;
  }

  let x = i32(gid.x);
  let y = i32(gid.y);
  let idx = gid.y * u.gridSize.x + gid.x;

  let pL = pressureIn[gridIdx(x - 1, y, u.gridSize)];
  let pR = pressureIn[gridIdx(x + 1, y, u.gridSize)];
  let pB = pressureIn[gridIdx(x, y - 1, u.gridSize)];
  let pT = pressureIn[gridIdx(x, y + 1, u.gridSize)];

  var v = velIn[idx] - 0.5 * vec2<f32>(pR - pL, pT - pB);

  // Solid reflective top/bottom walls
  if (gid.y == 0u || gid.y == u.gridSize.y - 1u) {
    v.y = 0.0;
  }

  // Open/absorbing left/right goal edges (gentle outflow damping)
  if (gid.x <= 1u || gid.x >= u.gridSize.x - 2u) {
    v *= 0.85;
  }

  // Paddle interior deflection (only in game mode; allow inflow while sucking)
  if (u.sandboxMode == 0u) {
    let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5, 0.5)) * u.invGridSize;
    let d1 = abs(uv - u.p1Pos);
    if (d1.x < u.paddleHalfSize.x && d1.y < u.paddleHalfSize.y && u.p1Action.y <= 0.05) {
      v.x = max(0.0, v.x);
    }
    let d2 = abs(uv - u.p2Pos);
    if (d2.x < u.paddleHalfSize.x && d2.y < u.paddleHalfSize.y && u.p2Action.y <= 0.05) {
      v.x = min(0.0, v.x);
    }
  }

  velOut[idx] = sanitizeVec2(v, 18.0);
}
