'use strict';

/**
 * 1.0.63「移入隐藏」模式单元测试（纯 Node，不需要 Electron）。
 *
 * 测的是 HideController 在两种模式下的行为差异：
 *   leave —— 离开才藏、回到窗口自动恢复（旧行为不能被改坏）
 *   enter —— 默认显示、进入触发区才藏、只由老板键唤回（不会因为离开而自己恢复）
 * 以及 MouseWatcher._inEnterZone 的触发区几何（window / right / left / bottom）。
 */

const path = require('path');
const assert = require('assert');

const { DEFAULT_CONFIG, REASON, STATE } = require('../src/shared/constants');
const HideController = require('../src/main/hideController');

let pass = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS ', name, detail === undefined ? '' : `(${detail})`); }
  else { fails.push(name); console.log('FAIL ', name, detail === undefined ? '' : `(${detail})`); }
}

// ---- 假的 windows / audio / config ----
function makeStack(overrides) {
  const cfg = { ...DEFAULT_CONFIG, showGraceMs: 0, ...(overrides || {}) };
  const calls = { hide: 0, show: 0 };
  const windows = {
    hideFloat: (cb) => { calls.hide += 1; cb && cb(); },
    showFloat: (cb) => { calls.show += 1; cb && cb(); },
    bounds: () => ({ x: 100, y: 100, width: 400, height: 300 })
  };
  const audio = { onHide() {}, onShow() {} };
  const config = { get: () => ({ ...cfg }) };
  const controller = new HideController({ windows, config, audio, relay: null });
  return { controller, cfg, calls, windows };
}

console.log('\n--- 移出隐藏（原模式）---');
{
  const { controller, calls } = makeStack({ mouseHideMode: 'leave' });
  controller.boot();
  controller.onCursorInside(true);
  ok('启动后可见', controller.state === STATE.VISIBLE, controller.state);
  ok('进入窗口会武装自动隐藏', controller.autoArmed === true);
  controller.onMouseLeave();
  ok('离开后收起', calls.hide === 1 && controller.isHidden(), `hide=${calls.hide}`);
  controller.onCursorInside(true);
  ok('回到窗口自动恢复', calls.show >= 2 && controller.state === STATE.VISIBLE, `show=${calls.show}`);
}

console.log('\n--- 移入隐藏（新模式）---');
{
  const { controller, calls } = makeStack({ mouseHideMode: 'enter' });
  controller.boot();
  ok('启动后默认显示', controller.state === STATE.VISIBLE);
  controller.onMouseLeave();
  ok('离开不会误隐藏', calls.hide === 0 && controller.state === STATE.VISIBLE, `hide=${calls.hide}`);
  controller.onCursorInside(true);
  ok('进入小窗不触发恢复逻辑（不会把窗口藏掉）', calls.hide === 0);
  controller.onMouseEnter();
  ok('移入触发区后收起', calls.hide === 1 && controller.isHidden(), `hide=${calls.hide}`);
  ok('隐藏原因是 mouseEnter', controller.reasons.has(REASON.MOUSE_ENTER));
  controller.onCursorInside(true);
  ok('光标在窗口上也不会自己恢复', controller.isHidden(), controller.state);
  controller.onMouseLeave();
  ok('离开也不会自己恢复（只能老板键）', controller.isHidden());
  controller.forceShow('hotkey');
  ok('老板键唤回', calls.show >= 2 && controller.state === STATE.VISIBLE, `show=${calls.show}`);
  ok('唤回后原因清空', controller.reasons.size === 0);
}

console.log('\n--- 移入隐藏：保护期与投屏抑制 ---');
{
  const { controller, calls } = makeStack({ mouseHideMode: 'enter', showGraceMs: 5000 });
  controller.boot();
  controller.onMouseEnter();
  ok('唤出保护期内不隐藏', calls.hide === 0, `hide=${calls.hide}`);
  controller.suppressUntil = 0;
  controller.setAutoHideSuppressed(true);
  controller.onMouseEnter();
  ok('投屏抑制期间不隐藏', calls.hide === 0, `hide=${calls.hide}`);
  controller.setAutoHideSuppressed(false);
  controller.onMouseEnter();
  ok('解除抑制后可正常隐藏', calls.hide === 1, `hide=${calls.hide}`);
}

