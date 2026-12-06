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

type SubTab = 'live' | 'diagnostics' | 'hardcoded';

const STATE_FILTERS = ['all', 'base', 'hover', 'focus', 'active', 'disabled'] as const;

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
  if (token.type === 'color' || token.category === 'color' || token.category === 'border-color') {
    return /^#[0-9a-fA-F]{3,8}$/i.test(currentValue.trim()) || /^rgba?\(/i.test(currentValue.trim());
  }
  return /^#[0-9a-fA-F]{6}$/i.test(currentValue.trim());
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

function Badge({
  children,
  tone = 'neutral',
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'warn' | 'error' | 'info' | 'success';
}) {
  const colors: Record<string, { bg: string; fg: string; border: string }> = {
    neutral: { bg: 'rgba(128,128,128,0.12)', fg: 'inherit', border: 'rgba(128,128,128,0.25)' },
    warn: { bg: 'rgba(191,135,0,0.14)', fg: '#9a6700', border: 'rgba(191,135,0,0.35)' },
    error: { bg: 'rgba(207,34,46,0.12)', fg: '#cf222e', border: 'rgba(207,34,46,0.35)' },
    info: { bg: 'rgba(9,105,218,0.12)', fg: '#0969da', border: 'rgba(9,105,218,0.35)' },
    success: { bg: 'rgba(26,127,55,0.12)', fg: '#1a7f37', border: 'rgba(26,127,55,0.35)' },
  };
  const c = colors[tone];
  return (
    <span
      style={{
        display: 'inline-block',
        fontSize: 11,
        lineHeight: '16px',
        padding: '0 6px',
        borderRadius: 10,
        backgroundColor: c.bg,
        color: c.fg,
        border: `1px solid ${c.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

function DiagnosticGroup({
  title,
  tone,
  entries,
  borderColor,
  mutedText,
  onHover,
  onLeave,
}: {
  title: string;
  tone: 'neutral' | 'warn' | 'error' | 'info';
  entries: Array<ActiveTokenEntry | DormantTokenEntry>;
  borderColor: string;
  mutedText: string;
  onHover: (usages: CssUsage[]) => void;
  onLeave: () => void;
}) {
  if (entries.length === 0) {
    return null;
  }

  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ fontWeight: 700, marginBottom: 6, fontSize: 12 }}>{title}</div>
      <div style={{ border: `1px solid ${borderColor}`, borderRadius: 4 }}>
        {entries.map((entry) => {
          const { token, relation, inheritedFrom } = entry;
          const allUsages = [...(token.directCssUsages || []), ...(token.transitiveCssUsages || [])];
          return (
            <div
              key={token.path}
              onMouseEnter={() => onHover(allUsages)}
              onMouseLeave={onLeave}
              style={{
                padding: '8px 10px',
                borderBottom: `1px solid ${borderColor}`,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{token.path}</span>
                <Badge tone={tone}>
                  {`${allUsages.length} CSS rules`}
                </Badge>
                {relation === 'inherited' && inheritedFrom && (
                  <Badge tone="neutral">{`from ${inheritedFrom}`}</Badge>
                )}
                {token.diagnostics.map((d) => (
                  <Badge key={d} tone={tone}>{d}</Badge>
                ))}
              </div>
              <div
                style={{
                  color: mutedText,
                  fontFamily: 'monospace',
                  fontSize: 11,
                  marginTop: 2,
                }}
              >
                {`${token.cssVar} • ${token.sourceFile}`}
              </div>
              {token.transitiveCssUsages.length > 0 && token.directCssUsages.length === 0 && (
                <div style={{ color: mutedText, fontSize: 11, marginTop: 4 }}>
                  {`Alias chain: ${token.transitiveCssUsages.slice(0, 3).map(
                    (u) => `via ${u.viaToken} → ${u.selector} (${u.scssOrigin})`,
                  ).join('; ')}`}
                </div>
              )}
              {token.directCssUsages.length > 0 && (
                <div
                  style={{
                    color: mutedText,
                    fontFamily: 'monospace',
                    fontSize: 11,
                    marginTop: 4,
                  }}
                >
                  {token.directCssUsages.slice(0, 3).map((u) => `${u.selector} { ${u.property} }`).join(' | ')}
                  {token.directCssUsages.length > 3 ? ` (+${token.directCssUsages.length - 3} more)` : ''}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TokenDiagnosticsPanel() {
  const theme = useTheme() as StorybookTheme;
  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<SubTab>('live');
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<typeof STATE_FILTERS[number]>('all');
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>({});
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

  const borderColor = theme.appBorderColor || '#d9dadb';
  const subtleBg = theme.background?.content || '#ffffff';
  const barBg = theme.barBg || '#f6f8fa';
  const mutedText = theme.textMutedColor || '#57606a';

  const filteredActiveTokens = useMemo(() => {
    if (!snapshot) {
      return [];
    }
    const query = search.trim().toLowerCase();
    const selectedSet = snapshot.selectedElement
      ? new Set(snapshot.selectedElement.matchedTokenPaths)
      : null;

    return snapshot.activeTokens.filter((entry) => {
      if (selectedSet && !selectedSet.has(entry.token.path)) {
        return false;
      }
      if (stateFilter !== 'all' && !entry.matchedStates.includes(stateFilter)) {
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
  }, [snapshot, search, stateFilter]);

  const diagnosticsGroups = useMemo(() => {
    if (!snapshot) {
      return {
        unused: [] as Array<ActiveTokenEntry | DormantTokenEntry>,
        noDirectUsage: [] as Array<ActiveTokenEntry | DormantTokenEntry>,
        variantOnly: [] as Array<ActiveTokenEntry | DormantTokenEntry>,
        blastRadius: [] as Array<ActiveTokenEntry | DormantTokenEntry>,
        dormantOther: [] as DormantTokenEntry[],
      };
    }

    const componentScoped: Array<ActiveTokenEntry | DormantTokenEntry> = [
      ...snapshot.activeTokens.filter((e) => e.relation !== 'dom-matched'),
      ...snapshot.dormantTokens,
    ];

    const unused = componentScoped.filter((e) => e.token.diagnostics.includes('unused'));
    const noDirectUsage = componentScoped.filter((e) => e.token.diagnostics.includes('no-direct-usage'));
    const variantOnly = componentScoped.filter(
      (e) => !e.token.diagnostics.includes('no-direct-usage')
        && e.token.diagnostics.some((d) => d.startsWith('variant-only:')),
    );
    const blastRadius = componentScoped.filter(
      (e) => e.token.diagnostics.some(
        (d) => d.startsWith('shared-across-states:') || d.startsWith('cross-variant:'),
      ),
    );
    const dormantOther = snapshot.dormantTokens.filter(
      (e) => !e.token.diagnostics.includes('unused') && !e.token.diagnostics.includes('no-direct-usage'),
    );

    return {
      unused,
      noDirectUsage,
      variantOnly,
      blastRadius,
      dormantOther,
    };
  }, [snapshot]);

  if (!snapshot) {
    return (
      <div style={{ padding: 16, fontSize: 13, color: mutedText }}>
        Waiting for story render to analyze Paragon tokens...
      </div>
    );
  }

  const overrideCount = Object.keys(snapshot.overrides).length;
  const diagnosticTokenCount = new Set([
    ...diagnosticsGroups.unused.map((e) => e.token.path),
    ...diagnosticsGroups.noDirectUsage.map((e) => e.token.path),
    ...diagnosticsGroups.variantOnly.map((e) => e.token.path),
    ...diagnosticsGroups.blastRadius.map((e) => e.token.path),
  ]).size;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        fontSize: 12,
        backgroundColor: subtleBg,
      }}
    >
      {/* Top Sub-Tab & Action Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          padding: '6px 12px',
          borderBottom: `1px solid ${borderColor}`,
          backgroundColor: barBg,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={() => setActiveTab('live')}
            style={{
              padding: '4px 10px',
              borderRadius: 4,
              border: `1px solid ${activeTab === 'live' ? '#0969da' : borderColor}`,
              backgroundColor: activeTab === 'live' ? '#0969da' : 'transparent',
              color: activeTab === 'live' ? '#ffffff' : 'inherit',
              cursor: 'pointer',
              fontWeight: 600,
              fontSize: 12,
            }}
          >
            {`Live Tokens (Active: ${snapshot.activeTokens.length})`}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('diagnostics')}
            style={{
              padding: '4px 10px',
              borderRadius: 4,
              border: `1px solid ${activeTab === 'diagnostics' ? '#0969da' : borderColor}`,
              backgroundColor: activeTab === 'diagnostics' ? '#0969da' : 'transparent',
              color: activeTab === 'diagnostics' ? '#ffffff' : 'inherit',
              cursor: 'pointer',
              fontWeight: 600,
              fontSize: 12,
            }}
          >
            {`Diagnostics (⚠ ${diagnosticTokenCount})`}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('hardcoded')}
            style={{
              padding: '4px 10px',
              borderRadius: 4,
              border: `1px solid ${activeTab === 'hardcoded' ? '#0969da' : borderColor}`,
              backgroundColor: activeTab === 'hardcoded' ? '#0969da' : 'transparent',
              color: activeTab === 'hardcoded' ? '#ffffff' : 'inherit',
              cursor: 'pointer',
              fontWeight: 600,
              fontSize: 12,
            }}
          >
            {`Hardcoded SCSS (⚠ ${snapshot.hardcodedRules.length})`}
          </button>
          {snapshot.components.length > 0 && (
            <span style={{ color: mutedText, marginLeft: 4 }}>
              {`Scope: ${snapshot.components.join(', ')}`}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={() => emit(EVENTS.SET_INSPECT_MODE, !snapshot.inspectMode)}
            style={{
              padding: '4px 8px',
              borderRadius: 4,
              border: `1px solid ${snapshot.inspectMode ? '#0969da' : borderColor}`,
              backgroundColor: snapshot.inspectMode ? 'rgba(9,105,218,0.14)' : 'transparent',
              color: snapshot.inspectMode ? '#0969da' : 'inherit',
              cursor: 'pointer',
              fontSize: 12,
            }}
          >
            {snapshot.inspectMode ? 'Picking Element (Esc)' : 'Inspect Element'}
          </button>
          {overrideCount > 0 && (
            <button
              type="button"
              onClick={() => emit(EVENTS.RESET_ALL_OVERRIDES)}
              style={{
                padding: '4px 8px',
                borderRadius: 4,
                border: `1px solid ${borderColor}`,
                backgroundColor: 'transparent',
                color: '#cf222e',
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              {`Reset All (${overrideCount})`}
            </button>
          )}
          <button
            type="button"
            disabled={overrideCount === 0}
            onClick={handleCopyBrandJson}
            style={{
              padding: '4px 8px',
              borderRadius: 4,
              border: `1px solid ${borderColor}`,
              backgroundColor: 'transparent',
              color: 'inherit',
              opacity: overrideCount === 0 ? 0.5 : 1,
              cursor: overrideCount === 0 ? 'default' : 'pointer',
              fontSize: 12,
            }}
          >
            {copiedBrand ? 'Copied @edx/brand JSON!' : 'Copy @edx/brand JSON'}
          </button>
        </div>
      </div>

      {/* Sub-tab 1: Live Tokens */}
      {activeTab === 'live' && (
        <div style={{
          display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0,
        }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
              padding: '8px 12px',
              borderBottom: `1px solid ${borderColor}`,
            }}
          >
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by token path, --pgn-* var, or selector..."
              style={{
                flex: '1 1 220px',
                padding: '4px 8px',
                borderRadius: 4,
                border: `1px solid ${borderColor}`,
                fontSize: 12,
                backgroundColor: subtleBg,
                color: 'inherit',
              }}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {STATE_FILTERS.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStateFilter(st)}
                  style={{
                    padding: '2px 8px',
                    borderRadius: 12,
                    border: `1px solid ${stateFilter === st ? '#0969da' : borderColor}`,
                    backgroundColor: stateFilter === st ? 'rgba(9,105,218,0.14)' : 'transparent',
                    color: stateFilter === st ? '#0969da' : 'inherit',
                    cursor: 'pointer',
                    fontSize: 11,
                  }}
                >
                  {st}
                </button>
              ))}
            </div>
            {snapshot.selectedElement && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '2px 8px',
                  borderRadius: 12,
                  backgroundColor: 'rgba(9,105,218,0.12)',
                  border: '1px solid rgba(9,105,218,0.35)',
                  color: '#0969da',
                }}
              >
                <span style={{ fontFamily: 'monospace' }}>
                  {`Filtered to: ${snapshot.selectedElement.label}`}
                </span>
                <button
                  type="button"
                  onClick={() => emit(EVENTS.CLEAR_ELEMENT_SELECTION)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: '#0969da',
                    cursor: 'pointer',
                    fontWeight: 700,
                    padding: '0 2px',
                  }}
                >
                  Clear selection
                </button>
              </div>
            )}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: '4px 12px 16px' }}>
            {filteredActiveTokens.length === 0 ? (
              <div style={{ padding: 16, color: mutedText }}>
                No active tokens match the current filter.
              </div>
            ) : (
              filteredActiveTokens.map(({
                token,
                matchedElementCount,
                matchedStates,
                relation,
                inheritedFrom,
              }) => {
                const defaultValue = token.values?.light ?? Object.values(token.values || {})[0] ?? '';
                const userValue = snapshot.overrides[token.path];
                const cascadedValue = snapshot.cascadedOverrides[token.path];
                const effectiveValue = userValue ?? cascadedValue ?? defaultValue;
                const isModified = userValue !== undefined;
                const isCascaded = !isModified && cascadedValue !== undefined;
                const showColorPicker = isColorToken(token, effectiveValue);
                const allUsages = [...(token.directCssUsages || []), ...(token.transitiveCssUsages || [])];
                const isExpanded = Boolean(expandedPaths[token.path]);

                return (
                  <div
                    key={token.path}
                    onMouseEnter={() => highlightUsages(allUsages)}
                    onMouseLeave={clearHighlight}
                    style={{
                      borderBottom: `1px solid ${borderColor}`,
                      padding: '8px 4px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ minWidth: 240, flex: '1 1 320px' }}>
                        <div style={{
                          display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
                        }}
                        >
                          <button
                            type="button"
                            onClick={() => toggleExpand(token.path)}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              padding: 0,
                              cursor: 'pointer',
                              color: 'inherit',
                              fontFamily: 'monospace',
                              fontWeight: 600,
                              fontSize: 12,
                              textAlign: 'left',
                            }}
                          >
                            {`${isExpanded ? '▾' : '▸'} ${token.path}`}
                          </button>
                          <Badge tone={relation === 'direct' ? 'info' : 'neutral'}>
                            {relation === 'inherited' ? `inherited: ${inheritedFrom}` : relation}
                          </Badge>
                          <Badge tone="neutral">{`${matchedElementCount} nodes`}</Badge>
                          {matchedStates.map((st) => (
                            <Badge key={st} tone={st === 'focus' || st === 'hover' ? 'warn' : 'neutral'}>
                              {st}
                            </Badge>
                          ))}
                          {isCascaded && <Badge tone="info">cascaded</Badge>}
                          {token.diagnostics.map((d) => (
                            <Badge
                              key={d}
                              tone={d.startsWith('shared-across-states') || d.startsWith('cross-variant') ? 'warn' : 'error'}
                            >
                              {d}
                            </Badge>
                          ))}
                        </div>
                        <div style={{
                          color: mutedText, fontFamily: 'monospace', fontSize: 11, marginTop: 2,
                        }}
                        >
                          {token.cssVar}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {showColorPicker && (
                          <input
                            type="color"
                            aria-label={`Color picker for ${token.path}`}
                            value={toPickerHex(effectiveValue)}
                            onChange={(e) => emit(EVENTS.SET_OVERRIDE, {
                              tokenPath: token.path,
                              value: e.target.value.toUpperCase(),
                            })}
                            style={{
                              width: 26,
                              height: 24,
                              padding: 0,
                              border: `1px solid ${borderColor}`,
                              borderRadius: 4,
                              cursor: 'pointer',
                            }}
                          />
                        )}
                        <input
                          type="text"
                          aria-label={`Value for ${token.path}`}
                          value={effectiveValue}
                          onChange={(e) => emit(EVENTS.SET_OVERRIDE, {
                            tokenPath: token.path,
                            value: e.target.value,
                          })}
                          style={{
                            width: 150,
                            padding: '3px 6px',
                            borderRadius: 4,
                            border: `1px solid ${isModified ? '#0969da' : borderColor}`,
                            fontFamily: 'monospace',
                            fontSize: 12,
                            backgroundColor: subtleBg,
                            color: 'inherit',
                          }}
                        />
                        {stepDimensionValue(effectiveValue, 1) && (
                          <>
                            <button
                              type="button"
                              aria-label={`Decrease ${token.path}`}
                              onClick={() => {
                                const stepped = stepDimensionValue(effectiveValue, -1);
                                if (stepped) {
                                  emit(EVENTS.SET_OVERRIDE, { tokenPath: token.path, value: stepped });
                                }
                              }}
                              style={{
                                padding: '2px 6px',
                                borderRadius: 4,
                                border: `1px solid ${borderColor}`,
                                background: 'transparent',
                                color: 'inherit',
                                cursor: 'pointer',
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
                                  emit(EVENTS.SET_OVERRIDE, { tokenPath: token.path, value: stepped });
                                }
                              }}
                              style={{
                                padding: '2px 6px',
                                borderRadius: 4,
                                border: `1px solid ${borderColor}`,
                                background: 'transparent',
                                color: 'inherit',
                                cursor: 'pointer',
                              }}
                            >
                              +
                            </button>
                          </>
                        )}
                        {isModified && (
                          <button
                            type="button"
                            onClick={() => emit(EVENTS.RESET_OVERRIDE, { tokenPath: token.path })}
                            style={{
                              padding: '2px 6px',
                              borderRadius: 4,
                              border: `1px solid ${borderColor}`,
                              background: 'transparent',
                              color: '#cf222e',
                              cursor: 'pointer',
                              fontSize: 11,
                            }}
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div
                        style={{
                          marginTop: 8,
                          padding: '8px 10px',
                          borderRadius: 4,
                          backgroundColor: barBg,
                          border: `1px solid ${borderColor}`,
                          fontSize: 11,
                        }}
                      >
                        <div style={{
                          display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 6,
                        }}
                        >
                          <span>{`Source: ${token.sourceFile}`}</span>
                          <span>{`Raw: ${JSON.stringify(token.rawValue)}`}</span>
                          <span>{`Default: ${defaultValue}`}</span>
                          {token.references.length > 0 && (
                            <span>{`Refs: ${token.references.join(', ')}`}</span>
                          )}
                          {token.referencedBy.length > 0 && (
                            <span>{`Referenced by: ${token.referencedBy.join(', ')}`}</span>
                          )}
                        </div>
                        <div style={{ fontWeight: 600, marginBottom: 4 }}>
                          {`CSS Usages (${allUsages.length}):`}
                        </div>
                        {allUsages.slice(0, 25).map((u) => (
                          <div
                            key={`${u.scssOrigin}|${u.selector}|${u.property}|${u.viaToken || ''}|${u.viaCssVar || ''}`}
                            style={{ fontFamily: 'monospace', color: mutedText }}
                          >
                            {`${u.selector} { ${u.property} } — ${u.scssOrigin}`}
                            {u.viaToken ? ` (via token ${u.viaToken})` : ''}
                            {u.viaCssVar ? ` (via var ${u.viaCssVar})` : ''}
                          </div>
                        ))}
                        {allUsages.length > 25 && (
                          <div style={{ color: mutedText }}>{`...and ${allUsages.length - 25} more rules`}</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Sub-tab 2: Diagnostics */}
      {activeTab === 'diagnostics' && (
        <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
          <DiagnosticGroup
            title={`Unused in CSS (${diagnosticsGroups.unused.length})`}
            tone="error"
            entries={diagnosticsGroups.unused}
            borderColor={borderColor}
            mutedText={mutedText}
            onHover={highlightUsages}
            onLeave={clearHighlight}
          />
          <DiagnosticGroup
            title={`No Direct CSS Usage / Alias-Only Traps (${diagnosticsGroups.noDirectUsage.length})`}
            tone="warn"
            entries={diagnosticsGroups.noDirectUsage}
            borderColor={borderColor}
            mutedText={mutedText}
            onHover={highlightUsages}
            onLeave={clearHighlight}
          />
          <DiagnosticGroup
            title={`Variant-Restricted (${diagnosticsGroups.variantOnly.length})`}
            tone="warn"
            entries={diagnosticsGroups.variantOnly}
            borderColor={borderColor}
            mutedText={mutedText}
            onHover={highlightUsages}
            onLeave={clearHighlight}
          />
          <DiagnosticGroup
            title={`Multi-State / Cross-Variant Blast Radius (${diagnosticsGroups.blastRadius.length})`}
            tone="info"
            entries={diagnosticsGroups.blastRadius}
            borderColor={borderColor}
            mutedText={mutedText}
            onHover={highlightUsages}
            onLeave={clearHighlight}
          />
          {diagnosticsGroups.dormantOther.length > 0 && (
            <DiagnosticGroup
              title={`Dormant in Current Story — 0 DOM Matches (${diagnosticsGroups.dormantOther.length})`}
              tone="neutral"
              entries={diagnosticsGroups.dormantOther}
              borderColor={borderColor}
              mutedText={mutedText}
              onHover={highlightUsages}
              onLeave={clearHighlight}
            />
          )}
        </div>
      )}

      {/* Sub-tab 3: Hardcoded SCSS */}
      {activeTab === 'hardcoded' && (
        <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
          {snapshot.hardcodedRules.length === 0 ? (
            <div style={{ color: mutedText }}>No hardcoded SCSS rules detected for this component scope.</div>
          ) : (
            snapshot.hardcodedRules.map((item: MatchedHardcodedEntry) => (
              <div
                key={item.key}
                onMouseEnter={() => highlightUsages([{
                  selector: item.selector,
                  baseSelector: item.baseSelector,
                  property: item.property,
                  states: ['base'],
                  scssOrigin: item.scssOrigin,
                  scssComponent: item.component,
                }])}
                onMouseLeave={clearHighlight}
                style={{
                  borderBottom: `1px solid ${borderColor}`,
                  padding: '8px 4px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontFamily: 'monospace', fontWeight: 600 }}>
                    {`${item.selector} { ${item.property}: ${item.value}; }`}
                  </div>
                  <div style={{ color: mutedText, fontSize: 11, marginTop: 2 }}>
                    {item.scssOrigin}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Badge tone="error">{item.reason}</Badge>
                  <Badge tone={item.matchedElementCount > 0 ? 'info' : 'neutral'}>
                    {`${item.matchedElementCount} DOM nodes`}
                  </Badge>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
