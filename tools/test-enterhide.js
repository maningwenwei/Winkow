'use strict';

/**
 * 隐藏模式单元测试（纯 Node，不需要 Electron）。
 *
 * 现在只有一个开关 mouseHideMode：off / leave / enter，两种自动模式共用
 * 同一块触发区 hideTrigger。测试覆盖三态行为、模式互不串扰、切换时清理
 * 旧原因、触发区几何与配置迁移。
 */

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

console.log('\n--- 不自动隐藏（off）---');
{
  const { controller, cfg, calls } = makeStack({ mouseHideMode: 'off' });
  controller.boot();
  controller.onCursorInside(true);
  controller.onMouseLeave();
  controller.onMouseEnter();
  ok('鼠标进出都不收起', calls.hide === 0 && controller.state === STATE.VISIBLE, `hide=${calls.hide}`);
  cfg.hideOnBlur = true;
  controller.onBlur();
  ok('off 模式连失焦隐藏也停用', calls.hide === 0);
  controller.toggle('hotkey');
  ok('老板键仍可收起', calls.hide === 1 && controller.isHidden(), `hide=${calls.hide}`);
}

console.log('\n--- 移出隐藏（leave）---');
{
  const { controller, calls } = makeStack({ mouseHideMode: 'leave' });
  controller.boot();
  controller.onCursorInside(true);
  ok('启动后可见', controller.state === STATE.VISIBLE);
  ok('进入触发区会武装自动隐藏', controller.autoArmed === true);
  controller.onMouseLeave();
  ok('离开后收起', calls.hide === 1 && controller.isHidden(), `hide=${calls.hide}`);
  controller.onCursorInside(true);
  ok('回到触发区自动恢复', calls.show >= 2 && controller.state === STATE.VISIBLE, `show=${calls.show}`);
}

