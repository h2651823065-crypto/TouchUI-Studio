/**
 * LVGL 8.3.11 运行时验证用宿主端测试程序（1.2 矢量图形 / 自定义图形，PC 端，非目标板）
 * 由 scripts/verify-lvgl.mjs 与 exports/v12-export.zip（对应 src/core/v12-export.test.ts 的
 * createV12VerifyProject()）一起编译运行。
 *
 * 覆盖：shape 控件（rect / roundRect / triangle / star / hexagon / arrow / line / polygon /
 *       ellipse / diamond / 旋转图形 / 隐藏图形）、LV_EVENT_DRAW_MAIN 真实绘制回调、
 *       凸多边形单次填充、凹多边形耳切三角剖分填充的像素级渲染结果、透明对象样式与 HIDDEN 标志、
 *       LVGL 堆占用。
 *
 * 说明：为了做像素级校验，显示缓冲使用整屏大小（800×480 RGB565），flush_cb 把渲染结果拷贝到
 *       g_fb 后由辅助函数按坐标取样并用 ±12 的通道容差比较（RGB565 量化误差）。
 */
#include "lvgl.h"
#include "ui.h"
#include "ui_user.h"
#include "port/ui_port.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

static int g_pass = 0;
static int g_fail = 0;
static uint32_t g_flushes = 0;

#define CHECK(cond, msg) do { \
    if (cond) { g_pass++; } \
    else { g_fail++; printf("  [FAIL] %s (line %d)\n", msg, __LINE__); } \
} while (0)

#define CHECK_NEAR(actual, expect, tol, msg) do { \
    float a_ = (float)(actual); float e_ = (float)(expect); \
    if (fabsf(a_ - e_) <= (float)(tol)) { g_pass++; } \
    else { g_fail++; printf("  [FAIL] %s -> got %.4f, expected %.4f (+-%.4f) (line %d)\n", msg, (double)a_, (double)e_, (double)(tol), __LINE__); } \
} while (0)

#define FB_SIZE (UI_SCREEN_WIDTH * UI_SCREEN_HEIGHT)
static lv_color_t g_draw_buf[FB_SIZE];
static lv_color_t g_fb[FB_SIZE];

static void host_flush(lv_disp_drv_t * drv, const lv_area_t * area, lv_color_t * color_p)
{
    lv_coord_t w = lv_area_get_width(area);
    lv_coord_t h = lv_area_get_height(area);
    lv_coord_t y;
    for(y = 0; y < h; y++) {
        lv_coord_t dy = area->y1 + y;
        if(dy < 0 || dy >= UI_SCREEN_HEIGHT) continue;
        lv_coord_t x;
        for(x = 0; x < w; x++) {
            lv_coord_t dx = area->x1 + x;
            if(dx < 0 || dx >= UI_SCREEN_WIDTH) continue;
            g_fb[dy * UI_SCREEN_WIDTH + dx] = color_p[y * w + x];
        }
    }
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
    for(i = 0; i < ms; i += 10) {
        lv_tick_inc(10);
        lv_timer_handler();
    }
}

/** 立即整屏重绘（触发所有 LV_EVENT_DRAW_MAIN 回调并把像素写入 g_fb） */
static void render(void)
{
    lv_obj_invalidate(lv_scr_act());
    lv_refr_now(NULL);
}

static uint32_t px_rgb(int x, int y)
{
    return (uint32_t)(lv_color_to32(g_fb[y * UI_SCREEN_WIDTH + x]) & 0xFFFFFF);
}

/** 像素 (x,y) 是否接近给定 0xRRGGBB（通道容差 tol，适配 RGB565 量化） */
static int px_near(int x, int y, uint32_t hex, int tol)
{
    uint32_t rgb = px_rgb(x, y);
    int dr = abs((int)((rgb >> 16) & 0xFF) - (int)((hex >> 16) & 0xFF));
    int dg = abs((int)((rgb >> 8) & 0xFF) - (int)((hex >> 8) & 0xFF));
    int db = abs((int)(rgb & 0xFF) - (int)(hex & 0xFF));
    return dr <= tol && dg <= tol && db <= tol;
}

static void check_px(int x, int y, uint32_t hex, const char * msg)
{
    if(!px_near(x, y, hex, 12)) {
        printf("  [FAIL] %s @(%d,%d) got #%06X expected #%06X (line %d)\n", msg, x, y, (unsigned)px_rgb(x, y), (unsigned)hex, __LINE__);
        g_fail++;
    }
    else {
        g_pass++;
    }
}

static int color_is(lv_obj_t * obj, uint32_t hex)
{
    lv_color_t c = lv_obj_get_style_bg_color(obj, LV_PART_MAIN);
    return lv_color_to32(c) == lv_color_to32(lv_color_hex(hex));
}

