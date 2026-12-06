export interface CssUsage {
  selector: string;
  baseSelector: string;
  property: string;
  states: string[];
  scssOrigin: string;
  scssComponent: string | null;
  viaCssVar?: string;
  viaToken?: string;
}

export interface TokenModify {
  type: 'color-yiq' | 'darken' | 'lighten' | 'mix' | 'alpha' | 'str-replace' | string;
  amount?: number;
  otherColor?: string;
  light?: string;
  dark?: string;
  threshold?: number;
  toReplace?: string;
  replaceWith?: string;
}

export interface ManifestToken {
  path: string;
  cssVar: string;
  type: string;
  category: string;
  description: string;
  sourceScssVar?: string | null;
  sourceFile: string;
  layer: string;
  tier: string;
  component: string | null;
  rawValue: unknown;
  values: Record<string, string>;
  modify: TokenModify[] | null;
  outputReferences: boolean;
  references: string[];
  referencedBy: string[];
  directCssUsages: CssUsage[];
  transitiveCssUsages: CssUsage[];
  utilityUsages?: Array<{ selector: string; property: string; scssOrigin: string }>;
  customMediaUsages?: Array<{ atRule: string; scssOrigin: string }>;
  states: string[];
  diagnostics: string[];
}

export interface HardcodedFinding {
  component: string;
  selector: string;
  property: string;
  value: string;
  reason: 'hardcoded-color' | 'hardcoded-dimension' | string;
  scssOrigin: string;
}

export interface ManifestComponent {
  directTokens: string[];
  inheritedStyleComponents: string[];
  composedComponents: string[];
  hardcodedValues: HardcodedFinding[];
}

export interface TokenManifest {
  generatedAt: string;
  summary: {
    totalTokens: number;
    unusedTokens: number;
    noDirectUsageTokens: number;
    multiStateTokens: number;
    unmatchedCssVars: number;
    hardcodedValues: number;
  };
  tokens: Record<string, ManifestToken>;
  components: Record<string, ManifestComponent>;
  unmatchedCssVars: string[];
  hardcodedValues: HardcodedFinding[];
}

export type TokenRelation = 'direct' | 'inherited' | 'dom-matched';

export interface ActiveTokenEntry {
  token: ManifestToken;
  matchedElementCount: number;
  matchedStates: string[];
  relation: TokenRelation;
  inheritedFrom: string | null;
}

export interface DormantTokenEntry {
  token: ManifestToken;
  relation: TokenRelation;
  inheritedFrom: string | null;
}

export interface MatchedHardcodedEntry extends HardcodedFinding {
  key: string;
  baseSelector: string;
  matchedElementCount: number;
  scope: 'primary' | 'composed';
}

export interface SelectedElementInfo {
  label: string;
  tagName: string;
  classList: string[];
  matchedTokenPaths: string[];
  matchedHardcodedKeys: string[];
}

export interface DiagnosticsSnapshot {
  storyId: string;
  components: string[];
  primaryComponents: string[];
  composedComponents: string[];
  activeTokens: ActiveTokenEntry[];
  dormantTokens: DormantTokenEntry[];
  hardcodedRules: MatchedHardcodedEntry[];
  overrides: Record<string, string>;
  cascadedOverrides: Record<string, string>;
  inspectMode: boolean;
  hardcodedOverlay: boolean;
  selectedElement: SelectedElementInfo | null;
  warningCount: number;
}

export interface HighlightSelectorTarget {
  baseSelector: string;
  states: string[];
}

export interface HighlightSelectorsPayload {
  selectors: HighlightSelectorTarget[] | null;
}
