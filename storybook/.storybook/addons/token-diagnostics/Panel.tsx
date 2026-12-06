import React, { useEffect, useMemo, useState } from 'react';
import { addons, useChannel } from 'storybook/manager-api';
import { STORY_RENDERED } from 'storybook/internal/core-events';
import { useTheme } from 'storybook/theming/emotion';
import type { StorybookTheme } from 'storybook/theming/emotion';
import { EVENTS } from './constants';
import { buildBrandOverridesJson } from './chroma-cascade';
import type {
  ActiveTokenEntry,
  CssUsage,
  DiagnosticsSnapshot,
  DormantTokenEntry,
  ManifestToken,
  MatchedHardcodedEntry,
} from './types';

type SubTab = 'tokens' | 'issues' | 'hardcoded';

interface Palette {
  isDark: boolean;
  bg: string;
  barBg: string;
  drawerBg: string;
  hoverBg: string;
  border: string;
  text: string;
  muted: string;
  inputBg: string;
  error: string;
  errorBg: string;
  warn: string;
  warnBg: string;
  info: string;
  infoBg: string;
  success: string;
  successBg: string;
}

interface IssueSummary {
  level: 'error' | 'warn' | 'info';
  shortLabel: string;
  detail: string;
}

const STATE_OPTIONS = [
  { value: 'all', label: 'All states' },
  { value: 'base', label: 'base' },
  { value: 'hover', label: ':hover' },
  { value: 'focus', label: ':focus' },
  { value: 'active', label: ':active' },
  { value: 'disabled', label: ':disabled' },
] as const;

const CATEGORY_ORDER = [
  'color',
  'border-color',
  'size',
  'spacing',
  'typography',
  'other',
];

function getPalette(theme: StorybookTheme): Palette {
  const isDark = theme.base === 'dark';
  return {
    isDark,
    bg: theme.background?.content || (isDark ? '#1b1c1d' : '#ffffff'),
    barBg: theme.barBg || (isDark ? '#222426' : '#f6f8fa'),
    drawerBg: isDark ? 'rgba(255,255,255,0.03)' : '#f8f9fb',
    hoverBg: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
    border: theme.appBorderColor || (isDark ? 'rgba(255,255,255,0.12)' : '#d9dadb'),
    text: theme.color?.defaultText || (isDark ? '#e6edf3' : '#1f2328'),
    muted: isDark ? '#9198a1' : '#57606a',
    inputBg: isDark ? 'rgba(255,255,255,0.05)' : '#ffffff',
    error: isDark ? '#ff7b72' : '#cf222e',
    errorBg: isDark ? 'rgba(255,123,114,0.16)' : 'rgba(207,34,46,0.10)',
    warn: isDark ? '#e3b341' : '#9a6700',
    warnBg: isDark ? 'rgba(227,179,65,0.16)' : 'rgba(191,135,0,0.12)',
    info: isDark ? '#58a6ff' : '#0969da',
    infoBg: isDark ? 'rgba(88,166,255,0.16)' : 'rgba(9,105,218,0.10)',
    success: isDark ? '#3fb950' : '#1a7f37',
    successBg: isDark ? 'rgba(63,185,80,0.16)' : 'rgba(26,127,55,0.10)',
  };
}

function stepDimensionValue(value: string, delta: number): string | null {
  const match = value.trim().match(/^(-?\d*\.?\d+)(px|rem|em)$/i);
  if (!match) {
    return null;
  }
  const num = parseFloat(match[1]);
  const unit = match[2];
  const step = unit.toLowerCase() === 'rem' || unit.toLowerCase() === 'em' ? 0.125 : 1;
  const next = Math.max(0, Math.round((num + delta * step) * 1000) / 1000);
  return `${next}${unit}`;
}

function isColorToken(token: ManifestToken, currentValue: string): boolean {
  const trimmed = currentValue.trim();
  if (token.type === 'color' || token.category === 'color' || token.category === 'border-color') {
    return /^#[0-9a-fA-F]{3,8}$/i.test(trimmed) || /^rgba?\(/i.test(trimmed);
  }
  return /^#[0-9a-fA-F]{6,8}$/i.test(trimmed);
}

function toPickerHex(value: string): string {
  const trimmed = value.trim();
  const shortHex = trimmed.match(/^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/);
  if (shortHex) {
    return `#${shortHex[1]}${shortHex[1]}${shortHex[2]}${shortHex[2]}${shortHex[3]}${shortHex[3]}`;
  }
  const fullHex = trimmed.match(/^#([0-9a-fA-F]{6})/);
  if (fullHex) {
    return `#${fullHex[1]}`;
  }
  return '#000000';
}

function mergePickerHexWithAlpha(pickedHex: string, currentValue: string): string {
  const upperRgb = pickedHex.toUpperCase();
  const eightDigitMatch = currentValue.trim().match(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})$/);
  if (eightDigitMatch && eightDigitMatch[1].toUpperCase() !== 'FF') {
    return `${upperRgb}${eightDigitMatch[1].toUpperCase()}`;
  }
  return upperRgb;
}

