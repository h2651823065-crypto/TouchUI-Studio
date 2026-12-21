export type WidgetType =
  | 'label'
  | 'button'
  | 'image'
  | 'switch'
  | 'slider'
  | 'bar'
  | 'arc'
  | 'led'
  | 'value'
  | 'dropdown'
  | 'checkbox'
  | 'panel'
  | 'chart'
  | 'textarea'
  | 'keypad';

export type VariableType = 'int' | 'float' | 'bool' | 'string';
export type SimMode = 'manual' | 'sine' | 'ramp' | 'random';

export interface UiVariable {
  id: string;
  name: string;
  type: VariableType;
  initial: string;
  min?: number;
  max?: number;
  unit?: string;
  description?: string;
  simMode: SimMode;
  simMin: number;
  simMax: number;
  simPeriod: number;
}

export type AssetKind = 'image' | 'font';

export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  mime: string;
  dataUrl: string;
  width?: number;
  height?: number;
  size: number;
}

export type EventTrigger = 'click' | 'longpress' | 'press' | 'release' | 'value_changed';

export type ColorProp = 'bg' | 'text' | 'border' | 'color';

export type Action =
  | { type: 'goto_page'; pageId: string }
  | { type: 'go_back' }
  | { type: 'set_text'; targetId: string; text: string }
  | { type: 'set_color'; targetId: string; colorProp: ColorProp; color: string }
  | { type: 'set_visible'; targetId: string; visible: boolean }
  | { type: 'set_var'; variableId: string; value: string }
  | { type: 'add_var'; variableId: string; delta: string }
  | { type: 'call_c'; functionName: string };

export interface WidgetEvent {
  id: string;
  trigger: EventTrigger;
  actions: Action[];
}

export interface Binding {
  variableId: string;
  mode: 'twoWay' | 'readOnly';
}

export interface Widget {
  id: string;
  type: WidgetType;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  locked?: boolean;
  opacity: number; // 0..100
  bgColor: string;
  bgOpacity: number; // 0..100
  borderColor: string;
  borderWidth: number;
  radius: number;
  shadowEnabled: boolean;
  shadowColor: string;
  shadowWidth: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  textColor: string;
  fontSize: number;
  fontFamily: string; // 'default' | asset id
  textAlign: 'left' | 'center' | 'right';
  text: string;
  color: string; // primary accent
  trackColor?: string;
  knobColor?: string;
  offColor?: string;
  keyColor?: string;
  checked?: boolean;
  on?: boolean;
  min?: number;
  max?: number;
  step?: number;
  value?: number;
  decimals?: number;
  unit?: string;
  pulse?: boolean;
  imageAssetId?: string;
  fit?: 'contain' | 'cover' | 'stretch';
  options?: string[];
  selectedIndex?: number;
  chartPoints?: number[];
  chartMin?: number;
  chartMax?: number;
  showPoints?: boolean;
  gridColor?: string;
  placeholder?: string;
  maxLength?: number;
  thickness?: number;
  showValue?: boolean;
  targetId?: string;
  binding?: Binding | null;
  events: WidgetEvent[];
}

export interface Page {
  id: string;
  name: string;
  background: string;
  widgets: Widget[];
}

export type ScreenPreset = '480x272' | '800x480' | 'custom';

export interface ScreenConfig {
  preset: ScreenPreset;
  baseWidth: number;
  baseHeight: number;
  orientation: 'landscape' | 'portrait';
  colorFormat: 'RGB565';
}

export interface UserCode {
  c: string;
  h: string;
}

export interface Project {
  schemaVersion: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  screen: ScreenConfig;
  pages: Page[];
  variables: UiVariable[];
  assets: Asset[];
  userCode: UserCode;
  startPageId: string;
}

export interface Guide {
  axis: 'x' | 'y';
  position: number;
  start?: number;
  end?: number;
}

export interface ExportFile {
  path: string;
  content: string | Uint8Array;
}

export interface ExportWarning {
  level: 'warn' | 'info';
  message: string;
}

export interface ExportStats {
  totalBytes: number;
  imageCount: number;
  imageBytes: number;
  fontCount: number;
  fontBytes: number;
  widgetCount: number;
  pageCount: number;
  eventCount: number;
  variableCount: number;
  sourceBytes: number;
  flashEstimate: number;
  ramEstimate: number;
}

export interface ExportResult {
  files: ExportFile[];
  warnings: ExportWarning[];
  stats: ExportStats;
}

export interface RuntimeWidgetState {
  visible?: boolean;
  text?: string;
  bgColor?: string;
  textColor?: string;
  borderColor?: string;
  color?: string;
  checked?: boolean;
  on?: boolean;
  value?: number;
  selectedIndex?: number;
}

export interface SimLog {
  id: number;
  time: number;
  kind: 'event' | 'action' | 'variable' | 'page' | 'user-call' | 'error' | 'system';
  message: string;
}
