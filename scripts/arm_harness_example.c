/**
 * ARM Cortex-M4 交叉编译验证入口（仅用于 scripts/verify-arm.mjs 链接检查，不参与应用运行）。
 * 说明：这里只验证生成代码 + 真实 LVGL 8.3.11 能被 ARM GCC 交叉编译并链接成 ELF；
 * 实际 LCD / 触摸 / 时钟初始化仍需按 docs/移植教程_STM32_Keil_CubeIDE.md 在实机上完成。
 */
#include "lvgl.h"
#include "ui.h"
#include <stdint.h>

static void arm_harness_flush(lv_disp_drv_t * drv, const lv_area_t * area, lv_color_t * color_p)
{
    (void)drv;
    (void)area;
    (void)color_p;
    /* 仅用于链接检查：真实工程中应在此把 RGB565 数据写入 LCD 显存（同步或 DMA）。 */
    lv_disp_flush_ready(drv);
}

int main(void)
{
    lv_init();

    /* 示例使用 40 行部分缓冲；实际大小按 SRAM 预算调整。 */
    static lv_color_t draw_buf[UI_SCREEN_WIDTH * 40];
    static lv_disp_draw_buf_t disp_buf;
    lv_disp_draw_buf_init(&disp_buf, draw_buf, NULL, UI_SCREEN_WIDTH * 40);

    static lv_disp_drv_t disp_drv;
    lv_disp_drv_init(&disp_drv);
    disp_drv.hor_res = UI_SCREEN_WIDTH;
    disp_drv.ver_res = UI_SCREEN_HEIGHT;
    disp_drv.flush_cb = arm_harness_flush;
    disp_drv.draw_buf = &disp_buf;
    lv_disp_drv_register(&disp_drv);

    ui_init();

    for (;;) {
        lv_timer_handler();
        /* 实机应在此补充 lv_tick_inc(ms) 或配置 LV_TICK_CUSTOM。 */
        lv_tick_inc(5);
    }
    return 0;
}
