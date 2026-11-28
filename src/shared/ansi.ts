// Terminal escape codes out of text shown as plain words (her prompts, tool output); newlines and tabs stay.
/* eslint-disable no-control-regex -- matching escape and control bytes is the point */

const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g; // colours, cursor moves: ESC [ … final byte
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g; // titles and links: ESC ] … BEL or ESC \
const OTHER_ESCAPE = /\x1b[@-Z\\-_]/g; // two-byte escapes such as ESC M
const CONTROLS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g; // what is left of a cut-off sequence, BEL, backspace

export const stripAnsi = (text: string): string => text
  .replace(OSC, '')
  .replace(CSI, '')
  .replace(OTHER_ESCAPE, '')
  .replace(CONTROLS, '');
