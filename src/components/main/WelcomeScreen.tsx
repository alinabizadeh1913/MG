"use client";

import React from "react";
import { EmptyWorkspace } from "./EmptyWorkspace";

interface WelcomeScreenProps {
  onOpenPdf: () => void;
  onDropPdf: (file: File) => void;
  onNewPage: () => void;
}

/**
 * Home screen — shown when the person taps the MARGYN logo in the rail.
 * Open tabs stay untouched in AppContent state while this is visible.
 */
export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  onOpenPdf,
  onDropPdf,
  onNewPage,
}) => (
  <EmptyWorkspace
    variant="home"
    onOpenPdf={onOpenPdf}
    onDropPdf={onDropPdf}
    onNewPage={onNewPage}
  />
);
