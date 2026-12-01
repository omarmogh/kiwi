import { createRoot } from "react-dom/client";
import "@fontsource/pixelify-sans/latin-500.css";
import { SettingsApp } from "./SettingsApp";
import "./settings.css";

document.documentElement.classList.add("settings-page");
createRoot(document.getElementById("root")!).render(<SettingsApp />);
