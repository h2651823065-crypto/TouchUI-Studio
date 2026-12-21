/**
 * LVGL 8.3.11 运行时验证用宿主端测试程序（1.1 新功能，PC 端，非目标板）
 * 由 scripts/verify-lvgl.mjs 与 exports/v11-export.zip（对应 src/core/v11-export.test.ts 的
 * createV11VerifyProject()）一起编译运行。
 *
 * 覆盖：table / calendar / qrcode / roller / list 新控件、设计令牌解析与主题宏、
 *       Flex / Grid 自动布局子控件位置、流程节点（条件/变量运算/改文字/日志/延时/跳转/调 C）、
 *       仅被流程触发器引用的控件合成事件、表达式与 CSV 回放、Modbus RTU/TCP 帧构造与响应解析。
 */
#include "lvgl.h"
#include "ui.h"
#include "ui_user.h"
#include "port/ui_port.h"
#include <stdio.h>
#include <string.h>
#include <math.h>

/* 用强符号覆盖 ui_user_weak.c 的弱桩，验证流程 call_c 节点确实被分发 */
static int g_user_hook_calls = 0;
static int g_flow_hook_calls = 0;
void UserHook(void) { g_user_hook_calls++; }
void FlowHook(void) { g_flow_hook_calls++; }

static int g_pass = 0;
static int g_fail = 0;
static uint32_t g_flushes = 0;

#define CHECK(cond, msg) do { \
    if (cond) { g_pass++; } \
    else { g_fail++; printf("  [FAIL] %s (line %d)\n", msg, __LINE__); } \
} while (0)

#define CHECK_STR(actual, expect, msg) do { \
    const char * a_ = (actual); const char * e_ = (expect); \
    if (a_ != NULL && strcmp(a_, e_) == 0) { g_pass++; } \
    else { g_fail++; printf("  [FAIL] %s -> got \"%s\", expected \"%s\" (line %d)\n", msg, a_ ? a_ : "(null)", e_, __LINE__); } \
} while (0)

#define CHECK_NEAR(actual, expect, tol, msg) do { \
    float a_ = (float)(actual); float e_ = (float)(expect); \
    if (fabsf(a_ - e_) <= (float)(tol)) { g_pass++; } \
    else { g_fail++; printf("  [FAIL] %s -> got %.4f, expected %.4f (+-%.4f) (line %d)\n", msg, (double)a_, (double)e_, (double)(tol), __LINE__); } \
} while (0)

static void host_flush(lv_disp_drv_t * drv, const lv_area_t * area, lv_color_t * color_p)
{
    (void)area;
    (void)color_p;
    g_flushes++;
    lv_disp_flush_ready(drv);
}

static void host_read(lv_indev_drv_t * drv, lv_indev_data_t * data)
{
    (void)drv;
    data->state = LV_INDEV_STATE_REL;
}

static void pump(int ms)
{
    int i;
    for (i = 0; i < ms; i += 10) {
        lv_tick_inc(10);
        lv_timer_handler();
    }
}

static void click(lv_obj_t * obj, lv_event_code_t code)
{
    lv_event_send(obj, code, NULL);
    pump(60);
}

static int color_is(lv_obj_t * obj, uint32_t hex)
{
    lv_color_t c = lv_obj_get_style_bg_color(obj, LV_PART_MAIN);
    lv_color_t e = lv_color_hex(hex);
    return lv_color_to32(c) == lv_color_to32(e);
}

static uint16_t test_crc16(const uint8_t * d, uint16_t n)
{
    uint16_t crc = 0xFFFF;
    uint16_t i;
    uint8_t b;
    for (i = 0; i < n; i++) {
        crc ^= d[i];
        for (b = 0; b < 8; b++) crc = (crc & 1) ? (uint16_t)((crc >> 1) ^ 0xA001) : (uint16_t)(crc >> 1);
    }
    return crc;
}

