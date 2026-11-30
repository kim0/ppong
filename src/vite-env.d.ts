/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_LAB_BRIDGE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __PLASMA_LAB_BRIDGE__: boolean;

declare module 'virtual:wgsl-shaders' {
  export interface WgslShaderBundle {
    common: string;
    injectForces: string;
    advectVelocity: string;
    vorticityCurl: string;
    vorticityForce: string;
    divergence: string;
    jacobiPressure: string;
    gradientSubtract: string;
    advectDye: string;
    advectParticles: string;
    sampleProbes: string;
    renderFluid: string;
    renderParticles: string;
  }

  export const WGSL_SHADERS: WgslShaderBundle;
}