console.log('\n--- 切换模式：leave -> enter 后离开不再隐藏 ---');
{
  const { controller, cfg, calls } = makeStack({ mouseHideMode: 'enter' });
  controller.boot();
  cfg.mouseHideMode = 'enter';
  controller.onMouseLeave();
  ok('enter 模式忽略离开', calls.hide === 0);
  cfg.mouseHideMode = 'leave';
  controller.onCursorInside(true);
  controller.onMouseLeave();
  ok('切回 leave 模式后离开会隐藏', calls.hide === 1);
}

// ---- MouseWatcher 触发区几何 ----
console.log('\n--- 触发区几何（_inEnterZone）---');
{
  const MouseWatcher = require('../src/main/mouseWatcher');
  const cfg = {
    ...DEFAULT_CONFIG,
    mouseHideMode: 'enter',
    enterHideEdge: 'window',
    enterHideWidth: 8
  };
  const windows = { bounds: () => ({ x: 200, y: 200, width: 300, height: 200 }) };
  const w = new MouseWatcher({ get: () => ({ ...cfg }) }, windows, null);

  ok('window：小窗内命中', w._inEnterZone({ x: 250, y: 250 }) === true);
  ok('window：小窗外不命中', w._inEnterZone({ x: 100, y: 100 }) === false);
  ok('window：外扩不生效（紧贴外侧不算）', w._inEnterZone({ x: 199, y: 250 }) === false);

  // 边缘模式：把工作区替换成 1920x1080 的假屏
  w._workArea = () => ({ x: 0, y: 0, width: 1920, height: 1080 });

  w.config = { get: () => ({ ...cfg, enterHideEdge: 'right' }) };
  ok('right：最右 8px 命中', w._inEnterZone({ x: 1915, y: 500 }) === true);
  ok('right：稍左不命中', w._inEnterZone({ x: 1900, y: 500 }) === false);

  w.config = { get: () => ({ ...cfg, enterHideEdge: 'left' }) };
  ok('left：最左 8px 命中', w._inEnterZone({ x: 3, y: 500 }) === true);
  ok('left：稍右不命中', w._inEnterZone({ x: 20, y: 500 }) === false);

  w.config = { get: () => ({ ...cfg, enterHideEdge: 'bottom' }) };
  ok('bottom：最下 8px 命中', w._inEnterZone({ x: 500, y: 1075 }) === true);
  ok('bottom：稍上不命中', w._inEnterZone({ x: 500, y: 1000 }) === false);

  w.config = { get: () => ({ ...cfg, mouseHideMode: 'leave', enterHideEdge: 'right' }) };
  ok('非 enter 模式一律不命中', w._inEnterZone({ x: 1915, y: 500 }) === false);
}

console.log('\n--- 配置默认值与迁移 ---');
{
  const { CONFIG_VERSION, migrateConfig } = require('../src/main/config');
  ok('CONFIG_VERSION = 8', CONFIG_VERSION === 8, CONFIG_VERSION);
  ok('默认 mouseHideMode = leave', DEFAULT_CONFIG.mouseHideMode === 'leave');
  ok('默认 enterHideEdge = window', DEFAULT_CONFIG.enterHideEdge === 'window');
  const d = { ...DEFAULT_CONFIG, configVersion: 7, mouseHideMode: 'bogus', enterHideEdge: 'bogus' };
  migrateConfig(d, 7);
  ok('非法模式兜底为 leave', d.mouseHideMode === 'leave', d.mouseHideMode);
  ok('非法触发边兜底为 window', d.enterHideEdge === 'window', d.enterHideEdge);
  const d2 = { ...DEFAULT_CONFIG, configVersion: 7, mouseHideMode: 'enter', enterHideEdge: 'bottom' };
  migrateConfig(d2, 7);
  ok('合法值不被篡改', d2.mouseHideMode === 'enter' && d2.enterHideEdge === 'bottom');
}

console.log(`\n${fails.length ? 'FAILED' : 'PASS'}: ${pass} PASS / ${fails.length} FAIL`);
if (fails.length) process.exitCode = 1;
