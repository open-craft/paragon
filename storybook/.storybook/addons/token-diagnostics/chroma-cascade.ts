import chroma from 'chroma-js';
import type { TokenManifest, TokenModify } from './types';

// Defaults matching tokens/src/core/global/other.json & tokens/src/themes/light/global/other.json
const DEFAULT_YIQ_THRESHOLD = 128;
const DEFAULT_YIQ_DARK = '#454545';
const DEFAULT_YIQ_LIGHT = '#FFFFFF';
const RESERVED_COLOR_VALUES = new Set([
  'inherit',
  'initial',
  'revert',
  'unset',
  'currentColor',
  'none',
  'transparent',
]);

/**
 * Mirrors SASS `lighten($color, $amount)` used in `tokens/sass-helpers.js`.
 */
function sassLighten(color: chroma.Color, hslPercent: number): chroma.Color {
  return color.set('hsl.l', color.get('hsl.l') + hslPercent);
}

/**
 * Mirrors SASS `darken($color, $amount)` used in `tokens/sass-helpers.js`.
 */
function sassDarken(color: chroma.Color, hslPercent: number): chroma.Color {
  return sassLighten(color, -hslPercent);
}

/**
 * Resolves a `{token.path}` string or literal color against the effective values map.
 */
function resolveColorRef(
  valueOrRef: string | undefined,
  effectiveValues: Record<string, string>,
): string | undefined {
  if (!valueOrRef || typeof valueOrRef !== 'string') {
    return valueOrRef;
  }
  const refMatch = valueOrRef.trim().match(/^\{([^}]+)\}$/);
  if (refMatch) {
    const cleaned = refMatch[1].trim().replace(/\.value$/, '');
    return effectiveValues[cleaned] || valueOrRef;
  }
  return valueOrRef;
}

/**
 * Browser-safe port of `colorYiq` from `tokens/sass-helpers.js`.
 */
function colorYiq({
  backgroundColor,
  light,
  dark,
  threshold,
}: {
  backgroundColor: chroma.Color;
  light?: string;
  dark?: string;
  threshold?: number;
}): chroma.Color {
  const contrastThreshold = threshold ?? DEFAULT_YIQ_THRESHOLD;
  const lightColor = light || DEFAULT_YIQ_LIGHT;
  const darkColor = dark || DEFAULT_YIQ_DARK;

  const [r, g, b] = backgroundColor.rgb();
  const yiq = ((r * 299) + (g * 587) + (b * 114)) * 0.001;

  let result = yiq >= contrastThreshold ? chroma(darkColor) : chroma(lightColor);
  const maxAttempts = 10;

  if (yiq >= contrastThreshold) {
    let attempts = 1;
    while (chroma.contrast(backgroundColor, result) < 4.5 && attempts <= maxAttempts) {
      result = result.darken(0.1);
      attempts += 1;
    }
    return result;
  }

  let attempts = 1;
  while (chroma.contrast(backgroundColor, result) < 4.5 && attempts <= maxAttempts) {
    result = result.brighten(0.1);
    attempts += 1;
  }
  return result;
}

/**
 * Evaluates a token's `modify` pipeline in-browser. Returns `null` if the
 * current base value cannot be parsed (e.g. while the user is mid-typing).
 */
export function applyModifiers(
  baseValue: string,
  modify: TokenModify[],
  effectiveValues: Record<string, string>,
): string | null {
  if (!baseValue || typeof baseValue !== 'string') {
    return null;
  }
  const trimmed = baseValue.trim();
  if (RESERVED_COLOR_VALUES.has(trimmed)) {
    return trimmed;
  }

  if (modify.length > 0 && modify[0].type === 'str-replace') {
    const { toReplace = '', replaceWith = '' } = modify[0];
    return trimmed.replaceAll(toReplace, replaceWith);
  }

  try {
    let color = chroma(trimmed);

    modify.forEach((modifier) => {
      const { type, amount = 0, otherColor } = modifier;
      switch (type) {
        case 'mix': {
          const resolvedOther = resolveColorRef(otherColor, effectiveValues);
          if (resolvedOther) {
            color = color.mix(resolvedOther, amount, 'rgb');
          }
          break;
        }
        case 'color-yiq': {
          const resolvedLight = resolveColorRef(modifier.light, effectiveValues);
          const resolvedDark = resolveColorRef(modifier.dark, effectiveValues);
          color = colorYiq({
            backgroundColor: color,
            light: resolvedLight,
            dark: resolvedDark,
            threshold: modifier.threshold,
          });
          break;
        }
        case 'darken':
          color = sassDarken(color, amount);
          break;
        case 'lighten':
          color = sassLighten(color, amount);
          break;
        default: {
          const fn = (color as unknown as Record<string, ((val: number) => chroma.Color) | undefined>)[type];
          if (typeof fn === 'function') {
            color = fn.call(color, amount);
          }
          break;
        }
      }
    });

    return color.hex('rgba').toUpperCase();
  } catch {
    return null;
  }
}

