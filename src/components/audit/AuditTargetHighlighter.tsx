"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * Deep links from the audit report: /{page}#media-{blockId}-{index} or #block-{blockId}.
 * Waits for the element (content can render after hydration), scrolls it to the centre and pulses an outline.
 * Renders nothing; harmless for normal visitors (only acts on these specific hashes).
 */
export default function AuditTargetHighlighter() {
  const pathname = usePathname();

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const run = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!/^(media|block)-/.test(id)) return;
      const started = Date.now();
      clearInterval(timer);
      timer = setInterval(() => {
        const el = document.getElementById(id);
        if (!el && Date.now() - started < 8000) return;
        clearInterval(timer);
        if (!el) return;
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.remove("audit-target");
        void el.offsetWidth; // restart the animation if the same target is opened twice
        el.classList.add("audit-target");
        setTimeout(() => el.classList.remove("audit-target"), 6000);
      }, 150);
    };
    run();
    window.addEventListener("hashchange", run);
    return () => { clearInterval(timer); window.removeEventListener("hashchange", run); };
  }, [pathname]);

  return null;
}
