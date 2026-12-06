import React from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import Button from '~paragon-react/Button';
import { Add, ArrowForward } from '~paragon-icons';
import { StateMatrix, StateSection } from './helpers/StateMatrix';

const meta: Meta<typeof Button> = {
  title: 'Components/Button',
  component: Button,
  parameters: {
    paragonComponents: ['Button'],
  },
};

export default meta;
type Story = StoryObj<typeof Button>;

const LIGHT_VARIANTS = [
  'brand',
  'primary',
  'secondary',
  'tertiary',
  'outline-primary',
  'outline-brand',
] as const;

const INVERSE_VARIANTS = [
  'inverse-primary',
  'inverse-outline-primary',
] as const;

export const VariantMatrix: Story = {
  render: () => (
    <StateMatrix>
      <StateSection
        title="Standard & Outline Variants"
        description="Includes sm/md/lg sizes, disabled, and iconBefore/iconAfter"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {LIGHT_VARIANTS.map((variant) => (
            <div
              key={variant}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ width: 130, fontFamily: 'monospace', fontSize: 12 }}>{variant}</span>
              <Button variant={variant} size="sm">Small</Button>
              <Button variant={variant} size="md">Medium</Button>
              <Button variant={variant} size="lg">Large</Button>
              <Button variant={variant} disabled>Disabled</Button>
              <Button variant={variant} iconBefore={Add}>Before</Button>
              <Button variant={variant} iconAfter={ArrowForward}>After</Button>
            </div>
          ))}
        </div>
      </StateSection>
      <StateSection
        title="Inverse Variants"
        description="Rendered on dark surface"
        darkSurface
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {INVERSE_VARIANTS.map((variant) => (
            <div
              key={variant}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ width: 170, fontFamily: 'monospace', fontSize: 12 }}>{variant}</span>
              <Button variant={variant} size="sm">Small</Button>
              <Button variant={variant} size="md">Medium</Button>
              <Button variant={variant} size="lg">Large</Button>
              <Button variant={variant} disabled>Disabled</Button>
              <Button variant={variant} iconBefore={Add}>Before</Button>
              <Button variant={variant} iconAfter={ArrowForward}>After</Button>
            </div>
          ))}
        </div>
      </StateSection>
    </StateMatrix>
  ),
};