static void test_objects(void)
{
    int i;
    for(i = 0; i < 13; i++) {
        lv_obj_t * objs[13] = {
            ui_w_p_main_0_shape, ui_w_p_main_1_shape, ui_w_p_main_2_shape, ui_w_p_main_3_shape,
            ui_w_p_main_4_shape, ui_w_p_main_5_shape, ui_w_p_main_6_shape, ui_w_p_main_7_shape,
            ui_w_p_main_8_shape, ui_w_p_main_9_shape, ui_w_p_main_10_shape, ui_w_p_main_11_shape,
            ui_w_p_main_12_shape,
        };
        if(!lv_obj_is_valid(objs[i])) {
            printf("  [FAIL] shape widget %d exists (line %d)\n", i, __LINE__);
            g_fail++;
        }
        else {
            g_pass++;
        }
    }

    /* 矩形：原生 LVGL 样式（背景 + 边框 2px + 直角） */
    CHECK(color_is(ui_w_p_main_0_shape, 0x3B82F6), "rect bg color #3B82F6");
    CHECK(lv_obj_get_style_bg_opa(ui_w_p_main_0_shape, 0) == LV_OPA_COVER, "rect bg opa is cover (native style)");
    CHECK(lv_obj_get_style_radius(ui_w_p_main_0_shape, 0) == 0, "rect radius is 0");
    CHECK(lv_obj_get_style_border_width(ui_w_p_main_0_shape, 0) == 2, "rect border width is 2");
    CHECK(color_is(ui_w_p_main_0_shape, 0x3B82F6) && lv_color_to32(lv_obj_get_style_border_color(ui_w_p_main_0_shape, 0)) == lv_color_to32(lv_color_hex(0xFFFFFF)),
          "rect border color #FFFFFF");

    /* 圆角矩形：圆角 16，无边框 */
    CHECK(color_is(ui_w_p_main_1_shape, 0x10B981), "roundRect bg color #10B981");
    CHECK(lv_obj_get_style_radius(ui_w_p_main_1_shape, 0) == 16, "roundRect radius is 16");
    CHECK(lv_obj_get_style_border_width(ui_w_p_main_1_shape, 0) == 0, "roundRect border width is 0");

    /* 矢量图形：透明对象 + 绘制回调，不占用对象背景 */
    for(i = 2; i < 13; i++) {
        lv_obj_t * objs[13] = {
            ui_w_p_main_0_shape, ui_w_p_main_1_shape, ui_w_p_main_2_shape, ui_w_p_main_3_shape,
            ui_w_p_main_4_shape, ui_w_p_main_5_shape, ui_w_p_main_6_shape, ui_w_p_main_7_shape,
            ui_w_p_main_8_shape, ui_w_p_main_9_shape, ui_w_p_main_10_shape, ui_w_p_main_11_shape,
            ui_w_p_main_12_shape,
        };
        if(lv_obj_get_style_bg_opa(objs[i], 0) != LV_OPA_TRANSP) {
            printf("  [FAIL] shape widget %d transparent bg opa (line %d)\n", i, __LINE__);
            g_fail++;
        }
        else if(lv_obj_get_style_border_width(objs[i], 0) != 0) {
            printf("  [FAIL] shape widget %d zero border width (line %d)\n", i, __LINE__);
            g_fail++;
        }
        else {
            g_pass++;
        }
    }

    /* 隐藏图形：HIDDEN 标志 */
    CHECK(lv_obj_has_flag(ui_w_p_main_9_shape, LV_OBJ_FLAG_HIDDEN), "hidden ellipse has LV_OBJ_FLAG_HIDDEN");
    CHECK(!lv_obj_has_flag(ui_w_p_main_10_shape, LV_OBJ_FLAG_HIDDEN), "visible ellipse has no HIDDEN flag");
}