console.log('\n--- 移入隐藏（enter）---');
{
  const { controller, calls } = makeStack({ mouseHideMode: 'enter' });
  controller.boot();
  ok('启动后默认显示', controller.state === STATE.VISIBLE);
  controller.onMouseLeave();
  ok('离开不会误隐藏', calls.hide === 0 && controller.state === STATE.VISIBLE, `hide=${calls.hide}`);
  controller.onCursorInside(true);
  ok('进入触发区不走恢复逻辑', calls.hide === 0);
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

console.log('\n--- 切换模式：清理旧原因、不互相顶牛 ---');
{
  const { controller, cfg, calls } = makeStack({ mouseHideMode: 'enter' });
  controller.boot();
  controller.onMouseEnter();
  ok('先由 enter 藏起', controller.isHidden() && calls.hide === 1);
  cfg.mouseHideMode = 'leave';
  controller.syncHideMode();
  ok('切到 leave 后旧 mouseEnter 原因被清掉并恢复', controller.state === STATE.VISIBLE && controller.reasons.size === 0);
  ok('切换后 autoArmed 复位（等再次进入才武装）', controller.autoArmed === false);
  cfg.mouseHideMode = 'off';
  controller.syncHideMode();
  controller.onMouseLeave();
  ok('off 下 leave 的输入完全无效', controller.state === STATE.VISIBLE && calls.hide === 1);
}

{
  const { controller, cfg, calls } = makeStack({ mouseHideMode: 'leave' });
  controller.boot();
  controller.onCursorInside(true);
  controller.onMouseLeave();
  ok('先由 leave 藏起', controller.isHidden() && calls.hide === 1);
  cfg.mouseHideMode = 'enter';
  controller.syncHideMode();
  ok('切到 enter 后旧 mouseLeave 原因被清掉并恢复', controller.state === STATE.VISIBLE && controller.reasons.size === 0);
  controller.onMouseLeave();
  ok('enter 不再响应离开', calls.hide === 1);
  controller.onMouseEnter();
  ok('enter 的触发正常生效', controller.isHidden() && calls.hide === 2, `hide=${calls.hide}`);
}

{
  const { controller, cfg } = makeStack({ mouseHideMode: 'leave' });
  controller.boot();
  controller.toggle('hotkey');
  ok('老板键藏起是粘性原因', controller.reasons.has(REASON.HOTKEY));
  cfg.mouseHideMode = 'enter';
  controller.syncHideMode();
  ok('改设置不会偷偷放出老板键隐藏的窗口', controller.isHidden() && controller.reasons.has(REASON.HOTKEY));
}

// ---- MouseWatcher 触发区几何（两种模式共用） ----
console.log('\n--- 触发区几何（_inTriggerZone）---');
{
  const MouseWatcher = require('../src/main/mouseWatcher');
  const cfg = {
    ...DEFAULT_CONFIG,
    mouseHideMode: 'enter',
    hideTrigger: 'window',
    hideTriggerWidth: 8,
    mousePadding: 0
  };
  const windows = { bounds: () => ({ x: 200, y: 200, width: 300, height: 200 }) };
  const w = new MouseWatcher({ get: () => ({ ...cfg }) }, windows, null);

  ok('enter / window：小窗内命中', w._inTriggerZone({ x: 250, y: 250 }) === true);
  ok('enter / window：小窗外不命中', w._inTriggerZone({ x: 100, y: 100 }) === false);
  ok('enter / window：不外扩（紧贴外侧不算）', w._inTriggerZone({ x: 199, y: 250 }) === false);

  w.config = { get: () => ({ ...cfg, mouseHideMode: 'leave', mousePadding: 18 }) };
  ok('leave / window：外扩范围内命中', w._inTriggerZone({ x: 190, y: 250 }) === true);
  ok('leave / window：外扩范围外不命中', w._inTriggerZone({ x: 181, y: 250 }) === false);

  // 边缘模式：把工作区替换成 1920x1080 的假屏
  w._workArea = () => ({ x: 0, y: 0, width: 1920, height: 1080 });
  w.config = { get: () => ({ ...cfg, hideTrigger: 'right' }) };
  ok('right：最右 8px 命中', w._inTriggerZone({ x: 1915, y: 500 }) === true);
  ok('right：稍左不命中', w._inTriggerZone({ x: 1900, y: 500 }) === false);

  w.config = { get: () => ({ ...cfg, hideTrigger: 'left' }) };
  ok('left：最左 8px 命中', w._inTriggerZone({ x: 3, y: 500 }) === true);
  ok('left：稍右不命中', w._inTriggerZone({ x: 20, y: 500 }) === false);

  w.config = { get: () => ({ ...cfg, hideTrigger: 'bottom' }) };
  ok('bottom：最下 8px 命中', w._inTriggerZone({ x: 500, y: 1075 }) === true);
  ok('bottom：稍上不命中', w._inTriggerZone({ x: 500, y: 1000 }) === false);

  // 屏幕边缘触发区在 leave 模式同样可用（共用配置的语义）
  w.config = { get: () => ({ ...cfg, mouseHideMode: 'leave', hideTrigger: 'right' }) };
  ok('leave / right：同一块触发区生效', w._inTriggerZone({ x: 1915, y: 500 }) === true);

  w.config = { get: () => ({ ...cfg, mouseHideMode: 'off', hideTrigger: 'right' }) };
  ok('off 模式没有触发区', w._inTriggerZone({ x: 1915, y: 500 }) === false);
}

console.log('\n--- 配置默认值与迁移 ---');
{
  const { CONFIG_VERSION, migrateConfig } = require('../src/main/config');
  ok('CONFIG_VERSION = 10', CONFIG_VERSION === 10, CONFIG_VERSION);
  ok('默认 mouseHideMode = leave', DEFAULT_CONFIG.mouseHideMode === 'leave');
  ok('默认 hideTrigger = window', DEFAULT_CONFIG.hideTrigger === 'window');
  ok('旧的重复开关已移除', !('hideOnMouseLeave' in DEFAULT_CONFIG));
  ok('边缘窥视相关键已移除',
    !['peekEnabled', 'peekEdge', 'peekWidth', 'peekDelay'].some((k) => k in DEFAULT_CONFIG));

  const d = { ...DEFAULT_CONFIG, configVersion: 8, mouseHideMode: 'off', hideTrigger: 'bogus' };
  migrateConfig(d, 8);
  ok('合法 off 保留', d.mouseHideMode === 'off', d.mouseHideMode);
  ok('非法触发边兜底为 window', d.hideTrigger === 'window', d.hideTrigger);

  const d2 = {
    ...DEFAULT_CONFIG, configVersion: 8,
    mouseHideMode: 'leave', hideOnMouseLeave: false,
    enterHideEdge: 'bottom', enterHideWidth: 12
  };
  migrateConfig(d2, 8);
  ok('旧「关掉移出隐藏」迁移为 off', d2.mouseHideMode === 'off', d2.mouseHideMode);
  ok('旧 enterHideEdge 迁移为 hideTrigger', d2.hideTrigger === 'bottom', d2.hideTrigger);
  ok('旧 enterHideWidth 迁移为 hideTriggerWidth', d2.hideTriggerWidth === 12, d2.hideTriggerWidth);
  ok('旧键被清掉', !('hideOnMouseLeave' in d2) && !('enterHideEdge' in d2) && !('enterHideWidth' in d2));

  const d3 = {
    ...DEFAULT_CONFIG, configVersion: 9,
    peekEnabled: true, peekEdge: 'right', peekWidth: 6, peekDelay: 260
  };
  migrateConfig(d3, 9);
  ok('v9→v10 清掉边缘窥视配置',
    !['peekEnabled', 'peekEdge', 'peekWidth', 'peekDelay'].some((k) => k in d3));
}

console.log(`\n${fails.length ? 'FAILED' : 'PASS'}: ${pass} PASS / ${fails.length} FAIL`);
if (fails.length) process.exitCode = 1;
