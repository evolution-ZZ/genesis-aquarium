export const WIDTH = 1600
export const HEIGHT = 900
export const TICKS_PER_SECOND = 30
export const MAX_ENERGY = 100
export const MAX_FOOD = 500
export const MAX_CREATURES = 512
export const INITIAL_CREATURES = 50
export const INITIAL_FOOD = 180

/** Genome bounds and per-birth variation at the default mutation setting. */
export const TRAITS = {
  size: { min: .8, max: 1.25, variation: .045 },
  speed: { min: 38, max: 78, variation: 4 },
  sense: { min: 65, max: 150, variation: 8 },
} as const

export const DEFAULT_SETTINGS = { light: 1, mutation: 1 } as const
export const SETTING_MAX = { light: 2, mutation: 3 } as const
export const FAMILY_COUNT = 5
