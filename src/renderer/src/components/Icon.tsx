/** Resona icon family: 16-unit grid, 1.5 stroke, round joins. Filled glyphs only where weight matters (transport). */
import type { CSSProperties, ReactElement } from 'react'

const F = { fill: 'currentColor', stroke: 'none' } as const

const ICONS = {
  play: <path {...F} d="M5 3.2v9.6c0 .4.4.6.7.4l7.4-4.8a.5.5 0 0 0 0-.8L5.7 2.8c-.3-.2-.7 0-.7.4z" />,
  pause: (
    <>
      <rect {...F} x="4" y="3" width="2.8" height="10" rx=".6" />
      <rect {...F} x="9.2" y="3" width="2.8" height="10" rx=".6" />
    </>
  ),
  next: (
    <>
      <path {...F} d="M3 3.6v8.8c0 .4.4.6.7.4l6.6-4.4a.5.5 0 0 0 0-.8L3.7 3.2c-.3-.2-.7 0-.7.4z" />
      <rect {...F} x="11" y="3" width="2" height="10" rx=".5" />
    </>
  ),
  previous: (
    <>
      <path {...F} d="M13 3.6v8.8c0 .4-.4.6-.7.4L5.7 8.4a.5.5 0 0 1 0-.8l6.6-4.4c.3-.2.7 0 .7.4z" />
      <rect {...F} x="3" y="3" width="2" height="10" rx=".5" />
    </>
  ),
  shuffle: (
    <>
      <path d="M2 4.5h2.4c1 0 1.9.5 2.5 1.3l2.9 4.4c.6.8 1.5 1.3 2.5 1.3H14" />
      <path d="M2 11.5h2.4c1 0 1.9-.5 2.5-1.3l.3-.5M9.6 6.3l.3-.5c.6-.8 1.5-1.3 2.5-1.3H14" />
      <path d="M12.2 2.7 14 4.5l-1.8 1.8M12.2 9.7l1.8 1.8-1.8 1.8" />
    </>
  ),
  repeat: (
    <>
      <path d="M2.5 7.5v-1a2 2 0 0 1 2-2H13" />
      <path d="M11.2 2.7 13 4.5l-1.8 1.8" />
      <path d="M13.5 8.5v1a2 2 0 0 1-2 2H3" />
      <path d="M4.8 13.3 3 11.5l1.8-1.8" />
    </>
  ),
  'repeat-one': (
    <>
      <path d="M2.5 7.5v-1a2 2 0 0 1 2-2H13" />
      <path d="M11.2 2.7 13 4.5l-1.8 1.8" />
      <path d="M13.5 8.5v1a2 2 0 0 1-2 2H3" />
      <path d="M4.8 13.3 3 11.5l1.8-1.8" />
      <path d="M7.4 7.2 8.3 6.6v3" strokeWidth="1.3" />
    </>
  ),
  'volume-0': <path d="M2.5 6.2h2.2l3-2.6v8.8l-3-2.6H2.5z" />,
  'volume-1': (
    <>
      <path d="M2.5 6.2h2.2l3-2.6v8.8l-3-2.6H2.5z" />
      <path d="M10 6.2a2.6 2.6 0 0 1 0 3.6" />
    </>
  ),
  'volume-2': (
    <>
      <path d="M2.5 6.2h2.2l3-2.6v8.8l-3-2.6H2.5z" />
      <path d="M10 6.2a2.6 2.6 0 0 1 0 3.6M11.9 4.3a5.2 5.2 0 0 1 0 7.4" />
    </>
  ),
  mute: (
    <>
      <path d="M2.5 6.2h2.2l3-2.6v8.8l-3-2.6H2.5z" />
      <path d="m10.3 6.2 3.4 3.6M13.7 6.2l-3.4 3.6" />
    </>
  ),
  heart: (
    <path d="M8 13.2C4.6 11.1 2.5 8.9 2.5 6.4c0-1.7 1.3-2.9 2.8-2.9 1.1 0 2.1.6 2.7 1.6.6-1 1.6-1.6 2.7-1.6 1.5 0 2.8 1.2 2.8 2.9 0 2.5-2.1 4.7-5.5 6.8z" />
  ),
  'heart-filled': (
    <path
      fill="currentColor"
      d="M8 13.2C4.6 11.1 2.5 8.9 2.5 6.4c0-1.7 1.3-2.9 2.8-2.9 1.1 0 2.1.6 2.7 1.6.6-1 1.6-1.6 2.7-1.6 1.5 0 2.8 1.2 2.8 2.9 0 2.5-2.1 4.7-5.5 6.8z"
    />
  ),
  queue: (
    <>
      <path d="M2.5 4h11M2.5 8h7M2.5 12h5" />
      <path {...F} d="M10.5 9.6v4.3c0 .3.3.5.6.3l3.2-2.1a.4.4 0 0 0 0-.7l-3.2-2.1c-.3-.2-.6 0-.6.3z" />
    </>
  ),
  lyrics: (
    <>
      <path d="M3.5 3h9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7.5L4.5 13.5V11h-1a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M5.5 6h5M5.5 8.2h3" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="5.7" />
      <path d="M8 7.3v3.7" />
      <circle {...F} cx="8" cy="5.1" r=".85" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.3" />
      <path d="m10.2 10.2 3.3 3.3" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  minus: <path d="M3 8h10" />,
  more: (
    <>
      <circle {...F} cx="3.5" cy="8" r="1.15" />
      <circle {...F} cx="8" cy="8" r="1.15" />
      <circle {...F} cx="12.5" cy="8" r="1.15" />
    </>
  ),
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  check: <path d="m3 8.5 3 3 7-7" />,
  'chevron-left': <path d="M10 3.5 5.5 8l4.5 4.5" />,
  'chevron-right': <path d="M6 3.5 10.5 8 6 12.5" />,
  'chevron-down': <path d="M3.5 6 8 10.5 12.5 6" />,
  'chevron-up': <path d="M3.5 10 8 5.5l4.5 4.5" />,
  'arrow-left': <path d="M13 8H3.5M7.5 4l-4 4 4 4" />,
  'arrow-right': <path d="M3 8h9.5M8.5 4l4 4-4 4" />,
  'arrow-up': <path d="M8 13V3.5M4 7.5l4-4 4 4" />,
  'arrow-down': <path d="M8 3v9.5M4 8.5l4 4 4-4" />,
  songs: (
    <>
      <path d="M2.5 4h7M2.5 7.5h7M2.5 11h4" />
      <path d="M12.5 3v7.3" />
      <circle cx="11" cy="11.3" r="1.6" />
      <path d="M12.5 3 14 3.8" />
    </>
  ),
  album: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
      <circle cx="8" cy="8" r="2.6" />
      <circle {...F} cx="8" cy="8" r=".75" />
    </>
  ),
  artist: (
    <>
      <circle cx="8" cy="5.6" r="2.7" />
      <path d="M2.8 13.5c.6-2.6 2.7-4.1 5.2-4.1s4.6 1.5 5.2 4.1" />
    </>
  ),
  genre: (
    <>
      <path d="M2.5 3.5v4l6.2 6.2a1 1 0 0 0 1.4 0l3.6-3.6a1 1 0 0 0 0-1.4L7.5 2.5h-4a1 1 0 0 0-1 1z" />
      <circle {...F} cx="5.4" cy="5.4" r="1" />
    </>
  ),
  inbox: (
    <>
      <path d="M2.5 9.5h3l1 1.5h3l1-1.5h3" />
      <path d="M4 3.5h8l1.5 6v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-3z" />
    </>
  ),
  history: (
    <>
      <path d="M2.9 8.5A5.2 5.2 0 1 0 4.4 4.3" />
      <path d="M2.6 2.6v2.6h2.6" />
      <path d="M8 5.3V8l1.9 1.3" />
    </>
  ),
  playlist: (
    <>
      <path d="M2.5 4h11M2.5 8h11M2.5 12h7" />
    </>
  ),
  smart: <path d="M8.8 1.8 3.8 9h3.7l-.5 5.2 5.2-7.4H8.5z" />,
  folder: <path d="M2 4.5a1 1 0 0 1 1-1h3.1l1.5 1.6H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" />,
  'folder-plus': (
    <>
      <path d="M2 4.5a1 1 0 0 1 1-1h3.1l1.5 1.6H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" />
      <path d="M8 7.2v3.8M6.1 9.1h3.8" />
    </>
  ),
  import: (
    <>
      <path d="M8 2.5v7.2M5 6.8l3 3 3-3" />
      <path d="M2.5 10v2.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V10" />
    </>
  ),
  export: (
    <>
      <path d="M8 9.7V2.5M5 5.5l3-3 3 3" />
      <path d="M2.5 10v2.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V10" />
    </>
  ),
  stats: <path d="M3 13.5V8.5M6.3 13.5V3M9.7 13.5V6.5M13 13.5V10" />,
  settings: (
    <>
      <path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6" />
      <circle cx="10" cy="4.5" r="1.5" />
      <circle cx="6" cy="11.5" r="1.5" />
    </>
  ),
  eq: (
    <>
      <path d="M4 2.5v11M8 2.5v11M12 2.5v11" />
      <path d="M2.5 10h3M6.5 5.5h3M10.5 8.5h3" strokeWidth="2" />
    </>
  ),
  'mini-player': (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <rect {...F} x="8" y="8.2" width="4.5" height="3.3" rx=".6" />
    </>
  ),
  expand: <path d="M9.5 2.5h4v4M13.5 2.5 9.2 6.8M6.5 13.5h-4v-4M2.5 13.5l4.3-4.3" />,
  collapse: <path d="M13.5 6.5h-4v-4M9.5 6.5l4-4M2.5 9.5h4v4M6.5 9.5l-4 4" />,
  video: (
    <>
      <rect x="1.8" y="4" width="8.7" height="8" rx="1.5" />
      <path d="m10.5 7 3.7-2v6l-3.7-2" />
    </>
  ),
  waveform: <path d="M2.5 7v2M5 5v6M7.5 2.8v10.4M10 5.5v5M12.5 7v2" />,
  edit: (
    <>
      <path d="M10.6 2.9a1.3 1.3 0 0 1 1.8 0l.7.7a1.3 1.3 0 0 1 0 1.8L6 12.5l-3 .5.5-3z" />
      <path d="m9.3 4.2 2.5 2.5" />
    </>
  ),
  trash: (
    <>
      <path d="M2.8 4.5h10.4M6.3 4.5V3h3.4v1.5" />
      <path d="m4.3 4.5.6 8.2a1 1 0 0 0 1 .9h4.2a1 1 0 0 0 1-.9l.6-8.2" />
      <path d="M6.8 7v4M9.2 7v4" />
    </>
  ),
  undo: (
    <>
      <path d="M5.5 3.5 2.5 6.5l3 3" />
      <path d="M2.5 6.5h7a3.5 3.5 0 0 1 0 7H6" />
    </>
  ),
  link: (
    <>
      <path d="M6.9 9.1a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-.7.7" />
      <path d="M9.1 6.9a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.7-.7" />
    </>
  ),
  file: (
    <>
      <path d="M4 2.5h5l3 3v7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z" />
      <path d="M9 2.5v3h3" />
    </>
  ),
  alert: (
    <>
      <path d="M7.1 2.9a1 1 0 0 1 1.8 0l5.2 9.2a1 1 0 0 1-.9 1.4H2.8a1 1 0 0 1-.9-1.4z" />
      <path d="M8 6.3v3" />
      <circle {...F} cx="8" cy="11.2" r=".8" />
    </>
  ),
  moon: <path d="M13.2 9.6A5.5 5.5 0 0 1 6.4 2.8a5.5 5.5 0 1 0 6.8 6.8z" />,
  grip: (
    <>
      <circle {...F} cx="6" cy="4" r="1" />
      <circle {...F} cx="10" cy="4" r="1" />
      <circle {...F} cx="6" cy="8" r="1" />
      <circle {...F} cx="10" cy="8" r="1" />
      <circle {...F} cx="6" cy="12" r="1" />
      <circle {...F} cx="10" cy="12" r="1" />
    </>
  ),
  external: (
    <>
      <path d="M9 2.5h4.5V7M13.5 2.5 7.6 8.4" />
      <path d="M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" />
    </>
  ),
  refresh: (
    <>
      <path d="M13.2 3.6v3.2H10" />
      <path d="M13 6.8A5.2 5.2 0 1 0 13.1 10" />
    </>
  ),
  duplicate: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.2" />
      <path d="M10.5 3.4v-.2a.7.7 0 0 0-.7-.7H3.2a.7.7 0 0 0-.7.7v6.6c0 .4.3.7.7.7h.2" />
    </>
  ),
  image: (
    <>
      <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
      <circle cx="6" cy="6.5" r="1.2" />
      <path d="m2.8 11.2 3.2-2.8 2.8 2.4 1.8-1.4 2.7 2.2" />
    </>
  ),
  speaker: (
    <>
      <rect x="3.5" y="1.8" width="9" height="12.4" rx="1.5" />
      <circle cx="8" cy="9.7" r="2.2" />
      <circle {...F} cx="8" cy="4.9" r=".8" />
    </>
  ),
  loudness: (
    <>
      <path d="M2.5 10.5v-1M5 12V7.5M7.5 13V5.5M10 12V7.5M12.5 10.5v-1" />
      <path d="M2 3.2h12" strokeDasharray="1.2 1.8" />
    </>
  ),
  clock: (
    <>
      <circle cx="8" cy="8" r="5.7" />
      <path d="M8 4.8V8l2.1 1.4" />
    </>
  ),
  globe: (
    <>
      <circle cx="8" cy="8" r="5.7" />
      <path d="M2.4 8h11.2M8 2.3c1.6 1.5 2.4 3.4 2.4 5.7S9.6 12.2 8 13.7C6.4 12.2 5.6 10.3 5.6 8S6.4 3.8 8 2.3z" />
    </>
  ),
  keyboard: (
    <>
      <rect x="1.5" y="3.8" width="13" height="8.4" rx="1.5" />
      <path d="M4.2 6.7h.1M6.7 6.7h.1M9.2 6.7h.1M11.7 6.7h.1M5.3 9.4h5.4" strokeWidth="1.6" />
    </>
  ),
  pin: (
    <>
      <path d="M5.8 2.5h4.4l-.6 4 2 2v1.1H4.4V8.5l2-2z" />
      <path d="M8 9.6v4" />
    </>
  ),
  'play-next': (
    <>
      <path d="M2.5 4h7.5M2.5 8h5M2.5 12h5" />
      <path {...F} d="M10.3 6.6v6.4c0 .4.4.6.7.4l4.4-3.2a.5.5 0 0 0 0-.8L11 6.2c-.3-.2-.7 0-.7.4z" />
    </>
  ),
  'add-queue': (
    <>
      <path d="M2.5 4h11M2.5 8h7M2.5 12h5" />
      <path d="M12 9v5M9.5 11.5h5" />
    </>
  ),
  'list-add': (
    <>
      <path d="M2.5 4h11M2.5 8h7M2.5 12h5" />
      <path d="M12 9v5M9.5 11.5h5" />
    </>
  ),
  sort: <path d="M5 13V3M2.5 5.5 5 3l2.5 2.5M11 3v10M8.5 10.5 11 13l2.5-2.5" />,
  filter: <path d="M2.5 3.5h11L9.3 8.6v4.4l-2.6-1.3V8.6z" />,
  sun: (
    <>
      <circle cx="8" cy="8" r="2.7" />
      <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M3.6 12.4l1-1M11.4 4.6l1-1" />
    </>
  ),
  visualizer: <path d="M2.5 13.5v-4M5.2 13.5V6M7.9 13.5V3M10.6 13.5V7.5M13.3 13.5v-6" />,
  copy: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.2" />
      <path d="M10.5 3.4v-.2a.7.7 0 0 0-.7-.7H3.2a.7.7 0 0 0-.7.7v6.6c0 .4.3.7.7.7h.2" />
    </>
  ),
  database: (
    <>
      <ellipse cx="8" cy="4" rx="5" ry="1.8" />
      <path d="M3 4v8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V4M3 8c0 1 2.2 1.8 5 1.8S13 9 13 8" />
    </>
  ),
  shield: <path d="M8 2 3 3.8v4c0 3 2.1 5.2 5 6.2 2.9-1 5-3.2 5-6.2v-4z" />,
  palette: (
    <>
      <path d="M8 2.3a5.7 5.7 0 0 0 0 11.4c.9 0 1.3-.6 1.3-1.2 0-.8-.6-1-.6-1.7 0-.6.5-1.1 1.1-1.1h1.4a2.6 2.6 0 0 0 2.6-2.6C13.8 4.3 11.2 2.3 8 2.3z" />
      <circle {...F} cx="5.2" cy="7.2" r=".9" />
      <circle {...F} cx="7.6" cy="5" r=".9" />
      <circle {...F} cx="10.4" cy="5.6" r=".9" />
    </>
  ),
  power: (
    <>
      <path d="M8 2.5v5" />
      <path d="M4.6 4.6a5 5 0 1 0 6.8 0" />
    </>
  ),
  drag: (
    <>
      <path d="M8 2v12M2 8h12" />
      <path d="M6 4l2-2 2 2M6 12l2 2 2-2M4 6 2 8l2 2M12 6l2 2-2 2" />
    </>
  ),
  stop: <rect {...F} x="3.5" y="3.5" width="9" height="9" rx="1.2" />,
  dot: <circle {...F} cx="8" cy="8" r="2.5" />
} satisfies Record<string, ReactElement>

export type IconName = keyof typeof ICONS

export function Icon({
  name,
  size = 16,
  className,
  style,
  strokeWidth = 1.5
}: {
  name: IconName
  size?: number
  className?: string
  style?: CSSProperties
  strokeWidth?: number
}): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  )
}

/** The Resona symbol, inlined so the core picks up the live accent colour. */
export function ResonaSymbol({ size = 20 }: { size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden="true">
      <path
        fill="currentColor"
        d="M16 0a12 12 0 1 1 0 24a12 12 0 1 1 0-24zm0 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM4 12h4v24H4zm10 10h6l14 14h-6z"
      />
      <circle cx="16" cy="12" r="4" fill="var(--accent)" />
    </svg>
  )
}
