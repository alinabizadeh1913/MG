"use client";

import React from "react";
import { TimeProvider } from "@/providers/TimeProvider";
import { SessionProvider } from "@/providers/SessionProvider";
import { ShortcutProvider } from "@/providers/ShortcutProvider";
import { ToolProvider } from "@/providers/ToolProvider";
import { ToolbarLayoutProvider } from "@/providers/ToolbarLayoutProvider";
import { ContextMenuProvider } from "@/providers/ContextMenuProvider";
import { AppContent } from "./AppContent";

export default function MainComponent() {
  return (
    <TimeProvider>
      <SessionProvider>
        <ShortcutProvider>
          <ToolProvider>
            <ToolbarLayoutProvider>
              <ContextMenuProvider>
                <AppContent />
              </ContextMenuProvider>
            </ToolbarLayoutProvider>
          </ToolProvider>
        </ShortcutProvider>
      </SessionProvider>
    </TimeProvider>
  );
}
