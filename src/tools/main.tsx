import { createRoot } from "react-dom/client";
import "../shared/pixel.css";
import { ToolsApp } from "./ToolsApp";
import "../settings/settings.css";
import "./tools.css";

createRoot(document.getElementById("root")!).render(<ToolsApp />);
