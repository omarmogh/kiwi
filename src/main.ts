// One HTML entry, three windows. Each window loads only the code it needs:
// the parrot window never loads React, the settings window never loads the parrot.
const inTauri = "__TAURI_INTERNALS__" in window;

async function boot() {
  let label = "main";
  if (inTauri) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    label = getCurrentWindow().label;
  } else if (location.hash === "#settings" || location.hash === "#chat") {
    label = location.hash.slice(1);
  }

  if (label === "settings") {
    await import("./settings/main");
  } else if (label === "chat") {
    await import("./chat/main");
  } else {
    await import("./avatar/main");
  }
}

boot();
