export type VisualSimilarityMode = 'balanced' | 'composition' | 'lighting' | 'palette';
export type PaletteToneVariant = 'similar' | 'complementary';
export type SimilarMatchReason =
  | 'structure'
  | 'lighting'
  | 'palette'
  | 'complementary'
  | 'semantic'
  | 'balanced';

export type VisualSignalId =
  | 'struct'
  | 'globalEdge'
  | 'cldL'
  | 'cldAb'
  | 'palette'
  | 'aspect'
  | 'tag'
  | 'semantic';

export interface FusionWeightProfile {
  struct: number;
  globalEdge: number;
  cldL: number;
  cldAb: number;
  palette: number;
  aspect: number;
  tag: number;
  /**
   * Reserved extensible weight for on-device semantic embeddings (Scheme B: MobileCLIP / SigLIP / DINOv2).
   * Automatically activates and renormalizes when both seed and candidate carry a semantic vector;
   * contributes 0 active weight with zero overhead when absent.
   */
  semantic?: number;
  /** High-confidence primary recall threshold. */
  minThreshold: number;
  /** Secondary safe floor used to backfill scarce results without letting decoys or achromatic UI bleed in. */
  softFloor: number;
  /** Minimum desired neighbor count before soft-floor backfill stops. */
  softRecallTarget: number;
}

export interface VisualSimilarityModeSpec {
  id: VisualSimilarityMode;
  label: string;
  weights: FusionWeightProfile;
  allowSpatialFlip: boolean;
  allowVideo: boolean;
  enforceChromaticParity: boolean;
}

export const SIMILARITY_MODE_PROFILES: Record<VisualSimilarityMode, FusionWeightProfile> = {
  balanced: {
    struct: 0.28,
    globalEdge: 0.08,
    cldL: 0.11,
    cldAb: 0.17,
    palette: 0.26,
    aspect: 0.06,
    tag: 0.04,
    semantic: 0.45,
    minThreshold: 0.32,
    softFloor: 0.25,
    softRecallTarget: 8,
  },
  composition: {
    struct: 0.46,
    globalEdge: 0.14,
    cldL: 0.20,
    cldAb: 0.06,
    palette: 0.04,
    aspect: 0.10,
    tag: 0.00,
    semantic: 0.18,
    minThreshold: 0.35,
    softFloor: 0.28,
    softRecallTarget: 8,
  },
  lighting: {
    struct: 0.34,
    globalEdge: 0.08,
    cldL: 0.48,
    cldAb: 0.00,
    palette: 0.00,
    aspect: 0.10,
    tag: 0.00,
    semantic: 0.00,
    minThreshold: 0.38,
    softFloor: 0.31,
    softRecallTarget: 8,
  },
  palette: {
    struct: 0.00,
    globalEdge: 0.00,
    cldL: 0.07,
    cldAb: 0.16,
    palette: 0.72,
    aspect: 0.00,
    tag: 0.05,
    semantic: 0.00,
    minThreshold: 0.42,
    softFloor: 0.36,
    softRecallTarget: 8,
  },
};

const DEFAULT_MODE_REGISTRY: Record<VisualSimilarityMode, VisualSimilarityModeSpec> = {
  balanced: {
    id: 'balanced',
    label: '综合',
    weights: SIMILARITY_MODE_PROFILES.balanced,
    allowSpatialFlip: true,
    allowVideo: false,
    enforceChromaticParity: false,
  },
  composition: {
    id: 'composition',
    label: '同构图',
    weights: SIMILARITY_MODE_PROFILES.composition,
    allowSpatialFlip: true,
    allowVideo: false,
    enforceChromaticParity: false,
  },
  lighting: {
    id: 'lighting',
    label: '纯光影',
    weights: SIMILARITY_MODE_PROFILES.lighting,
    allowSpatialFlip: true,
    allowVideo: false,
    enforceChromaticParity: false,
  },
  palette: {
    id: 'palette',
    label: '同色调',
    weights: SIMILARITY_MODE_PROFILES.palette,
    allowSpatialFlip: true,
    allowVideo: true,
    enforceChromaticParity: true,
  },
};

const customModeSpecs = new Map<string, VisualSimilarityModeSpec>();

export function getVisualSimilarityModeSpec(mode: VisualSimilarityMode): VisualSimilarityModeSpec {
  return customModeSpecs.get(mode) ?? DEFAULT_MODE_REGISTRY[mode];
}

/**
 * Registers or overrides a similarity mode specification for controlled experimentation
 * or future semantic/style mode extensions without modifying the core scoring kernel.
 */
export function registerVisualSimilarityModeSpec(spec: VisualSimilarityModeSpec): () => void {
  customModeSpecs.set(spec.id, spec);
  return () => {
    if (customModeSpecs.get(spec.id) === spec) {
      customModeSpecs.delete(spec.id);
    }
  };
}
