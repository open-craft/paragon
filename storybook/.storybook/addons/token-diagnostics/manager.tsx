import React, { useState } from 'react';
import { addons, types, useChannel } from 'storybook/manager-api';
import { AddonPanel, ToggleButton } from 'storybook/internal/components';
import {
  ADDON_ID,
  EVENTS,
  HARDCODED_TOOL_ID,
  INSPECT_TOOL_ID,
  PANEL_ID,
} from './constants';
import { TokenDiagnosticsPanel } from './Panel';
import type { DiagnosticsSnapshot } from './types';

function PanelTitle() {
  const [warningCount, setWarningCount] = useState(0);

  useChannel(
    {
      [EVENTS.DIAGNOSTICS_UPDATED]: (snapshot: DiagnosticsSnapshot) => {
        setWarningCount(snapshot?.warningCount || 0);
      },
    },
    [],
  );

  return (
    <span>
      {warningCount > 0 ? `Token Diagnostics (⚠ ${warningCount})` : 'Token Diagnostics'}
    </span>
  );
}

function InspectElementTool() {
  const [active, setActive] = useState(false);

  const emit = useChannel(
    {
      [EVENTS.DIAGNOSTICS_UPDATED]: (snapshot: DiagnosticsSnapshot) => {
        setActive(Boolean(snapshot?.inspectMode));
      },
    },
    [],
  );

  return (
    <ToggleButton
      key={INSPECT_TOOL_ID}
      pressed={active}
      ariaLabel="Inspect Element Tokens"
      tooltip="Inspect Element Tokens"
      padding="small"
      variant="ghost"
      onClick={() => emit(EVENTS.SET_INSPECT_MODE, !active)}
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="8" cy="8" r="5" />
        <line x1="8" y1="1" x2="8" y2="4" />
        <line x1="8" y1="12" x2="8" y2="15" />
        <line x1="1" y1="8" x2="4" y2="8" />
        <line x1="12" y1="8" x2="15" y2="8" />
      </svg>
    </ToggleButton>
  );
}

function HardcodedOverlayTool() {
  const [active, setActive] = useState(false);

  const emit = useChannel(
    {
      [EVENTS.DIAGNOSTICS_UPDATED]: (snapshot: DiagnosticsSnapshot) => {
        setActive(Boolean(snapshot?.hardcodedOverlay));
      },
    },
    [],
  );

  return (
    <ToggleButton
      key={HARDCODED_TOOL_ID}
      pressed={active}
      ariaLabel="Outline Hardcoded SCSS Rules"
      tooltip="Outline Hardcoded SCSS Rules"
      padding="small"
      variant="ghost"
      onClick={() => emit(EVENTS.SET_HARDCODED_OVERLAY, !active)}
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M8 2L14.5 13.5H1.5L8 2Z" />
        <line x1="8" y1="6.2" x2="8" y2="9.8" />
        <circle cx="8" cy="11.6" r="0.6" fill="currentColor" stroke="none" />
      </svg>
    </ToggleButton>
  );
}

addons.register(ADDON_ID, () => {
  addons.add(PANEL_ID, {
    type: types.PANEL,
    title: PanelTitle,
    match: ({ viewMode }) => viewMode === 'story',
    render: ({ active }) => (
      <AddonPanel active={Boolean(active)}>
        <TokenDiagnosticsPanel />
      </AddonPanel>
    ),
  });

  addons.add(INSPECT_TOOL_ID, {
    type: types.TOOL,
    title: 'Inspect Element Tokens',
    match: ({ viewMode }) => viewMode === 'story',
    render: () => <InspectElementTool />,
  });

  addons.add(HARDCODED_TOOL_ID, {
    type: types.TOOL,
    title: 'Outline Hardcoded CSS',
    match: ({ viewMode }) => viewMode === 'story',
    render: () => <HardcodedOverlayTool />,
  });
});