static void test_widgets_initial(void)
{
    const lv_calendar_date_t * d;
    lv_obj_t * item;
    CHECK(lv_obj_is_valid(ui_w_p_main_5_table), "table widget created");
    CHECK(lv_obj_is_valid(ui_w_p_main_6_calendar), "calendar widget created");
    CHECK(lv_obj_is_valid(ui_w_p_main_7_qrcode), "qrcode widget created");
    CHECK(lv_obj_is_valid(ui_w_p_main_4_roller), "roller widget created");
    CHECK(lv_obj_is_valid(ui_w_p_main_8_list), "list widget created");

    CHECK_STR(lv_table_get_cell_value(ui_w_p_main_5_table, 0, 0), "A", "table (0,0)");
    CHECK_STR(lv_table_get_cell_value(ui_w_p_main_5_table, 1, 1), "2", "table (1,1)");
    CHECK_STR(lv_table_get_cell_value(ui_w_p_main_5_table, 2, 2), "6", "table (2,2)");

    d = lv_calendar_get_showed_date(ui_w_p_main_6_calendar);
    CHECK(d != NULL && d->year == 2026 && d->month == 12, "calendar showed month is 2026-12");
    d = lv_calendar_get_today_date(ui_w_p_main_6_calendar);
    CHECK(d != NULL && d->year == 2026 && d->month == 12 && d->day == 21, "calendar today date is 2026-12-21");

    CHECK(lv_roller_get_selected(ui_w_p_main_4_roller) == 1, "roller initial selected 1 (MANUAL)");
    CHECK(lv_roller_get_option_cnt(ui_w_p_main_4_roller) == 3, "roller has 3 options");

    CHECK(lv_obj_get_child_cnt(ui_w_p_main_8_list) == 3, "list has 3 item buttons");
    item = lv_obj_get_child(ui_w_p_main_8_list, 0);
    CHECK(item != NULL && item->parent == ui_w_p_main_8_list, "list first child belongs to list");
    CHECK_STR(lv_list_get_btn_text(ui_w_p_main_8_list, item), "ITEM1", "list first item text");
    item = lv_obj_get_child(ui_w_p_main_8_list, 2);
    CHECK_STR(lv_list_get_btn_text(ui_w_p_main_8_list, item), "ITEM3", "list third item text");

    CHECK(lv_obj_get_style_bg_color(ui_w_p_main_7_qrcode, LV_PART_MAIN).full != 0, "qrcode object has color style");
}

static void test_layout(void)
{
    lv_coord_t x1, y1, x2, y2, x3, y3;
    /* Flex Row：容器 300x80，pad 10，gap 8，justify start / align center，子控件 60x24 */
    x1 = lv_obj_get_x(ui_w_p_main_12_label);
    y1 = lv_obj_get_y(ui_w_p_main_12_label);
    x2 = lv_obj_get_x(ui_w_p_main_13_label);
    y2 = lv_obj_get_y(ui_w_p_main_13_label);
    printf("  Flex  child1=(%d,%d) child2=(%d,%d)\n", (int)x1, (int)y1, (int)x2, (int)y2);
    CHECK(x1 == 0, "Flex child1 relative x == 0");
    CHECK(y1 == 18, "Flex child1 relative y == 18 (center aligned)");
    CHECK(x2 == 68, "Flex child2 relative x == 68 (60 + gap 8)");
    CHECK(y2 == 18, "Flex child2 relative y == 18");
    CHECK(lv_obj_get_child(ui_w_p_main_11_panel, 0) == ui_w_p_main_12_label, "Flex panel parent of F1 label");
    CHECK(lv_obj_get_child(ui_w_p_main_11_panel, 1) == ui_w_p_main_13_label, "Flex panel parent of F2 label");

    /* Grid 2x2：容器 300x160，pad 10，gap 10，子控件 50x20 */
    x1 = lv_obj_get_x(ui_w_p_main_15_label); y1 = lv_obj_get_y(ui_w_p_main_15_label);
    x2 = lv_obj_get_x(ui_w_p_main_16_label); y2 = lv_obj_get_y(ui_w_p_main_16_label);
    x3 = lv_obj_get_x(ui_w_p_main_17_label); y3 = lv_obj_get_y(ui_w_p_main_17_label);
    printf("  Grid  G1=(%d,%d) G2=(%d,%d) G3=(%d,%d)\n", (int)x1, (int)y1, (int)x2, (int)y2, (int)x3, (int)y3);
    CHECK(x1 == 0 && y1 == 0, "Grid G1 at content origin (0,0)");
    CHECK(x2 == 145 && y2 == 0, "Grid G2 at col1 (145,0)");
    CHECK(x3 == 0 && y3 == 75, "Grid G3 at row1 (0,75)");
}

