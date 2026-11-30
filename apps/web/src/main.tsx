// First: catches the browser's install prompt even if it fires before React mounts.
import "@/features/install";
import { IconContext } from "@phosphor-icons/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppRouterProvider, createAppRouter } from "@/app/router";
import { registerServiceWorker } from "@/app/service-worker";
import { LanguageProvider } from "@/shared/i18n";
import { ThemeProvider } from "@/shared/theme";
import { TooltipProvider } from "@/shared/ui/tooltip";
import "./styles.css";

const router = createAppRouter();

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    {/* Phosphor icons: 24px unless a class sizes them (as Lucide was), outline by default; recaps, badges and stat
        cards ask for duotone. */}
    <IconContext.Provider value={{ size: 24, weight: "regular" }}>
      <ThemeProvider>
        <LanguageProvider>
          <TooltipProvider delayDuration={300}>
            <AppRouterProvider router={router} />
          </TooltipProvider>
        </LanguageProvider>
      </ThemeProvider>
    </IconContext.Provider>
  </StrictMode>,
);

registerServiceWorker();
