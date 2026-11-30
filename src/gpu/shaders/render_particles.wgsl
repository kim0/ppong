@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;

struct SparkOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) localUv: vec2<f32>,
  @location(1) color: vec3<f32>,
  @location(2) alpha: f32,
  @location(3) worldUv: vec2<f32>,
};

@vertex
fn vs_main(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
) -> SparkOut {
  var quad = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(1.0, -1.0),
    vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0, 1.0),
    vec2<f32>(1.0, -1.0),
    vec2<f32>(1.0, 1.0),
  );

  let p = particles[iid];
  let q = quad[vid];
  let sizeY = 0.0042 * (0.65 + 0.55 * clamp(p.life, 0.0, 1.0));
  let sizeX = sizeY / max(u.aspect, 0.5);

  let posUv = p.pos - u.shakeOffset;
  let ndcCenter = vec2<f32>(posUv.x * 2.0 - 1.0, 1.0 - posUv.y * 2.0);
  let ndc = ndcCenter + vec2<f32>(q.x * sizeX * 2.0, q.y * sizeY * 2.0);

  var out: SparkOut;
  out.pos = vec4<f32>(ndc, 0.0, 1.0);
  out.localUv = q;
  out.color = p.color;
  out.alpha = smoothstep(0.0, 0.2, p.life) * (1.0 - smoothstep(0.65, 1.0, p.life)) * 0.72;
  out.worldUv = vec2<f32>(p.pos.x + q.x * sizeX, p.pos.y - q.y * sizeY);
  return out;
}

@fragment
fn fs_main(in: SparkOut) -> @location(0) vec4<f32> {
  let r2 = dot(in.localUv, in.localUv);
  if (r2 > 1.0) {
    discard;
  }
  if (u.sandboxMode == 0u) {
    let bDelta = vec2<f32>((in.worldUv.x - u.ballPos.x) * u.aspect, in.worldUv.y - u.ballPos.y);
    if (length(bDelta) < u.ballRadius + 0.0040) {
      discard;
    }
  }
  let glow = exp(-r2 * 4.2) * in.alpha;
  return vec4<f32>(in.color * glow, glow);
}
