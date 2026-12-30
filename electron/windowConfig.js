"use strict";

const DEFAULT_WORK_AREA = Object.freeze({ width: 1600, height: 1000 });
const MAX_INITIAL_WIDTH = 1600;
const MAX_INITIAL_HEIGHT = 1000;
const MAX_MIN_WIDTH = 1024;
const MAX_MIN_HEIGHT = 680;

/**
 * Build safe initial BrowserWindow dimensions from the current display's
 * usable work area.  In particular, never impose a minimum size larger than
 * the display: fixed 1440x900 minima make smaller laptops and scaled displays
 * open clipped or appear not to fill the screen.
 */
function getMainWindowSize(workArea = DEFAULT_WORK_AREA) {
  const rawWidth = Number(workArea?.width);
  const rawHeight = Number(workArea?.height);
  const width = Number.isFinite(rawWidth) && rawWidth > 0
    ? Math.floor(rawWidth)
    : DEFAULT_WORK_AREA.width;
  const height = Number.isFinite(rawHeight) && rawHeight > 0
    ? Math.floor(rawHeight)
    : DEFAULT_WORK_AREA.height;

  return {
    width: Math.min(MAX_INITIAL_WIDTH, width),
    height: Math.min(MAX_INITIAL_HEIGHT, height),
    minWidth: Math.min(MAX_MIN_WIDTH, width),
    minHeight: Math.min(MAX_MIN_HEIGHT, height),
  };
}

module.exports = { getMainWindowSize };
