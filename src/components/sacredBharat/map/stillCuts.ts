/** How the still pictures are cut up. The script that makes them and the map that uses them agree here. */

export interface PictureCut {
  /** Lamp radii above the middle of the lamp. */
  above: number;
  /** Pixels along one side of a cut. */
  pixels: number;
  /** Lamp radii along one side of a cut. */
  width: number;
  /** The ways a lamp may point, in degrees, one cut each from left to right. */
  yaws: readonly number[];
}

export const LAMP_CUT: PictureCut = {
  above: 2.3,
  pixels: 168,
  width: 4.2,
  yaws: [-50, -40, -30, -20, -10],
};

export const LIGHT_CUT: PictureCut = {
  above: 6,
  pixels: 364,
  width: 14,
  yaws: [-44, -30, -16],
};

export const WATER_SIZE = { height: 800, width: 1280 } as const;
