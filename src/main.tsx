import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { I18nProvider } from "./i18n";
import "./styles.css";
import { registerServiceWorker } from "./pwa/device";

const rootElement = document.getElementById("root");

if (!rootElement) {
throw new Error("No se encontró el elemento root en index.html");
}

createRoot(rootElement).render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>
);

registerServiceWorker();
