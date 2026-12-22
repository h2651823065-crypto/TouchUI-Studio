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
  | 'keypad'
  | 'table'
  | 'calendar'
  | 'qrcode'
  | 'roller'
  | 'list'
  | 'shape'
  | 'menu';

/** 多级菜单条目（menu 控件）：有 children 时点击进入子菜单，否则执行 action 指定的动作 */
export type MenuEntryAction = 'none' | 'goto_page' | 'go_back' | 'set_var' | 'call_c';

export interface MenuEntry {
  id: string;
  label: string;
  /** 叶子条目的点击动作；含子项的条目忽略此字段（固定为子菜单） */
  action?: MenuEntryAction;
  /** action = goto_page 时的目标页面 id */
  pageId?: string;
  /** action = set_var 时的目标变量 id */
  variableId?: string;
  /** action = set_var 时写入的值（按变量类型解析） */
  value?: string;
  /** action = call_c 时的用户 C 函数名（void func(void)） */
  functionName?: string;
  /** 子菜单条目（支持多级嵌套） */
  children?: MenuEntry[];
}

/** 矢量图形种类（shape 控件）：rect/roundRect 用 LVGL 对象样式绘制，其余用真实多边形/线条绘制事件生成 */
export type ShapeKind = 'rect' | 'roundRect' | 'ellipse' | 'triangle' | 'diamond' | 'star' | 'hexagon' | 'arrow' | 'line' | 'polygon';

/** 用户自定义图形库条目（扩展）：归一化顶点 0..1，相对控件包围盒 */
export interface CustomShape {
  id: string;
  name: string;
  points: [number, number][];
  closed: boolean;
}

/** 3D 姿态 / 陀螺仪模拟配置（仅仿真与调试用，不生成嵌入式驱动代码） */
export interface ImuSimConfig {
  mode: 'manual' | 'wobble' | 'spin';
  /** 摆动幅度（度） */
  amplitude: number;
  periodMs: number;
  /** 通道 -> 工程变量 id */
  rollVarId?: string;
  pitchVarId?: string;
  yawVarId?: string;
  axVarId?: string;
  ayVarId?: string;
  azVarId?: string;
  gxVarId?: string;
  gyVarId?: string;
  gzVarId?: string;
}

export type VariableType = 'int' | 'float' | 'bool' | 'string';
export type SimMode = 'manual' | 'sine' | 'ramp' | 'random' | 'csv' | 'expr';

/** 变量与工业通信寄存器（Modbus 等）的映射 */
export interface CommBinding {
  connectionId: string;
  register: 'holding' | 'input' | 'coil' | 'discrete';
  address: number;
  /** 缩放系数：寄存器原始值 * scale + offset = 变量值（默认 1 / 0） */
  scale?: number;
  offset?: number;
}

/** CSV 数据回放配置 */
export interface CsvReplay {
  intervalMs: number;
  loop: boolean;
  values: number[];
}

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
  /** 表达式脚本（simMode = expr），变量 t 表示仿真秒数，支持 sin/cos/abs/min/max/floor/ceil/round/sqrt/pow */
  script?: string;
  /** CSV 回放数据（simMode = csv） */
  csv?: CsvReplay;
  /** 通信寄存器映射 */
  comm?: CommBinding | null;
}

/** 容器自动布局配置（LVGL Flex / Grid） */
export interface LayoutConfig {
  type: 'none' | 'flex' | 'grid';
  direction: 'row' | 'column';
  gap: number;
  padding: number;
  columns: number;
  justify: 'start' | 'center' | 'end' | 'spaceBetween';
  align: 'start' | 'center' | 'end';
}

/** 设计令牌主题：tokens 为 名称 -> #RRGGBB */
export interface ThemeDef {
  id: string;
  name: string;
  tokens: Record<string, string>;
}

export type CommProtocol = 'modbus_rtu' | 'modbus_tcp' | 'uart' | 'can';

export interface CommConnection {
  id: string;
  name: string;
  protocol: CommProtocol;
  slaveId?: number;
  baudRate?: number;
  dataBits?: 7 | 8;
  parity?: 'none' | 'even' | 'odd';
  stopBits?: 1 | 2;
  host?: string;
  port?: number;
  canBitrate?: number;
}

export interface CommConfig {
  connections: CommConnection[];
}

export type FlowNodeType = 'trigger' | 'timer' | 'condition' | 'set_var' | 'set_text' | 'goto_page' | 'call_c' | 'log' | 'delay';

export interface FlowNodeConfig {
  widgetId?: string;
  trigger?: EventTrigger;
  periodMs?: number;
  variableId?: string;
  op?: '=' | '+=' | '-=' | '*=' | '/=' | '==' | '!=' | '>' | '>=' | '<' | '<=';
  value?: string;
  targetWidgetId?: string;
  text?: string;
  pageId?: string;
  functionName?: string;
  delayMs?: number;
  message?: string;
}

export interface FlowNode {
  id: string;
  type: FlowNodeType;
  name: string;
  x: number;
  y: number;
  config: FlowNodeConfig;
}

export interface FlowEdge {
  id: string;
  from: string;
  port: 'out' | 'true' | 'false';
  to: string;
}

/** 逻辑流程（类 Node-RED 的节点画布）：由触发/定时器启动，节点间用连线传递执行 */
export interface Flow {
  id: string;
  name: string;
  enabled: boolean;
  nodes: FlowNode[];
  edges: FlowEdge[];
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
  /** 所属自动布局容器（Panel）的 id；为 null/未设置时作为屏幕直接子控件 */
  parentId?: string | null;
  /** 仅 Panel 使用：Flex / Grid 自动布局；type 为 none 或缺省表示绝对定位 */
  layout?: LayoutConfig;
  /** 表格：行数 / 列数 / 单元格文本（行优先） */
  rows?: number;
  cols?: number;
  tableData?: string[][];
  /** 日历：选中日期 YYYY-MM-DD */
  selectedDate?: string;
  /** 矢量图形：种类（默认 star） */
  shapeKind?: ShapeKind;
  /** polygon 图形的归一化顶点（0..1） */
  shapePoints?: [number, number][];
  /** 图形旋转角度（0..359，对 rect/roundRect 不生效） */
  shapeRotation?: number;
  /** 多级菜单（menu）：根页面标题（空字符串表示不显示标题） */
  menuTitle?: string;
  /** 多级菜单（menu）：根层级的菜单树（子项通过 children 递归嵌套） */
  menuEntries?: MenuEntry[];
  /** 多级菜单（menu）：根页面是否显示返回按钮（LVGL: LV_MENU_ROOT_BACK_BTN_ENABLED） */
  menuRootBack?: boolean;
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
  /** 设计令牌与主题（widget 颜色字段可用 "@token" 引用） */
  themes: ThemeDef[];
  activeThemeId: string;
  /** 逻辑流程（节点画布） */
  flows: Flow[];
  /** 通信连接配置（Modbus RTU/TCP / UART / CAN 抽象） */
  comm: CommConfig;
  /** 自定义图形库（扩展面板维护；插入控件时顶点会复制到控件 shapePoints） */
  customShapes?: CustomShape[];
  /** 3D 姿态 / 陀螺仪模拟配置（仿真器调试用） */
  imuSim?: ImuSimConfig;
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
  selectedDate?: string;
}

export interface SimLog {
  id: number;
  time: number;
  kind: 'event' | 'action' | 'variable' | 'page' | 'user-call' | 'error' | 'system';
  message: string;
}
