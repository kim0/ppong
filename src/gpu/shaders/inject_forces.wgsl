@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> velIn: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read_write> velOut: array<vec2<f32>>;
@group(0) @binding(3) var<storage, read> dyeIn: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> dyeOut: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> emitters: array<Emitter>;
@group(0) @binding(6) var<storage, read> splats: array<Splat>;

fn aspectDelta(a: vec2<f32>, b: vec2<f32>, aspect: f32) -> vec2<f32> {
  return vec2<f32>((a.x - b.x) * aspect, a.y - b.y);
}

fn applyPaddleForces(
  uv: vec2<f32>,
  paddlePos: vec2<f32>,
  action: vec4<f32>,
  facingDir: f32,
  hueOffset: f32,
  vel: ptr<function, vec2<f32>>,
  dye: ptr<function, vec4<f32>>,
) {
  let nozzlePos = vec2<f32>(paddlePos.x + facingDir * (u.paddleHalfSize.x + 0.012), paddlePos.y);
  let dNozzle = aspectDelta(uv, nozzlePos, u.aspect);

  // 1. Directional Plasma Jet — focused hydrodynamic stream with natural edge spread
  if (action.x > 0.01) {
    let along = dNozzle.x * facingDir;
    let perp = dNozzle.y;
    let yEnvelope = exp(-(perp * perp) / (2.0 * 0.030 * 0.030));
    let core = along - 0.025;
    let width = select(0.052, 0.031, core > 0.0);
    let xEnvelope = exp(-(core * core) / (2.0 * width * width));
    let mask = yEnvelope * xEnvelope * action.x;
    // Bring the near-nozzle flow up to speed without increasing the downstream drive.
    let mouthX = (along - 0.005) / 0.015;
    let mouthY = perp / 0.040;
    let mouth = exp(-0.5 * (mouthX * mouthX + mouthY * mouthY)) * action.x;
    if (mask > 0.001 || mouth > 0.0004) {
      let swirl = sin(u.time * 9.0 + uv.y * 22.0 + hueOffset * 6.283) * 0.55;
      let spreadY = perp * 26.0 + swirl;
      let strength = mask * u.dt * u.turbulenceScale;
      // Add outward momentum near the nozzle without letting a held jet endlessly pile up speed.
      let axialSpeed = (*vel).x * facingDir;
      let forward = max(0.0, 2.5 - axialSpeed) * min(1.0, strength * 38.0);
      let mouthKick = max(0.0, 2.1 - axialSpeed) * min(1.0, mouth * u.dt * u.turbulenceScale * 108.0);
      (*vel).x += facingDir * max(forward, mouthKick);
      (*vel).y += spreadY * strength * 3.1;
      let hue = u.time * 0.14 + hueOffset + perp * 1.8;
      let col = paletteColor(hue, u.paletteId);
      *dye += vec4<f32>(col * (1.85 * mask * u.dt * 12.0), mask * 0.45);
    }
  }

  // 2. Vacuum / Suction Sink — pairs with low-pressure sink term in divergence.wgsl
  if (action.y > 0.01) {
    let dCenter = aspectDelta(uv, nozzlePos, u.aspect);
    let dist = length(dCenter);
    let radius = 0.54 * u.aspect * 0.65;
    if (dist < radius && dist > 0.004) {
      let falloff = (1.0 - dist / radius);
      let pull = (0.35 * falloff + 0.65 * falloff * falloff) * action.y;
      let dirIn = -dCenter / dist;
      let tangent = vec2<f32>(-dirIn.y, dirIn.x) * facingDir * 0.34;
      *vel += (dirIn + tangent) * (9.5 * pull * u.dt * 2.4);
      let hue = u.time * 0.18 + hueOffset + 0.45;
      let col = paletteColor(hue, u.paletteId);
      *dye += vec4<f32>(col * (0.42 * pull * u.dt * 8.0), pull * 0.18);
    }
  }

  // 3. Shockwave Blast (1-frame impulse)
  if (action.z > 0.01) {
    let dCenter = aspectDelta(uv, nozzlePos, u.aspect);
    let dist = length(dCenter);
    let blastRad = 0.28;
    if (dist < blastRad) {
      let normDist = max(dist, 0.008);
      let dirOut = dCenter / normDist;
      let falloff = exp(-(dist * dist) / (2.0 * 0.10 * 0.10));
      let impulseMag = mix(4.0, 14.0, clamp(action.w, 0.0, 1.0)) * action.z;
      let directional = normalize(dirOut * 0.65 + vec2<f32>(facingDir * 0.75, 0.0));
      *vel += directional * (impulseMag * falloff * 0.42);
      let ring = exp(-((dist - 0.07) * (dist - 0.07)) / (2.0 * 0.028 * 0.028));
      let col = mix(paletteColor(u.time * 0.2 + hueOffset, u.paletteId), vec3<f32>(1.0, 0.98, 0.96), 0.55);
      *dye += vec4<f32>(col * (2.6 * (falloff + ring * 0.9) * action.z), falloff * 1.2);
    }
  }
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.gridSize.x || gid.y >= u.gridSize.y) {
    return;
  }

  let idx = gid.y * u.gridSize.x + gid.x;
  let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5, 0.5)) * u.invGridSize;

  var vel = velIn[idx];
  var dye = dyeIn[idx];

  // Continuous slow-swirling divergence-free ambient plasma currents filling the arena
  if (u.dt > 0.0) {
    let t = u.time;
    let px = uv.x * 6.2831853;
    let py = uv.y * 6.2831853;
    // Analytical curl of multi-harmonic streamfunction psi -> gentle slow background eddies
    // Kept calm (~0.16) so player jets and vacuum currents unmistakably dominate the flow
    let curlVx =
      -cos(px * 0.85 + t * 0.34) * sin(py * 0.95 - t * 0.27) * 0.52 +
      cos(px * 1.45 - py * 1.35 + t * 0.44) * 0.34;
    let curlVy =
      -sin(px * 0.85 + t * 0.34) * cos(py * 0.95 - t * 0.27) * 0.48 +
      cos(px * 1.45 - py * 1.35 + t * 0.44) * 0.34;
    vel += vec2<f32>(curlVx, curlVy) * u.dt * 0.18;

    // Velvety multi-hue spectral fluid replenishment so almost the entire canvas shimmers
    let wave = 0.5 + 0.5 * sin(px * 1.15 - py * 0.9 + t * 0.38 + sin(py * 1.6 + t * 0.22));
    let targetLum = 0.30 + 0.34 * wave;
    let currLum = max(max(dye.r, dye.g), dye.b);
    if (currLum < targetLum) {
      let hue =
        t * 0.055 +
        uv.x * 0.62 +
        uv.y * 0.42 +
        0.18 * sin(px * 0.9 - t * 0.28) * cos(py * 0.85 + t * 0.24);
      let ambCol = paletteColor(hue, u.paletteId) * targetLum;
      let blend = min(1.0, u.dt * 1.35);
      dye = vec4<f32>(mix(dye.rgb, max(dye.rgb, ambCol), blend), max(dye.a, 0.12));
    }
  }

  // Game entities (disabled in sandbox mode)
  if (u.sandboxMode == 0u) {
    applyPaddleForces(uv, u.p1Pos, u.p1Action, 1.0, 0.0, &vel, &dye);
    applyPaddleForces(uv, u.p2Pos, u.p2Action, -1.0, 0.5, &vel, &dye);

    // Ball wake
    let dBall = aspectDelta(uv, u.ballPos, u.aspect);
    let bDist2 = dot(dBall, dBall);
    let bRad = max(u.ballRadius * 2.2, 0.026);
    let wakeMask = exp(-bDist2 / (2.0 * bRad * bRad));
    if (wakeMask > 0.002) {
      let speed = length(u.ballVel);
      vel += u.ballVel * (0.38 * wakeMask * u.dt * 4.5);
      let col = paletteColor(u.time * 0.22 + speed * 0.35, u.paletteId);
      let wakeLum = (0.55 + min(speed * 0.65, 1.3)) * wakeMask * u.dt * 10.5;
      dye += vec4<f32>(col * wakeLum, wakeMask * 0.4);
    }
  }

  // Sandbox pointer brush
  if (u.pointerMode > 0u) {
    let dPtr = aspectDelta(uv, u.pointerPos, u.aspect);
    let pDist = length(dPtr);
    if (u.pointerMode == 1u) {
      let mask = exp(-(pDist * pDist) / (2.0 * 0.048 * 0.048));
      if (mask > 0.001) {
        let dragLen = length(u.pointerDelta);
        let dir = select(
          vec2<f32>(cos(u.time * 2.5), sin(u.time * 2.5)),
          u.pointerDelta / max(dragLen, 1e-4),
          dragLen > 0.001,
        );
        let mag = max(dragLen * 28.0, 3.2);
        vel += dir * (mag * mask * u.dt * 2.2);
        let col = paletteColor(u.time * 0.16 + u.pointerPos.x * 0.7, u.paletteId);
        dye += vec4<f32>(col * (1.7 * mask * u.dt * 12.0), mask * 0.5);
      }
    } else if (u.pointerMode == 2u) {
      let rad = 0.26;
      if (pDist < rad && pDist > 0.004) {
        let f = (1.0 - pDist / rad);
        let dirIn = -dPtr / pDist;
        let swirl = vec2<f32>(-dirIn.y, dirIn.x);
        vel += (dirIn * 0.65 + swirl * 0.95) * (6.2 * f * f * u.dt * 2.0);
        let col = paletteColor(u.time * 0.2 + 0.35, u.paletteId);
        dye += vec4<f32>(col * (0.45 * f * f * u.dt * 9.0), f * 0.2);
      }
    } else if (u.pointerMode == 3u) {
      let rad = 0.24;
      if (pDist < rad) {
        let dirOut = dPtr / max(pDist, 0.006);
        let f = exp(-(pDist * pDist) / (2.0 * 0.08 * 0.08));
        vel += dirOut * (9.0 * f * 0.38);
        let col = mix(paletteColor(u.time * 0.25, u.paletteId), vec3<f32>(1.0), 0.45);
        dye += vec4<f32>(col * (2.4 * f), f);
      }
    }
  }

  // Persistent Emitters
  let eCount = min(u.emitterCount, 16u);
  for (var i = 0u; i < eCount; i = i + 1u) {
    let e = emitters[i];
    if (e.isActive == 0u) {
      continue;
    }
    let dE = aspectDelta(uv, e.pos, u.aspect);
    let dist = length(dE);
    if (e.mode == 1u) {
      let mask = exp(-(dist * dist) / (2.0 * 0.042 * 0.042));
      if (mask > 0.001) {
        vel += e.dir * (e.strength * mask * u.dt * 2.0);
        let col = paletteColor(u.time * 0.14 + e.hueOffset, u.paletteId);
        dye += vec4<f32>(col * (1.4 * mask * u.dt * 11.0), mask * 0.35);
      }
    } else if (e.mode == 2u) {
      if (dist < 0.24 && dist > 0.004) {
        let f = 1.0 - dist / 0.24;
        let dirIn = -dE / dist;
        let swirl = vec2<f32>(-dirIn.y, dirIn.x);
        vel += (dirIn * 0.35 + swirl * 1.1) * (e.strength * f * f * u.dt * 1.8);
        let col = paletteColor(u.time * 0.17 + e.hueOffset, u.paletteId);
        dye += vec4<f32>(col * (0.55 * f * f * u.dt * 9.0), f * 0.25);
      }
    } else {
      let pulse = 0.5 + 0.5 * sin(u.time * 4.5 + e.hueOffset * 6.283);
      let mask = exp(-(dist * dist) / (2.0 * 0.055 * 0.055)) * pulse;
      if (mask > 0.002) {
        let dirOut = dE / max(dist, 0.006);
        vel += dirOut * (e.strength * mask * u.dt * 2.4);
        let col = paletteColor(u.time * 0.22 + e.hueOffset, u.paletteId);
        dye += vec4<f32>(col * (1.3 * mask * u.dt * 10.0), mask * 0.4);
      }
    }
  }

  // Manual debug / burst splats (up to 16 per frame)
  for (var s = 0u; s < 16u; s = s + 1u) {
    let sp = splats[s];
    if (sp.radius <= 0.0) {
      continue;
    }
    let dS = aspectDelta(uv, sp.pos, u.aspect);
    let mask = exp(-dot(dS, dS) / (2.0 * sp.radius * sp.radius));
    if (mask > 0.001) {
      vel += sp.vel * mask;
      dye += vec4<f32>(sp.color * mask * 1.5, mask * 0.6);
    }
  }

  velOut[idx] = sanitizeVec2(vel, 18.0);
  dyeOut[idx] = clamp(dye, vec4<f32>(0.0), vec4<f32>(6.0));
}
