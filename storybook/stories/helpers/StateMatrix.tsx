import React from 'react';

export interface StateSectionProps {
  title: string;
  description?: string;
  darkSurface?: boolean;
  children: React.ReactNode;
}

export function StateSection({
  title,
  description,
  darkSurface = false,
  children,
}: StateSectionProps) {
  return (
    <section
      style={{
        border: '1px solid #d9dadb',
        borderRadius: 6,
        overflow: 'hidden',
        backgroundColor: darkSurface ? '#1b1f23' : '#ffffff',
        color: darkSurface ? '#f8f9fa' : 'inherit',
      }}
    >
      <header
        style={{
          padding: '8px 14px',
          borderBottom: darkSurface ? '1px solid rgba(255,255,255,0.14)' : '1px solid #eceef0',
          backgroundColor: darkSurface ? 'rgba(255,255,255,0.06)' : '#f8f9fa',
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <strong style={{ fontSize: 13 }}>{title}</strong>
        {description && (
          <span style={{ fontSize: 12, opacity: 0.78 }}>{description}</span>
        )}
      </header>
      <div style={{ padding: 16 }}>
        {children}
      </div>
    </section>
  );
}

export interface StateMatrixProps {
  children: React.ReactNode;
}

export function StateMatrix({ children }: StateMatrixProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {children}
    </div>
  );
}
