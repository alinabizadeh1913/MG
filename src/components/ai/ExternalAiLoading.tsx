"use client";

import React, { useEffect, useState } from "react";
import { BrandIcon } from "./BrandIcon";
import margynLogo from "./margyn-logo.png";

const SLOW_AFTER_MS = 10000;

/** Covers the hidden native page while it loads: MARGYN handing off to the chosen website. */
export default function ExternalAiLoading({ name, brand, host, account, onRetry, onOpenExternal }: {
  name: string; brand: string; host: string; account: string; onRetry: () => void; onOpenExternal: () => void;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="mg-ext-load">
      <div className="mg-ext-route" aria-hidden="true">
        <span className="mg-ext-tile"><img src={margynLogo.src} alt="" className="h-10 w-10 rounded-xl object-contain" /></span>
        <span className="mg-ext-line"><i /><i /><i /></span>
        <span className="mg-ext-tile"><BrandIcon providerId={brand} size={40} /></span>
      </div>
      <div role="status" className="text-center">
        <div className="text-[15px] font-semibold">Opening {name}</div>
        <div className="mt-1 text-[12px] text-[var(--mg-muted)]">{slow ? "This is taking longer than usual. Check your connection or VPN." : <>Signed-in data stays in <bdi className="font-semibold text-[var(--mg-text)]">{account}</bdi></>}</div>
        <div className="mt-1 text-[11px] text-[var(--mg-dim)]" dir="ltr">{host}</div>
      </div>
      <div className={`flex gap-2 ${slow ? "" : "invisible"}`}>
        <button type="button" onClick={onRetry} className="mg-ext-btn">Try again</button>
        <button type="button" onClick={onOpenExternal} className="mg-ext-btn">Open in browser</button>
      </div>
    </div>
  );
}