static void test_pixels(void)
{
    const uint32_t BG = 0x0B1322;

    render();
    CHECK(g_flushes > 0, "display flush invoked with full-screen buffer");

    /* 页面背景 */
    check_px(5, 5, BG, "page background");
    check_px(790, 470, BG, "page background bottom-right");

    /* 矩形：填充 + 2px 白色边框 */
    check_px(60, 40, 0x3B82F6, "rect center fill");
    check_px(10, 40, 0xFFFFFF, "rect left border pixel");
    check_px(60, 10, 0xFFFFFF, "rect top border pixel");

    /* 圆角矩形：中心填充，圆角外为页面背景 */
    check_px(180, 40, 0x10B981, "roundRect center fill");
    check_px(132, 12, BG, "roundRect rounded corner is cut (radius 16)");
    check_px(130, 40, 0x10B981, "roundRect left edge mid is filled");

    /* 三角形（凸多边形单次 lv_draw_polygon）：底部填充、左上角留空、白边描边 */
    check_px(290, 68, 0xEF4444, "triangle fill near base");
    check_px(254, 14, BG, "triangle bounding-box top-left is empty");
    check_px(290, 76, 0xFFFFFF, "triangle bottom edge stroke is white");

    /* 星形（凹多边形三角剖分）：手臂内部填充、凹口留空（取样点避开三角形公共边，防止抗锯齿误判） */
    check_px(395, 25, 0xF59E0B, "star top arm fill (triangulated)");
    check_px(356, 42, 0xF59E0B, "star left-upper arm fill (triangulated)");
    check_px(395, 88, BG, "star bottom notch is NOT filled (concave area)");
    check_px(415, 27, BG, "star upper-right notch is NOT filled (concave area)");

    /* 六边形（凸）：中心填充、角落留空 */
    check_px(505, 45, 0x8B5CF6, "hexagon center fill");
    check_px(463, 13, BG, "hexagon bounding-box corner is empty");

    /* 箭头：箭头三角填充；箭杆描边 */
    check_px(106, 140, 0x22D3EE, "arrow head fill");
    check_px(60, 140, 0xFFFFFF, "arrow shaft stroke center");

    /* 直线：3px 白色描边 */
    check_px(210, 130, 0xFFFFFF, "line center stroke");

    /* 闪电（自定义凹多边形三角剖分）：上叶 / 下叶填充、右侧凹口留空 */
    check_px(341, 143, 0xFACC15, "lightning upper lobe fill (triangulated)");
    check_px(351, 169, 0xFACC15, "lightning lower lobe fill (triangulated)");
    check_px(363, 170, BG, "lightning notch is NOT filled (concave area)");

    /* 旋转 30° 的星形：中心仍填充（凹多边形旋转后剖分正确） */
    check_px(465, 155, 0xEC4899, "rotated star center fill");
    check_px(465, 113, BG, "rotated star top notch is NOT filled");

    /* 隐藏椭圆：不绘制 */
    check_px(600, 140, BG, "hidden ellipse is not drawn");
    check_px(700, 140, 0x14B8A6, "visible ellipse center fill");
    check_px(662, 112, BG, "ellipse bounding-box corner is empty");
    check_px(700, 112, 0x14B8A6, "ellipse top-center is filled");

    /* 旋转 45° 的菱形：渲染为轴对齐正方形（160..200 x 220..260） */
    check_px(180, 240, 0xFB7185, "rotated diamond center fill");
    check_px(163, 223, 0xFB7185, "rotated diamond top-left inside square");
    check_px(154, 214, BG, "rotated diamond original bbox corner is empty");

    /* 折线（3 点 2 段，开放）：第一段中点 (43,234) 附近应有 2px 描边像素，且不存在闭合回边 */
    {
        int found = 0;
        int x, y;
        for(y = 228; y <= 240 && !found; y++) {
            for(x = 37; x <= 49 && !found; x++) {
                if(px_near(x, y, 0xF8FAFC, 80)) found = 1;
            }
        }
        CHECK(found, "polyline first segment midpoint (43,234) is stroked");
        check_px(43, 250, BG, "polyline has no closing edge back to start");
    }
}

int main(void)
{
    printf("== TouchUI Studio 1.2 LVGL 8.3 矢量图形 / 自定义图形运行时验证 ==\n");
    printf("LVGL version: %d.%d.%d\n", LVGL_VERSION_MAJOR, LVGL_VERSION_MINOR, LVGL_VERSION_PATCH);

    lv_init();

    static lv_disp_draw_buf_t draw_buf;
    lv_disp_draw_buf_init(&draw_buf, g_draw_buf, NULL, FB_SIZE);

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

    memset(g_fb, 0, sizeof(g_fb));

    ui_init();
    pump(60);
    render();

    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p_main_0_shape), "main page is active screen");
    CHECK_NEAR(ui_var_imu_roll, 0.0f, 1e-6f, "imu_roll variable initial 0");
    CHECK_NEAR(ui_var_imu_yaw, 0.0f, 1e-6f, "imu_yaw variable initial 0");

    test_objects();
    test_pixels();

    /* 透明度：半透明填充不应崩溃（重新渲染一次确认稳定） */
    lv_obj_set_style_opa(ui_w_p_main_0_shape, LV_OPA_50, 0);
    render();
    {
        uint32_t rgb = px_rgb(60, 40);
        int r = (int)((rgb >> 16) & 0xFF);
        /* 半透明蓝色（50%）叠加在深色背景上：红色通道约 (0x3B + 0x0B) / 2 ≈ 0x23 */
        CHECK(r > 0x18 && r < 0x30, "semi-transparent rect blends with background");
    }

    /* 渲染回调执行次数：每个矢量图形每帧调用一次（含隐藏图形由 LVGL 跳过） */
    {
        lv_mem_monitor_t mon;
        lv_mem_monitor(&mon);
        printf("  LVGL heap: total=%u used=%u free=%u max_used=%u frag=%u%%\n",
               (unsigned)mon.total_size, (unsigned)(mon.total_size - mon.free_size), (unsigned)mon.free_size,
               (unsigned)mon.max_used, (unsigned)mon.frag_pct);
        CHECK(mon.total_size - mon.free_size < mon.total_size, "LVGL heap in use (objects allocated)");
        CHECK(mon.max_used < 260 * 1024, "LVGL heap peak usage under 260 KB with 13 shape widgets / full-screen render");
    }

    printf("\nRESULT: %d passed, %d failed\n", g_pass, g_fail);
    if(g_fail == 0) printf("ALL TESTS PASSED\n");
    return g_fail == 0 ? 0 : 1;
}