static void test_theme(void)
{
    CHECK(UI_COLOR_PRIMARY == 0x3B82F6, "theme macro UI_COLOR_PRIMARY == 0x3B82F6");
    CHECK(UI_COLOR_DANGER == 0xEF4444, "theme macro UI_COLOR_DANGER == 0xEF4444");
    CHECK(UI_COLOR_PANEL == 0x111D2F, "theme macro UI_COLOR_PANEL == 0x111D2F");
    CHECK(color_is(ui_w_p_main_11_panel, 0x111D2F), "panel bg resolved from @panel token");
    CHECK(color_is(ui_w_p_main_9_button, 0x3B82F6), "button bg resolved from @primary token");
    CHECK(color_is(lv_scr_act(), 0x0B1322), "screen bg resolved from @page token");
}

static void test_comm(void)
{
    uint8_t buf[16];
    uint16_t raw = 0;
    char err[64];
    const uint8_t ok_rtu[] = { 0x03, 0x04, 0x02, 0x00, 0xFA, 0x40, 0xB3 };
    uint8_t bad_crc[] = { 0x03, 0x04, 0x02, 0x00, 0xFA, 0x40, 0x00 };
    uint8_t coil[6];
    uint8_t tcp_resp[] = { 0x00, 0x01, 0x00, 0x00, 0x00, 0x05, 0x05, 0x03, 0x02, 0x00, 0x3C };
    uint16_t n;
    const uint8_t ascii_digits[] = { '1', '2', '3', '4', '5', '6', '7', '8', '9' };

    CHECK(ui_comm_binding_count == 3, "comm binding count is 3");
    CHECK_STR(ui_comm_bindings[0].variable, "temp", "binding 0 variable temp");
    CHECK_STR(ui_comm_bindings[0].connection, "RTU1", "binding 0 connection RTU1");
    CHECK_STR(ui_comm_bindings[0].protocol, "modbus_rtu", "binding 0 protocol modbus_rtu");
    CHECK(ui_comm_bindings[0].slave == 3 && ui_comm_bindings[0].function == 4 && ui_comm_bindings[0].address == 0, "binding 0 slave/fc/addr");
    CHECK_NEAR(ui_comm_bindings[0].scale, 0.1f, 1e-6f, "binding 0 scale 0.1");
    CHECK_STR(ui_comm_bindings[1].variable, "alarm", "binding 1 variable alarm");
    CHECK(ui_comm_bindings[1].function == 1 && ui_comm_bindings[1].address == 7, "binding 1 coil fc 01 addr 7");
    CHECK_STR(ui_comm_bindings[2].protocol, "modbus_tcp", "binding 2 protocol modbus_tcp");
    CHECK(ui_comm_bindings[2].slave == 5 && ui_comm_bindings[2].function == 3 && ui_comm_bindings[2].address == 5, "binding 2 TCP unit/fc/addr");

    CHECK(ui_comm_crc16(ascii_digits, 9) == 0x4B37, "CRC16('123456789') == 0x4B37");
    CHECK(ui_comm_crc16(ascii_digits, 9) == test_crc16(ascii_digits, 9), "CRC16 matches independent implementation");

    memset(buf, 0, sizeof(buf));
    n = ui_comm_build_request(0, buf, sizeof(buf));
    CHECK(n == 8, "RTU request length 8");
    {
        const uint8_t expect[] = { 0x03, 0x04, 0x00, 0x00, 0x00, 0x01, 0x30, 0x28 };
        CHECK(memcmp(buf, expect, 8) == 0, "RTU FC04 read request bytes match 03 04 00 00 00 01 30 28");
    }
    n = ui_comm_build_request(1, buf, sizeof(buf));
    CHECK(n == 8 && buf[0] == 0x03 && buf[1] == 0x01 && buf[2] == 0x00 && buf[3] == 0x07 && buf[4] == 0x00 && buf[5] == 0x01, "RTU FC01 coil request header matches");
    {
        uint16_t crc = test_crc16(buf, 6);
        CHECK(buf[6] == (uint8_t)(crc & 0xFF) && buf[7] == (uint8_t)(crc >> 8), "RTU FC01 request CRC little-endian");
    }
    memset(buf, 0, sizeof(buf));
    n = ui_comm_build_request(2, buf, sizeof(buf));
    CHECK(n == 12, "TCP request length 12");
    {
        const uint8_t expect[] = { 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x05, 0x03, 0x00, 0x05, 0x00, 0x01 };
        CHECK(memcmp(buf, expect, 12) == 0, "TCP MBAP + PDU read request bytes match");
    }
    n = ui_comm_build_request(2, buf, sizeof(buf));
    CHECK(n == 12 && buf[0] == 0x00 && buf[1] == 0x02, "TCP transaction id increments to 2");
    CHECK(ui_comm_build_request(0, buf, 4) == 0, "RTU request returns 0 for too small buffer");
    CHECK(ui_comm_build_request(99, buf, sizeof(buf)) == 0, "request returns 0 for invalid index");

    raw = 0;
    err[0] = '\0';
    CHECK(ui_comm_parse_response(0, ok_rtu, sizeof(ok_rtu), &raw, err, sizeof(err)) == true, "parse valid RTU FC04 response");
    CHECK(raw == 250, "parsed raw register is 250");
    CHECK(ui_comm_parse_response(0, bad_crc, sizeof(bad_crc), &raw, err, sizeof(err)) == false, "reject RTU response with bad CRC");
    CHECK(err[0] != '\0', "error message filled for bad CRC");
    CHECK(ui_comm_parse_response(1, coil, 6, &raw, err, sizeof(err)) == false, "short/uninitialised coil frame rejected");

    memset(coil, 0, sizeof(coil));
    coil[0] = 0x03; coil[1] = 0x01; coil[2] = 0x01; coil[3] = 0x01;
    {
        uint16_t crc = test_crc16(coil, 4);
        coil[4] = (uint8_t)(crc & 0xFF);
        coil[5] = (uint8_t)(crc >> 8);
    }
    raw = 0;
    CHECK(ui_comm_parse_response(1, coil, sizeof(coil), &raw, err, sizeof(err)) == true, "parse valid RTU FC01 coil response");
    CHECK(raw == 1, "parsed coil raw is 1");

    raw = 0;
    CHECK(ui_comm_parse_response(2, tcp_resp, sizeof(tcp_resp), &raw, err, sizeof(err)) == true, "parse valid TCP FC03 response");
    CHECK(raw == 60, "parsed TCP raw register is 60");
    tcp_resp[4] = 0x00; tcp_resp[5] = 0x09;
    CHECK(ui_comm_parse_response(2, tcp_resp, sizeof(tcp_resp), &raw, err, sizeof(err)) == false, "reject TCP response with wrong MBAP length");
    tcp_resp[4] = 0x00; tcp_resp[5] = 0x05;

    /* 寄存器值 -> 变量 -> 绑定控件 */
    ui_var_temp_set(10.0f);
    ui_comm_apply_value(0, 250);
    pump(30);
    CHECK_NEAR(ui_var_temp, 25.0f, 1e-4f, "apply_value(0,250) sets temp = 25.0 (scale 0.1)");
    CHECK_STR(lv_label_get_text(ui_w_p_main_2_value), "25.0 C", "temp value label updated via setter");
    ui_comm_apply_value(1, 1);
    pump(30);
    CHECK(ui_var_alarm == true, "apply_value(1,1) sets alarm = true");
    CHECK(color_is(ui_w_p_main_1_led, 0xEF4444), "alarm LED turned red by comm apply");
    ui_comm_apply_value(1, 0);
    pump(30);
    CHECK(ui_var_alarm == false && color_is(ui_w_p_main_1_led, 0x475569), "apply_value(1,0) clears alarm and LED");
    ui_comm_apply_value(2, 60);
    pump(30);
    CHECK(ui_var_target == 60, "apply_value(2,60) sets target = 60");
    CHECK(lv_slider_get_value(ui_w_p_main_3_slider) == 60, "target slider synced to 60");
}

