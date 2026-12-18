import '@/preview/bootstrap';
import React from "react";
import ReactDOM from "react-dom/client";
import '@fontsource/cinzel/400.css';
import '@fontsource/cinzel/700.css';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import "@/index.css";
import "@/styles/mobileUsabilityFix.css";
import "@/styles/pwaLifecycle.css";
import App from "@/App";
import AppErrorBoundary from "@/components/AppErrorBoundary";
import PwaLifecycleBanner from "@/components/pwa/PwaLifecycleBanner";
import { installSafeToasts } from "@/utils/safeToast";
import { registerPwaServiceWorker } from "@/pwa/registerServiceWorker";
import { installQueuedCombatPartyOverlay } from "@/offline/queuedCombatPartyOverlay";
import { installRookAiConsentGate } from "@/privacy/rookAiConsent";
import { installAccountDeletionLocalCleanup } from "@/privacy/accountDeletionCleanup";
import { installStaleAssetRecovery } from "@/utils/staleAssetRecovery";
import { isLocalPreview } from '@/preview/previewMode';
import { installQueuedRollSync } from '@/lib/sessionRollStats';

// One final product-level visual authority. App Store usability fixes load first;
// the three-mode design then owns palette and desktop/tablet/mobile geometry.
import "@/styles/appStoreMobilePolish.css";
import "@/styles/threeModeMinimalist.css";
// Guild Ledger finishing pass: only visual presentation; data/layout ownership stays with routes.
import "@/styles/guildLedgerFinish.css";
// The approved Guild Command layout and the final flat-navy citrus accent layer.
// Retire wax-red full-control fills and the separate wallpaper draft.
import "@/styles/guildCommand.css";
import "@/styles/citrusCommand.css";
// Flat Ledger must load after citrusCommand so its surface language wins.
import "@/styles/flatLedger.css";
import "@/styles/guildCommandDashboard.css";
// Loaded last: the compact rail has to win over the shell sheets above,
// which set their widths with !important.
import "@/styles/appShellFocusRail.css";
import "@/styles/touchTargets.css";
// A phone held sideways: the dock moves to the side. Loaded after the shell sheets.
import "@/styles/phoneLandscape.css";

installSafeToasts();
installQueuedCombatPartyOverlay();
installStaleAssetRecovery();
if (!isLocalPreview()) {
  installRookAiConsentGate();
  installQueuedRollSync();
}
installAccountDeletionLocalCleanup();

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
      <PwaLifecycleBanner />
    </AppErrorBoundary>
  </React.StrictMode>,
);

registerPwaServiceWorker();
