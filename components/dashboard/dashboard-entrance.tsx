"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { gsap } from "gsap";

const P1_PULSE_REPEAT = 3;

export function DashboardEntrance({ children }: { children: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const context = gsap.context(() => {
      const sections = Array.from(container.children);
      const metricCards = container.querySelectorAll("[data-metric-card]");
      const p1Alerts = container.querySelectorAll("[data-p1-alert]");

      gsap
        .timeline({ defaults: { ease: "power2.out" } })
        .from(sections, { opacity: 0, y: 12, duration: 0.5, stagger: 0.08, clearProps: "transform" })
        .from(metricCards, { opacity: 0, y: 10, duration: 0.45, stagger: 0.06, clearProps: "transform" }, "-=0.3")
        .to(p1Alerts, { opacity: 0.4, duration: 0.9, ease: "sine.inOut", yoyo: true, repeat: P1_PULSE_REPEAT }, ">");
    }, container);

    return () => context.revert();
  }, []);

  return (
    <div ref={containerRef} className="flex flex-col gap-6">
      {children}
    </div>
  );
}
