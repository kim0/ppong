@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> velIn: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read> dyeIn: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> particles: array<Particle>;

fn sampleVelUv(uv: vec2<f32>) -> vec2<f32> {
  let x = i32(clamp(uv.x, 0.0, 0.999) * f32(u.gridSize.x));
  let y = i32(clamp(uv.y, 0.0, 0.999) * f32(u.gridSize.y));
  return velIn[gridIdx(x, y, u.gridSize)];
}

fn sampleDyeUv(uv: vec2<f32>) -> vec4<f32> {
  let x = i32(clamp(uv.x, 0.0, 0.999) * f32(u.gridSize.x));
  let y = i32(clamp(uv.y, 0.0, 0.999) * f32(u.gridSize.y));
  return dyeIn[gridIdx(x, y, u.gridSize)];
}

@compute @workgroup_size(64, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let total = arrayLength(&particles);
  if (idx >= total) {
    return;
  }

  var p = particles[idx];
  let frameSeed = u32(u.time * 60.0) * 1664525u + idx * 1013904223u;

  p.life -= u.dt * (0.45 + 0.35 * rand01(frameSeed + 7u));

  let outOfBounds = p.pos.x < 0.005 || p.pos.x > 0.995 || p.pos.y < 0.005 || p.pos.y > 0.995;
  if (p.life <= 0.0 || outOfBounds) {
    let r1 = rand01(frameSeed + 1u);
    let r2 = rand01(frameSeed + 2u);
    let r3 = rand01(frameSeed + 3u);

    var spawnPos = vec2<f32>(r1, r2);
    if (u.sandboxMode == 0u) {
      if (r3 < 0.35 && (u.p1Action.x > 0.05 || u.p1Action.z > 0.05)) {
        spawnPos = vec2<f32>(u.p1Pos.x + 0.03 + r1 * 0.05, u.p1Pos.y + (r2 - 0.5) * 0.14);
      } else if (r3 < 0.70 && (u.p2Action.x > 0.05 || u.p2Action.z > 0.05)) {
        spawnPos = vec2<f32>(u.p2Pos.x - 0.03 - r1 * 0.05, u.p2Pos.y + (r2 - 0.5) * 0.14);
      } else if (r3 < 0.85) {
        spawnPos = u.ballPos + (vec2<f32>(r1, r2) - vec2<f32>(0.5)) * 0.04;
      }
    } else if (u.pointerMode > 0u && r3 < 0.65) {
      spawnPos = u.pointerPos + (vec2<f32>(r1, r2) - vec2<f32>(0.5)) * 0.08;
    }

    spawnPos = clamp(spawnPos, vec2<f32>(0.02), vec2<f32>(0.98));
    let localDye = sampleDyeUv(spawnPos);
    let dyeLum = localDye.r + localDye.g + localDye.b;
    p.pos = spawnPos;
    p.vel = sampleVelUv(spawnPos);
    if (dyeLum > 0.06) {
      p.color = normalize(localDye.rgb + vec3<f32>(0.02)) * min(1.3, 0.7 + dyeLum * 0.4);
      p.life = 0.55 + 0.45 * rand01(frameSeed + 4u);
    } else {
      p.color = paletteColor(u.time * 0.14 + spawnPos.x, u.paletteId) * 0.25;
      p.life = 0.15;
    }
  } else {
    let fVel = sampleVelUv(p.pos);
    p.vel = mix(p.vel, fVel, 0.35);
    p.pos += p.vel * u.dt * 0.26;
    let localDye = sampleDyeUv(p.pos);
    let dyeLum = localDye.r + localDye.g + localDye.b;
    if (dyeLum > 0.05) {
      p.color = mix(p.color, clamp(localDye.rgb * 1.15, vec3<f32>(0.0), vec3<f32>(1.5)), 0.15);
    }
  }

  particles[idx] = p;
}