function formatCategoryLabel(category: string): string {
  if (!category) {
    return 'Other';
  }
  return category
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatHumanDiagnostic(diag: string): string {
  if (diag === 'unused') {
    return 'Unused: no matching CSS, utility, or media rule';
  }
  if (diag === 'no-direct-usage') {
    return 'Alias trap: no direct SCSS var() usage; reached only through an alias';
  }
  if (diag.startsWith('variant-only:')) {
    return `Variant-only: applies only inside ${diag.slice('variant-only:'.length)}`;
  }
  if (diag.startsWith('shared-across-states:')) {
    const states = diag.slice('shared-across-states:'.length).split(',').join(', ');
    return `Shared across states (${states})`;
  }
  if (diag.startsWith('cross-variant:')) {
    const variants = diag.slice('cross-variant:'.length).split(',').join(' & ');
    return `Cross-variant blast radius (${variants})`;
  }
  return diag;
}

function getPrimaryIssueSummary(diagnostics: string[]): IssueSummary | null {
  if (!diagnostics || diagnostics.length === 0) {
    return null;
  }
  if (diagnostics.includes('unused')) {
    return {
      level: 'error',
      shortLabel: 'Unused',
      detail: diagnostics.map(formatHumanDiagnostic).join(' • '),
    };
  }
  if (diagnostics.includes('no-direct-usage')) {
    return {
      level: 'warn',
      shortLabel: 'Alias trap',
      detail: diagnostics.map(formatHumanDiagnostic).join(' • '),
    };
  }
  const variantOnly = diagnostics.find((d) => d.startsWith('variant-only:'));
  if (variantOnly) {
    return {
      level: 'warn',
      shortLabel: 'Variant-only',
      detail: diagnostics.map(formatHumanDiagnostic).join(' • '),
    };
  }
  const wideBlast = diagnostics.find(
    (d) => d.startsWith('shared-across-states:') || d.startsWith('cross-variant:'),
  );
  if (wideBlast) {
    return {
      level: 'info',
      shortLabel: 'Wide blast',
      detail: diagnostics.map(formatHumanDiagnostic).join(' • '),
    };
  }
  return null;
}

function formatHardcodedReason(reason: string): string {
  if (reason === 'hardcoded-dimension') {
    return 'dimension';
  }
  if (reason === 'hardcoded-color') {
    return 'color';
  }
  return reason;
}

function CopyTextButton({
  text,
  displayText,
  palette,
  monospace = true,
  title,
}: {
  text: string;
  displayText?: string;
  palette: Palette;
  monospace?: boolean;
  title?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={title || `Copy ${text}`}
      style={{
        border: 'none',
        background: 'transparent',
        padding: 0,
        margin: 0,
        cursor: 'pointer',
        color: copied ? palette.success : palette.muted,
        fontFamily: monospace ? 'monospace' : 'inherit',
        fontSize: 11,
        textAlign: 'left',
        textDecoration: 'underline',
        textDecorationStyle: 'dotted',
        textUnderlineOffset: 2,
      }}
    >
      {copied ? `Copied ${displayText || text}` : (displayText || text)}
    </button>
  );
}

function TargetHighlightButton({
  usages,
  palette,
  onHover,
  onLeave,
}: {
  usages: CssUsage[];
  palette: Palette;
  onHover: (usages: CssUsage[]) => void;
  onLeave: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  if (usages.length === 0) {
    return null;
  }

  return (
    <button
      type="button"
      aria-label="Highlight affected elements on canvas"
      title={`Highlight ${usages.length} CSS rule targets on canvas`}
      onMouseEnter={() => {
        setHovered(true);
        onHover(usages);
      }}
      onMouseLeave={() => {
        setHovered(false);
        onLeave();
      }}
      onFocus={() => onHover(usages)}
      onBlur={onLeave}
      style={{
        width: 22,
        height: 22,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 4,
        border: `1px solid ${hovered ? palette.info : 'transparent'}`,
        backgroundColor: hovered ? palette.infoBg : 'transparent',
        color: hovered ? palette.info : palette.muted,
        cursor: 'pointer',
        padding: 0,
        flexShrink: 0,
      }}
    >
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="8" cy="8" r="5.5" />
        <circle cx="8" cy="8" r="2" />
      </svg>
    </button>
  );
}

function TokenEditorControls({
  token,
  effectiveValue,
  isModified,
  palette,
  compact = false,
  onSet,
  onReset,
}: {
  token: ManifestToken;
  effectiveValue: string;
  isModified: boolean;
  palette: Palette;
  compact?: boolean;
  onSet: (tokenPath: string, value: string) => void;
  onReset: (tokenPath: string) => void;
}) {
  const showColorPicker = isColorToken(token, effectiveValue);
  const canStep = Boolean(stepDimensionValue(effectiveValue, 1));

  return (
    <div style={{
      display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0,
    }}
    >
      {showColorPicker && (
        <input
          type="color"
          aria-label={`Color picker for ${token.path}`}
          value={toPickerHex(effectiveValue)}
          onChange={(e) => onSet(
            token.path,
            mergePickerHexWithAlpha(e.target.value, effectiveValue),
          )}
          style={{
            width: 22,
            height: 22,
            padding: 0,
            border: `1px solid ${palette.border}`,
            borderRadius: 4,
            cursor: 'pointer',
            backgroundColor: 'transparent',
          }}
        />
      )}
      <input
        type="text"
        aria-label={`Value for ${token.path}`}
        value={effectiveValue}
        onChange={(e) => onSet(token.path, e.target.value)}
        style={{
          width: compact ? 104 : 122,
          height: 22,
          padding: '0 6px',
          borderRadius: 4,
          border: `1px solid ${isModified ? palette.info : palette.border}`,
          fontFamily: 'monospace',
          fontSize: 11,
          backgroundColor: palette.inputBg,
          color: palette.text,
          boxSizing: 'border-box',
        }}
      />
      {!compact && canStep && (
        <>
          <button
            type="button"
            aria-label={`Decrease ${token.path}`}
            onClick={() => {
              const stepped = stepDimensionValue(effectiveValue, -1);
              if (stepped) {
                onSet(token.path, stepped);
              }
            }}
            style={{
              width: 20,
              height: 22,
              padding: 0,
              borderRadius: 4,
              border: `1px solid ${palette.border}`,
              background: 'transparent',
              color: palette.text,
              cursor: 'pointer',
              fontSize: 12,
              lineHeight: '20px',
            }}
          >
            -
          </button>
          <button
            type="button"
            aria-label={`Increase ${token.path}`}
            onClick={() => {
              const stepped = stepDimensionValue(effectiveValue, 1);
              if (stepped) {
                onSet(token.path, stepped);
              }
            }}
            style={{
              width: 20,
              height: 22,
              padding: 0,
              borderRadius: 4,
              border: `1px solid ${palette.border}`,
              background: 'transparent',
              color: palette.text,
              cursor: 'pointer',
              fontSize: 12,
              lineHeight: '20px',
            }}
          >
            +
          </button>
        </>
      )}
      {isModified && (
        <button
          type="button"
          title={`Reset ${token.path}`}
          aria-label={`Reset ${token.path}`}
          onClick={() => onReset(token.path)}
          style={{
            height: 22,
            padding: '0 6px',
            borderRadius: 4,
            border: `1px solid ${palette.border}`,
            background: 'transparent',
            color: palette.error,
            cursor: 'pointer',
            fontSize: 11,
          }}
        >
          Reset
        </button>
      )}
    </div>
  );
}

function TokenRow({
  entry,
  snapshot,
  palette,
  isExpanded,
  onToggleExpand,
  onSetOverride,
  onResetOverride,
  onHoverTarget,
  onLeaveTarget,
}: {
  entry: ActiveTokenEntry;
  snapshot: DiagnosticsSnapshot;
  palette: Palette;
  isExpanded: boolean;
  onToggleExpand: (tokenPath: string) => void;
  onSetOverride: (tokenPath: string, value: string) => void;
  onResetOverride: (tokenPath: string) => void;
  onHoverTarget: (usages: CssUsage[]) => void;
  onLeaveTarget: () => void;
}) {
  const {
    token,
    matchedElementCount,
    matchedStates,
    relation,
    inheritedFrom,
  } = entry;

  const defaultValue = token.values?.light ?? Object.values(token.values || {})[0] ?? '';
  const userValue = snapshot.overrides[token.path];
  const cascadedValue = snapshot.cascadedOverrides[token.path];
  const effectiveValue = userValue ?? cascadedValue ?? defaultValue;
  const isModified = userValue !== undefined;
  const isCascaded = !isModified && cascadedValue !== undefined;

  const nonBaseStates = matchedStates.filter((s) => s !== 'base');
  const issue = getPrimaryIssueSummary(token.diagnostics);
  const allUsages = [...(token.directCssUsages || []), ...(token.transitiveCssUsages || [])];

  const issueColorMap: Record<IssueSummary['level'], string> = {
    error: palette.error,
    warn: palette.warn,
    info: palette.info,
  };

  return (
    <div style={{ borderBottom: `1px solid ${palette.border}` }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          minHeight: 32,
          padding: '4px 8px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            minWidth: 0,
            flex: '1 1 auto',
            overflow: 'hidden',
          }}
        >
          <button
            type="button"
            onClick={() => onToggleExpand(token.path)}
            title={token.path}
            style={{
              border: 'none',
              background: 'transparent',
              padding: 0,
              cursor: 'pointer',
              color: palette.text,
              fontFamily: 'monospace',
              fontWeight: 600,
              fontSize: 12,
              textAlign: 'left',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {`${isExpanded ? '▾' : '▸'} ${token.path}`}
          </button>

          {relation === 'inherited' && inheritedFrom && (
            <span style={{ color: palette.muted, fontSize: 11, whiteSpace: 'nowrap' }}>
              {`· ${inheritedFrom}`}
            </span>
          )}
          {relation === 'dom-matched' && (
            <span style={{ color: palette.muted, fontSize: 11, whiteSpace: 'nowrap' }}>
              · composed
            </span>
          )}
          {nonBaseStates.length > 0 && (
            <span
              style={{
                color: palette.muted,
                fontFamily: 'monospace',
                fontSize: 11,
                whiteSpace: 'nowrap',
              }}
            >
              {nonBaseStates.map((s) => `:${s}`).join(' ')}
            </span>
          )}
          {isModified && (
            <span style={{
              color: palette.info, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap',
            }}
            >
              modified
            </span>
          )}
          {isCascaded && (
            <span style={{ color: palette.info, fontSize: 11, whiteSpace: 'nowrap' }}>
              cascaded
            </span>
          )}
          {issue && (
            <span
              title={issue.detail}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                fontWeight: 500,
                color: issueColorMap[issue.level],
                whiteSpace: 'nowrap',
              }}
            >
              <span>●</span>
              <span>{issue.shortLabel}</span>
            </span>
          )}
        </div>

        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0,
        }}
        >
          <span
            style={{
              color: palette.muted,
              fontSize: 11,
              fontVariantNumeric: 'tabular-nums',
              minWidth: 52,
              textAlign: 'right',
            }}
          >
            {`${matchedElementCount} ${matchedElementCount === 1 ? 'node' : 'nodes'}`}
          </span>
          <TokenEditorControls
            token={token}
            effectiveValue={effectiveValue}
            isModified={isModified}
            palette={palette}
            onSet={onSetOverride}
            onReset={onResetOverride}
          />
          <TargetHighlightButton
            usages={allUsages}
            palette={palette}
            onHover={onHoverTarget}
            onLeave={onLeaveTarget}
          />
        </div>
      </div>

      {isExpanded && (
        <div
          style={{
            margin: '0 8px 8px 20px',
            padding: '8px 10px',
            borderRadius: 4,
            backgroundColor: palette.drawerBg,
            border: `1px solid ${palette.border}`,
            fontSize: 11,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{
            display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center',
          }}
          >
            <span>
              <strong style={{ color: palette.muted }}>CSS var: </strong>
              <CopyTextButton text={token.cssVar} palette={palette} />
            </span>
            <span>
              <strong style={{ color: palette.muted }}>Source: </strong>
              <CopyTextButton text={token.sourceFile} palette={palette} />
            </span>
            <span>
              <strong style={{ color: palette.muted }}>Default: </strong>
              <span style={{ fontFamily: 'monospace' }}>{defaultValue}</span>
            </span>
            <span>
              <strong style={{ color: palette.muted }}>Raw: </strong>
              <span style={{ fontFamily: 'monospace' }}>{JSON.stringify(token.rawValue)}</span>
            </span>
          </div>

          {token.diagnostics.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {token.diagnostics.map((d) => (
                <div key={d} style={{ color: palette.warn }}>
                  {`• ${formatHumanDiagnostic(d)}`}
                </div>
              ))}
            </div>
          )}

          {(token.references.length > 0 || token.referencedBy.length > 0) && (
            <div style={{
              display: 'flex', gap: 16, flexWrap: 'wrap', color: palette.muted,
            }}
            >
              {token.references.length > 0 && (
                <span>{`Refs: ${token.references.join(', ')}`}</span>
              )}
              {token.referencedBy.length > 0 && (
                <span>{`Referenced by: ${token.referencedBy.join(', ')}`}</span>
              )}
            </div>
          )}

          <div>
            <div style={{ fontWeight: 600, marginBottom: 3, color: palette.muted }}>
              {`CSS Usages (${allUsages.length})`}
            </div>
            {allUsages.slice(0, 20).map((u) => (
              <div
                key={`${u.scssOrigin}|${u.selector}|${u.property}|${u.viaToken || ''}|${u.viaCssVar || ''}`}
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                  gap: 12,
                  fontFamily: 'monospace',
                  color: palette.text,
                  padding: '1px 0',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {`${u.selector} { ${u.property} }`}
                  {u.viaToken ? ` (via ${u.viaToken})` : ''}
                  {u.viaCssVar ? ` (via ${u.viaCssVar})` : ''}
                </span>
                <CopyTextButton text={u.scssOrigin} palette={palette} />
              </div>
            ))}
            {allUsages.length > 20 && (
              <div style={{ color: palette.muted }}>{`...and ${allUsages.length - 20} more rules`}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function IssueGroup({
  title,
  description,
  level,
  entries,
  defaultOpen = true,
  snapshot,
  palette,
  onSetOverride,
  onResetOverride,
  onJumpToToken,
  onHoverTarget,
  onLeaveTarget,
}: {
  title: string;
  description: string;
  level: 'error' | 'warn' | 'info' | 'neutral';
  entries: Array<ActiveTokenEntry | DormantTokenEntry>;
  defaultOpen?: boolean;
  snapshot: DiagnosticsSnapshot;
  palette: Palette;
  onSetOverride: (tokenPath: string, value: string) => void;
  onResetOverride: (tokenPath: string) => void;
  onJumpToToken: (tokenPath: string) => void;
  onHoverTarget: (usages: CssUsage[]) => void;
  onLeaveTarget: () => void;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  if (entries.length === 0) {
    return null;
  }

  const accentMap: Record<'error' | 'warn' | 'info' | 'neutral', string> = {
    error: palette.error,
    warn: palette.warn,
    info: palette.info,
    neutral: palette.muted,
  };
  const accent = accentMap[level];

  return (
    <div style={{ marginBottom: 12, border: `1px solid ${palette.border}`, borderRadius: 4 }}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '6px 10px',
          border: 'none',
          borderBottom: isOpen ? `1px solid ${palette.border}` : 'none',
          backgroundColor: palette.barBg,
          color: palette.text,
          cursor: 'pointer',
          textAlign: 'left',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: accent, fontWeight: 700, fontSize: 12 }}>
            {`${isOpen ? '▾' : '▸'} ${title} (${entries.length})`}
          </span>
          <span style={{ color: palette.muted, fontSize: 11 }}>{description}</span>
        </div>
      </button>

      {isOpen && (
        <div>
          {entries.map((entry) => {
            const { token, relation, inheritedFrom } = entry;
            const isActiveInDom = 'matchedElementCount' in entry;
            const allUsages = [...(token.directCssUsages || []), ...(token.transitiveCssUsages || [])];
            const firstOrigin = allUsages[0]?.scssOrigin || token.sourceFile;

            const defaultValue = token.values?.light ?? Object.values(token.values || {})[0] ?? '';
            const userValue = snapshot.overrides[token.path];
            const cascadedValue = snapshot.cascadedOverrides[token.path];
            const effectiveValue = userValue ?? cascadedValue ?? defaultValue;
            const isModified = userValue !== undefined;

            let summaryText = '';
            if (token.directCssUsages.length === 0 && token.transitiveCssUsages.length > 0) {
              summaryText = token.transitiveCssUsages
                .slice(0, 2)
                .map((u) => `via ${u.viaToken} → ${u.selector}`)
                .join(' · ');
            } else if (token.directCssUsages.length > 0) {
              summaryText = token.directCssUsages
                .slice(0, 2)
                .map((u) => `${u.selector} { ${u.property} }`)
                .join(' · ');
              if (token.directCssUsages.length > 2) {
                summaryText += ` (+${token.directCssUsages.length - 2} more)`;
              }
            } else {
              summaryText = `Declared in ${token.sourceFile} — not referenced in compiled CSS`;
            }

            return (
              <div
                key={token.path}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '6px 10px',
                  borderBottom: `1px solid ${palette.border}`,
                }}
              >
                <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                  }}
                  >
                    <span style={{ fontFamily: 'monospace', fontWeight: 600, fontSize: 12 }}>
                      {token.path}
                    </span>
                    {relation === 'inherited' && inheritedFrom && (
                      <span style={{ color: palette.muted, fontSize: 11 }}>{`· ${inheritedFrom}`}</span>
                    )}
                    {relation === 'dom-matched' && (
                      <span style={{ color: palette.muted, fontSize: 11 }}>· composed</span>
                    )}
                    <span style={{ color: palette.muted, fontSize: 11 }}>
                      {`${allUsages.length} ${allUsages.length === 1 ? 'rule' : 'rules'}`}
                    </span>
                    <CopyTextButton text={firstOrigin} palette={palette} />
                  </div>
                  <div
                    style={{
                      color: palette.muted,
                      fontFamily: 'monospace',
                      fontSize: 11,
                      marginTop: 2,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                    title={summaryText}
                  >
                    {summaryText}
                  </div>
                </div>

                <div style={{
                  display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0,
                }}
                >
                  {isActiveInDom && (
                    <>
                      <TokenEditorControls
                        token={token}
                        effectiveValue={effectiveValue}
                        isModified={isModified}
                        palette={palette}
                        compact
                        onSet={onSetOverride}
                        onReset={onResetOverride}
                      />
                      <button
                        type="button"
                        onClick={() => onJumpToToken(token.path)}
                        title="Open and expand this token in the Tokens tab"
                        style={{
                          height: 22,
                          padding: '0 8px',
                          borderRadius: 4,
                          border: `1px solid ${palette.border}`,
                          background: 'transparent',
                          color: palette.info,
                          cursor: 'pointer',
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      >
                        Edit →
                      </button>
                    </>
                  )}
                  <TargetHighlightButton
                    usages={allUsages}
                    palette={palette}
                    onHover={onHoverTarget}
                    onLeave={onLeaveTarget}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TokenDiagnosticsPanel() {
  const theme = useTheme() as StorybookTheme;
  const palette = useMemo(() => getPalette(theme), [theme]);

  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<SubTab>('tokens');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [stateFilter, setStateFilter] = useState('all');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [modifiedOnly, setModifiedOnly] = useState(false);
  const [includeComposed, setIncludeComposed] = useState(false);
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>({});
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [copiedBrand, setCopiedBrand] = useState(false);

  const emit = useChannel(
    {
      [EVENTS.DIAGNOSTICS_UPDATED]: (data: DiagnosticsSnapshot) => {
        setSnapshot(data);
      },
      [STORY_RENDERED]: () => {
        addons.getChannel().emit(EVENTS.REQUEST_DIAGNOSTICS);
      },
    },
    [],
  );

  useEffect(() => {
    emit(EVENTS.REQUEST_DIAGNOSTICS);
  }, [emit]);

  const toggleExpand = (tokenPath: string) => {
    setExpandedPaths((prev) => ({ ...prev, [tokenPath]: !prev[tokenPath] }));
  };

  const toggleCategory = (category: string) => {
    setCollapsedCategories((prev) => ({ ...prev, [category]: !prev[category] }));
  };

  const handleSetOverride = (tokenPath: string, value: string) => {
    emit(EVENTS.SET_OVERRIDE, { tokenPath, value });
  };

  const handleResetOverride = (tokenPath: string) => {
    emit(EVENTS.RESET_OVERRIDE, { tokenPath });
  };

  const highlightUsages = (usages: CssUsage[]) => {
    emit(EVENTS.HIGHLIGHT_SELECTORS, {
      selectors: usages.map((u) => ({
        baseSelector: u.baseSelector,
        states: u.states || ['base'],
      })),
    });
  };

  const clearHighlight = () => {
    emit(EVENTS.HIGHLIGHT_SELECTORS, { selectors: null });
  };

  const handleJumpToToken = (tokenPath: string) => {
    setSearch(tokenPath);
    setCategoryFilter('all');
    setStateFilter('all');
    setIssuesOnly(false);
    setModifiedOnly(false);
    setExpandedPaths((prev) => ({ ...prev, [tokenPath]: true }));
    setActiveTab('tokens');
  };

  const handleCopyBrandJson = async () => {
    if (!snapshot) {
      return;
    }
    const payload = buildBrandOverridesJson(snapshot.overrides);
    const jsonText = JSON.stringify(payload, null, 2);
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopiedBrand(true);
      setTimeout(() => setCopiedBrand(false), 1800);
    } catch {
      setCopiedBrand(false);
    }
  };

  const availableCategories = useMemo(() => {
    if (!snapshot) {
      return [];
    }
    const cats = new Set<string>();
    snapshot.activeTokens.forEach((e) => {
      if (e.token.category) {
        cats.add(e.token.category);
      }
    });
    return Array.from(cats).sort((a, b) => {
      const idxA = CATEGORY_ORDER.indexOf(a);
      const idxB = CATEGORY_ORDER.indexOf(b);
      if (idxA !== -1 && idxB !== -1) {
        return idxA - idxB;
      }
      if (idxA !== -1) {
        return -1;
      }
      if (idxB !== -1) {
        return 1;
      }
      return a.localeCompare(b);
    });
  }, [snapshot]);

  const domMatchedCount = useMemo(() => {
    if (!snapshot) {
      return 0;
    }
    return snapshot.activeTokens.filter((e) => e.relation === 'dom-matched').length;
  }, [snapshot]);

  const filteredActiveTokens = useMemo(() => {
    if (!snapshot) {
      return [];
    }
    const query = search.trim().toLowerCase();
    const selectedSet = snapshot.selectedElement
      ? new Set(snapshot.selectedElement.matchedTokenPaths)
      : null;

    return snapshot.activeTokens.filter((entry) => {
      // Keep dom-matched tokens hidden unless toggled on or an element is inspected/searched
      if (
        entry.relation === 'dom-matched'
        && !includeComposed
        && !selectedSet
        && !query
      ) {
        return false;
      }
      if (selectedSet && !selectedSet.has(entry.token.path)) {
        return false;
      }
      if (categoryFilter !== 'all' && entry.token.category !== categoryFilter) {
        return false;
      }
      if (stateFilter !== 'all' && !entry.matchedStates.includes(stateFilter)) {
        return false;
      }
      if (issuesOnly && !getPrimaryIssueSummary(entry.token.diagnostics)) {
        return false;
      }
      if (modifiedOnly && snapshot.overrides[entry.token.path] === undefined) {
        return false;
      }
      if (!query) {
        return true;
      }
      const inPath = entry.token.path.toLowerCase().includes(query);
      const inVar = entry.token.cssVar.toLowerCase().includes(query);
      const inSelectors = [...entry.token.directCssUsages, ...entry.token.transitiveCssUsages].some(
        (u) => u.selector.toLowerCase().includes(query),
      );
      return inPath || inVar || inSelectors;
    });
  }, [snapshot, search, categoryFilter, stateFilter, issuesOnly, modifiedOnly, includeComposed]);

  const groupedTokens = useMemo(() => {
    if (!snapshot) {
      return {
        modified: [] as ActiveTokenEntry[],
        categories: [] as Array<{ key: string; label: string; items: ActiveTokenEntry[] }>,
      };
    }
    const modified: ActiveTokenEntry[] = [];
    const byCategory = new Map<string, ActiveTokenEntry[]>();

    filteredActiveTokens.forEach((entry) => {
      if (snapshot.overrides[entry.token.path] !== undefined) {
        modified.push(entry);
      } else {
        const cat = entry.token.category || 'other';
        if (!byCategory.has(cat)) {
          byCategory.set(cat, []);
        }
        (byCategory.get(cat) as ActiveTokenEntry[]).push(entry);
      }
    });

    const categories = Array.from(byCategory.entries())
      .sort(([a], [b]) => {
        const idxA = CATEGORY_ORDER.indexOf(a);
        const idxB = CATEGORY_ORDER.indexOf(b);
        if (idxA !== -1 && idxB !== -1) {
          return idxA - idxB;
        }
        if (idxA !== -1) {
          return -1;
        }
        if (idxB !== -1) {
          return 1;
        }
        return a.localeCompare(b);
      })
      .map(([key, items]) => ({
        key,
        label: formatCategoryLabel(key),
        items,
      }));

    return { modified, categories };
  }, [filteredActiveTokens, snapshot]);

  const composedIssueCount = useMemo(() => {
    if (!snapshot) {
      return 0;
    }
    return snapshot.activeTokens.filter(
      (e) => e.relation === 'dom-matched' && Boolean(getPrimaryIssueSummary(e.token.diagnostics)),
    ).length;
  }, [snapshot]);

  const diagnosticsGroups = useMemo(() => {
    if (!snapshot) {
      return {
        unused: [] as Array<ActiveTokenEntry | DormantTokenEntry>,
        noDirectUsage: [] as Array<ActiveTokenEntry | DormantTokenEntry>,
        variantOnly: [] as Array<ActiveTokenEntry | DormantTokenEntry>,
        blastRadius: [] as Array<ActiveTokenEntry | DormantTokenEntry>,
        dormantOther: [] as DormantTokenEntry[],
        totalCount: 0,
      };
    }

    const query = search.trim().toLowerCase();
    const selectedSet = snapshot.selectedElement
      ? new Set(snapshot.selectedElement.matchedTokenPaths)
      : null;

    const baseList: Array<ActiveTokenEntry | DormantTokenEntry> = [
      ...snapshot.activeTokens.filter((e) => includeComposed || e.relation !== 'dom-matched'),
      ...(selectedSet ? [] : snapshot.dormantTokens),
    ].filter((entry) => {
      if (selectedSet && !selectedSet.has(entry.token.path)) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        entry.token.path.toLowerCase().includes(query)
        || entry.token.cssVar.toLowerCase().includes(query)
      );
    });

    const unused = baseList.filter((e) => e.token.diagnostics.includes('unused'));
    const noDirectUsage = baseList.filter((e) => e.token.diagnostics.includes('no-direct-usage'));
    const variantOnly = baseList.filter(
      (e) => !e.token.diagnostics.includes('no-direct-usage')
        && e.token.diagnostics.some((d) => d.startsWith('variant-only:')),
    );
    const blastRadius = baseList.filter(
      (e) => e.token.diagnostics.some(
        (d) => d.startsWith('shared-across-states:') || d.startsWith('cross-variant:'),
      ),
    );
    const dormantOther = selectedSet
      ? []
      : snapshot.dormantTokens.filter(
        (e) => !e.token.diagnostics.includes('unused')
          && !e.token.diagnostics.includes('no-direct-usage')
          && (!query || e.token.path.toLowerCase().includes(query)),
      );

    const totalCount = new Set([
      ...unused.map((e) => e.token.path),
      ...noDirectUsage.map((e) => e.token.path),
      ...variantOnly.map((e) => e.token.path),
      ...blastRadius.map((e) => e.token.path),
    ]).size;

    return {
      unused,
      noDirectUsage,
      variantOnly,
      blastRadius,
      dormantOther,
      totalCount,
    };
  }, [snapshot, search, includeComposed]);

  const hardcodedCounts = useMemo(() => {
    if (!snapshot) {
      return { primary: 0, composed: 0 };
    }
    return {
      primary: snapshot.hardcodedRules.filter((h) => h.scope === 'primary').length,
      composed: snapshot.hardcodedRules.filter((h) => h.scope === 'composed').length,
    };
  }, [snapshot]);

  const filteredHardcodedRules = useMemo(() => {
    if (!snapshot) {
      return [];
    }
    const query = search.trim().toLowerCase();
    const selectedHardcodedSet = snapshot.selectedElement
      ? new Set(snapshot.selectedElement.matchedHardcodedKeys)
      : null;

    return snapshot.hardcodedRules.filter((item) => {
      if (selectedHardcodedSet && !selectedHardcodedSet.has(item.key)) {
        return false;
      }
      if (!selectedHardcodedSet && !includeComposed && item.scope === 'composed') {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        item.selector.toLowerCase().includes(query)
        || item.property.toLowerCase().includes(query)
        || item.value.toLowerCase().includes(query)
        || item.scssOrigin.toLowerCase().includes(query)
      );
    });
  }, [snapshot, search, includeComposed]);

  if (!snapshot) {
    return (
      <div style={{ padding: 16, fontSize: 13, color: palette.muted }}>
        Waiting for story render to analyze Paragon tokens...
      </div>
    );
  }

  const overrideCount = Object.keys(snapshot.overrides).length;
  const visibleTokenTotal = snapshot.activeTokens.filter(
    (e) => includeComposed || e.relation !== 'dom-matched',
  ).length;
  const visibleHardcodedTotal = includeComposed
    ? snapshot.hardcodedRules.length
    : hardcodedCounts.primary;

  const chipStyle = (active: boolean): React.CSSProperties => ({
    height: 24,
    padding: '0 8px',
    borderRadius: 4,
    border: `1px solid ${active ? palette.info : palette.border}`,
    backgroundColor: active ? palette.infoBg : 'transparent',
    color: active ? palette.info : palette.muted,
    cursor: 'pointer',
    fontSize: 11,
    fontWeight: active ? 600 : 500,
    whiteSpace: 'nowrap',
  });

  const selectStyle: React.CSSProperties = {
    height: 24,
    padding: '0 6px',
    borderRadius: 4,
    border: `1px solid ${palette.border}`,
    backgroundColor: palette.inputBg,
    color: palette.text,
    fontSize: 11,
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        fontSize: 12,
        backgroundColor: palette.bg,
        color: palette.text,
      }}
    >
      {/* Bar 1: Mode Tabs + Primary Contextual Actions */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '0 12px',
          minHeight: 34,
          borderBottom: `1px solid ${palette.border}`,
          backgroundColor: palette.barBg,
        }}
      >
        <div style={{
          display: 'flex', alignItems: 'center', gap: 14, height: '100%',
        }}
        >
          {([
            { id: 'tokens', label: `Tokens (${visibleTokenTotal})` },
            { id: 'issues', label: `Issues (${diagnosticsGroups.totalCount})` },
            { id: 'hardcoded', label: `Hardcoded (${visibleHardcodedTotal})` },
          ] as const).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={{
                  height: 34,
                  padding: '0 2px',
                  border: 'none',
                  borderBottom: `2px solid ${isActive ? palette.info : 'transparent'}`,
                  background: 'transparent',
                  color: isActive ? palette.info : palette.muted,
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: 12,
                  whiteSpace: 'nowrap',
                }}
              >
                {tab.label}
              </button>
            );
          })}

          {snapshot.components.length > 0 && (
            <span style={{ color: palette.muted, fontSize: 11, whiteSpace: 'nowrap' }}>
              {snapshot.components.join(' + ')}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={() => emit(EVENTS.SET_INSPECT_MODE, !snapshot.inspectMode)}
            style={chipStyle(snapshot.inspectMode)}
          >
            {snapshot.inspectMode ? 'Picking… (Esc)' : 'Inspect'}
          </button>

          {activeTab === 'hardcoded' && (
            <button
              type="button"
              onClick={() => emit(EVENTS.SET_HARDCODED_OVERLAY, !snapshot.hardcodedOverlay)}
              style={chipStyle(snapshot.hardcodedOverlay)}
            >
              {snapshot.hardcodedOverlay ? 'Canvas outline: ON' : 'Outline on canvas'}
            </button>
          )}

          {overrideCount > 0 && (
            <>
              <button
                type="button"
                onClick={() => emit(EVENTS.RESET_ALL_OVERRIDES)}
                style={{
                  height: 24,
                  padding: '0 8px',
                  borderRadius: 4,
                  border: `1px solid ${palette.border}`,
                  background: 'transparent',
                  color: palette.error,
                  cursor: 'pointer',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                {`Reset (${overrideCount})`}
              </button>
              <button
                type="button"
                onClick={handleCopyBrandJson}
                style={{
                  height: 24,
                  padding: '0 8px',
                  borderRadius: 4,
                  border: `1px solid ${copiedBrand ? palette.success : palette.info}`,
                  backgroundColor: copiedBrand ? palette.successBg : palette.infoBg,
                  color: copiedBrand ? palette.success : palette.info,
                  cursor: 'pointer',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                {copiedBrand ? 'Copied JSON!' : 'Export JSON'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Unified Element Inspection Banner (active across all 3 tabs) */}
      {snapshot.selectedElement && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '5px 12px',
            borderBottom: `1px solid ${palette.border}`,
            backgroundColor: palette.infoBg,
            color: palette.info,
            fontSize: 11,
          }}
        >
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8, minWidth: 0,
          }}
          >
            <span style={{ fontWeight: 700 }}>Inspecting</span>
            <span
              style={{
                fontFamily: 'monospace',
                fontWeight: 600,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {snapshot.selectedElement.label}
            </span>
            <span style={{ color: palette.text, opacity: 0.85, whiteSpace: 'nowrap' }}>
              {`— ${snapshot.selectedElement.matchedTokenPaths.length} tokens · ${diagnosticsGroups.totalCount} issues · ${snapshot.selectedElement.matchedHardcodedKeys.length} hardcoded`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => emit(EVENTS.CLEAR_ELEMENT_SELECTION)}
            style={{
              border: `1px solid ${palette.info}`,
              borderRadius: 4,
              background: 'transparent',
              color: palette.info,
              cursor: 'pointer',
              fontSize: 11,
              fontWeight: 600,
              padding: '1px 8px',
              flexShrink: 0,
            }}
          >
            Clear selection
          </button>
        </div>
      )}

      {/* Bar 2: Contextual Filter Row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 6,
          padding: '6px 12px',
          borderBottom: `1px solid ${palette.border}`,
        }}
      >
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={
            activeTab === 'hardcoded'
              ? 'Filter by selector, property, value, or file...'
              : 'Filter by token path, --pgn-* var, or selector...'
          }
          style={{
            flex: '1 1 200px',
            height: 24,
            padding: '0 8px',
            borderRadius: 4,
            border: `1px solid ${palette.border}`,
            fontSize: 11,
            backgroundColor: palette.inputBg,
            color: palette.text,
            boxSizing: 'border-box',
          }}
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            style={chipStyle(false)}
          >
            Clear filter
          </button>
        )}

        {activeTab === 'tokens' && (
          <>
            <select
              aria-label="Filter by token category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              style={selectStyle}
            >
              <option value="all">All categories</option>
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>{formatCategoryLabel(cat)}</option>
              ))}
            </select>

            <select
              aria-label="Filter by interactive state"
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
              style={selectStyle}
            >
              {STATE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setIssuesOnly((prev) => !prev)}
              style={chipStyle(issuesOnly)}
            >
              Issues only
            </button>

            {overrideCount > 0 && (
              <button
                type="button"
                onClick={() => setModifiedOnly((prev) => !prev)}
                style={chipStyle(modifiedOnly)}
              >
                {`Modified (${overrideCount})`}
              </button>
            )}

            {domMatchedCount > 0 && (
              <button
                type="button"
                onClick={() => setIncludeComposed((prev) => !prev)}
                style={chipStyle(includeComposed)}
                title="Include tokens from composed child components matched in DOM"
              >
                {`Composed (${domMatchedCount})`}
              </button>
            )}
          </>
        )}

        {activeTab === 'issues' && composedIssueCount > 0 && (
          <button
            type="button"
            onClick={() => setIncludeComposed((prev) => !prev)}
            style={chipStyle(includeComposed)}
          >
            {`Include composed (${composedIssueCount})`}
          </button>
        )}

        {activeTab === 'hardcoded' && hardcodedCounts.composed > 0 && (
          <button
            type="button"
            onClick={() => setIncludeComposed((prev) => !prev)}
            style={chipStyle(includeComposed)}
          >
            {`Include composed (${hardcodedCounts.composed})`}
          </button>
        )}
      </div>

      {/* Tab Body: Tokens */}
      {activeTab === 'tokens' && (
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {filteredActiveTokens.length === 0 ? (
            <div style={{ padding: 16, color: palette.muted }}>
              No active tokens match the current filter.
            </div>
          ) : (
            <>
              {groupedTokens.modified.length > 0 && (
                <div>
                  <div
                    style={{
                      padding: '4px 10px',
                      fontSize: 11,
                      fontWeight: 700,
                      color: palette.info,
                      backgroundColor: palette.barBg,
                      borderBottom: `1px solid ${palette.border}`,
                    }}
                  >
                    {`Modified (${groupedTokens.modified.length})`}
                  </div>
                  {groupedTokens.modified.map((entry) => (
                    <TokenRow
                      key={entry.token.path}
                      entry={entry}
                      snapshot={snapshot}
                      palette={palette}
                      isExpanded={Boolean(expandedPaths[entry.token.path])}
                      onToggleExpand={toggleExpand}
                      onSetOverride={handleSetOverride}
                      onResetOverride={handleResetOverride}
                      onHoverTarget={highlightUsages}
                      onLeaveTarget={clearHighlight}
                    />
                  ))}
                </div>
              )}

              {groupedTokens.categories.map((group) => {
                const isCollapsed = Boolean(collapsedCategories[group.key]);
                return (
                  <div key={group.key}>
                    <button
                      type="button"
                      onClick={() => toggleCategory(group.key)}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '4px 10px',
                        border: 'none',
                        borderBottom: `1px solid ${palette.border}`,
                        backgroundColor: palette.barBg,
                        color: palette.muted,
                        cursor: 'pointer',
                        fontSize: 11,
                        fontWeight: 700,
                        textAlign: 'left',
                      }}
                    >
                      <span>{`${isCollapsed ? '▸' : '▾'} ${group.label} (${group.items.length})`}</span>
                    </button>
                    {!isCollapsed && group.items.map((entry) => (
                      <TokenRow
                        key={entry.token.path}
                        entry={entry}
                        snapshot={snapshot}
                        palette={palette}
                        isExpanded={Boolean(expandedPaths[entry.token.path])}
                        onToggleExpand={toggleExpand}
                        onSetOverride={handleSetOverride}
                        onResetOverride={handleResetOverride}
                        onHoverTarget={highlightUsages}
                        onLeaveTarget={clearHighlight}
                      />
                    ))}
                  </div>
                );
              })}
            </>
          )}
        </div>
      )}

      {/* Tab Body: Issues */}
      {activeTab === 'issues' && (
        <div style={{ flex: 1, overflowY: 'auto', padding: 10 }}>
          {diagnosticsGroups.totalCount === 0 && diagnosticsGroups.dormantOther.length === 0 ? (
            <div style={{ padding: 12, color: palette.muted }}>
              No token issues found in the current scope.
            </div>
          ) : (
            <>
              <IssueGroup
                title="Unused Tokens"
                description="Declared in JSON/TOML with no CSS, utility, or media rule"
                level="error"
                entries={diagnosticsGroups.unused}
                snapshot={snapshot}
                palette={palette}
                onSetOverride={handleSetOverride}
                onResetOverride={handleResetOverride}
                onJumpToToken={handleJumpToToken}
                onHoverTarget={highlightUsages}
                onLeaveTarget={clearHighlight}
              />
              <IssueGroup
                title="Alias Traps"
                description="No direct var() in SCSS; only reached through another token"
                level="warn"
                entries={diagnosticsGroups.noDirectUsage}
                snapshot={snapshot}
                palette={palette}
                onSetOverride={handleSetOverride}
                onResetOverride={handleResetOverride}
                onJumpToToken={handleJumpToToken}
                onHoverTarget={highlightUsages}
                onLeaveTarget={clearHighlight}
              />
              <IssueGroup
                title="Variant-Only"
                description="Scoped strictly to a single modifier class"
                level="warn"
                entries={diagnosticsGroups.variantOnly}
                snapshot={snapshot}
                palette={palette}
                onSetOverride={handleSetOverride}
                onResetOverride={handleResetOverride}
                onJumpToToken={handleJumpToToken}
                onHoverTarget={highlightUsages}
                onLeaveTarget={clearHighlight}
              />
              <IssueGroup
                title="Wide Blast Radius"
                description="Shared across multiple states or variants"
                level="info"
                entries={diagnosticsGroups.blastRadius}
                snapshot={snapshot}
                palette={palette}
                onSetOverride={handleSetOverride}
                onResetOverride={handleResetOverride}
                onJumpToToken={handleJumpToToken}
                onHoverTarget={highlightUsages}
                onLeaveTarget={clearHighlight}
              />
              <IssueGroup
                title="Dormant in Story"
                description="Valid tokens with 0 matched DOM nodes in this story"
                level="neutral"
                defaultOpen={false}
                entries={diagnosticsGroups.dormantOther}
                snapshot={snapshot}
                palette={palette}
                onSetOverride={handleSetOverride}
                onResetOverride={handleResetOverride}
                onJumpToToken={handleJumpToToken}
                onHoverTarget={highlightUsages}
                onLeaveTarget={clearHighlight}
              />
            </>
          )}
        </div>
      )}

      {/* Tab Body: Hardcoded */}
      {activeTab === 'hardcoded' && (
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {filteredHardcodedRules.length === 0 ? (
            <div style={{ padding: 16, color: palette.muted }}>
              {hardcodedCounts.composed > 0 && !includeComposed
                ? `No hardcoded SCSS rules in primary scope (${hardcodedCounts.composed} in composed components — enable "Include composed" above to inspect).`
                : 'No hardcoded SCSS rules detected for this scope.'}
            </div>
          ) : (
            filteredHardcodedRules.map((item: MatchedHardcodedEntry) => (
              <div
                key={item.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '6px 12px',
                  borderBottom: `1px solid ${palette.border}`,
                }}
              >
                <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                  <div style={{
                    display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap',
                  }}
                  >
                    <span
                      style={{
                        fontFamily: 'monospace',
                        fontWeight: 700,
                        color: palette.error,
                        fontSize: 12,
                      }}
                    >
                      {`${item.property}: ${item.value};`}
                    </span>
                    <span
                      style={{
                        fontFamily: 'monospace',
                        color: palette.text,
                        fontSize: 11,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={item.selector}
                    >
                      {item.selector}
                    </span>
                  </div>
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 8, marginTop: 2,
                  }}
                  >
                    <CopyTextButton text={item.scssOrigin} palette={palette} />
                    {item.scope === 'composed' && (
                      <span style={{ color: palette.muted, fontSize: 11 }}>
                        {`· composed (${item.component})`}
                      </span>
                    )}
                  </div>
                </div>

                <div style={{
                  display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0,
                }}
                >
                  <span style={{ color: palette.muted, fontSize: 11 }}>
                    {formatHardcodedReason(item.reason)}
                  </span>
                  <span
                    style={{
                      color: item.matchedElementCount > 0 ? palette.text : palette.muted,
                      fontSize: 11,
                      fontVariantNumeric: 'tabular-nums',
                      minWidth: 52,
                      textAlign: 'right',
                    }}
                  >
                    {`${item.matchedElementCount} ${item.matchedElementCount === 1 ? 'node' : 'nodes'}`}
                  </span>
                  <TargetHighlightButton
                    usages={[{
                      selector: item.selector,
                      baseSelector: item.baseSelector,
                      property: item.property,
                      states: ['base'],
                      scssOrigin: item.scssOrigin,
                      scssComponent: item.component,
                    }]}
                    palette={palette}
                    onHover={highlightUsages}
                    onLeave={clearHighlight}
                  />
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
