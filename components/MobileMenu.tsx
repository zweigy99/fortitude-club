'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

// Mobile header menu. Closes itself after any link or button inside it is
// used, when the route changes, when you tap outside it, and on Escape.
export default function MobileMenu({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  const close = () => {
    if (ref.current) ref.current.open = false;
  };

  useEffect(() => {
    close();
  }, [pathname]);

  useEffect(() => {
    const onPointerDown = (e: Event) => {
      const el = ref.current;
      if (el && el.open && !el.contains(e.target as Node)) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <details className="mobile-menu" ref={ref}>
      <summary aria-label="Menu">
        <span className="plus" aria-hidden="true">+</span>
      </summary>
      <div
        className="mobile-panel"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a, button')) close();
        }}
      >
        {children}
      </div>
    </details>
  );
}
