import type { SVGProps } from "react";

const base = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", viewBox: "0 0 24 24", "aria-hidden": true } as const;
type P = SVGProps<SVGSVGElement>;

export const SearchIcon = (p: P) => (<svg {...base} {...p}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>);
export const HeartIcon = (p: P) => (<svg {...base} {...p}><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20Z" /></svg>);
/* shopping cart, drawn after the user's reference: handle, open basket, two wheels */
export const CartIcon = (p: P) => (
  <svg {...base} strokeWidth={2} {...p}>
    <g className="cart-body"><path d="M3 5.2h3.1l1.6 9.6h9.7l1.8-6.6H10.4" /></g>
    <g className="cart-wheels" fill="currentColor" stroke="none"><circle cx="9.4" cy="19" r="1.65" /><circle cx="16" cy="19" r="1.65" /></g>
  </svg>
);
/* menu: four dots set as a square */
export const DotsGridIcon = (p: P) => (
  <svg viewBox="0 0 24 24" aria-hidden fill="currentColor" {...p}>
    <circle className="d1" cx="8" cy="8" r="2.1" /><circle className="d2" cx="16" cy="8" r="2.1" />
    <circle className="d3" cx="8" cy="16" r="2.1" /><circle className="d4" cx="16" cy="16" r="2.1" />
  </svg>
);
export const Back15Icon = (p: P) => (
  <svg {...base} {...p}><path d="M4.6 12.4a7.5 7.5 0 1 0 2.3-5.6" /><path d="M6.6 3.2v3.9h3.9" />
    <text x="12.4" y="15.3" textAnchor="middle" fontSize="7" fontWeight="700" fill="currentColor" stroke="none" fontFamily="inherit">15</text></svg>
);
export const Fwd15Icon = (p: P) => (
  <svg {...base} {...p}><path d="M19.4 12.4a7.5 7.5 0 1 1-2.3-5.6" /><path d="M17.4 3.2v3.9h-3.9" />
    <text x="11.6" y="15.3" textAnchor="middle" fontSize="7" fontWeight="700" fill="currentColor" stroke="none" fontFamily="inherit">15</text></svg>
);
export const QueueIcon = (p: P) => (<svg {...base} {...p}><path d="M4 6.5h12M4 11.5h12M4 16.5h6.5" /><circle cx="16.3" cy="18.2" r="2" /><path d="M18.3 18.2v-6.7l2.7 1.2" /></svg>);
export const WhatsAppIcon = (p: P) => (<svg {...base} {...p}><path d="M4.2 19.8 5.3 16a8 8 0 1 1 2.9 2.8z" /><path d="M9.3 8.6c.2-.4.5-.5.8-.5h.4c.2 0 .4.1.5.4l.6 1.5c.1.2 0 .5-.1.6l-.5.6c.5 1 1.3 1.8 2.3 2.3l.6-.5c.2-.2.4-.2.6-.1l1.5.6c.3.1.4.3.4.5v.4c0 .3-.1.6-.5.8-.6.4-1.4.5-2.1.2a8.3 8.3 0 0 1-4.6-4.6c-.3-.7-.2-1.5.1-2.2Z" /></svg>);
export const CloseIcon = (p: P) => (<svg {...base} {...p}><path d="m6 6 12 12M18 6 6 18" /></svg>);
export const PlayIcon = (p: P) => (<svg viewBox="0 0 24 24" aria-hidden fill="currentColor" {...p}><path d="M7 4.5v15l12.5-7.5z" /></svg>);
export const PauseIcon = (p: P) => (<svg viewBox="0 0 24 24" aria-hidden fill="currentColor" {...p}><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z" /></svg>);
export const ReadIcon = (p: P) => (<svg {...base} {...p}><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5Z" /><path d="M12 6.5v13" /></svg>);
export const ListenIcon = (p: P) => (<svg {...base} {...p}><path d="M4.5 15v-3a7.5 7.5 0 0 1 15 0v3" /><rect x="3.5" y="14" width="4" height="6" rx="1.5" /><rect x="16.5" y="14" width="4" height="6" rx="1.5" /></svg>);
export const BellIcon = (p: P) => (<svg {...base} {...p}><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></svg>);
export const TelegramIcon = (p: P) => (<svg {...base} {...p}><path d="m20.5 4.5-17 6.8 5.6 2 2.1 6.2 3.2-3.8 4.6 3.4z" /><path d="m9.1 13.3 8.4-6.3" /></svg>);
export const ChatIcon = (p: P) => (<svg {...base} {...p}><path d="M4.5 19.5 5.6 16A7.5 7.5 0 1 1 8.4 18.6z" /></svg>);
export const ChevronDownIcon = (p: P) => (<svg {...base} {...p}><path d="m7 10 5 5 5-5" /></svg>);
export const SortIcon = (p: P) => (<svg {...base} {...p}><path d="M7 5v14M4 16l3 3 3-3M17 19V5M14 8l3-3 3 3" /></svg>);
export const CheckIcon = (p: P) => (<svg {...base} {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>);
export const PrevIcon = (p: P) => (<svg viewBox="0 0 24 24" aria-hidden fill="currentColor" {...p}><path d="M6 5h2v14H6zM19 5v14L9.5 12z" /></svg>);
export const NextIcon = (p: P) => (<svg viewBox="0 0 24 24" aria-hidden fill="currentColor" {...p}><path d="M16 5h2v14h-2zM5 5v14l9.5-7z" /></svg>);
export const ArrowLeftIcon = (p: P) => (<svg {...base} {...p}><path d="M19 12H5.5M11 6l-6 6 6 6" /></svg>);
export const ArrowRightIcon = (p: P) => (<svg {...base} {...p}><path d="M5 12h13.5M13 6l6 6-6 6" /></svg>);
export const ChevronLeftIcon = (p: P) => (<svg {...base} {...p}><path d="m14.5 6-6 6 6 6" /></svg>);
export const ChevronRightIcon = (p: P) => (<svg {...base} {...p}><path d="m9.5 6 6 6-6 6" /></svg>);
export const TruckIcon = (p: P) => (<svg {...base} {...p}><path d="M3 6.5h10.5v9.5H3zM13.5 10h4l3 3.2V16h-7" /><circle cx="7" cy="17.5" r="1.8" /><circle cx="17" cy="17.5" r="1.8" /></svg>);
export const CardIcon = (p: P) => (<svg {...base} {...p}><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M3 10h18M7 14.5h4" /></svg>);
export const HomeIcon = (p: P) => (<svg {...base} {...p}><path d="M4 10.5 12 4l8 6.5V20h-5.5v-5.5h-5V20H4z" /></svg>);
