'use strict';

/**
 * 光标侦测：单一低频轮询（默认 30Hz）同时服务两件事
 *   1) 离开浮窗命中区 -> 自动隐藏
 *   2) 停留在屏幕边缘热区 -> 边缘窥视恢复
 *
 * 采用「电平触发」而非边沿触发：每个 tick 都把当前状态与控制器对齐，
 * 因此显式唤出 / 多原因叠加 / 中途改配置都不会让状态机卡死。
 */
const { EventEmitter } = require('events');
const { screen } = require('electron');

class MouseWatcher extends EventEmitter {
  constructor(config, windows, controller) {
    super();
    this.config = config;
    this.windows = windows;
    this.controller = controller;
    this.timer = null;
    this.lastInside = null;
    this.leaveSince = 0;
    this.peekSince = 0;
    this.peekFired = false;
    this.zoneHit = false;
  }

  start() {
    this.restart();
  }

  restart() {
    clearInterval(this.timer);
    this.timer = setInterval(() => this._tick(), this.config.get().pollInterval);
  }

  _inWindow(point) {
    const b = this.windows.bounds();
    if (!b) return false;
    const pad = this.config.get().mousePadding;
    return point.x >= b.x - pad && point.x <= b.x + b.width + pad &&
           point.y >= b.y - pad && point.y <= b.y + b.height + pad;
  }

  /** 光标所在显示器的工作区。单独抽出来，便于测试时替换。 */
  _workArea(point) {
    return screen.getDisplayNearestPoint(point).workArea;
  }

  _inPeekZone(point) {
    const cfg = this.config.get();
    if (!cfg.peekEnabled) return false;
    const area = this._workArea(point);
    const w = cfg.peekWidth;
    switch (cfg.peekEdge) {
      case 'left':   return point.x >= area.x && point.x <= area.x + w;
      case 'right':  return point.x >= area.x + area.width - w && point.x <= area.x + area.width;
      case 'top':    return point.y >= area.y && point.y <= area.y + w;
      case 'bottom': return point.y >= area.y + area.height - w && point.y <= area.y + area.height;
      default:       return false;
    }
  }

  /**
   * 两种隐藏模式共用的一块触发区：leave 看「离开它」，enter 看「进入它」。
   *   window —— 小窗本身；leave 模式按 mousePadding 外扩，enter 模式用精确矩形；
   *   right / left / bottom —— 屏幕的右边 / 左边 / 底边的一条窄带。
   * off 模式没有触发区（只有老板键 / 托盘能收起）。
   */
  _inTriggerZone(point) {
    const cfg = this.config.get();
    if (cfg.mouseHideMode === 'off') return false;
    const edge = cfg.hideTrigger || 'window';
    if (edge === 'window') {
      const b = this.windows.bounds();
      if (!b) return false;
      const pad = cfg.mouseHideMode === 'leave' ? cfg.mousePadding : 0;
      return point.x >= b.x - pad && point.x <= b.x + b.width + pad &&
             point.y >= b.y - pad && point.y <= b.y + b.height + pad;
    }
    const area = this._workArea(point);
    const w = cfg.hideTriggerWidth || 6;
    switch (edge) {
      case 'left':   return point.x >= area.x && point.x <= area.x + w;
      case 'right':  return point.x >= area.x + area.width - w && point.x <= area.x + area.width;
      case 'bottom': return point.y >= area.y + area.height - w && point.y <= area.y + area.height;
      default:       return false;
    }
  }

  _tick() {
    let point;
    try {
      point = screen.getCursorScreenPoint();
    } catch (_) {
      return;
    }
    const now = Date.now();
    const cfg = this.config.get();
    // 同一个触发区：leave 用「离开它」，enter 用「进入它」，off 恒为 false。
    const inside = this._inTriggerZone(point);

    // 移入隐藏：只在「刚进入触发区」那一下发一次，避免每个 tick 反复触发；
    // leave / off 模式不会发这个事件，两种模式的输入互不串扰。
    const entered = inside && cfg.mouseHideMode === 'enter' && !this.zoneHit;
    this.zoneHit = inside;
    if (entered) this.emit('enter');

    if (inside !== this.lastInside) {
      this.lastInside = inside;
      this.emit('inside', inside);
    }

    // 离开判定：只在 leave 模式下有意义，连续离开超过阈值才触发，
    // 避免跨过圆角 / 快速划过时误隐藏
    if (!inside && cfg.mouseHideMode === 'leave') {
      if (!this.leaveSince) this.leaveSince = now;
      // 电平触发：宽限期结束后也能补上隐藏，requestHide 本身是幂等的
      if (now - this.leaveSince >= cfg.mouseLeaveDelay) this.emit('leave');
    } else {
      this.leaveSince = 0;
    }

    // 边缘窥视：enter 模式下「恢复」只能靠老板键 / 托盘，否则会和移入隐藏打架；
    // off 模式根本不会自动隐藏，也不需要窥视。
    if (cfg.mouseHideMode !== 'leave') {
      this.peekSince = 0;
      this.peekFired = false;
    } else if (this._inPeekZone(point)) {
      if (!this.peekSince) this.peekSince = now;
      if (!this.peekFired && now - this.peekSince >= cfg.peekDelay) {
        this.peekFired = true;
        this.emit('peek');
      }
    } else {
      this.peekSince = 0;
      this.peekFired = false;
    }
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = MouseWatcher;
