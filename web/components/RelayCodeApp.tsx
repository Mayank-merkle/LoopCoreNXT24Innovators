"use client";

import { useEffect, useRef } from "react";
import { mountRelayCode } from "@/lib/relaycode/app";

// Mounts the RelayCode shell + mock pipeline logic into a plain DOM node.
// React only owns this one div; everything inside it is managed by
// mountRelayCode (see lib/relaycode/app.ts for why: this is a direct port of
// the approved wireframe prototype, not yet broken into React components).
export default function RelayCodeApp() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cleanup = mountRelayCode(el);
    return cleanup;
  }, []);

  return <div ref={ref} />;
}
