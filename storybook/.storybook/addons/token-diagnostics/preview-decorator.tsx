import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { IntlProvider } from 'react-intl';
import { addons } from 'storybook/preview-api';
import type { Decorator } from '@storybook/react-vite';
import initialManifest from 'virtual:paragon-token-manifest';
import { EVENTS } from './constants';
import { computeOverrideStyles } from './chroma-cascade';
import type {
  ActiveTokenEntry,
  DiagnosticsSnapshot,
  DormantTokenEntry,
  HardcodedFinding,
  HighlightSelectorTarget,
  HighlightSelectorsPayload,
  ManifestToken,
  MatchedHardcodedEntry,
  SelectedElementInfo,
  TokenManifest,
  TokenRelation,
} from './types';

const OVERRIDE_STYLE_ID = 'pgn-live-token-overrides';

interface OverlayRect {
  id: number;
  top: number;
  left: number;
  width: number;
  height: number;
  label?: string;
  variant: 'inspect-hover' | 'inspect-selected' | 'blast-solid' | 'blast-dashed' | 'hardcoded';
}

function stripInteractivePseudos(selector: string): string {
  return selector
    .replace(/::(?:before|after|placeholder|selection|backdrop|marker)/gi, '')
    .replace(/:(?:hover|focus-visible|focus-within|focus|active|visited|disabled|checked)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isGlobalRootSelector(baseSelector: string): boolean {
  return !baseSelector || baseSelector === ':root' || baseSelector === 'html' || baseSelector === 'body';
}

function safeQueryAll(root: Element, baseSelector: string): Element[] {
  if (isGlobalRootSelector(baseSelector)) {
    return [];
  }
  try {
    return Array.from(root.querySelectorAll(baseSelector));
  } catch {
    return [];
  }
}

function safeMatches(el: Element, baseSelector: string): boolean {
  if (isGlobalRootSelector(baseSelector)) {
    return false;
  }
  try {
    return el.matches(baseSelector);
  } catch {
    return false;
  }
}

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const classes = Array.from(el.classList).slice(0, 3).map((c) => `.${c}`).join('');
  return `${tag}${id}${classes}`;
}

function isActionableTokenDiagnostic(diag: string): boolean {
  return diag === 'unused' || diag === 'no-direct-usage';
}

function resolveTargetComponents(
  manifest: TokenManifest,
  explicitComponents?: unknown,
  inferredName?: string,
): {
    primaryKeys: string[];
    inheritedMap: Map<string, string>;
    composedKeys: string[];
  } {
  const componentKeys = Object.keys(manifest.components || {});
  const resolveKey = (name: string) => componentKeys.find((k) => k.toLowerCase() === name.toLowerCase());

  let rawList: string[] = [];
  if (Array.isArray(explicitComponents)) {
    rawList = explicitComponents.map(String);
  } else if (inferredName) {
    rawList = [inferredName];
  }

  const primaryKeys = Array.from(new Set(rawList.map(resolveKey).filter(Boolean) as string[]));
  const inheritedMap = new Map<string, string>();
  const composedSet = new Set<string>();

  primaryKeys.forEach((pk) => {
    const entry = manifest.components[pk];
    if (!entry) {
      return;
    }
    (entry.inheritedStyleComponents || []).forEach((inh) => {
      const inhKey = resolveKey(inh);
      if (inhKey && !primaryKeys.includes(inhKey) && !inheritedMap.has(inhKey)) {
        inheritedMap.set(inhKey, pk);
      }
    });
    (entry.composedComponents || []).forEach((comp) => {
      const compKey = resolveKey(comp);
      if (compKey && !primaryKeys.includes(compKey)) {
        composedSet.add(compKey);
      }
    });
  });

  return {
    primaryKeys,
    inheritedMap,
    composedKeys: Array.from(composedSet),
  };
}

function evaluateTokenAgainstDom(
  token: ManifestToken,
  root: Element,
  usages = [...(token.directCssUsages || []), ...(token.transitiveCssUsages || [])],
): { matchedElements: Set<Element>; matchedStates: string[] } {
  const matchedElements = new Set<Element>();
  const stateSet = new Set<string>();

  usages.forEach((usage) => {
    const matches = safeQueryAll(root, usage.baseSelector);
    if (matches.length > 0) {
      matches.forEach((el) => matchedElements.add(el));
      (usage.states || ['base']).forEach((s) => stateSet.add(s));
    }
  });

  return {
    matchedElements,
    matchedStates: Array.from(stateSet),
  };
}

function buildDiagnosticsSnapshot({
  manifest,
  root,
  storyId,
  explicitComponents,
  inferredName,
  overrides,
  cascadedOverrides,
  inspectMode,
  hardcodedOverlay,
  selectedEl,
}: {
  manifest: TokenManifest;
  root: Element | null;
  storyId: string;
  explicitComponents?: unknown;
  inferredName?: string;
  overrides: Record<string, string>;
  cascadedOverrides: Record<string, string>;
  inspectMode: boolean;
  hardcodedOverlay: boolean;
  selectedEl: Element | null;
}): {
    snapshot: DiagnosticsSnapshot;
    matchedHardcodedList: MatchedHardcodedEntry[];
  } {
  const { primaryKeys, inheritedMap, composedKeys } = resolveTargetComponents(
    manifest,
    explicitComponents,
    inferredName,
  );

  const componentTokenMeta = new Map<string, { relation: TokenRelation; inheritedFrom: string | null }>();

  primaryKeys.forEach((pk) => {
    const entry = manifest.components[pk];
    (entry?.directTokens || []).forEach((tokenPath) => {
      if (!componentTokenMeta.has(tokenPath)) {
        componentTokenMeta.set(tokenPath, { relation: 'direct', inheritedFrom: null });
      }
    });
  });

  inheritedMap.forEach((_sourceComp, inhKey) => {
    const entry = manifest.components[inhKey];
    (entry?.directTokens || []).forEach((tokenPath) => {
      if (!componentTokenMeta.has(tokenPath)) {
        componentTokenMeta.set(tokenPath, { relation: 'inherited', inheritedFrom: inhKey });
      }
    });
  });

  const activeTokens: ActiveTokenEntry[] = [];
  const dormantTokens: DormantTokenEntry[] = [];

  componentTokenMeta.forEach((meta, tokenPath) => {
    const token = manifest.tokens[tokenPath];
    if (!token) {
      return;
    }
    if (!root) {
      dormantTokens.push({ token, ...meta });
      return;
    }
    const { matchedElements, matchedStates } = evaluateTokenAgainstDom(token, root);
    if (matchedElements.size > 0) {
      activeTokens.push({
        token,
        matchedElementCount: matchedElements.size,
        matchedStates,
        ...meta,
      });
    } else {
      dormantTokens.push({ token, ...meta });
    }
  });

  // Include composed/DOM-matched component-tier tokens present in the rendered DOM
  if (root) {
    Object.values(manifest.tokens).forEach((token) => {
      if (componentTokenMeta.has(token.path) || token.tier !== 'components') {
        return;
      }
      const { matchedElements, matchedStates } = evaluateTokenAgainstDom(
        token,
        root,
        token.directCssUsages || [],
      );
      if (matchedElements.size > 0) {
        activeTokens.push({
          token,
          matchedElementCount: matchedElements.size,
          matchedStates,
          relation: 'dom-matched',
          inheritedFrom: null,
        });
      }
    });
  }

  activeTokens.sort((a, b) => a.token.path.localeCompare(b.token.path));
  dormantTokens.sort((a, b) => a.token.path.localeCompare(b.token.path));

  // Hardcoded SCSS rules across primary + inherited + composed components
  const primarySet = new Set(primaryKeys.map((k) => k.toLowerCase()));
  const relevantHardcodedComponents = Array.from(
    new Set([...primaryKeys, ...Array.from(inheritedMap.keys()), ...composedKeys]),
  );
  const hardcodedSeen = new Set<string>();
  const hardcodedRules: MatchedHardcodedEntry[] = [];

  const collectHardcoded = (item: HardcodedFinding) => {
    const key = `${item.scssOrigin}|${item.selector}|${item.property}|${item.value}`;
    if (hardcodedSeen.has(key)) {
      return;
    }
    hardcodedSeen.add(key);
    const baseSelector = stripInteractivePseudos(item.selector);
    const matchedElementCount = root ? safeQueryAll(root, baseSelector).length : 0;
    hardcodedRules.push({
      ...item,
      key,
      baseSelector,
      matchedElementCount,
      scope: primarySet.has(item.component.toLowerCase()) ? 'primary' : 'composed',
    });
  };

  relevantHardcodedComponents.forEach((compKey) => {
    (manifest.components[compKey]?.hardcodedValues || []).forEach(collectHardcoded);
  });

  let selectedElement: SelectedElementInfo | null = null;
  if (selectedEl && root && root.contains(selectedEl)) {
    const matchedTokenPaths = activeTokens
      .filter(({ token }) => {
        const allUsages = [...(token.directCssUsages || []), ...(token.transitiveCssUsages || [])];
        return allUsages.some((u) => safeMatches(selectedEl, u.baseSelector));
      })
      .map(({ token }) => token.path);

    const matchedHardcodedKeys = hardcodedRules
      .filter((h) => safeMatches(selectedEl, h.baseSelector))
      .map((h) => h.key);

    selectedElement = {
      label: describeElement(selectedEl),
      tagName: selectedEl.tagName.toLowerCase(),
      classList: Array.from(selectedEl.classList),
      matchedTokenPaths,
      matchedHardcodedKeys,
    };
  }

  const componentTokensForWarnings = [
    ...activeTokens.filter((t) => t.relation !== 'dom-matched').map((t) => t.token),
    ...dormantTokens.map((t) => t.token),
  ];
  const actionableTokenCount = componentTokensForWarnings.filter(
    (t) => (t.diagnostics || []).some(isActionableTokenDiagnostic),
  ).length;
  const primaryHardcodedCount = hardcodedRules.filter((h) => h.scope === 'primary').length;

  const snapshot: DiagnosticsSnapshot = {
    storyId,
    components: Array.from(new Set([...primaryKeys, ...Array.from(inheritedMap.keys())])),
    primaryComponents: primaryKeys,
    composedComponents: Array.from(new Set([...Array.from(inheritedMap.keys()), ...composedKeys])),
    activeTokens,
    dormantTokens,
    hardcodedRules,
    overrides,
    cascadedOverrides,
    inspectMode,
    hardcodedOverlay,
    selectedElement,
    warningCount: actionableTokenCount + primaryHardcodedCount,
  };

  return { snapshot, matchedHardcodedList: hardcodedRules };
}

interface WrapperProps {
  storyId: string;
  explicitComponents?: unknown;
  inferredName?: string;
  direction: 'ltr' | 'rtl';
  children: React.ReactNode;
}

function TokenDiagnosticsWrapper({
  storyId,
  explicitComponents,
  inferredName,
  direction,
  children,
}: WrapperProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [manifest, setManifest] = useState<TokenManifest>(initialManifest);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [cascadedOverrides, setCascadedOverrides] = useState<Record<string, string>>({});
  const [inspectMode, setInspectMode] = useState(false);
  const [hardcodedOverlay, setHardcodedOverlay] = useState(false);
  const [highlightTargets, setHighlightTargets] = useState<HighlightSelectorTarget[] | null>(null);
  const [hoveredEl, setHoveredEl] = useState<Element | null>(null);
  const [selectedEl, setSelectedEl] = useState<Element | null>(null);
  const [overlayRects, setOverlayRects] = useState<OverlayRect[]>([]);
  const [hardcodedList, setHardcodedList] = useState<MatchedHardcodedEntry[]>([]);

  const stateRef = useRef({
    manifest,
    overrides,
    cascadedOverrides,
    inspectMode,
    hardcodedOverlay,
    selectedEl,
    storyId,
    explicitComponents,
    inferredName,
  });
  stateRef.current = {
    manifest,
    overrides,
    cascadedOverrides,
    inspectMode,
    hardcodedOverlay,
    selectedEl,
    storyId,
    explicitComponents,
    inferredName,
  };

  const getStoryRoot = useCallback((): Element | null => (
    document.getElementById('storybook-root') || containerRef.current
  ), []);

  const emitSnapshot = useCallback(() => {
    const s = stateRef.current;
    const root = getStoryRoot();
    const { snapshot, matchedHardcodedList } = buildDiagnosticsSnapshot({
      manifest: s.manifest,
      root,
      storyId: s.storyId,
      explicitComponents: s.explicitComponents,
      inferredName: s.inferredName,
      overrides: s.overrides,
      cascadedOverrides: s.cascadedOverrides,
      inspectMode: s.inspectMode,
      hardcodedOverlay: s.hardcodedOverlay,
      selectedEl: s.selectedEl,
    });
    setHardcodedList(matchedHardcodedList);
    addons.getChannel().emit(EVENTS.DIAGNOSTICS_UPDATED, snapshot);
  }, [getStoryRoot]);

  // Apply direction to document & wrapper
  useEffect(() => {
    document.documentElement.setAttribute('dir', direction);
  }, [direction]);

  // Subscribe to Vite HMR manifest updates when SCSS or token JSON files change
  useEffect(() => {
    const { hot } = import.meta as unknown as {
      hot?: { on: (ev: string, cb: (data: TokenManifest) => void) => void };
    };
    if (!hot) {
      return undefined;
    }
    const onManifestUpdated = (freshManifest: TokenManifest) => {
      if (freshManifest && freshManifest.tokens) {
        setManifest(freshManifest);
      }
    };
    hot.on('paragon:manifest-updated', onManifestUpdated);
    return undefined;
  }, []);

  // Recompute and inject `<style id="pgn-live-token-overrides">`
  useEffect(() => {
    const { cssText, cascadedOverrides: nextCascaded } = computeOverrideStyles(manifest, overrides);
    setCascadedOverrides(nextCascaded);

    let styleEl = document.getElementById(OVERRIDE_STYLE_ID) as HTMLStyleElement | null;
    if (!cssText) {
      if (styleEl) {
        styleEl.textContent = '';
      }
    } else {
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = OVERRIDE_STYLE_ID;
        document.head.appendChild(styleEl);
      } else if (document.head.lastElementChild !== styleEl) {
        // Keep overrides at the end of `<head>` for reliable precedence
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = cssText;
    }
  }, [manifest, overrides]);

  // Emit snapshot when story, manifest, overrides, inspectMode, hardcodedOverlay, or selection changes
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      emitSnapshot();
    });
    return () => cancelAnimationFrame(raf);
  }, [emitSnapshot, manifest, overrides, cascadedOverrides, inspectMode, hardcodedOverlay, selectedEl, storyId]);

  // Clear selected element on story change
  useEffect(() => {
    setSelectedEl(null);
    setHoveredEl(null);
    setHighlightTargets(null);
  }, [storyId]);

  // Observe DOM mutations inside #storybook-root (dropdown opens, tab switches, etc.)
  useEffect(() => {
    const root = getStoryRoot();
    if (!root) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new MutationObserver(() => {
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        emitSnapshot();
      }, 150);
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'aria-selected', 'disabled', 'open'],
    });
    return () => {
      observer.disconnect();
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [emitSnapshot, getStoryRoot, storyId]);

  // Channel listeners from Storybook Manager panel & toolbar
  useEffect(() => {
    const channel = addons.getChannel();

    const onRequestDiagnostics = () => emitSnapshot();
    const onSetOverride = (payload: { tokenPath: string; value: string }) => {
      if (!payload?.tokenPath) {
        return;
      }
      setOverrides((prev) => ({
        ...prev,
        [payload.tokenPath]: payload.value,
      }));
    };
    const onResetOverride = (payload: { tokenPath: string }) => {
      if (!payload?.tokenPath) {
        return;
      }
      setOverrides((prev) => {
        const next = { ...prev };
        delete next[payload.tokenPath];
        return next;
      });
    };
    const onResetAll = () => {
      setOverrides({});
    };
    const onSetInspectMode = (payload: boolean | { enabled: boolean }) => {
      const enabled = typeof payload === 'boolean' ? payload : Boolean(payload?.enabled);
      setInspectMode(enabled);
      if (!enabled) {
        setHoveredEl(null);
      }
    };
    const onClearSelection = () => {
      setSelectedEl(null);
    };
    const onHighlightSelectors = (payload: HighlightSelectorsPayload) => {
      setHighlightTargets(payload?.selectors || null);
    };
    const onSetHardcodedOverlay = (payload: boolean | { enabled: boolean }) => {
      const enabled = typeof payload === 'boolean' ? payload : Boolean(payload?.enabled);
      setHardcodedOverlay(enabled);
    };

    channel.on(EVENTS.REQUEST_DIAGNOSTICS, onRequestDiagnostics);
    channel.on(EVENTS.SET_OVERRIDE, onSetOverride);
    channel.on(EVENTS.RESET_OVERRIDE, onResetOverride);
    channel.on(EVENTS.RESET_ALL_OVERRIDES, onResetAll);
    channel.on(EVENTS.SET_INSPECT_MODE, onSetInspectMode);
    channel.on(EVENTS.CLEAR_ELEMENT_SELECTION, onClearSelection);
    channel.on(EVENTS.HIGHLIGHT_SELECTORS, onHighlightSelectors);
    channel.on(EVENTS.SET_HARDCODED_OVERLAY, onSetHardcodedOverlay);

    return () => {
      channel.off(EVENTS.REQUEST_DIAGNOSTICS, onRequestDiagnostics);
      channel.off(EVENTS.SET_OVERRIDE, onSetOverride);
      channel.off(EVENTS.RESET_OVERRIDE, onResetOverride);
      channel.off(EVENTS.RESET_ALL_OVERRIDES, onResetAll);
      channel.off(EVENTS.SET_INSPECT_MODE, onSetInspectMode);
      channel.off(EVENTS.CLEAR_ELEMENT_SELECTION, onClearSelection);
      channel.off(EVENTS.HIGHLIGHT_SELECTORS, onHighlightSelectors);
      channel.off(EVENTS.SET_HARDCODED_OVERLAY, onSetHardcodedOverlay);
    };
  }, [emitSnapshot]);

  // Element Picker event handlers while inspectMode is active
  useEffect(() => {
    if (!inspectMode) {
      return undefined;
    }
    const root = getStoryRoot();
    if (!root) {
      return undefined;
    }

    const onMouseMove = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target && root.contains(target) && target !== root) {
        setHoveredEl(target);
      } else {
        setHoveredEl(null);
      }
    };

    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || !root.contains(target) || target === root) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setSelectedEl(target);
      setHoveredEl(null);
      setInspectMode(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setInspectMode(false);
        setHoveredEl(null);
      }
    };

    document.addEventListener('mousemove', onMouseMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.body.style.cursor = 'crosshair';

    return () => {
      document.removeEventListener('mousemove', onMouseMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.cursor = '';
    };
  }, [inspectMode, getStoryRoot]);

  // Compute bounding rectangles for active visual overlays
  const recomputeOverlays = useCallback(() => {
    const rects: OverlayRect[] = [];
    const root = getStoryRoot();
    let nextId = 1;

    const pushRect = (el: Element, variant: OverlayRect['variant'], label?: string) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        return;
      }
      rects.push({
        id: nextId,
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
        variant,
        label,
      });
      nextId += 1;
    };

    if (inspectMode && hoveredEl && root?.contains(hoveredEl)) {
      pushRect(hoveredEl, 'inspect-hover', describeElement(hoveredEl));
    }

    if (selectedEl && root?.contains(selectedEl)) {
      pushRect(selectedEl, 'inspect-selected', `Selected: ${describeElement(selectedEl)}`);
    }

    if (root && highlightTargets && highlightTargets.length > 0) {
      const elementStateMap = new Map<Element, Set<string>>();
      highlightTargets.forEach((target) => {
        safeQueryAll(root, target.baseSelector).forEach((el) => {
          if (!elementStateMap.has(el)) {
            elementStateMap.set(el, new Set());
          }
          const stSet = elementStateMap.get(el) as Set<string>;
          (target.states || ['base']).forEach((st) => stSet.add(st));
        });
      });

      elementStateMap.forEach((statesSet, el) => {
        const states = Array.from(statesSet);
        const hasBaseOrActive = states.includes('base') || states.includes('active');
        const interactiveOnly = states.filter((s) => s !== 'base' && s !== 'active');
        if (hasBaseOrActive) {
          pushRect(el, 'blast-solid', interactiveOnly.length > 0 ? `+ :${interactiveOnly.join(', :')}` : undefined);
        } else {
          pushRect(el, 'blast-dashed', `:${interactiveOnly.join(', :')}`);
        }
      });
    }

    if (root && hardcodedOverlay && hardcodedList.length > 0) {
      const hardcodedMap = new Map<Element, string[]>();
      hardcodedList.forEach((item) => {
        safeQueryAll(root, item.baseSelector).forEach((el) => {
          if (!hardcodedMap.has(el)) {
            hardcodedMap.set(el, []);
          }
          (hardcodedMap.get(el) as string[]).push(`${item.property}: ${item.value}`);
        });
      });
      hardcodedMap.forEach((props, el) => {
        pushRect(el, 'hardcoded', props.slice(0, 2).join('; '));
      });
    }

    setOverlayRects(rects);
  }, [getStoryRoot, inspectMode, hoveredEl, selectedEl, highlightTargets, hardcodedOverlay, hardcodedList]);

  useEffect(() => {
    recomputeOverlays();
    window.addEventListener('scroll', recomputeOverlays, true);
    window.addEventListener('resize', recomputeOverlays);
    return () => {
      window.removeEventListener('scroll', recomputeOverlays, true);
      window.removeEventListener('resize', recomputeOverlays);
    };
  }, [recomputeOverlays]);

  return (
    <IntlProvider locale="en" messages={{}} onError={() => {}}>
      <div ref={containerRef} dir={direction}>
        {children}
      </div>
      {overlayRects.length > 0 && (
        <div
          id="pgn-diagnostics-overlays"
          style={{
            position: 'fixed',
            inset: 0,
            pointerEvents: 'none',
            zIndex: 99999,
          }}
        >
          {overlayRects.map((rect) => {
            const palette: Record<OverlayRect['variant'], { border: string; bg: string; badgeBg: string }> = {
              'inspect-hover': {
                border: '2px solid #0969da',
                bg: 'rgba(9, 105, 218, 0.12)',
                badgeBg: '#0969da',
              },
              'inspect-selected': {
                border: '2px solid #0550ae',
                bg: 'rgba(9, 105, 218, 0.06)',
                badgeBg: '#0550ae',
              },
              'blast-solid': {
                border: '2px solid #8250df',
                bg: 'rgba(130, 80, 223, 0.12)',
                badgeBg: '#8250df',
              },
              'blast-dashed': {
                border: '2px dashed #bf8700',
                bg: 'rgba(191, 135, 0, 0.10)',
                badgeBg: '#bf8700',
              },
              hardcoded: {
                border: '2px dashed #cf222e',
                bg: 'rgba(207, 34, 46, 0.10)',
                badgeBg: '#cf222e',
              },
            };
            const styleSpec = palette[rect.variant];
            return (
              <div
                key={rect.id}
                style={{
                  position: 'fixed',
                  top: rect.top,
                  left: rect.left,
                  width: rect.width,
                  height: rect.height,
                  border: styleSpec.border,
                  backgroundColor: styleSpec.bg,
                  boxSizing: 'border-box',
                  borderRadius: 2,
                }}
              >
                {rect.label && (
                  <span
                    style={{
                      position: 'absolute',
                      top: rect.top > 20 ? -18 : 2,
                      left: 0,
                      backgroundColor: styleSpec.badgeBg,
                      color: '#ffffff',
                      fontSize: 10,
                      lineHeight: '14px',
                      padding: '1px 5px',
                      borderRadius: 3,
                      whiteSpace: 'nowrap',
                      fontFamily: 'monospace',
                      boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
                    }}
                  >
                    {rect.label}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </IntlProvider>
  );
}

export const withTokenDiagnostics: Decorator = (StoryFn, context) => {
  const explicitComponents = context.parameters?.paragonComponents;
  const compObj = context.component as { displayName?: string; name?: string } | undefined;
  const titleTail = context.title ? context.title.split('/').pop() : undefined;
  const inferredName = compObj?.displayName || compObj?.name || titleTail;
  const direction = context.globals?.direction === 'rtl' ? 'rtl' : 'ltr';

  return (
    <TokenDiagnosticsWrapper
      storyId={context.id}
      explicitComponents={explicitComponents}
      inferredName={inferredName}
      direction={direction}
    >
      {StoryFn()}
    </TokenDiagnosticsWrapper>
  );
};
