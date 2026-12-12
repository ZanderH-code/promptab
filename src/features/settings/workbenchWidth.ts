export const WB_DEFAULT_WIDTH = 430
export const WB_MIN_WIDTH = 360
export const WB_MAX_WIDTH = 560

export const clampWorkbenchWidth = (width: number) => Math.min(WB_MAX_WIDTH, Math.max(WB_MIN_WIDTH, Math.round(width)))
