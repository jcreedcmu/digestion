// A single floating box for hover information, shown below the element under the pointer.

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

interface HoverState {
  content: ReactNode;
  x: number;
  y: number;
}

interface HoverApi {
  show(target: Element, content: ReactNode): void;
  hide(): void;
}

const HoverContext = createContext<HoverApi>({ show: () => {}, hide: () => {} });

const SHOW_DELAY_MS = 250;

export function HoverProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<HoverState | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((target: Element, content: ReactNode) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const r = target.getBoundingClientRect();
      setState({ content, x: r.left, y: r.bottom + 4 });
    }, SHOW_DELAY_MS);
  }, []);
  const hide = useCallback(() => {
    clearTimeout(timer.current);
    setState(null);
  }, []);
  const api = useMemo(() => ({ show, hide }), [show, hide]);
  return (
    <HoverContext value={api}>
      {children}
      {state && (
        <div className="hover" style={{ left: Math.min(state.x, window.innerWidth - 520), top: state.y }}>
          {state.content}
        </div>
      )}
    </HoverContext>
  );
}

/** Props that show `content` while the pointer is over an element. */
export function useHover() {
  const api = useContext(HoverContext);
  return useCallback((content: () => ReactNode) => ({
    onMouseEnter: (e: React.MouseEvent) => api.show(e.currentTarget, content()),
    onMouseLeave: () => api.hide(),
    onClick: () => api.hide(),
  }), [api]);
}
