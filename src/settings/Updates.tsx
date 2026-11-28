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

/** Button that downloads the offline voice models (new installs). */
export function ModelDownload({ missing }: { missing: boolean }) {
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const [metered, setMetered] = useState(false);

  useEffect(() => {
    if (!inTauri) return;
    let un: (() => void) | undefined;
    import("@tauri-apps/api/event").then(({ listen }) =>
      listen<string>("kiwi://models", (e) => {
        const l = e.payload;
        if (l === "done") {
          setBusy(false);
          setLine("Voice models downloaded. Loading them now…");
        } else if (l === "metered") {
          setBusy(false);
          setMetered(true);
          setLine("This connection is metered, so the 730 MB download is waiting for unmetered Wi-Fi.");
        } else if (l.startsWith("failed")) {
          setBusy(false);
          setLine(l.replace(/^failed: /, "Download failed: "));
        } else setLine(l);
      }).then((u) => (un = u)),
    );
    return () => un?.();
  }, []);

  if (!missing && !busy && !line) return null;
  async function start(meteredOk: boolean) {
    setBusy(true);
    setMetered(false);
    setLine("Starting the download…");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("download_models", { meteredOk });
    } catch (e) {
      setBusy(false);
      setLine(String(e));
    }
  }
  return (
    <div>
      {line && <p className="note">{line}</p>}
      {missing && !busy && (
        <div className="row">
          <button className="primary" onClick={() => start(false)}>
            Download voice models (730 MB, free)
          </button>
          {metered && (
            <button className="secondary" onClick={() => start(true)}>
              Download anyway
            </button>
          )}
        </div>
      )}
    </div>
  );
}
