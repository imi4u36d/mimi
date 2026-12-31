// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

//! 本机实时状态指标：CPU 占用走 sysinfo；GPU 占用与 CPU/GPU 温度、风扇转速
//! 走 macOS 的 IOKit / AppleSMC；热压力走 NSProcessInfo。均无需任何特权
//! （非 root 实测可读）。
//! 每个通道尽力而为：读不到就返回 None，前端对应瓦片显示「—」。

use serde::Serialize;
use std::sync::{LazyLock, Mutex};

use sysinfo::System;

/// 概览「系统状态」卡的一次快照，字段可空（通道不可用时为 None）。
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemMetrics {
    pub cpu_usage: Option<f64>,
    pub gpu_usage: Option<f64>,
    pub cpu_temp_c: Option<f64>,
    pub gpu_temp_c: Option<f64>,
    /// 各风扇实际转速（SMC `F<n>Ac`）的最大值（rpm）；停转为 0，无风扇机型为 None。
    pub fan_rpm: Option<f64>,
    /// 系统热压力（`NSProcessInfo.thermalState`）：0 正常 / 1 轻微 / 2 严重 / 3 危急。
    pub thermal_state: Option<u8>,
}

/// 一次读取全部通道。IOKit / SMC 都是同步阻塞调用，由命令层放进
/// blocking 线程池执行，不占用 Tauri 的异步工作线程。
pub fn snapshot() -> SystemMetrics {
    SystemMetrics {
        cpu_usage: cpu_usage_percent(),
        gpu_usage: gpu_usage_percent(),
        cpu_temp_c: max_temperature(false),
        gpu_temp_c: max_temperature(true),
        fan_rpm: max_fan_rpm(),
        thermal_state: thermal_state(),
    }
}

