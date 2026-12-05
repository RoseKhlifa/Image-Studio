import { useState } from "react";
import { useStudioFields } from "../../state/useStudioFields";
import { Mode } from "../../types/domain";
import { usePlatform } from "../../platform/context";
import { AndroidPhoneComposePanel } from "../../platform/android/AndroidPhoneComposePanel";
import { AndroidPadComposePanel } from "../../platform/android/AndroidPadComposePanel";
import { DesktopAdvancedPanel } from "./DesktopAdvancedPanel";
import { ErrorNotice } from "./ErrorNotice";
import { DesktopComposeSections } from "./DesktopComposeSections";
import { LoopGenerationSection } from "./LoopGenerationSection";
import { MacAdvancedPanel } from "./MacAdvancedPanel";
import { MacComposePanel } from "./MacComposePanel";
import { PromptEditorSection } from "./PromptEditorSection";
import { Section, Seg, SegItem } from "./panelChrome";
import { SubmitBar } from "./SubmitBar";
import { WindowsComposePanel } from "./WindowsComposePanel";
import { buildComposeModel } from "./useComposeModel";

export function ControlPanel({
  onAndroidSubmitStart,
}: {
  onAndroidSubmitStart?: () => void;
} = {}) {
  const {
    apiKey, mode, prompt, background, imageStyle, inputFidelity, moderation, negativePrompt, outputCompression, size, quality, seed, styleTag,
    userIdentifier, partialImages,
    outputFormat, frameCount, frameDurationMs, batchCount, editSourceMode, editAutoAspectResolution, batchProcess, loopGeneration,
    sources, currentImage,
    errorMessage, errorCanRetry, errorRawPath, isRunning, lastPayload, isTestingKey, isOptimizingPrompt, isInferringPrompt,
    apiMode, requestPolicy, baseURL, profiles, aiProfileId, activeProfileId, imageModelID,
    customAspectRatios,
    setField, clearError, pushToast,
    selectSourceImage, chooseBatchInputDir, chooseBatchInputFiles, refreshBatchInputDir, removeSource, clearSources, viewSourceOnCanvas,
    compareSourceOnCanvas,
    openCustomAspectRatioModal,
    openCustomSizeModal,
    openUpstreamConfig,
    submit, cancel, retryLast, optimizePrompt, inferPromptFromCanvas,
  } = useStudioFields([
    "apiKey", "mode", "prompt", "background",
    "imageStyle", "inputFidelity", "moderation", "negativePrompt",
    "outputCompression", "size", "quality", "seed",
    "styleTag", "userIdentifier", "partialImages", "outputFormat", "frameCount", "frameDurationMs",
    "batchCount", "editSourceMode", "editAutoAspectResolution", "batchProcess",
    "loopGeneration", "sources", "currentImage", "errorMessage",
    "errorCanRetry", "errorRawPath", "isRunning", "lastPayload",
    "isTestingKey", "isOptimizingPrompt", "isInferringPrompt", "apiMode",
    "requestPolicy", "baseURL", "profiles", "aiProfileId", "activeProfileId",
    "imageModelID", "customAspectRatios", "setField", "clearError",
    "pushToast", "selectSourceImage", "chooseBatchInputDir", "chooseBatchInputFiles",
    "refreshBatchInputDir", "removeSource", "clearSources", "viewSourceOnCanvas",
    "compareSourceOnCanvas", "openCustomAspectRatioModal", "openCustomSizeModal", "openUpstreamConfig",
    "submit", "cancel", "retryLast", "optimizePrompt",
    "inferPromptFromCanvas",
  ]);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [promptPopover, setPromptPopover] = useState(false);
  const [macComposeOpen, setMacComposeOpen] = useState(false);
  const [windowsComposeOpen, setWindowsComposeOpen] = useState(false);
  const { isAndroid, isAndroidPhone, isAndroidPad, isMac, isWindows, usesAndroidUI, usesAppleUI, usesFluentUI } = usePlatform();

  if (isAndroidPhone) {
    return <AndroidPhoneComposePanel onSubmitStart={onAndroidSubmitStart} />;
  }

  if (isAndroidPad) {
    return <AndroidPadComposePanel onSubmitStart={onAndroidSubmitStart} />;
  }

  const promptLen = prompt.length;
  const {
    aiReady,
    normalizedQuality,
    qualityOptions,
    allowCustomAspectRatios,
    allowPreciseSizeControl,
    activeStyleLabel,
    aspectOptions,
    exactSize,
    effectiveEditAutoAspectResolution,
    editAutoAspectComputedSizeLabel,
    activeAspect,
    activeResolution,
    activeAspectLabel,
    activeResolutionLabel,
    activeQualityLabel,
    availableResolutions,
    optimizeReady,
    advancedSummary,
    submitLabel,
    handleAspectSelect,
    handleResolutionSelect,
    handleEditAutoAspectToggle,
    handleEditAutoAspectResolutionSelect,
    chooseBatchOutputDir,
  } = buildComposeModel({
    mode, prompt, size, quality, styleTag,
    negativePrompt, outputFormat, frameCount, frameDurationMs, background,
    outputCompression, inputFidelity, imageStyle, moderation, partialImages,
    userIdentifier, seed, loopGeneration,
    editSourceMode, editAutoAspectResolution, batchProcess,
    sources, currentImage,
    apiMode, requestPolicy, imageModelID, customAspectRatios,
    profiles, aiProfileId, activeProfileId,
    setField,
  });
  const compactMacCompose = isMac;
  const compactWindowsCompose = isWindows;

  return (
    <div className={`control-panel box-border flex shrink-0 flex-col overflow-y-auto border-r border-[var(--border)] bg-[var(--sidebar)] backdrop-blur-2xl ${usesAppleUI ? "liquid-sidebar" : ""} ${usesAndroidUI ? "android-surface-pane" : ""} ${isMac ? "w-[408px] gap-5 px-6 py-5" : "w-[372px] gap-4 px-5 py-4"} ${usesFluentUI ? "pt-3" : ""}`}>
      <section className={`platform-card ${isMac ? "px-5 py-5" : "px-4 py-4"}`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              className={`text-zinc-900 dark:text-zinc-100 ${usesFluentUI ? "text-[18px] font-semibold tracking-[0]" : "text-[20px] font-semibold tracking-[-0.02em]"}`}
              style={{ fontFamily: "var(--title-font)" }}
            >
              图像工作台
            </h2>
            {!isAndroid && (
              <p className={`${isMac ? "mt-1 text-[12px] leading-6" : "mt-0.5 text-[11px] leading-relaxed"} text-zinc-500 dark:text-zinc-400`}>
                保持界面简洁，把注意力留给 prompt、参考图和结果。
              </p>
            )}
            {isMac && (
              <div className="mt-3">
                <div className="mb-2 text-[11px] uppercase tracking-[0.12em] text-zinc-400 dark:text-zinc-500">模式</div>
                <Seg>
                  {(["generate", "edit"] as Mode[]).map((m) => (
                    <SegItem
                      key={m}
                      active={mode === m}
                      onClick={() => setField("mode", m)}
                    >
                      {m === "generate" ? "📝 文生图" : "🖼 图生图"}
                    </SegItem>
                  ))}
                </Seg>
              </div>
            )}
          </div>
          {!isMac && (
            <div className={`platform-pill bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] ${usesFluentUI ? "rounded-[8px]" : "rounded-2xl"}`}>
              {mode === "edit" ? "图生图" : "文生图"}
            </div>
          )}
        </div>
      </section>

      {errorMessage ? (
        <ErrorNotice
          errorMessage={errorMessage}
          errorRawPath={errorRawPath}
          showRetry={!!(errorCanRetry && lastPayload && !isRunning)}
          onRetry={retryLast}
          onClear={clearError}
          onPushToast={pushToast}
        />
      ) : null}

      {!isMac && (
        <Section label="模式">
          <Seg>
            {(["generate", "edit"] as Mode[]).map((m) => (
              <SegItem
                key={m}
                active={mode === m}
                onClick={() => setField("mode", m)}
              >
                {m === "generate" ? "📝 文生图" : "🖼 图生图"}
              </SegItem>
            ))}
          </Seg>
        </Section>
      )}

      <PromptEditorSection
        mode={mode}
        prompt={prompt}
        promptLen={promptLen}
        promptPopover={promptPopover}
        setPromptPopover={setPromptPopover}
        optimizeReady={optimizeReady}
        inferReady={!!currentImage && aiReady}
        isOptimizingPrompt={isOptimizingPrompt}
        isInferringPrompt={isInferringPrompt}
        onSetPrompt={(value) => setField("prompt", value)}
        onOptimizePrompt={optimizePrompt}
        onInferPrompt={inferPromptFromCanvas}
      />

      {!compactMacCompose && !compactWindowsCompose ? (
        <DesktopComposeSections
          activeAspect={activeAspect}
          aspectOptions={aspectOptions}
          activeResolution={activeResolution}
          exactSizeLabel={exactSize?.label ?? null}
          apiMode={apiMode}
          availableResolutions={availableResolutions}
          batchCount={batchCount}
          batchProcess={batchProcess}
          chooseBatchInputDir={chooseBatchInputDir}
          chooseBatchInputFiles={chooseBatchInputFiles}
          chooseBatchOutputDir={chooseBatchOutputDir}
          clearSources={clearSources}
          currentImageSavedPath={currentImage?.savedPath ?? null}
          editSourceMode={editSourceMode}
          editAutoAspectResolution={editAutoAspectResolution}
          effectiveEditAutoAspectResolution={effectiveEditAutoAspectResolution}
          editAutoAspectComputedSizeLabel={editAutoAspectComputedSizeLabel}
          handleAspectSelect={handleAspectSelect}
          handleEditAutoAspectResolutionSelect={handleEditAutoAspectResolutionSelect}
          handleEditAutoAspectToggle={handleEditAutoAspectToggle}
          handleResolutionSelect={handleResolutionSelect}
          imageModelID={imageModelID}
          allowCustomAspectRatios={allowCustomAspectRatios}
          allowPreciseSizeControl={allowPreciseSizeControl}
          onOpenCustomAspectRatioModal={openCustomAspectRatioModal}
          onOpenCustomSizeModal={openCustomSizeModal}
          onRefreshBatchInputDir={refreshBatchInputDir}
          usesFluentUI={usesFluentUI}
          mode={mode}
          onPreviewSource={(index) => void viewSourceOnCanvas(index)}
          onRemoveSource={removeSource}
          quality={normalizedQuality}
          qualityOptions={qualityOptions}
          requestPolicy={requestPolicy}
          selectSourceImage={selectSourceImage}
          setField={setField as any}
          size={size}
          sources={sources}
          styleTag={styleTag}
        />
      ) : null}

      {compactWindowsCompose ? (
        <WindowsComposePanel
          composeOpen={windowsComposeOpen}
          setComposeOpen={setWindowsComposeOpen}
          styleTag={styleTag}
          activeStyleLabel={activeStyleLabel}
          activeAspect={activeAspect}
          activeAspectLabel={activeAspectLabel}
          aspectOptions={aspectOptions}
          activeResolution={activeResolution}
          activeResolutionLabel={activeResolutionLabel}
          exactSizeLabel={exactSize?.label ?? null}
          activeQualityLabel={activeQualityLabel}
          availableResolutions={availableResolutions}
          batchCount={batchCount}
          batchProcess={batchProcess}
          chooseBatchInputDir={chooseBatchInputDir}
          chooseBatchInputFiles={chooseBatchInputFiles}
          chooseBatchOutputDir={chooseBatchOutputDir}
          clearSources={clearSources}
          currentImageSavedPath={currentImage?.savedPath ?? null}
          editSourceMode={editSourceMode}
          editAutoAspectResolution={editAutoAspectResolution}
          effectiveEditAutoAspectResolution={effectiveEditAutoAspectResolution}
          editAutoAspectComputedSizeLabel={editAutoAspectComputedSizeLabel}
          handleAspectSelect={handleAspectSelect}
          handleEditAutoAspectResolutionSelect={handleEditAutoAspectResolutionSelect}
          handleEditAutoAspectToggle={handleEditAutoAspectToggle}
          handleResolutionSelect={handleResolutionSelect}
          imageModelID={imageModelID}
          allowCustomAspectRatios={allowCustomAspectRatios}
          allowPreciseSizeControl={allowPreciseSizeControl}
          onOpenCustomAspectRatioModal={openCustomAspectRatioModal}
          onOpenCustomSizeModal={openCustomSizeModal}
          onRefreshBatchInputDir={refreshBatchInputDir}
          mode={mode}
          onPreviewSource={(index) => void viewSourceOnCanvas(index)}
          onRemoveSource={removeSource}
          quality={normalizedQuality}
          qualityOptions={qualityOptions}
          requestPolicy={requestPolicy}
          selectSourceImage={selectSourceImage}
          setField={setField as any}
          size={size}
          sources={sources}
          apiMode={apiMode}
        />
      ) : null}

      {compactMacCompose && (
          <MacComposePanel
          macComposeOpen={macComposeOpen}
          setMacComposeOpen={setMacComposeOpen}
          styleTag={styleTag}
          activeStyleLabel={activeStyleLabel}
          activeAspect={activeAspect}
          activeAspectLabel={activeAspectLabel}
          aspectOptions={aspectOptions}
          activeResolution={activeResolution}
          activeResolutionLabel={activeResolutionLabel}
          exactSizeLabel={exactSize?.label ?? null}
          activeQualityLabel={activeQualityLabel}
          availableResolutions={availableResolutions}
          batchCount={batchCount}
          batchProcess={batchProcess}
          chooseBatchInputDir={chooseBatchInputDir}
          chooseBatchInputFiles={chooseBatchInputFiles}
          chooseBatchOutputDir={chooseBatchOutputDir}
          mode={mode}
          sources={sources}
          currentImage={currentImage}
          editSourceMode={editSourceMode}
          editAutoAspectResolution={editAutoAspectResolution}
          effectiveEditAutoAspectResolution={effectiveEditAutoAspectResolution}
          editAutoAspectComputedSizeLabel={editAutoAspectComputedSizeLabel}
          apiMode={apiMode}
          requestPolicy={requestPolicy}
          imageModelID={imageModelID}
          setField={setField as any}
          handleAspectSelect={handleAspectSelect}
          handleEditAutoAspectResolutionSelect={handleEditAutoAspectResolutionSelect}
          handleEditAutoAspectToggle={handleEditAutoAspectToggle}
          handleResolutionSelect={handleResolutionSelect}
          allowCustomAspectRatios={allowCustomAspectRatios}
          allowPreciseSizeControl={allowPreciseSizeControl}
          onOpenCustomAspectRatioModal={openCustomAspectRatioModal}
          onOpenCustomSizeModal={openCustomSizeModal}
          selectSourceImage={selectSourceImage}
          refreshBatchInputDir={refreshBatchInputDir}
            clearSources={clearSources}
            compareSourceOnCanvas={(index) => void compareSourceOnCanvas(index)}
            viewSourceOnCanvas={(index) => void viewSourceOnCanvas(index)}
          quality={normalizedQuality}
          qualityOptions={qualityOptions}
          Seg={Seg as any}
          SegItem={SegItem as any}
        />
      )}

      {/* 高级参数(可折叠)*/}
      {isMac ? (
        <MacAdvancedPanel
          advancedOpen={advancedOpen}
          advancedSummary={advancedSummary}
          background={background}
          imageStyle={imageStyle}
          inputFidelity={inputFidelity}
          moderation={moderation}
          negativePrompt={negativePrompt}
          outputCompression={outputCompression}
          outputFormat={outputFormat}
          userIdentifier={userIdentifier}
          partialImages={partialImages}
          seed={seed}
          setAdvancedOpen={setAdvancedOpen}
          setField={setField as any}
        />
      ) : (
        <DesktopAdvancedPanel
          advancedOpen={advancedOpen}
          advancedSummary={advancedSummary}
          background={background}
          imageStyle={imageStyle}
          inputFidelity={inputFidelity}
          moderation={moderation}
          negativePrompt={negativePrompt}
          outputCompression={outputCompression}
          outputFormat={outputFormat}
          userIdentifier={userIdentifier}
          partialImages={partialImages}
          seed={seed}
          setAdvancedOpen={setAdvancedOpen}
          setField={setField as any}
        />
      )}

      <LoopGenerationSection
        value={loopGeneration}
        onChange={(next) => setField("loopGeneration", next)}
      />

      <SubmitBar
        apiKey={apiKey}
        baseURL={baseURL}
        prompt={prompt}
        isRunning={isRunning}
        submitLabel={submitLabel}
        onOpenUpstreamConfig={() => openUpstreamConfig("app")}
        onCancel={cancel}
        onSubmit={submit}
      />
    </div>
  );
}
