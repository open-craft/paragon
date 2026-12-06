import React from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import Nav from '~paragon-react/Nav';
import { StateMatrix, StateSection } from './helpers/StateMatrix';

const meta: Meta<typeof Nav> = {
  title: 'Components/Nav',
  component: Nav,
  parameters: {
    paragonComponents: ['Nav'],
  },
};

export default meta;
type Story = StoryObj<typeof Nav>;

function NavStateItems() {
  return (
    <>
      <Nav.Item>
        <Nav.Link eventKey="active" active href="#active">
          Active Link
        </Nav.Link>
      </Nav.Item>
      <Nav.Item>
        <Nav.Link eventKey="default" href="#default">
          Default Link
        </Nav.Link>
      </Nav.Item>
      <Nav.Item>
        <Nav.Link eventKey="focusable" href="#focusable">
          Focusable Link
        </Nav.Link>
      </Nav.Item>
      <Nav.Item>
        <Nav.Link eventKey="disabled" disabled>
          Disabled Link
        </Nav.Link>
      </Nav.Item>
    </>
  );
}

export const TabsAndPillsStates: Story = {
  render: () => (
    <StateMatrix>
      <StateSection title="Nav Tabs" description='variant="tabs"'>
        <Nav variant="tabs" defaultActiveKey="active">
          <NavStateItems />
        </Nav>
      </StateSection>
      <StateSection title="Nav Inverse Tabs" description="className='nav-inverse-tabs'" darkSurface>
        <Nav className="nav-inverse-tabs" defaultActiveKey="active">
          <NavStateItems />
        </Nav>
      </StateSection>
      <StateSection title="Nav Pills" description='variant="pills"'>
        <Nav variant="pills" defaultActiveKey="active">
          <NavStateItems />
        </Nav>
      </StateSection>
      <StateSection title="Nav Inverse Pills" description="className='nav-inverse-pills'" darkSurface>
        <Nav className="nav-inverse-pills" defaultActiveKey="active">
          <NavStateItems />
        </Nav>
      </StateSection>
      <StateSection title="Nav Button Group" description="className='nav-button-group' (exposes hardcoded 1px border)">
        <Nav className="nav-button-group" defaultActiveKey="active">
          <NavStateItems />
        </Nav>
      </StateSection>
    </StateMatrix>
  ),
};