/// CPU 占用（全核心平均，%）。sysinfo 的读数是差分：首次构建时先打
/// 一拍基线，之后每拍刷新一次。
fn cpu_usage_percent() -> Option<f64> {
    static SYSTEM: LazyLock<Mutex<System>> = LazyLock::new(|| {
        let mut sys = System::new_all();
        sys.refresh_cpu_usage();
        Mutex::new(sys)
    });
    let mut sys = SYSTEM.lock().ok()?;
    sys.refresh_cpu_usage();
    let cpus = sys.cpus();
    let count = cpus.len();
    if count == 0 {
        return None;
    }
    let total: f32 = cpus.iter().map(|cpu| cpu.cpu_usage()).sum();
    let usage = f64::from(total) / f64::from(count as u32);
    if usage.is_finite() && usage >= 0.0 {
        Some(usage)
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
fn gpu_usage_percent() -> Option<f64> {
    macos::gpu_usage_percent()
}

#[cfg(not(target_os = "macos"))]
fn gpu_usage_percent() -> Option<f64> {
    None
}

#[cfg(target_os = "macos")]
fn max_temperature(gpu: bool) -> Option<f64> {
    macos::smc::max_temperature(gpu)
}

#[cfg(not(target_os = "macos"))]
fn max_temperature(_gpu: bool) -> Option<f64> {
    None
}

#[cfg(target_os = "macos")]
fn max_fan_rpm() -> Option<f64> {
    macos::smc::max_fan_rpm()
}

#[cfg(not(target_os = "macos"))]
fn max_fan_rpm() -> Option<f64> {
    None
}

#[cfg(target_os = "macos")]
fn thermal_state() -> Option<u8> {
    macos::thermal_state()
}

#[cfg(not(target_os = "macos"))]
fn thermal_state() -> Option<u8> {
    None
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::CString;
    use std::sync::LazyLock;

    use libc::{c_char, c_void, size_t};

    // IOKit / CoreFoundation 的最小 extern 面，类型对照 SDK 头文件：
    // io_object_t / io_iterator_t / io_connect_t / mach_port_t 都是 u32，
    // kern_return_t 是 i32。kIOMainPortDefault 在 IOKitLib.h 里注明就是
    // NULL 的同义词（"a synonym for NULL"），主端口直接传 0。
    type IoObject = u32;
    type KernReturn = i32;

    const KERN_SUCCESS: KernReturn = 0;
    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_CF_NUMBER_DOUBLE: i32 = 13; // kCFNumberDoubleType

    unsafe extern "C" {
        fn IOServiceMatching(name: *const c_char) -> *const c_void;
        fn IOServiceGetMatchingServices(
            main_port: u32,
            matching: *const c_void,
            existing: *mut IoObject,
        ) -> KernReturn;
        fn IOIteratorNext(iterator: IoObject) -> IoObject;
        fn IOObjectRelease(object: IoObject) -> KernReturn;
        fn IORegistryEntryCreateCFProperty(
            entry: IoObject,
            key: *const c_void,
            allocator: *const c_void,
            options: u32,
        ) -> *const c_void;
        fn IOServiceOpen(service: IoObject, task: u32, kind: u32, connect: *mut u32) -> KernReturn;
        fn IOConnectCallStructMethod(
            connect: u32,
            selector: u32,
            input: *const c_void,
            input_cnt: size_t,
            output: *mut c_void,
            output_cnt: *mut size_t,
        ) -> KernReturn;
        fn mach_task_self() -> u32;
        fn CFStringCreateWithCString(
            allocator: *const c_void,
            c_str: *const c_char,
            encoding: u32,
        ) -> *const c_void;
        fn CFDictionaryGetValue(dict: *const c_void, key: *const c_void) -> *const c_void;
        fn CFNumberGetValue(number: *const c_void, kind: i32, value_ptr: *mut c_void) -> u8;
        fn CFRelease(cf: *const c_void);
    }

    /// 创建一份 CFString 副本；失败返回 null，由调用方判空。
    unsafe fn cf_string(text: &str) -> *const c_void {
        let mut buf = Vec::with_capacity(text.len() + 1);
        buf.extend_from_slice(text.as_bytes());
        buf.push(0);
        CFStringCreateWithCString(
            std::ptr::null(),
            buf.as_ptr() as *const c_char,
            K_CF_STRING_ENCODING_UTF8,
        )
    }

    unsafe fn cf_number(dict: *const c_void, key: *const c_void) -> Option<f64> {
        let value = CFDictionaryGetValue(dict, key);
        if value.is_null() {
            return None;
        }
        let mut out: f64 = 0.0;
        if CFNumberGetValue(
            value,
            K_CF_NUMBER_DOUBLE,
            &mut out as *mut f64 as *mut c_void,
        ) != 0
        {
            Some(out)
        } else {
            None
        }
    }

    /// GPU 占用（%）：IOAccelerator 的 `PerformanceStatistics` 字典。
    /// 键名以 "Device Utilization %" 为主、"Renderer Utilization %" 兜底
    /// （M 系列与 Intel 代际都叫这两个名字）；都读不到就返回 None。
    pub fn gpu_usage_percent() -> Option<f64> {
        unsafe {
            let name = CString::new("IOAccelerator").ok()?;
            let matching = IOServiceMatching(name.as_ptr());
            if matching.is_null() {
                return None;
            }
            let mut iterator: IoObject = 0;
            // matching 的所有权移交给 IOKit（CF_RELEASES_ARGUMENT），
            // 成功失败都不归调用方释放。
            if IOServiceGetMatchingServices(0, matching, &mut iterator) != KERN_SUCCESS {
                return None;
            }
            // 顶层 registry 属性只有 PerformanceStatistics，占用值嵌套在
            // 该 CFDictionary 里：先按属性名取字典，再在字典内按占用键取值。
            let key_stats = cf_string("PerformanceStatistics");
            let key_device = cf_string("Device Utilization %");
            let key_renderer = cf_string("Renderer Utilization %");
            if key_stats.is_null() || key_device.is_null() || key_renderer.is_null() {
                for key in [key_stats, key_device, key_renderer] {
                    if !key.is_null() {
                        CFRelease(key);
                    }
                }
                IOObjectRelease(iterator);
                return None;
            }
            let mut best: Option<f64> = None;
            let mut service = IOIteratorNext(iterator);
            while service != 0 {
                if best.is_none() {
                    let props =
                        IORegistryEntryCreateCFProperty(service, key_stats, std::ptr::null(), 0);
                    if !props.is_null() {
                        // props 是 +1 的 CFDictionary，用完即释放。
                        for key in [key_device, key_renderer] {
                            if let Some(value) = cf_number(props, key) {
                                best = Some(value);
                                break;
                            }
                        }
                        CFRelease(props);
                    }
                }
                IOObjectRelease(service);
                service = IOIteratorNext(iterator);
            }
            IOObjectRelease(iterator);
            CFRelease(key_stats);
            CFRelease(key_device);
            CFRelease(key_renderer);
            best
        }
    }

    /// 是否存在提供 PerformanceStatistics 属性的 IOAccelerator：供测试做
    /// 回归保护——属性名或取值路径再写错时，真机上属性在而读数没有；没有
    /// 该属性的机器（无 GPU 的虚拟化）返回 false，测试跳过。
    #[cfg(test)]
    pub fn performance_statistics_present() -> bool {
        unsafe {
            let name = match CString::new("IOAccelerator") {
                Ok(name) => name,
                Err(_) => return false,
            };
            let matching = IOServiceMatching(name.as_ptr());
            if matching.is_null() {
                return false;
            }
            let mut iterator: IoObject = 0;
            if IOServiceGetMatchingServices(0, matching, &mut iterator) != KERN_SUCCESS {
                return false;
            }
            let key = cf_string("PerformanceStatistics");
            if key.is_null() {
                IOObjectRelease(iterator);
                return false;
            }
            let mut present = false;
            let mut service = IOIteratorNext(iterator);
            while service != 0 {
                let props = IORegistryEntryCreateCFProperty(service, key, std::ptr::null(), 0);
                if !props.is_null() {
                    present = true;
                    CFRelease(props);
                    IOObjectRelease(service);
                    break;
                }
                IOObjectRelease(service);
                service = IOIteratorNext(iterator);
            }
            IOObjectRelease(iterator);
            CFRelease(key);
            present
        }
    }

    /// 是否存在「占用键可读」的 IOAccelerator：供测试做回归保护。键名在此
    /// 独立硬编码、不复用 gpu_usage_percent 取值路径里的常量，取值路径的
    /// 键名或方式再写错时，占用可读的机器上本函数仍返回 true、测试变红；
    /// 字典在而占用键缺失或非数字的机器（无 GPU 虚拟化、CI VM 等）返回
    /// false，测试跳过。判定口径与 gpu_usage_percent 一致：键存在且能按
    /// double 读出。
    #[cfg(test)]
    pub fn gpu_utilization_keys_readable() -> bool {
        unsafe {
            let name = match CString::new("IOAccelerator") {
                Ok(name) => name,
                Err(_) => return false,
            };
            let matching = IOServiceMatching(name.as_ptr());
            if matching.is_null() {
                return false;
            }
            let mut iterator: IoObject = 0;
            if IOServiceGetMatchingServices(0, matching, &mut iterator) != KERN_SUCCESS {
                return false;
            }
            let key_stats = cf_string("PerformanceStatistics");
            let key_device = cf_string("Device Utilization %");
            let key_renderer = cf_string("Renderer Utilization %");
            if key_stats.is_null() || key_device.is_null() || key_renderer.is_null() {
                for key in [key_stats, key_device, key_renderer] {
                    if !key.is_null() {
                        CFRelease(key);
                    }
                }
                IOObjectRelease(iterator);
                return false;
            }
            let mut readable = false;
            let mut service = IOIteratorNext(iterator);
            while service != 0 && !readable {
                let props =
                    IORegistryEntryCreateCFProperty(service, key_stats, std::ptr::null(), 0);
                if !props.is_null() {
                    for key in [key_device, key_renderer] {
                        let value = CFDictionaryGetValue(props, key);
                        if !value.is_null() {
                            let mut out: f64 = 0.0;
                            if CFNumberGetValue(
                                value,
                                K_CF_NUMBER_DOUBLE,
                                &mut out as *mut f64 as *mut c_void,
                            ) != 0
                            {
                                readable = true;
                                break;
                            }
                        }
                    }
                    CFRelease(props);
                }
                IOObjectRelease(service);
                service = IOIteratorNext(iterator);
            }
            IOObjectRelease(iterator);
            CFRelease(key_stats);
            CFRelease(key_device);
            CFRelease(key_renderer);
            readable
        }
    }

    /// 热压力等级（`NSProcessInfo.thermalState`）：0 正常 / 1 轻微 / 2 严重 /
    /// 3 危急。超出已定义档位时返回 None。
    pub fn thermal_state() -> Option<u8> {
        let info = objc2_foundation::NSProcessInfo::processInfo();
        let raw = info.thermalState().0;
        if (0..=3).contains(&raw) {
            Some(raw as u8)
        } else {
            None
        }
    }

    /// AppleSMC 温度传感器。协议与 HWSensors `smc.h` / Stats `smc.swift`
    /// 一致：selector 2 + `data8` 命令字，80 字节 `SMCKeyData_t`。字段
    /// 偏移按 clang arm64 布局（已对照头文件与实机核实）：
    ///   0..3 key | 28..31 keyInfo.dataSize | 32..35 keyInfo.dataType
    ///   40 result | 42 data8 | 44..47 data32 | 48..79 bytes
    pub mod smc {
        use super::*;

        const SMC_SIZE: usize = 80;
        const OFF_KEY: usize = 0;
        const OFF_KEY_SIZE: usize = 28;
        const OFF_KEY_TYPE: usize = 32;
        const OFF_RESULT: usize = 40;
        const OFF_DATA8: usize = 42;
        const OFF_DATA32: usize = 44;
        const OFF_BYTES: usize = 48;

        const CMD_READ_BYTES: u8 = 5;
        const CMD_READ_INDEX: u8 = 8;
        const CMD_READ_KEY_INFO: u8 = 9;

        pub const fn fourcc(bytes: &[u8; 4]) -> u32 {
            ((bytes[0] as u32) << 24)
                | ((bytes[1] as u32) << 16)
                | ((bytes[2] as u32) << 8)
                | bytes[3] as u32
        }

        const TYPE_FLT: u32 = fourcc(b"flt ");
        const TYPE_SP78: u32 = fourcc(b"sp78");
        const TYPE_UI8: u32 = fourcc(b"ui8 ");
        const TYPE_UI16: u32 = fourcc(b"ui16");
        const TYPE_UI32: u32 = fourcc(b"ui32");

        struct Candidate {
            key: u32,
            data_type: u32,
            data_size: u32,
            gpu: bool,
        }

        static CONNECTION: LazyLock<Option<u32>> = LazyLock::new(|| unsafe {
            let name = CString::new("AppleSMC").ok()?;
            let matching = IOServiceMatching(name.as_ptr());
            if matching.is_null() {
                return None;
            }
            let mut iterator: IoObject = 0;
            if IOServiceGetMatchingServices(0, matching, &mut iterator) != KERN_SUCCESS {
                return None;
            }
            let service = IOIteratorNext(iterator);
            IOObjectRelease(iterator);
            if service == 0 {
                return None;
            }
            let mut connect: u32 = 0;
            let kr = IOServiceOpen(service, mach_task_self(), 0, &mut connect);
            IOObjectRelease(service);
            if kr != KERN_SUCCESS {
                return None;
            }
            Some(connect)
        });

        fn connection() -> Option<u32> {
            *CONNECTION
        }

        fn put_u32(buf: &mut [u8; SMC_SIZE], off: usize, value: u32) {
            buf[off..off + 4].copy_from_slice(&value.to_le_bytes());
        }

        fn get_u32(buf: &[u8; SMC_SIZE], off: usize) -> u32 {
            let mut bytes = [0u8; 4];
            bytes.copy_from_slice(&buf[off..off + 4]);
            u32::from_le_bytes(bytes)
        }

        fn call(connect: u32, input: &[u8; SMC_SIZE]) -> Option<[u8; SMC_SIZE]> {
            let mut output = [0u8; SMC_SIZE];
            let mut output_size = SMC_SIZE;
            let kr = unsafe {
                IOConnectCallStructMethod(
                    connect,
                    2,
                    input.as_ptr() as *const c_void,
                    SMC_SIZE,
                    output.as_mut_ptr() as *mut c_void,
                    &mut output_size,
                )
            };
            if kr != KERN_SUCCESS {
                return None;
            }
            Some(output)
        }

        fn key_info(connect: u32, key: u32) -> Option<(u32, u32)> {
            let mut input = [0u8; SMC_SIZE];
            put_u32(&mut input, OFF_KEY, key);
            input[OFF_DATA8] = CMD_READ_KEY_INFO;
            let output = call(connect, &input)?;
            if output[OFF_RESULT] != 0 {
                return None;
            }
            let data_type = get_u32(&output, OFF_KEY_TYPE);
            let data_size = get_u32(&output, OFF_KEY_SIZE);
            if data_size == 0 || data_size > 32 {
                return None;
            }
            Some((data_type, data_size))
        }

        fn read_bytes(connect: u32, key: u32, data_size: u32) -> Option<[u8; SMC_SIZE]> {
            let mut input = [0u8; SMC_SIZE];
            put_u32(&mut input, OFF_KEY, key);
            put_u32(&mut input, OFF_KEY_SIZE, data_size);
            input[OFF_DATA8] = CMD_READ_BYTES;
            let output = call(connect, &input)?;
            if output[OFF_RESULT] != 0 {
                return None;
            }
            Some(output)
        }

        /// 按键索引枚举一个键名。固件对无效索引不回错误码，而是返回
        /// 全零键名，以 key == 0 判结束（与 Stats 的 getAllKeys 一致）。
        fn read_index(connect: u32, index: u32) -> Option<u32> {
            let mut input = [0u8; SMC_SIZE];
            input[OFF_DATA8] = CMD_READ_INDEX;
            put_u32(&mut input, OFF_DATA32, index);
            let output = call(connect, &input)?;
            let key = get_u32(&output, OFF_KEY);
            if key == 0 {
                None
            } else {
                Some(key)
            }
        }

        /// `#KEY` 给出键总数（ui32/ui16/ui8，大端）。
        fn key_count(connect: u32) -> Option<u32> {
            let key = fourcc(b"#KEY");
            let (data_type, data_size) = key_info(connect, key)?;
            let output = read_bytes(connect, key, data_size)?;
            let bytes = &output[OFF_BYTES..OFF_BYTES + data_size as usize];
            match data_type {
                TYPE_UI32 if bytes.len() >= 4 => {
                    let mut raw = [0u8; 4];
                    raw.copy_from_slice(&bytes[..4]);
                    Some(u32::from_be_bytes(raw))
                }
                TYPE_UI16 if bytes.len() >= 2 => {
                    Some(u16::from_be_bytes([bytes[0], bytes[1]]) as u32)
                }
                TYPE_UI8 => Some(u32::from(bytes[0])),
                _ => None,
            }
        }

        /// 温度候选集：枚举全部 SMC 键，取 `Tp*`（CPU 侧）与 `Tg*`
        /// （GPU 侧）家族中数值类型的键。键名因机型而异，枚举一次后
        /// 缓存；首次调用约数千次 IOKit 调用（<0.2 s），之后每拍只读
        /// 候选值。
        static CANDIDATES: LazyLock<Vec<Candidate>> = LazyLock::new(|| {
            let Some(connect) = connection() else {
                return Vec::new();
            };
            let Some(count) = key_count(connect) else {
                return Vec::new();
            };
            if count == 0 || count > 100_000 {
                return Vec::new();
            }
            let mut out = Vec::new();
            for index in 0..count {
                let Some(key) = read_index(connect, index) else {
                    continue;
                };
                let name = [
                    (key >> 24) as u8,
                    (key >> 16) as u8,
                    (key >> 8) as u8,
                    key as u8,
                ];
                let is_cpu = name[0] == b'T' && name[1] == b'p';
                let is_gpu = name[0] == b'T' && name[1] == b'g';
                if !is_cpu && !is_gpu {
                    continue;
                }
                let Some((data_type, data_size)) = key_info(connect, key) else {
                    continue;
                };
                if !matches!(data_type, TYPE_FLT | TYPE_SP78 | TYPE_UI8 | TYPE_UI16) {
                    continue;
                }
                out.push(Candidate {
                    key,
                    data_type,
                    data_size,
                    gpu: is_gpu,
                });
            }
            out
        });

        fn candidates() -> &'static [Candidate] {
            &CANDIDATES[..]
        }

        struct FanCandidate {
            key: u32,
            data_type: u32,
            data_size: u32,
        }

        /// 风扇候选集：枚举全部 SMC 键，取 `F<digit>Ac`（实际转速，rpm）。
        /// 与温度候选一样枚举一次后缓存。
        static FAN_CANDIDATES: LazyLock<Vec<FanCandidate>> = LazyLock::new(|| {
            let Some(connect) = connection() else {
                return Vec::new();
            };
            let Some(count) = key_count(connect) else {
                return Vec::new();
            };
            if count == 0 || count > 100_000 {
                return Vec::new();
            }
            let mut out = Vec::new();
            for index in 0..count {
                let Some(key) = read_index(connect, index) else {
                    continue;
                };
                let name = [
                    (key >> 24) as u8,
                    (key >> 16) as u8,
                    (key >> 8) as u8,
                    key as u8,
                ];
                if name[0] != b'F'
                    || !name[1].is_ascii_digit()
                    || name[2] != b'A'
                    || name[3] != b'c'
                {
                    continue;
                }
                let Some((data_type, data_size)) = key_info(connect, key) else {
                    continue;
                };
                if !matches!(data_type, TYPE_FLT | TYPE_SP78 | TYPE_UI16) {
                    continue;
                }
                out.push(FanCandidate {
                    key,
                    data_type,
                    data_size,
                });
            }
            out
        });

        /// 各风扇实际转速（`F<n>Ac`）里的最大值（rpm）。无风扇机型没有该族
        /// 键，返回 None；停转返回 Some(0.0)。
        pub fn max_fan_rpm() -> Option<f64> {
            let connect = connection()?;
            let mut best: Option<f64> = None;
            for fan in FAN_CANDIDATES.iter() {
                let Some(output) = read_bytes(connect, fan.key, fan.data_size) else {
                    continue;
                };
                let Some(value) = decode_rpm(
                    fan.data_type,
                    &output[OFF_BYTES..OFF_BYTES + fan.data_size as usize],
                ) else {
                    continue;
                };
                if value > best.unwrap_or(f64::MIN) {
                    best = Some(value);
                }
            }
            best
        }

        /// CPU（`gpu == false`）或 GPU（`gpu == true`）温度里的最高读数（°C）。
        pub fn max_temperature(gpu: bool) -> Option<f64> {
            let connect = connection()?;
            let mut best: Option<f64> = None;
            for candidate in candidates().iter().filter(|item| item.gpu == gpu) {
                let Some(output) = read_bytes(connect, candidate.key, candidate.data_size) else {
                    continue;
                };
                let Some(value) = decode(
                    candidate.data_type,
                    &output[OFF_BYTES..OFF_BYTES + candidate.data_size as usize],
                ) else {
                    continue;
                };
                if value > best.unwrap_or(f64::MIN) {
                    best = Some(value);
                }
            }
            best
        }

        /// SMC 数值解码：flt（4 字节小端 float）、sp78（2 字节大端定点
        /// /256）、ui8、ui16（大端）。传感器缺失时的 0 与乱码一律按范围
        /// 丢弃，未知类型不解码。
        pub fn decode(data_type: u32, bytes: &[u8]) -> Option<f64> {
            decode_in_range(data_type, bytes, 5.0..=140.0)
        }

        /// 风扇转速解码：与温度同一套类型，但允许 0（停转是合法读数），
        /// 上限 20000 rpm 过滤乱码。
        pub fn decode_rpm(data_type: u32, bytes: &[u8]) -> Option<f64> {
            decode_in_range(data_type, bytes, 0.0..=20_000.0)
        }

        fn decode_in_range(
            data_type: u32,
            bytes: &[u8],
            range: std::ops::RangeInclusive<f64>,
        ) -> Option<f64> {
            let value = match data_type {
                TYPE_FLT if bytes.len() >= 4 => {
                    let mut raw = [0u8; 4];
                    raw.copy_from_slice(&bytes[..4]);
                    f64::from(f32::from_bits(u32::from_le_bytes(raw)))
                }
                TYPE_SP78 if bytes.len() >= 2 => {
                    f64::from(u16::from_be_bytes([bytes[0], bytes[1]])) / 256.0
                }
                TYPE_UI8 => f64::from(bytes[0]),
                TYPE_UI16 if bytes.len() >= 2 => {
                    f64::from(u16::from_be_bytes([bytes[0], bytes[1]]))
                }
                _ => return None,
            };
            if value.is_finite() && range.contains(&value) {
                Some(value)
            } else {
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_usage_stays_in_range() {
        if let Some(value) = cpu_usage_percent() {
            assert!(
                (0.0..=100.0).contains(&value),
                "cpu usage out of range: {value}"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn gpu_usage_stays_in_range() {
        if let Some(value) = macos::gpu_usage_percent() {
            assert!(
                (0.0..=100.0).contains(&value),
                "gpu usage out of range: {value}"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn gpu_usage_resolves_when_statistics_property_exists() {
        // 回归保护：属性名或取值路径再写错时，占用键可读的机器上
        // PerformanceStatistics 在、键在而读数没有，本测试变红；属性或
        // 占用键缺失/非数字的机器（无 GPU 虚拟化、CI VM 等）直接跳过。
        if macos::performance_statistics_present() && macos::gpu_utilization_keys_readable() {
            let value = macos::gpu_usage_percent()
                .expect("PerformanceStatistics present but utilization unreadable");
            assert!(
                (0.0..=100.0).contains(&value),
                "gpu usage out of range: {value}"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn temperatures_stay_in_range() {
        for gpu in [false, true] {
            if let Some(value) = macos::smc::max_temperature(gpu) {
                assert!(
                    (5.0..=140.0).contains(&value),
                    "temperature out of range: {value}"
                );
            }
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn fan_rpm_stays_in_range() {
        if let Some(value) = macos::smc::max_fan_rpm() {
            assert!(
                (0.0..=20_000.0).contains(&value),
                "fan rpm out of range: {value}"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn thermal_state_within_known_levels() {
        if let Some(value) = macos::thermal_state() {
            assert!(value <= 3, "thermal state out of range: {value}");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn smc_decode_fan_rpm_allows_zero() {
        use macos::smc::{decode_rpm, fourcc};
        // 停转是合法读数：0 必须通过（温度解码会把它丢掉）。
        assert_eq!(decode_rpm(fourcc(b"flt "), &[0, 0, 0, 0]), Some(0.0));
        let mut rpm_bytes = [0u8; 4];
        rpm_bytes.copy_from_slice(&1450.0f32.to_le_bytes());
        assert_eq!(decode_rpm(fourcc(b"flt "), &rpm_bytes), Some(1450.0));
        // 超上限乱码仍丢弃。
        let mut huge = [0u8; 4];
        huge.copy_from_slice(&25_000.0f32.to_le_bytes());
        assert_eq!(decode_rpm(fourcc(b"flt "), &huge), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn smc_decode_covers_supported_types() {
        use macos::smc::{decode, fourcc};
        let mut flt_bytes = [0u8; 4];
        flt_bytes.copy_from_slice(&76.5f32.to_le_bytes());
        assert!((decode(fourcc(b"flt "), &flt_bytes).unwrap() - 76.5).abs() < 1e-6);
        // sp78：(0x4C << 8 | 0x80) / 256 = 76.5
        assert!((decode(fourcc(b"sp78"), &[0x4C, 0x80]).unwrap() - 76.5).abs() < 1e-9);
        assert_eq!(decode(fourcc(b"ui8 "), &[42]), Some(42.0));
        assert_eq!(decode(fourcc(b"ui16"), &[0x00, 0x64]), Some(100.0));
        // 传感器缺失（0）、超范围乱码与未知类型一律丢弃。
        assert_eq!(decode(fourcc(b"flt "), &[0, 0, 0, 0]), None);
        assert_eq!(decode(fourcc(b"ui16"), &[0x01, 0x2C]), None);
        assert_eq!(decode(fourcc(b"ui32"), &[1, 2, 3, 4]), None);
    }
}
