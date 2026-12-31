// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! macOS 窗口缩放动画交给 `NSAnimationContext` 的 animator，让网页跟随每一帧。
//!
//! 双击顶栏、绿灯缩放与 Tauri 的最大化最终都走 `-[NSWindow zoom:]`，它内部用
//! 阻塞的 `setFrame:display:animate:` 播放 AppKit 动画：主线程停在私有 run loop
//! 模式里，WebKit 的帧提交要等动画结束才轮得到。表现为窗口先拉宽、内容停在旧
//! 尺寸，动画结束再闪一下重排到新尺寸。改走 animator 后窗口仍按 AppKit 自己的
//! 时长缓动，但步进发生在普通 run loop，网页每帧都能按当前尺寸重排。
//!
//! 只接管 `animate == true` 且不在原生全屏或拖拽缩放中的调用；其余原样交给
//! `NSWindow`，全屏 Space 切换与拖动边缘缩放的行为不变。

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, Bool, Imp, Sel};
use objc2::{ffi, msg_send, sel, ClassType};
use objc2_app_kit::{NSAnimationContext, NSWindow, NSWindowStyleMask};
use objc2_foundation::NSRect;
use objc2_quartz_core::{kCAMediaTimingFunctionEaseInEaseOut, CAMediaTimingFunction};

type SetFrame = extern "C-unwind" fn(&NSWindow, Sel, NSRect, Bool, Bool);

/// 在 tao 的窗口类上安装 `setFrame:display:animate:` 覆盖，须在第一个窗口
/// 创建后调用。tao 改名或自己覆盖了该方法时保持 AppKit 原生动画。
pub fn install() {
    let Some(class) = AnyClass::get(c"TaoWindow") else {
        return;
    };
    // 覆盖里直接 `super` 到 NSWindow，中间不能再夹一层。
    if class.superclass() != Some(NSWindow::class()) {
        return;
    }
    let selector = sel!(setFrame:display:animate:);
    let Some(native) = NSWindow::class().instance_method(selector) else {
        return;
    };
    // SAFETY: `set_frame` 的参数与返回类型和 NSWindow 的实现一致，沿用其类型
    // 编码；向已注册的类添加方法是线程安全的。
    let added = unsafe {
        let types = ffi::method_getTypeEncoding(native);
        let imp = std::mem::transmute::<SetFrame, Imp>(set_frame);
        ffi::class_addMethod(std::ptr::from_ref(class).cast_mut(), selector, imp, types)
    };
    if !added.as_bool() {
        eprintln!("[window_zoom] 窗口缩放动画覆盖未生效，保留 AppKit 原生动画");
    }
}

/// 带动画的改框交给 animator；不带动画、原生全屏与拖拽缩放仍走 AppKit。
extern "C-unwind" fn set_frame(
    window: &NSWindow,
    _: Sel,
    frame: NSRect,
    display: Bool,
    animate: Bool,
) {
    let full_screen = window.styleMask().contains(NSWindowStyleMask::FullScreen);
    if animate.as_bool() && !full_screen && !window.inLiveResize() {
        animate_to(window, frame, display.as_bool());
        return;
    }
    // SAFETY: NSWindow 实现了该方法，参数与类型编码一致。
    unsafe {
        let () = msg_send![
            super(window, NSWindow::class()),
            setFrame: frame,
            display: display,
            animate: animate
        ];
    }
}

/// 用 AppKit 给这次改框算出的时长，经窗口 animator 缓入缓出到目标框。
fn animate_to(window: &NSWindow, frame: NSRect, display: bool) {
    // SAFETY: 名字是 Core Animation 预置的缓动函数。
    let ease =
        unsafe { CAMediaTimingFunction::functionWithName(kCAMediaTimingFunctionEaseInEaseOut) };
    // SAFETY: 窗口的 animator 是响应窗口方法的代理对象。
    let animator: Retained<NSWindow> = unsafe { msg_send![window, animator] };

    NSAnimationContext::beginGrouping();
    let context = NSAnimationContext::currentContext();
    context.setDuration(window.animationResizeTime(frame));
    context.setTimingFunction(Some(&ease));
    animator.setFrame_display(frame, display);
    NSAnimationContext::endGrouping();
}
