import React from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import Tabs, { Tab } from '~paragon-react/Tabs';
import { StateMatrix, StateSection } from './helpers/StateMatrix';

const meta: Meta<typeof Tabs> = {
  title: 'Components/Tabs',
  component: Tabs,
  parameters: {
    paragonComponents: ['Tabs', 'Nav'],
  },
};

export default meta;
type Story = StoryObj<typeof Tabs>;

function renderVariantTabs(
  variant: 'tabs' | 'inverse-tabs' | 'pills' | 'inverse-pills' | 'button-group',
  idPrefix: string,
) {
  return (
    <Tabs defaultActiveKey="overview" id={idPrefix} variant={variant}>
      <Tab eventKey="overview" title="Overview">
        <div className="pt-3">{`${variant} — Overview panel content`}</div>
      </Tab>
      <Tab eventKey="details" title="Details" notification={3}>
        <div className="pt-3">{`${variant} — Details panel content`}</div>
      </Tab>
      <Tab eventKey="settings" title="Settings">
        <div className="pt-3">{`${variant} — Settings panel content`}</div>
      </Tab>
      <Tab eventKey="disabled" title="Disabled" disabled>
        <div className="pt-3">Disabled panel</div>
      </Tab>
    </Tabs>
  );
}

export const AllVariantsOverview: Story = {
  render: () => (
    <StateMatrix>
      <StateSection title="Tabs (default)" description='variant="tabs"'>
        {renderVariantTabs('tabs', 'tabs-variant-default')}
      </StateSection>
      <StateSection
        title="Inverse Tabs"
        description='variant="inverse-tabs" (dark surface)'
        darkSurface
      >
        {renderVariantTabs('inverse-tabs', 'tabs-variant-inverse-tabs')}
      </StateSection>
      <StateSection title="Pills" description='variant="pills"'>
        {renderVariantTabs('pills', 'tabs-variant-pills')}
      </StateSection>
      <StateSection
        title="Inverse Pills"
        description='variant="inverse-pills" (dark surface)'
        darkSurface
      >
        {renderVariantTabs('inverse-pills', 'tabs-variant-inverse-pills')}
      </StateSection>
      <StateSection title="Button Group" description='variant="button-group"'>
        {renderVariantTabs('button-group', 'tabs-variant-button-group')}
      </StateSection>
    </StateMatrix>
  ),
};

export const InteractivePlayground: Story = {
  render: () => (
    <StateMatrix>
      <StateSection
        title="Interactive Overflow & Notification Tabs"
        description="Constrained width triggers More... Dropdown and Bubble notification"
      >
        <div style={{ maxWidth: 420 }}>
          <Tabs defaultActiveKey="tab-1" id="tabs-interactive-overflow" variant="tabs">
            <Tab eventKey="tab-1" title="Courseware">
              <div className="pt-3">Courseware tab panel</div>
            </Tab>
            <Tab eventKey="tab-2" title="Updates" notification={5}>
              <div className="pt-3">Updates tab panel with notification bubble</div>
            </Tab>
            <Tab eventKey="tab-3" title="Discussion">
              <div className="pt-3">Discussion tab panel</div>
            </Tab>
            <Tab eventKey="tab-4" title="Progress">
              <div className="pt-3">Progress tab panel</div>
            </Tab>
            <Tab eventKey="tab-5" title="Syllabus" notification={2}>
              <div className="pt-3">Syllabus tab panel</div>
            </Tab>
            <Tab eventKey="tab-6" title="Resources">
              <div className="pt-3">Resources tab panel</div>
            </Tab>
          </Tabs>
        </div>
      </StateSection>
    </StateMatrix>
  ),
};
