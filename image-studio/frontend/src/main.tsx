import React from 'react'
import {createRoot} from 'react-dom/client'
import './styles/index.css'
import { applyPlatformAttributes } from './platform'
import './platform/android/wailsShim'
import { startSettingsMirror } from './lib/settingsMirror'

// 设置先从本地数据库恢复到 localStorage，再加载界面：状态仓库在模块加载时就会读取设置。
async function mount() {
    await startSettingsMirror().catch((error) => {
        if (typeof console !== "undefined") console.warn("settings restore failed", error)
    })
    const [{ default: App }, { PlatformProvider }, previewScenario, { useStudioStore }] = await Promise.all([
        import('./app/App'),
        import('./platform/context'),
        import('./app/dev/previewScenario'),
        import('./state/studioStore'),
    ])

    if (import.meta.env.DEV && typeof window !== "undefined") {
        ;(window as Window & { __imageStudioDebug?: unknown }).__imageStudioDebug = {
            readPreviewScenario: previewScenario.readPreviewScenario,
            applyMacWorkspacePreviewToStore: previewScenario.applyMacWorkspacePreviewToStore,
            applyWindowsRightRailPreviewToStore: previewScenario.applyWindowsRightRailPreviewToStore,
            getState: () => useStudioStore.getState(),
            // Dev builds only: lets a DevTools session put the store into states
            // that are hard to reach by hand (a running batch, a stream preview).
            setState: (partial: Parameters<typeof useStudioStore.setState>[0]) => useStudioStore.setState(partial),
        }
    }

    createRoot(document.getElementById('root')!).render(
        <React.StrictMode>
            <PlatformProvider>
                <App/>
            </PlatformProvider>
        </React.StrictMode>
    )
}

applyPlatformAttributes()
void mount()
