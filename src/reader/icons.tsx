/** Line icons for the reader (24×24, drawn with the text colour). */
const P: Record<string, string> = {
  home: "M4 11 12 4l8 7M6.5 9.5V20h11V9.5",
  side: "M4 5h16v14H4zM9.5 5v14",
  back: "M14.5 6 8.5 12l6 6",
  fwd: "M9.5 6l6 6-6 6",
  minus: "M6 12h12",
  plus: "M12 6v12M6 12h12",
  search: "M10.5 5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM15 15l4.5 4.5",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.3a2.7 2.7 0 1 1 0 5.4 2.7 2.7 0 0 1 0-5.4z",
  read: "M4 6h16M4 10h16M4 14h11M4 18h7",
  star: "m12 4 2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  select: "M6 4.5v15l4-4 3 6 2.4-1.2-3-5.8H18z",
  highlight: "m14.5 4.5 5 5-8 8H6.5v-5zM4 20.5h9",
  underline: "M7 4.5v6a5 5 0 0 0 10 0v-6M5.5 20h13",
  strike: "M5 12h14M16.5 7.5C16 5.8 14.3 5 12 5 9.4 5 7.5 6.2 7.5 8.2c0 1.6 1 2.6 3.2 3.2M8 16.5c.6 1.7 2.2 2.5 4.3 2.5 2.8 0 4.7-1.3 4.7-3.4 0-.6-.1-1.1-.4-1.6",
  note: "M5 4.5h14v11H10l-5 4z",
  pen: "M15.5 5 19 8.5 8.5 19H5v-3.5zM13 7.5l3.5 3.5",
  eraser: "m9.5 19.5-5-5L14 5l5.5 5.5-9 9zM9.5 19.5H20M7 12l5 5",
  sign: "M3.5 17c2.5-6 4.5-9 6-9 2 0-1.5 9 .5 9 1.5 0 2.5-4 4-4 1 0 .5 2.5 1.5 2.5s1.5-1 2.5-1.5M3.5 20.5h17",
  print: "M7 9V4.5h10V9M7 16.5H5a1.5 1.5 0 0 1-1.5-1.5v-4.5A1.5 1.5 0 0 1 5 9h14a1.5 1.5 0 0 1 1.5 1.5V15a1.5 1.5 0 0 1-1.5 1.5h-2M7 13.5h10v6H7z",
  save: "M5 4.5h11l3 3v12H5zM8 4.5v5h7v-5M8 19.5v-6h8v6",
  pin: "M9 4.5h6l-1 5 3 3H7l3-3zM12 12.5v7",
  copy: "M8.5 8.5h11v11h-11zM15.5 8.5v-4h-11v11h4",
  full: "M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15",
  rotate: "M19 12a7 7 0 1 1-2.1-5M19.5 4.5v4h-4",
  one: "M8 4.5h8v15H8z",
  two: "M3.5 5.5h8v13h-8zM12.5 5.5h8v13h-8z",
  vert: "M12 4.5v15M8.5 8 12 4.5 15.5 8M8.5 16l3.5 3.5 3.5-3.5",
  horiz: "M4.5 12h15M8 8.5 4.5 12 8 15.5M16 8.5l3.5 3.5-3.5 3.5",
  fitw: "M4.5 6v12M19.5 6v12M7.5 12h9M10 9.5 7.5 12l2.5 2.5M14 9.5l2.5 2.5-2.5 2.5",
  fitp: "M6.5 3.5h11v17h-11z",
  speak: "M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11",
  stop: "M7 7h10v10H7z",
  close: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  split: "M4 5h16v14H4zM12 5v14",
  merge: "M5 4.5h6v7H5zM13 12.5h6v7h-6zM8 11.5v3.5h5M16 12.5V9h-5",
  extract: "M6 3.5h8l4 4v13H6zM12 10v7M9 14l3 3 3-3",
  trash: "M5 7h14M9.5 7V4.5h5V7M7 7l1 12.5h8L17 7",
  grid: "M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z",
  list: "M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01",
  mark: "M7 4.5h10v15l-5-3.5-5 3.5z",
  scan: "M4.5 8.5v-4h4M15.5 4.5h4v4M19.5 15.5v4h-4M8.5 19.5h-4v-4M8 9.5h8M8 12h8M8 14.5h5",
  layout: "M4.5 4.5h15v15h-15zM4.5 12h15M12 4.5v15",
  theme: "M12 4a8 8 0 1 0 0 16zM12 4a8 8 0 0 1 0 16",
  form: "M4.5 5.5h15v13h-15zM7.5 9.5h9M7.5 13h5M7.5 16h3",
  check: "m5.5 12.5 4 4 9-9",
  open: "M4.5 7.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2h6a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5z",
};

export type IconName = keyof typeof P;

export function I({ n, s = 18, fill }: { n: IconName; s?: number; fill?: boolean }) {
  return (
    <svg className="i" width={s} height={s} viewBox="0 0 24 24" aria-hidden fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth={n === "more" ? 3 : 1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d={P[n]} />
    </svg>
  );
}
