@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> dyeIn: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> velIn: array<vec2<f32>>;

struct VertexOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VertexOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let p = positions[vid];
  var out: VertexOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  // Flip Y so uv=(0,0) is top-left matching DOM/game coordinates
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn catmullRomWeight(t: f32) -> vec4<f32> {
  let t2 = t * t;
  let t3 = t2 * t;
  return vec4<f32>(
    -0.5 * t + t2 - 0.5 * t3,
    1.0 - 2.5 * t2 + 1.5 * t3,
    0.5 * t + 2.0 * t2 - 1.5 * t3,
    -0.5 * t2 + 0.5 * t3,
  );
}

fn sampleDyeBicubic(uv: vec2<f32>) -> vec4<f32> {
  let grid = vec2<f32>(f32(u.gridSize.x), f32(u.gridSize.y));
  let coord = uv * grid - vec2<f32>(0.5);
  let base = vec2<i32>(floor(coord));
  let f = coord - vec2<f32>(base);

  let wx = catmullRomWeight(f.x);
  let wy = catmullRomWeight(f.y);

  var acc = vec4<f32>(0.0);
  for (var j = -1; j <= 2; j = j + 1) {
    let wj = wy[j + 1];
    var row = vec4<f32>(0.0);
    for (var i = -1; i <= 2; i = i + 1) {
      let wi = wx[i + 1];
      row += dyeIn[gridIdx(base.x + i, base.y + j, u.gridSize)] * wi;
    }
    acc += row * wj;
  }
  return max(acc, vec4<f32>(0.0));
}

fn sampleVelFast(uv: vec2<f32>) -> vec2<f32> {
  let x = i32(clamp(uv.x, 0.0, 0.999) * f32(u.gridSize.x));
  let y = i32(clamp(uv.y, 0.0, 0.999) * f32(u.gridSize.y));
  return velIn[gridIdx(x, y, u.gridSize)];
}

