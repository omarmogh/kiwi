import { useEffect, useState } from "react";

const inTauri = "__TAURI_INTERNALS__" in window;

type Found = { version: string; notes: string; install: (onProgress: (pct: number | null) => void) => Promise<void> };

/** Kiwi Dev (this private phone branch) never updates itself, so a public release can't replace it. */
export function Updates() {
  return (
    <section>
      <h2>Updates</h2>
      <p className="note">This is Kiwi Dev, your private phone build. It never updates itself, so public Kiwi releases can't replace it.</p>
    </section>
  );
}

/** "Updates" section: current version, check, download and restart. */
export function PublicUpdates() {
  const [version, setVersion] = useState("");
  const [state, setState] = useState<"idle" | "checking" | "none" | "found" | "installing" | "error">("idle");
  const [found, setFound] = useState<Found | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!inTauri) return;
    import("@tauri-apps/api/app").then((a) => a.getVersion()).then(setVersion).catch(() => {});
    void check(true);
    // Settings may already be on this page when an urgent update lands.
    let off: (() => void) | undefined;
    import("@tauri-apps/api/event").then(({ listen }) => listen("kiwi://update-urgent", () => void check(true)).then((u) => (off = u)));
    return () => off?.();
  }, []);

  async function check(quiet = false) {
    if (!inTauri) return;
    setState("checking");
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const u = await check();
      if (!u) return setState(quiet ? "idle" : "none");
      setFound({
        version: u.version,
        notes: u.body ?? "",
        install: async (onProgress) => {
          let total = 0;
          let got = 0;
          await u.downloadAndInstall((e) => {
            if (e.event === "Started") total = e.data.contentLength ?? 0;
            if (e.event === "Progress") {
              got += e.data.chunkLength;
              onProgress(total ? Math.round((got / total) * 100) : null);
            }
          });
          const { relaunch } = await import("@tauri-apps/plugin-process");
          await relaunch();
        },
      });
      setState("found");
    } catch (e) {
      if (quiet) return setState("idle");
      setError(String(e));
      setState("error");
    }
  }

  async function install() {
    if (!found) return;
    setState("installing");
    try {
      await found.install(setPct);
    } catch (e) {
      setError(String(e));
      setState("error");
    }
  }

  return (
    <section>
      <h2>Updates</h2>
      <p className="note">
        You have Kiwi {version || "…"}.{" "}
        {state === "checking" && "Checking for a new version…"}
        {state === "none" && "That's the newest version."}
        {state === "found" && found && `Version ${found.version} is ready to install.`}
        {state === "installing" && `Downloading the update${pct != null ? ` (${pct}%)` : "…"} Kiwi restarts when it's done.`}
        {state === "error" && `Couldn't check for updates: ${error}`}
      </p>
      {state === "found" && found?.notes && <p className="note">{found.notes.slice(0, 400)}</p>}
      <div className="row">
        {state === "found" ? (
          <button className="primary" onClick={install}>
            Update and restart
          </button>
        ) : (
          <button className="secondary" disabled={state === "checking" || state === "installing"} onClick={() => check()}>
            Check for updates
          </button>
        )}
      </div>
    </section>
  );
}
