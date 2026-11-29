@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> velIn: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read_write> probes: array<f32>;

fn sampleGaussian3x3(uv: vec2<f32>) -> vec2<f32> {
  let cx = i32(clamp(uv.x, 0.0, 0.999) * f32(u.gridSize.x));
  let cy = i32(clamp(uv.y, 0.0, 0.999) * f32(u.gridSize.y));

  var sum = vec2<f32>(0.0);
  var wSum = 0.0;
  for (var dy = -1; dy <= 1; dy = dy + 1) {
    let wy = select(0.25, 0.5, dy == 0);
    for (var dx = -1; dx <= 1; dx = dx + 1) {
      let wx = select(0.25, 0.5, dx == 0);
      let w = wx * wy;
      sum += velIn[gridIdx(cx + dx, cy + dy, u.gridSize)] * w;
      wSum += w;
    }
  }
  return sum / max(wSum, 1e-5);
}

@compute @workgroup_size(1, 1, 1)
fn main() {
  let ballV = sampleGaussian3x3(u.ballPos);
  let dir = select(
    vec2<f32>(1.0, 0.0),
    u.ballVel / max(length(u.ballVel), 1e-4),
    length(u.ballVel) > 1e-3,
  );

  let p1 = clamp(u.ballPos + dir * 0.10, vec2<f32>(0.02), vec2<f32>(0.98));
  let p2 = clamp(u.ballPos + dir * 0.22, vec2<f32>(0.02), vec2<f32>(0.98));
  let p3 = clamp(vec2<f32>(u.p2Pos.x - 0.08, u.ballPos.y), vec2<f32>(0.02), vec2<f32>(0.98));

  let v1 = sampleGaussian3x3(p1);
  let v2 = sampleGaussian3x3(p2);
  let v3 = sampleGaussian3x3(p3);

  // Coarse 8x4 energy & NaN probe across arena
  var energySum = 0.0;
  var maxSpd = 0.0;
  var nanFlag = 0.0;
  for (var gy = 0; gy < 4; gy = gy + 1) {
    let uy = (f32(gy) + 0.5) / 4.0;
    for (var gx = 0; gx < 8; gx = gx + 1) {
      let ux = (f32(gx) + 0.5) / 8.0;
      let ix = i32(ux * f32(u.gridSize.x));
      let iy = i32(uy * f32(u.gridSize.y));
      let v = velIn[gridIdx(ix, iy, u.gridSize)];
      if (v.x != v.x || v.y != v.y) {
        nanFlag = 1.0;
      } else {
        let spd = length(v);
        energySum += spd;
        maxSpd = max(maxSpd, spd);
      }
    }
  }

  probes[0] = ballV.x;
  probes[1] = ballV.y;
  probes[2] = v1.x;
  probes[3] = v1.y;
  probes[4] = v2.x;
  probes[5] = v2.y;
  probes[6] = v3.x;
  probes[7] = v3.y;
  probes[8] = energySum / 32.0;
  probes[9] = maxSpd;
  probes[10] = nanFlag;
  probes[11] = 0.0;
  probes[12] = 0.0;
  probes[13] = 0.0;
  probes[14] = 0.0;
  probes[15] = 0.0;
}
