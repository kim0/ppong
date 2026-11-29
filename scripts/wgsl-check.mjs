#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const shaderDir = path.join(root, 'src', 'gpu', 'shaders');

const REQUIRED_SHADERS = [
  'common.wgsl',
  'inject_forces.wgsl',
  'advect_velocity.wgsl',
  'vorticity_curl.wgsl',
  'vorticity_force.wgsl',
  'divergence.wgsl',
  'jacobi_pressure.wgsl',
  'gradient_subtract.wgsl',
  'advect_dye.wgsl',
  'advect_particles.wgsl',
  'sample_probes.wgsl',
  'render_fluid.wgsl',
  'render_particles.wgsl',
];

const EXPECTED_UNIFORM_FIELDS = [
  ['gridSize', 'vec2<u32>', 0, 8],
  ['invGridSize', 'vec2<f32>', 8, 8],
  ['dt', 'f32', 16, 4],
  ['time', 'f32', 20, 4],
  ['velDissipation', 'f32', 24, 4],
  ['dyeDissipation', 'f32', 28, 4],
  ['vorticityStrength', 'f32', 32, 4],
  ['turbulenceScale', 'f32', 36, 4],
  ['aspect', 'f32', 40, 4],
  ['level', 'f32', 44, 4],
  ['p1Pos', 'vec2<f32>', 48, 8],
  ['p2Pos', 'vec2<f32>', 56, 8],
  ['paddleHalfSize', 'vec2<f32>', 64, 8],
  ['ballPos', 'vec2<f32>', 72, 8],
  ['ballVel', 'vec2<f32>', 80, 8],
  ['ballRadius', 'f32', 88, 4],
  ['shockwaveAgeP1', 'f32', 92, 4],
  ['p1Action', 'vec4<f32>', 96, 16],
  ['p2Action', 'vec4<f32>', 112, 16],
  ['pointerPos', 'vec2<f32>', 128, 8],
  ['pointerDelta', 'vec2<f32>', 136, 8],
  ['shockwaveAgeP2', 'f32', 144, 4],
  ['goalFlash', 'f32', 148, 4],
  ['sandboxMode', 'u32', 152, 4],
  ['paletteId', 'u32', 156, 4],
  ['pointerMode', 'u32', 160, 4],
  ['emitterCount', 'u32', 164, 4],
  ['shakeOffset', 'vec2<f32>', 168, 8],
];

const WGSL_TYPE_INFO = {
  f32: {align: 4, size: 4},
  u32: {align: 4, size: 4},
  i32: {align: 4, size: 4},
  'vec2<f32>': {align: 8, size: 8},
  'vec2<u32>': {align: 8, size: 8},
  'vec3<f32>': {align: 16, size: 12},
  'vec4<f32>': {align: 16, size: 16},
};

function alignUp(offset, align) {
  return Math.ceil(offset / align) * align;
}

const errors = [];

for (const file of REQUIRED_SHADERS) {
  const full = path.join(shaderDir, file);
  if (!fs.existsSync(full)) {
    errors.push(`Missing shader: ${file}`);
  }
}

