/** Everything worth tuning while you test on real phones lives here. */
export const GAME = {
  health: 100,
  magazine: 17,
  bodyDamage: 23,
  headDamage: 50,
  winsNeeded: 5,
  /** ms between shots when tapping, and when holding the trigger */
  tapGap: 130,
  holdGap: 260,
  reloadMs: 1650,
  /** seconds to find cover before the first round, and between rounds */
  firstCountdown: 8,
  nextCountdown: 6,
};

export const DETECT = {
  /** How sure the detector must be before something counts as a person. */
  confidence: 0.33,
  /** Lower bar for a box that overlaps someone we were already following. */
  keepConfidence: 0.2,
  /** How long we keep following someone between sightings (ms). */
  memoryMs: 500,
  /** Extra hitbox around the person, as a share of their width. Bigger = more forgiving. */
  aimAssist: 0.16,
  /** Top share of the box that counts as the head. */
  headShare: 0.15,
  /** A shot can still land on a sighting this much later than the trigger pull (ms). */
  lateHitMs: 400,
  /** Detector input sizes, biggest first. It steps down if the phone is slow. */
  sizes: [416, 320, 256],
  /** Step down a size when a detection takes longer than this on average (ms). */
  slowMs: 60,
};

export const AIM_ZOOM = 1.5;
