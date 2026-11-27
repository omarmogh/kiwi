import { createRoot } from "react-dom/client";
import { SettingsApp } from "./SettingsApp";
import "./settings.css";

document.documentElement.classList.add("settings-page");
createRoot(document.getElementById("root")!).render(<SettingsApp />);