if (errors.length === 0) {
  const commonSrc = fs.readFileSync(path.join(shaderDir, 'common.wgsl'), 'utf8');
  const structMatch = commonSrc.match(/struct\s+SimUniforms\s*\{([\s\S]*?)\}/);
  if (!structMatch) {
    errors.push('Could not find struct SimUniforms in common.wgsl');
  } else {
    const body = structMatch[1];
    const parsedFields = [];
    for (const rawLine of body.split('\n')) {
      const line = rawLine.replace(/\/\/.*$/, '').trim();
      if (!line) continue;
      const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([A-Za-z0-9_<>]+)\s*,?$/);
      if (!m) {
        errors.push(`Unparseable SimUniforms line: "${line}"`);
        continue;
      }
      parsedFields.push([m[1], m[2]]);
    }

    if (parsedFields.length !== EXPECTED_UNIFORM_FIELDS.length) {
      errors.push(
        `SimUniforms field count mismatch: expected ${EXPECTED_UNIFORM_FIELDS.length}, found ${parsedFields.length}`,
      );
    }

    let offset = 0;
    for (let i = 0; i < Math.min(parsedFields.length, EXPECTED_UNIFORM_FIELDS.length); i++) {
      const [name, type] = parsedFields[i];
      const [expName, expType, expOffset, expSize] = EXPECTED_UNIFORM_FIELDS[i];
      const info = WGSL_TYPE_INFO[type];
      if (!info) {
        errors.push(`Unknown WGSL field type ${type} for ${name}`);
        continue;
      }
      offset = alignUp(offset, info.align);
      if (name !== expName || type !== expType || offset !== expOffset || info.size !== expSize) {
        errors.push(
          `SimUniforms mismatch at field #${i}: got ${name}:${type}@${offset}, expected ${expName}:${expType}@${expOffset}`,
        );
      }
      offset += info.size;
    }

    const totalSize = alignUp(offset, 16);
    if (totalSize !== 176) {
      errors.push(`SimUniforms total byte size is ${totalSize}, expected 176`);
    }
  }

  // Verify types.ts matches 176
  const typesSrc = fs.readFileSync(path.join(root, 'src', 'types.ts'), 'utf8');
  if (!typesSrc.includes('SIM_UNIFORMS_BYTES = 176')) {
    errors.push('src/types.ts does not declare SIM_UNIFORMS_BYTES = 176');
  }

  const tiledShaders = [];

  const WGSL_RESERVED_IDENTIFIERS = [
    'active',
    'abstract',
    'alignas',
    'alignof',
    'as',
    'asm',
    'asm_fragment',
    'async',
    'attribute',
    'auto',
    'await',
    'become',
    'binding_array',
    'cast',
    'catch',
    'class',
    'co_await',
    'co_return',
    'co_yield',
    'coherent',
    'column_major',
    'common',
    'compile',
    'compile_fragment',
    'concept',
    'const_cast',
    'consteval',
    'constexpr',
    'constinit',
    'crate',
    'debugger',
    'decltype',
    'delete',
    'demote',
    'demote_to_helper',
    'do',
    'dynamic_cast',
    'enum',
    'explicit',
    'export',
    'extends',
    'extern',
    'external',
    'fallthrough',
    'filter',
    'final',
    'finally',
    'friend',
    'from',
    'fxgroup',
    'get',
    'goto',
    'groupshared',
    'highp',
    'impl',
    'implements',
    'import',
    'inline',
    'instanceof',
    'interface',
    'layout',
    'lowp',
    'macro',
    'macro_rules',
    'match',
    'mediump',
    'meta',
    'mod',
    'module',
    'move',
    'mut',
    'mutable',
    'namespace',
    'new',
    'nil',
    'noexcept',
    'noinline',
    'nointerpolation',
    'noperspective',
    'null',
    'nullptr',
    'of',
    'operator',
    'package',
    'packoffset',
    'partition',
    'pass',
    'patch',
    'pixelfragment',
    'precise',
    'precision',
    'premerge',
    'priv',
    'protected',
    'pub',
    'public',
    'readonly',
    'ref',
    'regardless',
    'register',
    'reinterpret_cast',
    'require',
    'resource',
    'restrict',
    'self',
    'set',
    'shared',
    'sizeof',
    'smooth',
    'snorm',
    'static',
    'static_assert',
    'static_cast',
    'std',
    'subroutine',
    'super',
    'target',
    'template',
    'this',
    'thread_local',
    'throw',
    'trait',
    'try',
    'type',
    'typedef',
    'typeid',
    'typename',
    'typeof',
    'union',
    'unless',
    'unorm',
    'unsafe',
    'unsized',
    'use',
    'using',
    'varying',
    'virtual',
    'volatile',
    'wgsl',
    'where',
    'with',
    'writeonly',
    'yield',
  ];
  const reservedRe = new RegExp(`\\b(${WGSL_RESERVED_IDENTIFIERS.join('|')})\\b`, 'g');

  // Verify entry points, workgroup barriers, reserved words, & WGSL const-eval invariants
  for (const file of REQUIRED_SHADERS) {
    const src = fs.readFileSync(path.join(shaderDir, file), 'utf8');
    const codeNoComments = src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');

    let resMatch;
    while ((resMatch = reservedRe.exec(codeNoComments)) !== null) {
      errors.push(`${file} uses WGSL reserved keyword "${resMatch[1]}"`);
    }

    // Invariant: WGSL smoothstep(low, high, x) requires low < high (reversed constants fail compilation in Tint)
    const smoothRe = /smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g;
    let smMatch;
    while ((smMatch = smoothRe.exec(codeNoComments)) !== null) {
      const low = Number(smMatch[1]);
      const high = Number(smMatch[2]);
      if (low >= high) {
        errors.push(`${file} has invalid WGSL smoothstep(${smMatch[1]}, ${smMatch[2]}, ...) — low must be < high`);
      }
    }

    // Invariant: Shaders declaring var<workgroup> shared memory must synchronize via workgroupBarrier()
    if (codeNoComments.includes('var<workgroup>')) {
      tiledShaders.push(file);
      if (!codeNoComments.includes('workgroupBarrier()')) {
        errors.push(`${file} uses var<workgroup> shared memory without calling workgroupBarrier()`);
      }
    }

    if (file === 'common.wgsl') continue;
    if (file.startsWith('render_')) {
      if (!codeNoComments.includes('@vertex') || !codeNoComments.includes('@fragment')) {
        errors.push(`${file} must define @vertex and @fragment entry points`);
      }
    } else {
      if (!codeNoComments.includes('@compute') || !codeNoComments.includes('@workgroup_size')) {
        errors.push(`${file} must define @compute and @workgroup_size`);
      }
    }
  }

  if (errors.length === 0) {
    console.log(
      `WGSL check passed: ${REQUIRED_SHADERS.length} shaders validated, SimUniforms = 176 bytes aligned, shared-memory tiled: [${tiledShaders.join(', ')}].`,
    );
  }
}

if (errors.length > 0) {
  console.error('WGSL check failed:');
  for (const e of errors) console.error('  -', e);
  process.exit(1);
}

