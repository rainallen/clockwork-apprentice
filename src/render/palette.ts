/**
 * 限定色板：蒸汽朋克糙像素，16 色（设计文档 Q6）。
 * 所有画面颜色只能从这里取，避免随手加色导致风格漂移。
 */
export const PALETTE = {
  ink: '#0c0a0e',
  shadow: '#1b181f',
  grout: '#221f18',
  floorA: '#3a3527',
  floorB: '#332e22',
  floorEdge: '#4b442f',
  brassDark: '#6a4a1e',
  brass: '#b07d2b',
  brassLight: '#e5b95c',
  rust: '#8a3a1c',
  rustLight: '#c56a37',
  steel: '#59636d',
  steelLight: '#8d99a4',
  paper: '#e8dcc0',
  blood: '#a3242a',
  glow: '#ffd479',
} as const;

export type PaletteKey = keyof typeof PALETTE;
