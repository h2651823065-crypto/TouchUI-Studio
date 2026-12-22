/**
 * LVGL 8.3.11 运行时验证用宿主端测试程序（1.3 多级菜单控件 menu，PC 端，非目标板）
 * 由 scripts/verify-lvgl.mjs 与 exports/v13-export.zip（对应 src/core/v13-export.test.ts 的
 * createV13VerifyProject()）一起编译运行。
 *
 * 覆盖：lv_menu 创建与尺寸 / 根页面与 3 级子页面 / 子菜单点击切换页面（lv_menu_set_load_page_event）/
 *       标题栏标题与隐藏 / 返回按钮显示与隐藏（根返回按钮启用/禁用）/ 逐级返回 / 根层返回不弹栈 /
 *       叶子条目「无动作」「设置变量」「跳转页面」「返回上一页」/ 叶子 call_c 调用计数 /
 *       空标题页面标题隐藏 / 真实渲染不崩溃 / LVGL 堆占用。
 *
 * 说明：页面 key 为 main → p_main、settings → p_settings；控件句柄见 ui.h。
 */
#include "lvgl.h"
#include "ui.h"
#include "ui_user.h"
#include "port/ui_port.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int g_pass = 0;
static int g_fail = 0;
static uint32_t g_flushes = 0;

#define CHECK(cond, msg) do { \
    if (cond) { g_pass++; } \
    else { g_fail++; printf("  [FAIL] %s (line %d)\n", msg, __LINE__); } \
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

static void render(void)
{
    lv_obj_invalidate(lv_scr_act());
    lv_refr_now(NULL);
}

/* ---------- lv_menu 辅助 ---------- */

static lv_obj_t * header_title(lv_obj_t * menu)
{
    lv_obj_t * header = lv_menu_get_main_header(menu);
    uint32_t cnt, i;
    if(header == NULL) return NULL;
    cnt = lv_obj_get_child_cnt(header);
    for(i = 0; i < cnt; i++) {
        lv_obj_t * ch = lv_obj_get_child(header, (int32_t)i);
        if(lv_obj_check_type(ch, &lv_label_class)) return ch;
    }
    return NULL;
}

static const char * title_text(lv_obj_t * menu)
{
    lv_obj_t * lbl = header_title(menu);
    if(lbl == NULL) return "";
    return lv_label_get_text(lbl);
}

static int title_hidden(lv_obj_t * menu)
{
    lv_obj_t * lbl = header_title(menu);
    if(lbl == NULL) return 1;
    return lv_obj_has_flag(lbl, LV_OBJ_FLAG_HIDDEN) ? 1 : 0;
}

static int back_hidden(lv_obj_t * menu)
{
    lv_obj_t * btn = lv_menu_get_main_header_back_btn(menu);
    if(btn == NULL) return 1;
    return lv_obj_has_flag(btn, LV_OBJ_FLAG_HIDDEN) ? 1 : 0;
}

static lv_obj_t * page_child(lv_obj_t * page, int idx)
{
    if(page == NULL) return NULL;
    if(idx < 0 || (uint32_t)idx >= lv_obj_get_child_cnt(page)) return NULL;
    return lv_obj_get_child(page, (int32_t)idx);
}

static const char * cont_label(lv_obj_t * cont)
{
    lv_obj_t * lbl;
    if(cont == NULL) return "<null>";
    lbl = lv_obj_get_child(cont, 0);
    if(lbl == NULL || !lv_obj_check_type(lbl, &lv_label_class)) return "<no-label>";
    return lv_label_get_text(lbl);
}

static int cont_has_arrow(lv_obj_t * cont)
{
    lv_obj_t * arrow;
    if(cont == NULL) return 0;
    if(lv_obj_get_child_cnt(cont) < 2) return 0;
    arrow = lv_obj_get_child(cont, 1);
    if(arrow == NULL || !lv_obj_check_type(arrow, &lv_label_class)) return 0;
    return strcmp(lv_label_get_text(arrow), ">") == 0 ? 1 : 0;
}

