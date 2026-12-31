/** A level begins at `minPoints` and lasts until the next one. Lowest first. */
export const LEVELS = [
  { id: "first-step", minPoints: 0, name: "First Step" },
  { id: "yatri", minPoints: 300, name: "Yatri" },
  { id: "tirtha-explorer", minPoints: 1000, name: "Tirtha Explorer" },
  { id: "sacred-trails-navigator", minPoints: 2500, name: "Sacred Trails Navigator" },
  { id: "pilgrimage-trailblazer", minPoints: 5000, name: "Pilgrimage Trailblazer" },
  { id: "journey-ambassador", minPoints: 9000, name: "Journey Ambassador" },
] as const;
