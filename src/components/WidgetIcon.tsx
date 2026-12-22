import type { WidgetType } from '../types';
import { Type, MousePointerClick, Image, ToggleRight, SlidersHorizontal, BarChart3, Gauge, CircleDot, Hash, ChevronDown, CheckSquare, PanelTop, LineChart, TextCursorInput, Keyboard, Table2, CalendarDays, QrCode, ChevronsUpDown, List, Shapes, Menu as MenuIcon } from 'lucide-react';

export function WidgetTypeIcon({ type, size = 15 }: { type: WidgetType; size?: number }) {
  const p = { size, strokeWidth: 1.8 };
  switch (type) {
    case 'label': return <Type {...p} />;
    case 'button': return <MousePointerClick {...p} />;
    case 'image': return <Image {...p} />;
    case 'switch': return <ToggleRight {...p} />;
    case 'slider': return <SlidersHorizontal {...p} />;
    case 'bar': return <BarChart3 {...p} />;
    case 'arc': return <Gauge {...p} />;
    case 'led': return <CircleDot {...p} />;
    case 'value': return <Hash {...p} />;
    case 'dropdown': return <ChevronDown {...p} />;
    case 'checkbox': return <CheckSquare {...p} />;
    case 'panel': return <PanelTop {...p} />;
    case 'chart': return <LineChart {...p} />;
    case 'textarea': return <TextCursorInput {...p} />;
    case 'keypad': return <Keyboard {...p} />;
    case 'table': return <Table2 {...p} />;
    case 'calendar': return <CalendarDays {...p} />;
    case 'qrcode': return <QrCode {...p} />;
    case 'roller': return <ChevronsUpDown {...p} />;
    case 'list': return <List {...p} />;
    case 'shape': return <Shapes {...p} />;
    case 'menu': return <MenuIcon {...p} />;
    default: return <SquareFallback size={size} />;
  }
}

function SquareFallback({ size }: { size: number }) {
  return <span style={{ width: size, height: size, display: 'inline-block', border: '1.5px solid currentColor', borderRadius: 3 }} />;
}
