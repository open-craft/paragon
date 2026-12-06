declare module 'virtual:paragon-token-manifest' {
  const manifest: import('./addons/token-diagnostics/types').TokenManifest;
  export default manifest;
}

declare module '~paragon-react/Tabs' {
  import type { ComponentType, ReactNode } from 'react';

  export interface TabsProps {
    variant?: 'tabs' | 'pills' | 'inverse-tabs' | 'inverse-pills' | 'button-group';
    children: ReactNode;
    className?: string;
    moreTabText?: string;
    defaultActiveKey?: string;
    activeKey?: string;
    id?: string;
    onSelect?: (eventKey: string | null) => void;
  }

  export interface TabProps {
    title: ReactNode;
    notification?: ReactNode;
    disabled?: boolean;
    eventKey?: string | number;
    tabClassName?: string;
    children?: ReactNode;
  }

  const Tabs: ComponentType<TabsProps>;
  export const Tab: ComponentType<TabProps>;
  export default Tabs;
}

declare module '~paragon-react/Nav' {
  import type { ComponentType, ReactNode } from 'react';

  export interface NavProps {
    variant?: 'tabs' | 'pills';
    className?: string;
    defaultActiveKey?: string | number;
    activeKey?: string | number;
    bsPrefix?: string;
    children?: ReactNode;
  }

  export interface NavItemProps {
    role?: string;
    bsPrefix?: string;
    children?: ReactNode;
  }

  export interface NavLinkProps {
    active?: boolean;
    disabled?: boolean;
    eventKey?: string | number;
    href?: string;
    role?: string;
    bsPrefix?: string;
    children?: ReactNode;
  }

  type NavComponent = ComponentType<NavProps> & {
    Item: ComponentType<NavItemProps>;
    Link: ComponentType<NavLinkProps>;
  };

  const Nav: NavComponent;
  export default Nav;
}

declare module '~paragon-react/Button' {
  import type { ButtonHTMLAttributes, ComponentType, ReactNode } from 'react';

  type BaseVariant =
    | 'primary'
    | 'secondary'
    | 'tertiary'
    | 'brand'
    | 'success'
    | 'danger'
    | 'warning'
    | 'info'
    | 'dark'
    | 'light'
    | 'link';

  export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    size?: 'sm' | 'md' | 'lg' | 'inline';
    iconBefore?: ComponentType<Record<string, unknown>>;
    iconAfter?: ComponentType<Record<string, unknown>>;
    disabled?: boolean;
    className?: string;
    children: ReactNode;
    variant?: BaseVariant | `inverse-${BaseVariant}` | `outline-${BaseVariant}` | `inverse-outline-${BaseVariant}`;
  }

  const Button: ComponentType<ButtonProps>;
  export default Button;
}

declare module '~paragon-react/*' {
  const component: unknown;
  export default component;
}
