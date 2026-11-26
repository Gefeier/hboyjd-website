export const PROTOTYPE_CONFIG = {
  camera: {
    autoOrbitDegreesPerSecond: 3.4,
    autoHeight: 1.85,
    minHeight: 1.6,
    maxHeight: 2.2,
    mouseYawRangeDegrees: 150,
    mouseHeightRange: 0.65,
    touchRadiansPerPixel: 0.0075,
    resumeDelayMs: 1500,
    configuratorTransitionMs: 1500,
    configuratorTurnsPerWidth: 1.4,
    dampingPerSecond: 8,
  },
  model: {
    suspensionHeight: 0.02,
    lookTargetHeight: 1.25,
    desktopFitMargin: 1.08,
    portraitFitMargin: 1.04,
  },
} as const
