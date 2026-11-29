// How wide a print map may be drawn in a grid column beside a story.
//
// A print map fills its frame's width, so its height follows its shape: a
// 140x48 raster is short, an 84x48 one is two thirds taller in the same
// column. A side column sits next to a teaser of a few lines, and a tall map
// there opens a hole under the headline (2026-11-29, taiwan-hero).
//
// The frame is narrowed, never the font alone, because place labels and the
// locator are positioned as percentages of the frame.

/** Width of one monospace cell in em; a cell is 1em tall. */
export const MAP_CELL_ASPECT = 0.6;
/** Tallest a side-column map may be, as a share of the column width. */
export const SIDE_MAP_MAX_HEIGHT_RATIO = 0.6;

/** Height of a full-width print map as a share of its frame width. */
export const mapHeightRatio = (cols: number, rows: number): number => rows / (cols * MAP_CELL_ASPECT);

/** Frame width, in percent of the column, that keeps the map inside the cap. */
export function sideMapWidthPercent(cols: number, rows: number): number {
  if (!(cols > 0) || !(rows > 0)) return 100;
  return Math.min(100, Math.floor((SIDE_MAP_MAX_HEIGHT_RATIO / mapHeightRatio(cols, rows)) * 10000) / 100);
}
