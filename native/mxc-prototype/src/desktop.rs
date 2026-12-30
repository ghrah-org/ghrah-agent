// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

//! 每次兼容实验独占一个非输入桌面。只关联当前启动线程，不切换交互桌面。

use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
};
use windows_sys::Win32::Security::{DeriveCapabilitySidsFromName, PSID, SECURITY_ATTRIBUTES};
use windows_sys::Win32::System::StationsAndDesktops::*;
use windows_sys::Win32::System::Threading::GetCurrentThreadId;

pub struct Desktop {
    previous: HDESK,
    handle: HDESK,
    pub name: String,
}

// Windows 为组和应用能力分别分配 SID 数组。临时桌面只接纳这一次的应用能力。
fn capability_sid(name: &str) -> Result<String, &'static str> {
    let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
    let (mut groups, mut caps): (*mut PSID, *mut PSID) = (null_mut(), null_mut());
    let (mut ng, mut nc) = (0, 0);
    // SAFETY: 成功后按系统返回的长度读取两组指针，逐项释放，再释放两个数组。
    unsafe {
        if DeriveCapabilitySidsFromName(wide.as_ptr(), &mut groups, &mut ng, &mut caps, &mut nc)
            == 0
        {
            return Err("derive-desktop-capability");
        }
        let mut raw = null_mut();
        let sid = if nc == 1 && !caps.is_null() && ConvertSidToStringSidW(*caps, &mut raw) != 0 {
            let mut len = 0;
            while *raw.add(len) != 0 {
                len += 1;
            }
            let text = String::from_utf16(std::slice::from_raw_parts(raw, len));
            LocalFree(raw.cast());
            text.ok().filter(|s| s.starts_with("S-1-15-3-1024-"))
        } else {
            None
        };
        for (array, count) in [(groups, ng), (caps, nc)] {
            if !array.is_null() {
                for i in 0..count {
                    LocalFree(*array.add(i as usize));
                }
                LocalFree(array.cast());
            }
        }
        sid.ok_or("unexpected-desktop-capability")
    }
}

impl Desktop {
    pub fn create(capability: &str) -> Result<Self, &'static str> {
        let name = format!("ghrah-{}", uuid::Uuid::new_v4().simple());
        let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        let access = DESKTOP_CREATEWINDOW | DESKTOP_READOBJECTS | DESKTOP_WRITEOBJECTS;
        // 仅本次临时桌面使用低完整性标签。OW 为所有者，另一项限定到本次能力。
        // 两项都只允许读写桌面对象和创建窗口（0x83），不向默认桌面追加授权。
        // 不授予桌面切换、安装钩子或枚举权限，不修改宿主现有对象。
        let sid = capability_sid(capability)?;
        let descriptor_text: Vec<u16> =
            format!("D:P(A;;0x83;;;OW)(A;;0x83;;;{sid})S:(ML;;NW;;;LW)")
                .encode_utf16()
                .chain(Some(0))
                .collect();
        // SAFETY: 字符串以 NUL 结尾。安全描述符仅在 CreateDesktopW 调用期间借用。
        unsafe {
            let previous = GetThreadDesktop(GetCurrentThreadId());
            if previous.is_null() {
                return Err("original-desktop");
            }
            let mut descriptor = null_mut();
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                descriptor_text.as_ptr(),
                1,
                &mut descriptor,
                null_mut(),
            ) == 0
            {
                return Err("desktop-label");
            }
            let attributes = SECURITY_ATTRIBUTES {
                nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: descriptor,
                bInheritHandle: 0,
            };
            let handle = CreateDesktopW(wide.as_ptr(), null(), null(), 0, access, &attributes);
            LocalFree(descriptor);
            if handle.is_null() {
                return Err("create-desktop");
            }
            let desktop = Self {
                previous,
                handle,
                name,
            };
            let mut input = 1i32;
            if GetUserObjectInformationW(
                handle,
                UOI_IO,
                (&raw mut input).cast(),
                size_of::<i32>() as u32,
                null_mut(),
            ) == 0
                || input != 0
                || SetThreadDesktop(handle) == 0
            {
                return Err("desktop-not-isolated");
            }
            Ok(desktop)
        }
    }
}

impl Drop for Desktop {
    fn drop(&mut self) {
        // SAFETY: 该类型含裸句柄，不能跨线程移动。原桌面为借用句柄，只关闭本次创建的桌面。
        unsafe {
            SetThreadDesktop(self.previous);
            CloseDesktop(self.handle);
        }
    }
}
