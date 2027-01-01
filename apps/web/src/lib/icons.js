import {
  AlertCircle, AlertTriangle, ArrowDownRight, ArrowLeft, ArrowRight, ArrowUpRight, Ban, BadgeCheck, Banknote, BarChart3, Beef, Bell, BellRing,
  BookOpen, Building2, Cake, Calendar, CalendarDays, Check, CheckCheck, CheckCircle2, ChefHat, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  CircleCheck, CircleDot, CircleHelp, ClipboardList, Clock, Coffee, Copy, Cpu, CreditCard, Download, Ellipsis, ExternalLink, Eye, EyeOff, FileText,
  Filter, Flame, Globe, Hash, History, IceCream, Image, Inbox, Info, KeyRound, Layers, LayoutDashboard, LayoutGrid, LifeBuoy, LineChart, Link, List,
  Loader2, Lock, LogOut, Mail, MapPin, Maximize, Megaphone, Menu, Minimize, Minus, Monitor, Moon, MoreHorizontal, MoreVertical, Package, Palette,
  PanelLeftClose, PanelLeftOpen, Pause, Pencil, Percent, Phone, PieChart, Play, Plus, Power, Printer, QrCode, Receipt, RefreshCw, RotateCcw, Salad,
  Save, ScanLine, ScrollText, Search, Send, Server, Settings, Settings2, Shield, ShieldCheck, ShoppingBag, ShoppingCart, SlidersHorizontal,
  Smartphone, Soup, Sparkles, Store, Sun, Table2, Tags, Ticket, Timer, Trash2, TrendingDown, TrendingUp, Upload, User, UserCheck, UserPlus, UserX,
  Users, Utensils, UtensilsCrossed, Volume2, VolumeX, Wallet, Wifi, WifiOff, Wine, X, XCircle,
} from 'lucide';

const registry = {
  AlertCircle, AlertTriangle, ArrowDownRight, ArrowLeft, ArrowRight, ArrowUpRight, Ban, BadgeCheck, Banknote, BarChart3, Beef, Bell, BellRing,
  BookOpen, Building2, Cake, Calendar, CalendarDays, Check, CheckCheck, CheckCircle2, ChefHat, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  CircleCheck, CircleDot, CircleHelp, ClipboardList, Clock, Coffee, Copy, Cpu, CreditCard, Download, Ellipsis, ExternalLink, Eye, EyeOff, FileText,
  Filter, Flame, Globe, Hash, History, IceCream, Image, Inbox, Info, KeyRound, Layers, LayoutDashboard, LayoutGrid, LifeBuoy, LineChart, Link, List,
  Loader2, Lock, LogOut, Mail, MapPin, Maximize, Megaphone, Menu, Minimize, Minus, Monitor, Moon, MoreHorizontal, MoreVertical, Package, Palette,
  PanelLeftClose, PanelLeftOpen, Pause, Pencil, Percent, Phone, PieChart, Play, Plus, Power, Printer, QrCode, Receipt, RefreshCw, RotateCcw, Salad,
  Save, ScanLine, ScrollText, Search, Send, Server, Settings, Settings2, Shield, ShieldCheck, ShoppingBag, ShoppingCart, SlidersHorizontal,
  Smartphone, Soup, Sparkles, Store, Sun, Table2, Tags, Ticket, Timer, Trash2, TrendingDown, TrendingUp, Upload, User, UserCheck, UserPlus, UserX,
  Users, Utensils, UtensilsCrossed, Volume2, VolumeX, Wallet, Wifi, WifiOff, Wine, X, XCircle,
};

function renderNode(tag, attrs = {}, children = []) {
  const merged = { ...attrs };
  const attrStr = Object.entries(merged)
    .filter(([, v]) => v !== undefined && v !== null && v !== false)
    .map(([k, v]) => `${k}="${String(v).replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`)
    .join(' ');
  const kidStr = (children || []).map((child) => renderNode(child[0], child[1], child[2])).join('');
  return `<${tag}${attrStr ? ` ${attrStr}` : ''}>${kidStr}</${tag}>`;
}

function kebab(name) {
  return String(name).replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

export function ic(name, cls = '', opts = {}) {
  const node = registry[name];
  if (!node) return '';
  const [tag, attrs, children] = node;
  const merged = {
    ...attrs,
    class: `lucide lucide-${kebab(name)} shrink-0 ${cls}`.trim(),
    'aria-hidden': 'true',
  };
  if (opts.size) {
    merged.width = opts.size;
    merged.height = opts.size;
  }
  if (opts.strokeWidth) merged['stroke-width'] = opts.strokeWidth;
  const inner = (children || []).map((child) => renderNode(child[0], child[1], child[2])).join('');
  const attrStr = Object.entries(merged)
    .map(([k, v]) => `${k}="${String(v).replace(/"/g, '&quot;')}"`)
    .join(' ');
  return `<svg ${attrStr} xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
}

export function logoSvg(size = 32, rounded = true) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect width="64" height="64" rx="${rounded ? 16 : 0}" fill="#111827"/>
    <path d="M20 18h16a9 9 0 0 1 0 18h-6v10h-10V18Zm10 8v2h5a1 1 0 0 0 0-2h-5Z" fill="#10B981"/>
    <circle cx="46" cy="46" r="5" fill="#F59E0B"/>
  </svg>`;
}
