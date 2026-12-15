# 初代应用图标存档（Legacy App Icon v1）

本目录完整备份 **咪咪（MIMI）** 初代「奶油闪电猫」应用图标（使用至 `v3.0.2`），在正式切换为官方拟人形象「咪咪娘」可爱大头贴前原样留存。

## 存档文件清单

| 文件名 | 规格 | SHA-256 |
| --- | --- | --- |
| `icon.png` | `512×512` PNG（与旧版 `src/assets/app-icon.png` 字节一致） | `e9f6c778ccb53b11dddacd50d0aa75d474dadf31806d1522d7abaf2edf90f795` |
| `128x128@2x.png` | `256×256` PNG | `3a54950ba491faf35a2768b96e6ab2d0ba1f9ea2aee2656eb8d85406fd83b3ce` |
| `128x128.png` | `128×128` PNG | `3f12fb00706a08387e588c208656285fd28091144a0ca529823e4843db50e237` |
| `32x32.png` | `32×32` PNG | `66f538ed028efafdafdbe4b55f05f877ba85fbd217b504c3fa268b5b26ffae4c` |
| `icon.icns` | macOS `.icns` 图标包 | `71d7ce8adb8efdd89f38b75fa374f20994e1f1c2515e8f6682915cfeaa1c5e93` |
| `icon.ico` | Windows `.ico` 多分辨率图标（16 / 24 / 32 / 48 / 64 / 256） | `f96cef8d591eab939ad3311215deaa905ebcb0e50e061022c94493818762104a` |

## 一键恢复旧版图标

如需回滚到初代「奶油闪电猫」图标，在仓库根目录执行：

```bash
cp docs/assets/icons/legacy-v1/icon.png \
   docs/assets/icons/legacy-v1/128x128@2x.png \
   docs/assets/icons/legacy-v1/128x128.png \
   docs/assets/icons/legacy-v1/32x32.png \
   docs/assets/icons/legacy-v1/icon.icns \
   docs/assets/icons/legacy-v1/icon.ico \
   src-tauri/icons/
cp docs/assets/icons/legacy-v1/icon.png src/assets/app-icon.png
```
