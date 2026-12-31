import DynamicColour from "@/modules/dynamic-colour";

// Read once at start-up, because styles are built when the app loads.
const state = DynamicColour?.read();

export const DYNAMIC_COLOUR_SUPPORTED = state?.supported ?? false;
export const DYNAMIC_COLOUR_ENABLED = DYNAMIC_COLOUR_SUPPORTED && (state?.enabled ?? false);
export const ACCENT = DYNAMIC_COLOUR_ENABLED && state ? state.accent : "#4A86E8";
export const ACCENT_SOFT = DYNAMIC_COLOUR_ENABLED && state ? state.accentSoft : "#182B49";
export const ACCENT_SELECTED = DYNAMIC_COLOUR_ENABLED ? ACCENT_SOFT : "#131F31";
export const ACCENT_SEEK = DYNAMIC_COLOUR_ENABLED ? ACCENT : "#66BAFF";

export function accentAlpha(alpha: number): string {
  return `${ACCENT}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
}

// Mixes a little of the system's second accent colour into a dark colour.
export function tint(hex: string): string {
  if (!DYNAMIC_COLOUR_ENABLED || !state?.secondary) return hex;
  const channel = (value: string, index: number) => parseInt(value.slice(1 + index * 2, 3 + index * 2), 16);
  return `#${[0, 1, 2].map((index) => Math.round(channel(hex, index) * 0.73 + channel(state.secondary, index) * 0.27).toString(16).padStart(2, "0")).join("")}`;
}