fn renderPaddleOverlay(
  uv: vec2<f32>,
  pos: vec2<f32>,
  action: vec4<f32>,
  shockAge: f32,
  facingDir: f32,
  hueOffset: f32,
) -> vec3<f32> {
  var col = vec3<f32>(0.0);
  let pAspect = vec2<f32>((uv.x - pos.x) * u.aspect, uv.y - pos.y);
  let halfSize = vec2<f32>(u.paddleHalfSize.x * u.aspect, u.paddleHalfSize.y);
  let d = sdRoundedBox(pAspect, halfSize, halfSize.x * 0.85);

  // Crisp glowing white capsule paddle
  let core = 1.0 - smoothstep(-0.002, 0.0025, d);
  let halo = exp(-max(d, 0.0) * 58.0) * 0.42;
  col += vec3<f32>(1.0) * (core + halo);

  // Directional jet nozzle flare
  if (action.x > 0.02) {
    let nozzleP = vec2<f32>(pAspect.x - facingDir * (halfSize.x + 0.012), pAspect.y);
    let along = nozzleP.x * facingDir;
    if (along > -0.015 && along < 0.09) {
      let cone = exp(-(nozzleP.y * nozzleP.y) / (2.0 * (0.016 + max(along, 0.0) * 0.45) * (0.016 + max(along, 0.0) * 0.45)));
      let fade = exp(-max(along, 0.0) * 28.0);
      let jetCol = mix(paletteColor(u.time * 0.14 + hueOffset, u.paletteId), vec3<f32>(1.0), 0.55);
      col += jetCol * cone * fade * action.x * 0.95;
    }
  }

  // Inward contracting suction rings + charge arc
  if (action.y > 0.02 || action.w > 0.02) {
    let nozzleCenter = vec2<f32>(pAspect.x - facingDir * halfSize.x, pAspect.y);
    let r = length(nozzleCenter);
    let phase = fract(r * 16.0 + u.time * 3.2);
    let ring = (1.0 - smoothstep(0.0, 0.08, abs(phase - 0.5))) * (1.0 - smoothstep(0.02, 0.24, r));
    let sucCol = mix(paletteColor(u.time * 0.18 + hueOffset + 0.35, u.paletteId), vec3<f32>(1.0), 0.35);
    col += sucCol * ring * action.y * 0.55;

    // Subtle charge arc around paddle
    if (action.w > 0.02) {
      let arcR = 0.095;
      let arcBand = 1.0 - smoothstep(0.001, 0.0055, abs(r - arcR));
      let angle = atan2(nozzleCenter.y, nozzleCenter.x * facingDir); // -pi..pi
      let normAng = (angle + 3.14159) / 6.28318;
      let arcMask = select(0.0, 1.0, abs(angle) <= action.w * 2.15);
      col += mix(vec3<f32>(0.7, 0.9, 1.0), vec3<f32>(1.0, 0.95, 0.8), action.w) * arcBand * arcMask * (0.5 + 0.5 * normAng);
    }
  }

  // Expanding shockwave ring
  if (shockAge >= 0.0 && shockAge < 0.32) {
    let t = shockAge / 0.32;
    let nozzleCenter = vec2<f32>(pAspect.x - facingDir * halfSize.x, pAspect.y);
    let r = length(nozzleCenter);
    let ringR = 0.03 + t * 0.34;
    let width = 0.014 * (1.0 - t * 0.6);
    let wave = exp(-((r - ringR) * (r - ringR)) / (2.0 * width * width));
    let alpha = (1.0 - t) * (1.0 - t);
    let waveCol = mix(paletteColor(u.time * 0.25 + hueOffset, u.paletteId), vec3<f32>(1.0), 0.65);
    col += waveCol * wave * alpha * 1.4;
  }

  return col;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let uv = clamp(in.uv + u.shakeOffset, vec2<f32>(0.0), vec2<f32>(1.0));

  // 1. Silky Catmull-Rom bicubic plasma dye sampling
  let dye = sampleDyeBicubic(uv);
  let vel = sampleVelFast(uv);
  let speed = length(vel);
  let density = max(max(dye.r, dye.g), dye.b);

  var color = vec3<f32>(0.0);
  if (density >= 0.002) {
    let shimmer = 1.0 + clamp(speed * 0.25, 0.0, 0.45);
    var c = dye.rgb * shimmer;

    // Soft Reinhard-like highlight rolloff + white-hot collision core
    let luma = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
    c = c / (vec3<f32>(1.0) + 0.32 * c);
    if (luma > 1.15) {
      let hot = clamp((luma - 1.15) * 0.55, 0.0, 0.85);
      c = mix(c, vec3<f32>(1.0, 0.99, 0.98), hot);
    }

    // Pure #000000 floor below 0.002 density with smooth onset
    let floorMask = smoothstep(0.002, 0.018, density);
    color = c * floorMask;
  }

  // 2. Analytic SDF Gameplay Layer (hidden in Sandbox mode)
  if (u.sandboxMode == 0u) {
    // Faint dotted center line
    let cx = abs(uv.x - 0.5) * u.aspect;
    if (cx < 0.0022) {
      let dash = step(0.45, fract(uv.y * 28.0));
      color += vec3<f32>(0.18) * dash;
    }

    // Subtle dark vignette contrast behind paddles so white capsules pop against colorful fluid
    let p1d = sdRoundedBox(vec2<f32>((uv.x - u.p1Pos.x) * u.aspect, uv.y - u.p1Pos.y), vec2<f32>(u.paddleHalfSize.x * u.aspect, u.paddleHalfSize.y), u.paddleHalfSize.x * u.aspect * 0.85);
    let p2d = sdRoundedBox(vec2<f32>((uv.x - u.p2Pos.x) * u.aspect, uv.y - u.p2Pos.y), vec2<f32>(u.paddleHalfSize.x * u.aspect, u.paddleHalfSize.y), u.paddleHalfSize.x * u.aspect * 0.85);
    let pShadow = (1.0 - exp(-max(p1d, 0.0) * 90.0) * 0.45) * (1.0 - exp(-max(p2d, 0.0) * 90.0) * 0.45);
    color *= pShadow;

    // Paddles + ability visuals
    color += renderPaddleOverlay(uv, u.p1Pos, u.p1Action, u.shockwaveAgeP1, 1.0, 0.0);
    color += renderPaddleOverlay(uv, u.p2Pos, u.p2Action, u.shockwaveAgeP2, -1.0, 0.5);

    // Goal edge flash drawn BEFORE the ball so it never washes out the ball
    if (abs(u.goalFlash) > 0.005) {
      let edgeDist = select(1.0 - uv.x, uv.x, u.goalFlash < 0.0);
      let flashMask = exp(-edgeDist * 18.0) * abs(u.goalFlash);
      let flashCol = mix(paletteColor(u.time * 0.3, u.paletteId), vec3<f32>(1.0), 0.55);
      color += flashCol * flashMask * 0.85;
    }

    // Ball readability: opaque dark center + thin crisp bright outline drawn over all plasma/flash effects
    // Collision radius (u.ballRadius = 0.014) is unchanged.
    let bDelta = vec2<f32>((uv.x - u.ballPos.x) * u.aspect, uv.y - u.ballPos.y);
    let bDist = length(bDelta) - u.ballRadius;
    let outlineW = 0.0028;
    let outerDist = max(bDist - outlineW, 0.0);
    let outsideMask = smoothstep(outlineW - 0.0008, outlineW + 0.0012, bDist);

    // Subtle outer halo & directional motion smear strictly outside the outline
    let ballHalo = exp(-outerDist * 52.0) * 0.32 * outsideMask;
    let bSpeed = length(u.ballVel);
    var smear = 0.0;
    if (bSpeed > 0.05) {
      let bDir = u.ballVel / bSpeed;
      let back = -bDir;
      let proj = clamp(dot(bDelta, back), 0.0, min(0.065, bSpeed * 0.035));
      let perp = length(bDelta - back * proj);
      smear = exp(-(perp * perp) / (2.0 * (u.ballRadius * 0.55) * (u.ballRadius * 0.55))) *
              (1.0 - proj / max(0.001, min(0.065, bSpeed * 0.035))) * 0.30 * outsideMask;
    }
    color += vec3<f32>(1.0) * (ballHalo + smear);

    // Composite thin crisp bright outline then opaque dark core on top
    let outlineAlpha = 1.0 - smoothstep(outlineW - 0.0010, outlineW + 0.0010, bDist);
    let coreAlpha = 1.0 - smoothstep(-0.0012, 0.0006, bDist);
    let outlineCol = vec3<f32>(1.0, 1.0, 1.0);
    let coreCol = vec3<f32>(0.015, 0.020, 0.030);
    color = mix(color, outlineCol, outlineAlpha);
    color = mix(color, coreCol, coreAlpha);
  }

  return vec4<f32>(clamp(color, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}