/**
 * Resolves a token's pre-modify input value from `effectiveValues` using its
 * `{reference}` or falling back to its resolved theme value.
 */
function resolveBaseInputValue(
  rawValue: unknown,
  fallbackValue: string | undefined,
  effectiveValues: Record<string, string>,
): string | undefined {
  if (typeof rawValue === 'string') {
    const refMatch = rawValue.trim().match(/^\{([^}]+)\}$/);
    if (refMatch) {
      const refPath = refMatch[1].trim().replace(/\.value$/, '');
      if (effectiveValues[refPath]) {
        return effectiveValues[refPath];
      }
    }
  }
  return fallbackValue;
}

/**
 * Computes `<style>` CSS overrides for user-edited tokens plus any transitive
 * `modify` tokens (`darken`, `lighten`, `mix`, `alpha`, `color-yiq`) that do
 * not use `var()` references in compiled CSS.
 */
export function computeOverrideStyles(
  manifest: TokenManifest,
  userOverrides: Record<string, string>,
  theme = 'light',
): {
    cssText: string;
    cssVarMap: Record<string, string>;
    cascadedOverrides: Record<string, string>;
  } {
  const overrideEntries = Object.entries(userOverrides).filter(([, val]) => val !== undefined && val !== '');
  if (overrideEntries.length === 0) {
    return { cssText: '', cssVarMap: {}, cascadedOverrides: {} };
  }

  const effectiveValues: Record<string, string> = {};
  Object.values(manifest.tokens).forEach((token) => {
    const themeVal = token.values?.[theme] ?? Object.values(token.values || {})[0];
    if (typeof themeVal === 'string') {
      effectiveValues[token.path] = themeVal;
    }
  });

  const cssVarMap: Record<string, string> = {};
  const cascadedOverrides: Record<string, string> = {};
  const queue: string[] = [];
  const visited = new Set<string>();

  overrideEntries.forEach(([tokenPath, value]) => {
    const token = manifest.tokens[tokenPath];
    if (!token) {
      return;
    }
    effectiveValues[tokenPath] = value;
    cssVarMap[token.cssVar] = value;
    visited.add(tokenPath);
    (token.referencedBy || []).forEach((dep) => queue.push(dep));
  });

  while (queue.length > 0) {
    const depPath = queue.shift() as string;
    const depToken = !visited.has(depPath) ? manifest.tokens[depPath] : undefined;
    if (depToken) {
      visited.add(depPath);

      const baseInput = resolveBaseInputValue(
        depToken.rawValue,
        effectiveValues[depPath],
        effectiveValues,
      );

      if (depToken.modify && depToken.modify.length > 0 && baseInput) {
        const recomputed = applyModifiers(baseInput, depToken.modify, effectiveValues);
        if (recomputed) {
          effectiveValues[depPath] = recomputed;
          cascadedOverrides[depPath] = recomputed;
          cssVarMap[depToken.cssVar] = recomputed;
        }
      } else if (baseInput && depToken.outputReferences === false) {
        effectiveValues[depPath] = baseInput;
        cascadedOverrides[depPath] = baseInput;
        cssVarMap[depToken.cssVar] = baseInput;
      } else if (baseInput) {
        // Standard alias token updates natively via `var(--...)` in CSS,
        // but keep `effectiveValues` updated for downstream `modify` tokens.
        effectiveValues[depPath] = baseInput;
      }

      (depToken.referencedBy || []).forEach((nextDep) => {
        if (!visited.has(nextDep)) {
          queue.push(nextDep);
        }
      });
    }
  }

  const declarations = Object.entries(cssVarMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cssVar, val]) => `  ${cssVar}: ${val};`)
    .join('\n');

  return {
    cssText: declarations ? `:root {\n${declarations}\n}` : '',
    cssVarMap,
    cascadedOverrides,
  };
}

/**
 * Converts flat token dot-paths into a nested `@edx/brand`-compatible token JSON object.
 */
export function buildBrandOverridesJson(
  userOverrides: Record<string, string>,
  manifest?: TokenManifest,
): Record<string, unknown> {
  const root: Record<string, unknown> = {};

  Object.entries(userOverrides)
    .sort(([a], [b]) => a.localeCompare(b))
    .forEach(([tokenPath, value]) => {
      const segments = tokenPath.split('.');
      let cursor = root;
      for (let i = 0; i < segments.length - 1; i += 1) {
        const seg = segments[i];
        if (!cursor[seg] || typeof cursor[seg] !== 'object') {
          cursor[seg] = {};
        }
        cursor = cursor[seg] as Record<string, unknown>;
      }
      const leafKey = segments[segments.length - 1];
      const tokenType = manifest?.tokens?.[tokenPath]?.type;
      const leaf: Record<string, unknown> = { $value: value };
      if (tokenType && tokenType !== 'other') {
        leaf.$type = tokenType;
      }
      cursor[leafKey] = leaf;
    });

  return root;
}
