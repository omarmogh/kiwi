import { createRoot } from "react-dom/client";
import "@fontsource/pixelify-sans/latin-500.css";
import { ToolsApp } from "./ToolsApp";
import "../settings/settings.css";
import "./tools.css";

createRoot(document.getElementById("root")!).render(<ToolsApp />);