static void click(lv_obj_t * obj)
{
    if(obj == NULL) return;
    lv_event_send(obj, LV_EVENT_CLICKED, NULL);
    pump(20);
}

static void test_main_menu(lv_obj_t * menu, lv_obj_t * root_page)
{
    lv_obj_t * back;
    lv_obj_t * run_cont;
    lv_obj_t * run_page;
    lv_obj_t * motor_cont;
    lv_obj_t * motor_page;
    lv_obj_t * idle_cont;
    lv_obj_t * settings_screen;
    lv_obj_t * settings_menu;

    CHECK(lv_obj_check_type(menu, &lv_menu_class), "main menu is lv_menu_class");
    CHECK(lv_obj_get_width(menu) == 280 && lv_obj_get_height(menu) == 330, "main menu size 280x330");
    CHECK(lv_obj_get_style_radius(menu, 0) == 10, "main menu radius 10");
    CHECK(lv_obj_get_style_pad_top(menu, 0) == 0, "main menu padding reset to 0");

    /* 根页面与初始状态 */
    CHECK(lv_menu_get_cur_main_page(menu) == root_page, "initial current page is root page");
    CHECK(lv_obj_get_child_cnt(root_page) == 4, "root page has 4 entry containers");
    CHECK(strcmp(title_text(menu), "Main") == 0, "root page header title is \"Main\"");
    CHECK(!title_hidden(menu), "root page header title visible");
    CHECK(!back_hidden(menu), "root back button visible when LV_MENU_ROOT_BACK_BTN_ENABLED");
    back = lv_menu_get_main_header_back_btn(menu);
    CHECK(lv_obj_has_flag(back, LV_OBJ_FLAG_CLICKABLE), "root back button clickable when enabled");

    run_cont = page_child(root_page, 0);
    CHECK(strcmp(cont_label(run_cont), "Run") == 0, "root entry 0 label \"Run\"");
    CHECK(cont_has_arrow(run_cont), "root entry 0 has \">\" arrow (submenu)");
    CHECK(lv_obj_has_flag(run_cont, LV_OBJ_FLAG_CLICKABLE), "submenu entry container is clickable");
    CHECK(!lv_obj_has_flag(run_cont, LV_OBJ_FLAG_SCROLLABLE), "entry container scrollable flag cleared");

    idle_cont = page_child(root_page, 1);
    CHECK(strcmp(cont_label(idle_cont), "Auto Mode") == 0, "root entry 1 label \"Auto Mode\"");
    CHECK(!cont_has_arrow(idle_cont), "leaf entry has no arrow");
    CHECK(lv_obj_has_flag(idle_cont, LV_OBJ_FLAG_CLICKABLE), "leaf entry container is clickable");
    CHECK(lv_obj_has_flag(page_child(root_page, 2), LV_OBJ_FLAG_CLICKABLE), "leaf entry \"Settings\" clickable");
    CHECK(lv_obj_has_flag(page_child(root_page, 3), LV_OBJ_FLAG_CLICKABLE), "leaf entry \"Back\" clickable");

    /* 根层点击返回按钮：不弹栈、页面不变（lv_menu 根层行为） */
    click(back);
    CHECK(lv_menu_get_cur_main_page(menu) == root_page, "root back click keeps root page");
    CHECK(strcmp(title_text(menu), "Main") == 0, "root back click keeps title \"Main\"");

    /* 第 1 级 → 第 2 级：点击「Run」子菜单条目 */
    click(run_cont);
    run_page = lv_menu_get_cur_main_page(menu);
    CHECK(run_page != root_page, "clicking \"Run\" switches current page");
    CHECK(strcmp(title_text(menu), "Run") == 0, "header title updates to \"Run\"");
    CHECK(!title_hidden(menu), "header title stays visible");
    CHECK(!back_hidden(menu), "back button visible at depth 2");
    CHECK(lv_obj_get_child_cnt(run_page) == 2, "Run page has 2 entries");
    motor_cont = page_child(run_page, 0);
    idle_cont = page_child(run_page, 1);
    CHECK(strcmp(cont_label(motor_cont), "Motor") == 0, "Run entry 0 label \"Motor\"");
    CHECK(cont_has_arrow(motor_cont), "Motor entry has \">\" arrow");
    CHECK(strcmp(cont_label(idle_cont), "Idle") == 0, "Run entry 1 label \"Idle\"");
    CHECK(!cont_has_arrow(idle_cont), "Idle leaf has no arrow");

    /* 「Idle」无动作叶子：点击仅保持当前页面、不产生调用 */
    click(idle_cont);
    CHECK(lv_menu_get_cur_main_page(menu) == run_page, "clicking no-action leaf keeps page");
    CHECK(g_motor_start_count == 0 && g_motor_stop_count == 0, "no-action leaf triggers no user function");

    /* 第 2 级 → 第 3 级：点击「Motor」子菜单条目 */
    click(motor_cont);
    motor_page = lv_menu_get_cur_main_page(menu);
    CHECK(motor_page != run_page && motor_page != root_page, "clicking \"Motor\" switches to level-3 page");
    CHECK(strcmp(title_text(menu), "Motor") == 0, "header title updates to \"Motor\"");
    CHECK(!back_hidden(menu), "back button visible at depth 3");
    CHECK(lv_obj_get_child_cnt(motor_page) == 2, "Motor page has 2 entries");
    CHECK(strcmp(cont_label(page_child(motor_page, 0)), "Start") == 0, "Motor entry 0 label \"Start\"");
    CHECK(strcmp(cont_label(page_child(motor_page, 1)), "Stop") == 0, "Motor entry 1 label \"Stop\"");
    CHECK(!cont_has_arrow(page_child(motor_page, 0)), "Start leaf has no arrow");

    /* 第 3 级叶子「Start」「Stop」：调用用户 C 函数（ui_events_bind → call_c） */
    click(page_child(motor_page, 0));
    CHECK(g_motor_start_count == 1, "clicking Start calls Motor_Start() once");
    CHECK(g_motor_stop_count == 0, "clicking Start does not call Motor_Stop()");
    CHECK(lv_menu_get_cur_main_page(menu) == motor_page, "leaf action keeps current menu page");
    click(page_child(motor_page, 1));
    CHECK(g_motor_stop_count == 1, "clicking Stop calls Motor_Stop() once");
    CHECK(g_motor_start_count == 1, "clicking Stop does not call Motor_Start() again");
    click(page_child(motor_page, 0));
    CHECK(g_motor_start_count == 2, "clicking Start again increments count to 2");

    /* 返回按钮：第 3 级 → 第 2 级 → 根层 */
    click(back);
    CHECK(lv_menu_get_cur_main_page(menu) == run_page, "back from depth 3 returns to Run page");
    CHECK(strcmp(title_text(menu), "Run") == 0, "title after back is \"Run\"");
    CHECK(!back_hidden(menu), "back button still visible at depth 2");
    click(back);
    CHECK(lv_menu_get_cur_main_page(menu) == root_page, "back from depth 2 returns to root page");
    CHECK(strcmp(title_text(menu), "Main") == 0, "title after back is \"Main\"");
    CHECK(!back_hidden(menu), "root back button still visible (enabled)");

    /* 根层叶子「Auto Mode」：set_var 设置字符串变量 */
    CHECK(strcmp(ui_var_work_mode, "manual") == 0, "work_mode initial value \"manual\"");
    click(page_child(root_page, 1));
    CHECK(strcmp(ui_var_work_mode, "auto") == 0, "clicking Auto Mode sets work_mode = \"auto\"");
    CHECK(lv_menu_get_cur_main_page(menu) == root_page, "set_var leaf keeps root page");

    /* 根层叶子「Settings」：goto_page 跳转到设置页（ui_nav_to_page 带动画，需等待） */
    click(page_child(root_page, 2));
    pump(400);
    render();
    settings_screen = lv_obj_get_screen(ui_w_p_settings_0_label);
    CHECK(settings_screen != NULL && lv_scr_act() == settings_screen, "clicking Settings navigates to settings screen");
    CHECK(lv_obj_is_valid(menu) && lv_obj_is_valid(root_page), "cached main screen menu objects stay valid");

    /* 设置页：Params 菜单（根返回按钮禁用、3 级嵌套） */
    settings_menu = ui_w_p_settings_1_menu;
    CHECK(lv_obj_check_type(settings_menu, &lv_menu_class), "params menu is lv_menu_class");
    CHECK(back_hidden(settings_menu), "root back button hidden when LV_MENU_ROOT_BACK_BTN_DISABLED");
    CHECK(strcmp(title_text(settings_menu), "Params") == 0, "params root title is \"Params\"");
    {
        lv_obj_t * p_root = lv_menu_get_cur_main_page(settings_menu);
        lv_obj_t * p_l1 = page_child(p_root, 0);
        lv_obj_t * p_page1;
        lv_obj_t * p_l2;
        lv_obj_t * p_page2;
        lv_obj_t * p_home;

        CHECK(lv_obj_get_child_cnt(p_root) == 1, "params root page has 1 entry");
        CHECK(strcmp(cont_label(p_l1), "Level 1") == 0, "params root entry 0 label \"Level 1\"");

        /* 根返回按钮禁用时点击隐藏按钮不应崩溃或切页 */
        click(lv_menu_get_main_header_back_btn(settings_menu));
        CHECK(lv_menu_get_cur_main_page(settings_menu) == p_root, "disabled root back click keeps page");

        click(p_l1);
        p_page1 = lv_menu_get_cur_main_page(settings_menu);
        CHECK(p_page1 != p_root, "params level 1 switches page");
        CHECK(strcmp(title_text(settings_menu), "Level 1") == 0, "params title \"Level 1\"");
        CHECK(!back_hidden(settings_menu), "params back button visible at depth 2");
        CHECK(lv_obj_get_child_cnt(p_page1) == 1, "level-1 page has 1 entry");
        p_l2 = page_child(p_page1, 0);
        CHECK(strcmp(cont_label(p_l2), "Level 2") == 0, "level-1 entry label \"Level 2\"");
        CHECK(cont_has_arrow(p_l2), "level-1 entry has arrow");

        click(p_l2);
        p_page2 = lv_menu_get_cur_main_page(settings_menu);
        CHECK(p_page2 != p_page1 && p_page2 != p_root, "params level 2 switches page");
        CHECK(strcmp(title_text(settings_menu), "Level 2") == 0, "params title \"Level 2\"");
        p_home = page_child(p_page2, 0);
        CHECK(strcmp(cont_label(p_home), "Home") == 0, "level-2 entry label \"Home\"");
        CHECK(!cont_has_arrow(p_home), "Home leaf has no arrow");

        /* 叶子「Home」：goto_page 跳回主页面 */
        click(p_home);
        pump(400);
        render();
        CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p_main_0_menu), "Home leaf navigates back to main screen");
        CHECK(strcmp(title_text(menu), "Main") == 0, "main menu title still \"Main\" after page round-trip");

        /* 切回设置页检查空标题菜单 */
        ui_nav_to_page(UI_PAGE_P_SETTINGS);
        pump(400);
        render();
        CHECK(lv_scr_act() == settings_screen, "ui_nav_to_page(settings) switches back");
    }

    /* 空标题菜单：lv_menu_page_create(o, NULL) → 标题 label 隐藏，条目仍显示 */
    {
        lv_obj_t * empty_menu = ui_w_p_settings_2_menu;
        lv_obj_t * empty_root = lv_menu_get_cur_main_page(empty_menu);
        CHECK(lv_obj_check_type(empty_menu, &lv_menu_class), "empty-title menu is lv_menu_class");
        CHECK(empty_root != NULL && lv_obj_get_child_cnt(empty_root) == 1, "empty-title root page has 1 entry");
        CHECK(strcmp(cont_label(page_child(empty_root, 0)), "Only Item") == 0, "empty-title menu entry label");
        CHECK(title_hidden(empty_menu), "header title hidden for NULL page title");
        CHECK(back_hidden(empty_menu), "empty-title menu root back hidden (disabled)");
        CHECK(!lv_obj_has_flag(page_child(empty_root, 0), LV_OBJ_FLAG_HIDDEN), "empty-title menu entry visible");
    }

    /* 返回主页面，测试根层「Back」叶子的 go_back 动作 */
    ui_nav_to_page(UI_PAGE_P_MAIN);
    pump(400);
    render();
    CHECK(lv_scr_act() == lv_obj_get_screen(menu), "navigated back to main screen via ui_nav_to_page");
    CHECK(lv_menu_get_cur_main_page(menu) == root_page, "main menu root page persists after page switches");
    click(page_child(root_page, 3));
    pump(400);
    render();
    CHECK(lv_scr_act() == settings_screen, "menu \"Back\" leaf (go_back) returns to previous page (settings)");
}

