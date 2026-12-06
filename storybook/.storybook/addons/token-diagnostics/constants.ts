export const ADDON_ID = 'paragon/token-diagnostics';
export const PANEL_ID = `${ADDON_ID}/panel`;
export const INSPECT_TOOL_ID = `${ADDON_ID}/inspect-tool`;
export const HARDCODED_TOOL_ID = `${ADDON_ID}/hardcoded-tool`;

export const EVENTS = {
  DIAGNOSTICS_UPDATED: `${ADDON_ID}/diagnostics-updated`,
  REQUEST_DIAGNOSTICS: `${ADDON_ID}/request-diagnostics`,
  SET_OVERRIDE: `${ADDON_ID}/set-override`,
  RESET_OVERRIDE: `${ADDON_ID}/reset-override`,
  RESET_ALL_OVERRIDES: `${ADDON_ID}/reset-all-overrides`,
  SET_INSPECT_MODE: `${ADDON_ID}/set-inspect-mode`,
  CLEAR_ELEMENT_SELECTION: `${ADDON_ID}/clear-element-selection`,
  HIGHLIGHT_SELECTORS: `${ADDON_ID}/highlight-selectors`,
  SET_HARDCODED_OVERLAY: `${ADDON_ID}/set-hardcoded-overlay`,
};
