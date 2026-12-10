// Low Sun: the garage. Body and stripe colours of the player's car (linear albedo for the shaders, and the tint
// shown on the menu swatch). Teal and cream are the original colours.

export const PEINTURES = {
  teal:   { nameStr: 'Teal',   c: [0.004, 0.165, 0.155], css: '#0f6f6a' },
  red:    { nameStr: 'Red',    c: [0.42, 0.012, 0.010],  css: '#a8160f' },
  orange: { nameStr: 'Orange', c: [0.60, 0.16, 0.010],   css: '#e0661a' },
  yellow: { nameStr: 'Yellow', c: [0.62, 0.42, 0.012],   css: '#e8b81a' },
  green:  { nameStr: 'Green',  c: [0.030, 0.20, 0.040],  css: '#2c7a35' },
  blue:   { nameStr: 'Blue',   c: [0.010, 0.050, 0.30],  css: '#1a3fa0' },
  purple: { nameStr: 'Purple', c: [0.12, 0.020, 0.22],   css: '#5a2a8a' },
  black:  { nameStr: 'Black',  c: [0.012, 0.012, 0.014], css: '#151517' },
  silver: { nameStr: 'Silver', c: [0.28, 0.29, 0.30],    css: '#9a9ea2' },
  white:  { nameStr: 'White',  c: [0.62, 0.62, 0.60],    css: '#e6e5e0' },
};
export const BANDES = {
  cream: { nameStr: 'Cream', c: [0.80, 0.74, 0.60],    css: '#f0e6cc' },
  white: { nameStr: 'White', c: [0.85, 0.85, 0.83],    css: '#f5f5f2' },
  black: { nameStr: 'Black', c: [0.020, 0.020, 0.022], css: '#18181a' },
  red:   { nameStr: 'Red',   c: [0.50, 0.020, 0.015],  css: '#b3201a' },
  gold:  { nameStr: 'Gold',  c: [0.62, 0.42, 0.080],   css: '#d9ad40' },
  blue:  { nameStr: 'Blue',  c: [0.050, 0.12, 0.45],   css: '#2a50b8' },
};
export const carPaint = (k) => (PEINTURES[k] || PEINTURES.teal).c;
export const stripe = (k) => (BANDES[k] || BANDES.cream).c;
