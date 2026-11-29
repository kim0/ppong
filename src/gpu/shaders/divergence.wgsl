@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> velIn: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read_write> divOut: array<f32>;
@group(0) @binding(3) var<storage, read_write> pressureWarm: array<f32>;

fn nozzleSinkTerm(uv: vec2<f32>, paddlePos: vec2<f32>, suction: f32, facingDir: f32) -> f32 {
  if (suction <= 0.01) {
    return 0.0;
  }
  let nozzlePos = vec2<f32>(paddlePos.x + facingDir * (u.paddleHalfSize.x + 0.012), paddlePos.y);
  let d = vec2<f32>((uv.x - nozzlePos.x) * u.aspect, uv.y - nozzlePos.y);
  let r2 = dot(d, d);
  // Localized mass sink at the vacuum aperture: positive RHS in nabla^2 p = div + S
  // creates a true low-pressure well (p < 0) that pulls surrounding fluid inward via -grad(p).
  let mask = exp(-r2 / (2.0 * 0.052 * 0.052));
  let resScale = clamp(180.0 / max(48.0, f32(u.gridSize.y)), 0.5, 3.0);
  return 2.6 * resScale * suction * mask;
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.gridSize.x || gid.y >= u.gridSize.y) {
    return;
  }

  let x = i32(gid.x);
  let y = i32(gid.y);
  let idx = gid.y * u.gridSize.x + gid.x;

  let vL = velIn[gridIdx(x - 1, y, u.gridSize)];
  let vR = velIn[gridIdx(x + 1, y, u.gridSize)];
  let vB = velIn[gridIdx(x, y - 1, u.gridSize)];
  let vT = velIn[gridIdx(x, y + 1, u.gridSize)];

  var div = 0.5 * ((vR.x - vL.x) + (vT.y - vB.y));

  if (u.sandboxMode == 0u) {
    let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5, 0.5)) * u.invGridSize;
    div += nozzleSinkTerm(uv, u.p1Pos, u.p1Action.y, 1.0);
    div += nozzleSinkTerm(uv, u.p2Pos, u.p2Action.y, -1.0);
  }

  divOut[idx] = div;
  // Warm-start pressure field from previous frame
  pressureWarm[idx] = pressureWarm[idx] * 0.8;
}