int main(void)
{
    static lv_disp_draw_buf_t draw_buf;
    static lv_disp_drv_t disp_drv;
    static lv_indev_drv_t indev_drv;

    printf("== TouchUI Studio 1.3 LVGL 8.3 多级菜单（lv_menu）运行时验证 ==\n");
    printf("LVGL version: %d.%d.%d\n", LVGL_VERSION_MAJOR, LVGL_VERSION_MINOR, LVGL_VERSION_PATCH);

    lv_init();

    lv_disp_draw_buf_init(&draw_buf, g_draw_buf, NULL, FB_SIZE);

    lv_disp_drv_init(&disp_drv);
    disp_drv.hor_res = UI_SCREEN_WIDTH;
    disp_drv.ver_res = UI_SCREEN_HEIGHT;
    disp_drv.flush_cb = host_flush;
    disp_drv.draw_buf = &draw_buf;
    lv_disp_drv_register(&disp_drv);

    lv_indev_drv_init(&indev_drv);
    indev_drv.type = LV_INDEV_TYPE_POINTER;
    indev_drv.read_cb = host_read;
    lv_indev_drv_register(&indev_drv);

    memset(g_fb, 0, sizeof(g_fb));

    ui_init();
    pump(60);
    render();
    CHECK(g_flushes > 0, "display flushed at least once after ui_init");

    CHECK(lv_scr_act() == lv_obj_get_screen(ui_w_p_main_0_menu), "main page is active screen after ui_init");
    CHECK(strcmp(ui_var_work_mode, "manual") == 0, "string variable initialized from project initial");
    CHECK(ui_var_run_count == 0, "int variable initialized from project initial");
    CHECK(lv_menu_get_cur_main_page(ui_w_p_main_0_menu) != NULL, "main menu has current root page");

    test_main_menu(ui_w_p_main_0_menu, lv_menu_get_cur_main_page(ui_w_p_main_0_menu));

    /* 真实重绘（含 LV_SYMBOL_LEFT 返回图标与条目文字）不崩溃 */
    render();
    {
        lv_mem_monitor_t mon;
        lv_mem_monitor(&mon);
        printf("  LVGL heap: total=%u used=%u free=%u max_used=%u frag=%u%%\n",
               (unsigned)mon.total_size, (unsigned)(mon.total_size - mon.free_size), (unsigned)mon.free_size,
               (unsigned)mon.max_used, (unsigned)mon.frag_pct);
        CHECK(mon.total_size - mon.free_size < mon.total_size, "LVGL heap in use (objects allocated)");
        CHECK(mon.max_used < 360 * 1024, "LVGL heap peak usage under 360 KB for 3 menus / full render");
    }

    printf("\nRESULT: %d passed, %d failed\n", g_pass, g_fail);
    if(g_fail == 0) printf("ALL TESTS PASSED\n");
    return g_fail == 0 ? 0 : 1;
}
