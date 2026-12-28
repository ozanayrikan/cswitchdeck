const line = {
  className: "icon",
  viewBox: "0 0 20 20",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

export const PlusIcon = () => (
  <svg {...line}>
    <path d="M10 4v12M4 10h12" />
  </svg>
);

export const SettingsIcon = () => (
  <svg {...line}>
    <path d="M3 6.5h7.5M15.5 6.5H17M3 13.5h1.5M9.5 13.5H17" />
    <circle cx="13" cy="6.5" r="2.3" />
    <circle cx="7" cy="13.5" r="2.3" />
  </svg>
);

export const BackIcon = () => (
  <svg {...line}>
    <path d="M12 5.5 7.5 10l4.5 4.5" />
  </svg>
);

export const SearchIcon = () => (
  <svg {...line}>
    <circle cx="9" cy="9" r="5.5" />
    <path d="m13.2 13.2 3.3 3.3" />
  </svg>
);

export const FolderIcon = () => (
  <svg {...line}>
    <path d="M3 6a1.5 1.5 0 0 1 1.5-1.5h3L9.3 6.5h6.2A1.5 1.5 0 0 1 17 8v6a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14z" />
  </svg>
);

/** A folder that is not there: only its outline is hinted at. */
export const NoFolderIcon = () => (
  <svg {...line} strokeDasharray="2.4 2.9">
    <path d="M3 6a1.5 1.5 0 0 1 1.5-1.5h3L9.3 6.5h6.2A1.5 1.5 0 0 1 17 8v6a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14z" />
  </svg>
);

/** A small network: layers of nodes joined by lines. */
export const AiIcon = () => (
  <svg {...line}>
    <path d="m5.6 6.6 2.8 2.2M5.6 13.4l2.8-2.2M11.6 8.8l2.8-2.2M11.6 11.2l2.8 2.2" />
    <circle cx="4.2" cy="5.5" r="1.7" />
    <circle cx="4.2" cy="14.5" r="1.7" />
    <circle cx="10" cy="10" r="2" />
    <circle cx="15.8" cy="5.5" r="1.7" />
    <circle cx="15.8" cy="14.5" r="1.7" />
  </svg>
);

export const ArrowUpIcon = () => (
  <svg {...line} strokeWidth={2}>
    <path d="M10 16V4.5M5 9.2l5-4.7 5 4.7" />
  </svg>
);

export const RefreshIcon = () => (
  <svg {...line}>
    <path d="M15.5 10a5.5 5.5 0 1 1-1.7-4M14.2 3v3.2H11" />
  </svg>
);

export const PanelIcon = () => (
  <svg {...line}>
    <rect x="3" y="4" width="14" height="12" rx="2.5" />
    <path d="M12.2 4v12" />
  </svg>
);

export const BranchIcon = () => (
  <svg {...line}>
    <circle cx="6" cy="4.8" r="1.8" />
    <circle cx="6" cy="15.2" r="1.8" />
    <circle cx="14" cy="6.8" r="1.8" />
    <path d="M6 6.6v6.8M14 8.6c0 3-3.2 2.8-8 4" />
  </svg>
);

export const CheckIcon = () => (
  <svg {...line}>
    <path d="M5 10.5l3.4 3.4L15 6.8" />
  </svg>
);

export const CrossIcon = () => (
  <svg {...line}>
    <path d="M6 6l8 8M14 6l-8 8" />
  </svg>
);

export const StopIcon = () => (
  <svg {...line}>
    <rect x="5.5" y="5.5" width="9" height="9" rx="2" fill="currentColor" />
  </svg>
);

export const PaperclipIcon = () => (
  <svg {...line}>
    <path d="m15.8 9.4-5.9 5.9a3.6 3.6 0 0 1-5.1-5.1l6.2-6.2a2.4 2.4 0 0 1 3.4 3.4l-6.1 6.1a1.2 1.2 0 0 1-1.7-1.7l5.4-5.4" />
  </svg>
);

export const BellIcon = ({ off }: { off: boolean }) => (
  <svg {...line}>
    <path d="M5 13.5V9a5 5 0 0 1 10 0v4.5l1 1.2H4zM8.5 17h3" />
    {off && <path d="M3.5 3.5l13 13" />}
  </svg>
);

export const SidebarIcon = () => (
  <svg {...line}>
    <rect x="3" y="4" width="14" height="12" rx="2.5" />
    <path d="M8 4v12" />
  </svg>
);

export const ChevronIcon = () => (
  <svg {...line} strokeWidth={2}>
    <path d="m8 5.5 4.5 4.5L8 14.5" />
  </svg>
);
