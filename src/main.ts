// One HTML entry, one page per window. Each window loads only the code it needs:
// the parrot window never loads React, the settings window never loads the parrot.
const inTauri = "__TAURI_INTERNALS__" in window;

async function boot() {
  let label = "main";
  if (inTauri) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    label = getCurrentWindow().label;
  } else if (["#settings", "#island", "#tools", "#spotlight", "#snipbar", "#pin", "#curtain", "#sticky", "#desknote", "#reader", "#traymenu", "#edge"].includes(location.hash)) {
    label = location.hash.slice(1);
  } else if (location.hash.startsWith("#phoenix")) {
    label = "phoenix";
  } else if (location.hash.startsWith("#lens")) {
    label = "lens";
  } else if (location.hash.startsWith("#tool-")) {
    label = "tool";
  }

  if (label === "settings") {
    await import("./settings/main");
  } else if (label === "island") {
    await import("./island/main");
  } else if (label === "tools" || label.startsWith("tool-") || label === "tool") {
    await import("./tools/main");
  } else if (label === "phoenix") {
    await import("./phoenix/main");
  } else if (label === "lens") {
    await import("./lens/main");
  } else if (label === "edge") {
    await import("./edge/main");
  } else if (label === "traymenu") {
    await import("./traymenu/main");
  } else if (label === "spotlight") {
    await import("./spotlight/main");
  } else if (label === "reader") {
    await import("./reader/main");
  } else if (label === "snipbar") {
    await import("./snip/bar");
  } else if (label === "curtain" || label === "sticky" || label.startsWith("desknote")) {
    await import("./overlay/main");
  } else if (label.startsWith("pin")) {
    await import("./snip/pin");
  } else {
    await import("./avatar/main");
  }
}

boot();
