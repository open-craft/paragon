import type { Preview } from '@storybook/react-vite';
import '../../styles/scss/core/core.scss';
import '../../styles/css/themes/light/index.css';
import { withTokenDiagnostics } from './addons/token-diagnostics/preview-decorator';

const preview: Preview = {
  globalTypes: {
    direction: {
      description: 'Text direction for RTL/LTR token verification',
      toolbar: {
        title: 'Direction',
        icon: 'globe',
        items: [
          { value: 'ltr', title: 'LTR (Left to Right)' },
          { value: 'rtl', title: 'RTL (Right to Left)' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    direction: 'ltr',
  },
  decorators: [withTokenDiagnostics],
  parameters: {
    layout: 'padded',
  },
};

export default preview;
