import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Scroll-linked viewport metrics:
 * - progress: 0..1 scroll fraction for top progress bar
 * - isScrolled: whether page is scrolled past header threshold
 * - showBackToTop: whether to reveal floating scroll-to-top button
 */
export function useScrollState() {
  const [state, setState] = useState({ progress: 0, isScrolled: false, showBackToTop: false });

  useEffect(() => {
    let rafId = 0;

    const measure = () => {
      rafId = 0;
      const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const progress = docHeight > 0 ? Math.min(1, Math.max(0, scrollY / docHeight)) : 0;
      const isScrolled = scrollY > 18;
      const showBackToTop = scrollY > 240;

      setState((prev) =>
        Math.abs(prev.progress - progress) < 0.002 &&
        prev.isScrolled === isScrolled &&
        prev.showBackToTop === showBackToTop
          ? prev
          : { progress, isScrolled, showBackToTop },
      );
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  return state;
}

/**
 * Global lightweight interaction effects:
 * 1. Click ripple wave on `.btn`, `.nav-btn`, `.tab`, `.fab-top`, and `.live-pill`
 * 2. Cursor-tracking crimson spotlight sheen on `.card` and `.login-card`
 */
export function useInteractiveSurface() {
  useEffect(() => {
    if (prefersReducedMotion()) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      const btn = target?.closest<HTMLElement>(".btn, .nav-btn, .tab, .fab-top, .live-pill");
      if (!btn || (btn as HTMLButtonElement).disabled) return;

      const rect = btn.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height) * 1.9;
      const ripple = document.createElement("span");
      ripple.className = "btn-ripple";
      ripple.style.width = `${size}px`;
      ripple.style.height = `${size}px`;
      ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
      ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
      btn.appendChild(ripple);
      ripple.addEventListener("animationend", () => ripple.remove(), { once: true });
      window.setTimeout(() => ripple.remove(), 650);
    };

    let activeCard: HTMLElement | null = null;
    const handlePointerMove = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const card = target?.closest<HTMLElement>(".card, .login-card") ?? null;

      if (activeCard && activeCard !== card) {
        activeCard.classList.remove("spotlight-active");
      }
      activeCard = card;
      if (!card) return;

      const rect = card.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      card.style.setProperty("--mx", `${x}px`);
      card.style.setProperty("--my", `${y}px`);
      if (!card.classList.contains("spotlight-active")) {
        card.classList.add("spotlight-active");
      }
    };

    const clearSpotlight = () => {
      if (activeCard) {
        activeCard.classList.remove("spotlight-active");
        activeCard = null;
      }
    };

    document.addEventListener("pointerdown", handlePointerDown, { passive: true });
    document.addEventListener("pointermove", handlePointerMove, { passive: true });
    document.addEventListener("pointerleave", clearSpotlight, { passive: true });
    window.addEventListener("blur", clearSpotlight);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerleave", clearSpotlight);
      window.removeEventListener("blur", clearSpotlight);
      clearSpotlight();
    };
  }, []);
}

/**
 * Scroll-triggered reveal wrapper using IntersectionObserver.
 * Smoothly lifts and fades sections/cards into view as the user scrolls.
 */
export function ScrollReveal({
  children,
  className = "",
  style,
  delay = 0,
  direction = "up",
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  delay?: number;
  direction?: "up" | "scale" | "left" | "right";
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(() => prefersReducedMotion());

  useEffect(() => {
    if (visible) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.06, rootMargin: "0px 0px -32px 0px" },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div
      ref={ref}
      className={`scroll-reveal reveal-${direction} ${visible ? "is-visible" : ""} ${className}`.trim()}
      style={{ ...style, transitionDelay: visible ? `${delay}ms` : "0ms" }}
    >
      {children}
    </div>
  );
}

/**
 * Smooth ease-out animated numeric counter for KPI figures.
 */
export function AnimatedNumber({
  value,
  format = (n: number) => Math.round(n).toLocaleString(),
  duration = 560,
}: {
  value: number;
  format?: (n: number) => string;
  duration?: number;
}) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef<number>(0);

  useEffect(() => {
    if (!Number.isFinite(value)) {
      setDisplay(value);
      return;
    }
    if (prefersReducedMotion()) {
      prevRef.current = value;
      setDisplay(value);
      return;
    }

    const startVal = prevRef.current;
    const delta = value - startVal;
    if (Math.abs(delta) < 0.0001) {
      setDisplay(value);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      // Ease-out quint for snappy start and silky landing
      const eased = 1 - Math.pow(1 - t, 4);
      const current = startVal + delta * eased;
      setDisplay(current);
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        prevRef.current = value;
        setDisplay(value);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
      prevRef.current = value;
    };
  }, [value, duration]);

  return <>{format(display)}</>;
}

/**
 * Smooth CSS-grid height/opacity collapsible container.
 */
export function Collapsible({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div className={`collapsible ${open ? "open" : ""}`} aria-hidden={!open}>
      <div className="collapsible-inner">{children}</div>
    </div>
  );
}
