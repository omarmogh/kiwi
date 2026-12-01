import { useState, type KeyboardEvent } from "react";

const MODIFIER_CODES = new Set([
  "ControlLeft", "ControlRight", "AltLeft", "AltRight",
  "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight",
]);

/** Human-friendly key names; the Rust side accepts these and the raw codes. */
function keyName(code: string): string {
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return code;
}

/**
 * Click, then press the combination you want. Requires at least one modifier
 * (Ctrl/Alt/Shift/Win) unless it's a function key, so it can't hijack typing.
 */
export function HotkeyInput({ value, onChange, optional }: { value: string; onChange: (v: string) => void; optional?: boolean }) {
  const [recording, setRecording] = useState(false);
  const [hint, setHint] = useState("");

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (!recording) return;
    e.preventDefault();
    if (e.code === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      setRecording(false);
      return;
    }
    if (MODIFIER_CODES.has(e.code)) return; // wait for the actual key
    const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"]
      .filter(Boolean) as string[];
    const isFn = /^F\d{1,2}$/.test(e.code);
    if (mods.length === 0 && !isFn) {
      setHint("Add Ctrl, Alt, Shift or Win");
      return;
    }
    onChange([...mods, keyName(e.code)].join("+"));
    setHint("");
    setRecording(false);
  }

  return (
    <span className="hotkey">
      <button
        className={recording ? "keys recording" : "keys"}
        onClick={() => setRecording(true)}
        onBlur={() => setRecording(false)}
        onKeyDown={onKeyDown}
      >
        {recording ? "Press keys…" : value ? value.split("+").map((k) => <kbd key={k}>{k}</kbd>) : <span className="off">Off</span>}
      </button>
      {optional && value && !recording && (
        <button className="clr" title="Turn this shortcut off" onClick={() => onChange("")}>×</button>
      )}
      {recording && hint && <small className="hint">{hint}</small>}
    </span>
  );
}