int main(void)
{
    printf("== TouchUI Studio 1.1 LVGL 8.3 生成代码运行时验证 ==\n");
    printf("LVGL version: %d.%d.%d\n", LVGL_VERSION_MAJOR, LVGL_VERSION_MINOR, LVGL_VERSION_PATCH);

    lv_init();

    static lv_color_t buf[UI_SCREEN_WIDTH * 40];
    static lv_disp_draw_buf_t draw_buf;
    lv_disp_draw_buf_init(&draw_buf, buf, NULL, UI_SCREEN_WIDTH * 40);

    static lv_disp_drv_t disp_drv;
    lv_disp_drv_init(&disp_drv);
    disp_drv.hor_res = UI_SCREEN_WIDTH;
    disp_drv.ver_res = UI_SCREEN_HEIGHT;
    disp_drv.flush_cb = host_flush;
    disp_drv.draw_buf = &draw_buf;
    lv_disp_drv_register(&disp_drv);

    static lv_indev_drv_t indev_drv;
    lv_indev_drv_init(&indev_drv);
    indev_drv.type = LV_INDEV_TYPE_POINTER;
    indev_drv.read_cb = host_read;
    lv_indev_drv_register(&indev_drv);

    /* ---- 1. 初始化与首屏（只推进 60ms，避免 200ms 定时器提前触发） ---- */
    ui_init();
    pump(60);
    CHECK(g_flushes > 0, "display flush callback invoked (real rendering happened)");
    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p_main_0_label), "main page is active screen");
    CHECK_STR(lv_label_get_text(ui_w_p_main_0_label), "READY", "status label initial text READY");
    CHECK_STR(lv_label_get_text(ui_w_p_main_2_value), "25.0 C", "bound float value label initial text");
    CHECK(color_is(ui_w_p_main_1_led, 0x475569), "alarm LED initial off color");
    CHECK(lv_slider_get_value(ui_w_p_main_3_slider) == 30, "target slider initial value 30");
    CHECK(ui_var_alarm == false && ui_var_target == 30 && ui_var_mode == 1, "initial variables match project defaults");

    /* ---- 2. 新控件、主题令牌、自动布局 ---- */
    test_widgets_initial();
    test_layout();
    test_theme();

    /* ---- 3. 双向绑定（slider / roller） ---- */
    lv_slider_set_value(ui_w_p_main_3_slider, 55, LV_ANIM_OFF);
    lv_event_send(ui_w_p_main_3_slider, LV_EVENT_VALUE_CHANGED, NULL);
    pump(30);
    CHECK(ui_var_target == 55, "slider drag updates ui_var_target (two-way)");
    ui_var_target_set(30);
    pump(30);
    CHECK(lv_slider_get_value(ui_w_p_main_3_slider) == 30, "ui_var_target_set pushes value back to slider");
    lv_roller_set_selected(ui_w_p_main_4_roller, 0, LV_ANIM_OFF);
    lv_event_send(ui_w_p_main_4_roller, LV_EVENT_VALUE_CHANGED, NULL);
    pump(30);
    CHECK(ui_var_mode == 0, "roller selection updates ui_var_mode (two-way)");
    ui_var_mode_set(1);
    pump(30);
    CHECK(lv_roller_get_selected(ui_w_p_main_4_roller) == 1, "ui_var_mode_set pushes selection back to roller");

    /* ---- 4. 流程：点击 POWER（显式事件 + 触发节点） ---- */
    CHECK(ui_w_p_main_9_button != NULL, "POWER button exists");
    click(ui_w_p_main_9_button, LV_EVENT_CLICKED);
    CHECK(g_user_hook_calls == 1, "UserHook() strong user function called by explicit event action");
    CHECK(ui_var_temp == 25.0f, "temp still 25.0 before comm apply");
    CHECK_STR(lv_label_get_text(ui_w_p_main_0_label), "NORMAL", "condition false branch sets label NORMAL");
    CHECK(ui_var_alarm == false, "condition false branch sets alarm=false");
    CHECK(color_is(ui_w_p_main_1_led, 0x475569), "LED stays off after NORMAL branch");

    ui_var_temp_set(50.0f);
    pump(30);
    CHECK_STR(lv_label_get_text(ui_w_p_main_2_value), "50.0 C", "value label follows temp setter");
    click(ui_w_p_main_9_button, LV_EVENT_CLICKED);
    CHECK(g_user_hook_calls == 2, "UserHook() called again");
    CHECK_STR(lv_label_get_text(ui_w_p_main_0_label), "OVERHEAT", "condition true branch sets label OVERHEAT");
    CHECK(ui_var_alarm == true, "condition true branch sets alarm=true");
    CHECK(color_is(ui_w_p_main_1_led, 0xEF4444), "LED turns red when alarm set by flow");
    ui_var_temp_set(25.0f);
    click(ui_w_p_main_9_button, LV_EVENT_CLICKED);
    CHECK_STR(lv_label_get_text(ui_w_p_main_0_label), "NORMAL", "flow returns to NORMAL when temp back to 25");
    CHECK(ui_var_alarm == false && color_is(ui_w_p_main_1_led, 0x475569), "alarm cleared by flow false branch");

    /* ---- 5. 流程：仅由流程触发引用的按钮（合成事件绑定） ---- */
    click(ui_w_p_main_18_button, LV_EVENT_CLICKED);
    CHECK_STR(lv_table_get_cell_value(ui_w_p_main_5_table, 0, 0), "A1", "flow set_text updates table cell (0,0) to A1");
    CHECK(lv_roller_get_selected(ui_w_p_main_4_roller) == 2, "flow set_text selects roller option JOG (index 2)");

    /* ---- 6. 定时器流程：每 200ms counter += 1，>= 3 后改文字 ---- */
    {
        int32_t c0 = ui_var_counter;
        pump(230);
        CHECK(ui_var_counter > c0, "timer flow increments ui_var_counter (200 ms)");
        pump(650);
        CHECK(ui_var_counter >= 3, "timer flow counter reaches >= 3");
        CHECK_STR(lv_label_get_text(ui_w_p_main_0_label), "COUNT3", "timer flow sets label COUNT3 when counter >= 3");
    }

    /* ---- 7. 表达式脚本与 CSV 回放 ---- */
    {
        float t0 = ui_replay_t;
        pump(200);
        float t1 = ui_replay_t;
        printf("  replay t: %.3f -> %.3f, wave=%.3f, level=%d\n", (double)t0, (double)t1, (double)ui_var_wave, (int)ui_var_level);
        CHECK(t1 > t0 + 0.15f, "expression replay timer advances ui_replay_t");
        CHECK_NEAR(ui_var_wave, 40.0f + 10.0f * sinf(t1 / 2.0f), 0.6f, "expression variable wave ~= 40 + 10*sin(t/2)");
    }
    {
        int seen[4] = { 0, 0, 0, 0 };
        int i;
        seen[ui_var_level == 10 ? 0 : ui_var_level == 20 ? 1 : ui_var_level == 30 ? 2 : ui_var_level == 40 ? 3 : 0] = 1;
        for (i = 0; i < 12; i++) {
            pump(50);
            if (ui_var_level == 10) seen[0] = 1;
            else if (ui_var_level == 20) seen[1] = 1;
            else if (ui_var_level == 30) seen[2] = 1;
            else if (ui_var_level == 40) seen[3] = 1;
        }
        CHECK(seen[0] && seen[1] && seen[2] && seen[3], "CSV replay cycles through all 4 samples (10/20/30/40)");
    }

    /* ---- 8. 通信协议层 ---- */
    test_comm();

    /* ---- 9. 延时流程：点击 SYNTH（合成事件） -> 日志 -> 150ms 延时 -> 变量 -> 跳转 -> 调 C ---- */
    CHECK(ui_var_target == 60, "target is 60 before delayed flow");
    CHECK(g_flow_hook_calls == 0, "FlowHook not called yet");
    lv_event_send(ui_w_p_main_10_button, LV_EVENT_CLICKED, NULL);
    CHECK(ui_var_target == 60, "delayed flow has not reached set_var yet (delay 150 ms)");
    pump(180);
    CHECK(ui_var_target == 77, "delayed flow sets target = 77 after 150 ms");
    CHECK(lv_slider_get_value(ui_w_p_main_3_slider) == 77, "slider synced from delayed flow set_var");
    CHECK(g_flow_hook_calls == 1, "FlowHook() called at end of delayed flow chain");
    pump(650);
    CHECK(lv_obj_is_valid(ui_w_p_second_0_label), "second page widgets created");
    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p_second_0_label), "delayed flow navigated to second page");
    CHECK_STR(lv_label_get_text(ui_w_p_second_0_label), "SECOND", "second page label text");

    /* ---- 10. 导航返回与第二页返回按钮 ---- */
    ui_nav_back();
    pump(600);
    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p_main_0_label), "ui_nav_back returns to main page");
    ui_nav_to_page(UI_PAGE_P_SECOND);
    pump(500);
    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p_second_0_label), "ui_nav_to_page switches to second page");
    click(ui_w_p_second_1_button, LV_EVENT_CLICKED);
    pump(500);
    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p_main_0_label), "second page BACK button returns to main page");

    /* ---- 11. 内存与收尾 ---- */
    lv_mem_monitor_t mon;
    lv_mem_monitor(&mon);
    printf("  LVGL heap: total=%u used=%u free=%u max_used=%u frag=%u%%\n",
           (unsigned)mon.total_size, (unsigned)(mon.total_size - mon.free_size), (unsigned)mon.free_size,
           (unsigned)mon.max_used, (unsigned)mon.frag_pct);
    CHECK(mon.total_size - mon.free_size < mon.total_size, "LVGL heap in use (objects allocated)");
    CHECK(mon.max_used < 260 * 1024, "LVGL heap peak usage under 260 KB with 5 new widgets / 2 pages");

    printf("\nRESULT: %d passed, %d failed\n", g_pass, g_fail);
    if (g_fail == 0) printf("ALL TESTS PASSED\n");
    return g_fail == 0 ? 0 : 1;
}
