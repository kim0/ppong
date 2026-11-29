@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var<storage, read> pressureIn: array<f32>;
@group(0) @binding(2) var<storage, read> divIn: array<f32>;
@group(0) @binding(3) var<storage, read_write> pressureOut: array<f32>;

// 8x8 workgroup + 1-cell halo on all sides = 10x10 shared memory tile.
// Cuts global VRAM reads by ~3.5x across 20-28 Jacobi iterations for 120 FPS targets.
var<workgroup> pTile: array<f32, 100>;

fn tileIdx(lx: u32, ly: u32) -> u32 {
  return ly * 10u + lx;
}

@compute @workgroup_size(8, 8, 1)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wid: vec3<u32>,
) {
  let baseX = i32(wid.x * 8u);
  let baseY = i32(wid.y * 8u);
  let lx = lid.x + 1u;
  let ly = lid.y + 1u;

  // Load center cell into shared memory tile
  let gx = baseX + i32(lid.x);
  let gy = baseY + i32(lid.y);
  pTile[tileIdx(lx, ly)] = pressureIn[gridIdx(gx, gy, u.gridSize)];

  // Load 1-cell halo border threads collaboratively
  if (lid.x == 0u) {
    pTile[tileIdx(0u, ly)] = pressureIn[gridIdx(gx - 1, gy, u.gridSize)];
  }
  if (lid.x == 7u) {
    pTile[tileIdx(9u, ly)] = pressureIn[gridIdx(gx + 1, gy, u.gridSize)];
  }
  if (lid.y == 0u) {
    pTile[tileIdx(lx, 0u)] = pressureIn[gridIdx(gx, gy - 1, u.gridSize)];
  }
  if (lid.y == 7u) {
    pTile[tileIdx(lx, 9u)] = pressureIn[gridIdx(gx, gy + 1, u.gridSize)];
  }

  workgroupBarrier();

  if (gid.x >= u.gridSize.x || gid.y >= u.gridSize.y) {
    return;
  }

  let idx = gid.y * u.gridSize.x + gid.x;

  // Open outflow on left/right edges (Dirichlet p=0), Neumann on top/bottom
  if (gid.x == 0u || gid.x == u.gridSize.x - 1u) {
    pressureOut[idx] = 0.0;
    return;
  }

  let pL = pTile[tileIdx(lx - 1u, ly)];
  let pR = pTile[tileIdx(lx + 1u, ly)];
  let pB = pTile[tileIdx(lx, ly - 1u)];
  let pT = pTile[tileIdx(lx, ly + 1u)];
  let div = divIn[idx];

  pressureOut[idx] = (pL + pR + pB + pT - div) * 0.25;
}
